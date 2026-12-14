import {
	BadRequestException,
	Injectable,
	Logger,
	NotFoundException,
	Optional
} from '@nestjs/common'
import { Types, type UpdateQuery } from 'mongoose'
import {
	StorefrontRevalidationService,
	storefrontRevalidation
} from 'src/common/services/storefront-revalidation.service'
import {
	FeedRefreshSignal,
	feedRefresh as feedRefreshSignal
} from 'src/common/services/feed-refresh.signal'
import { supplierPriceOf } from 'src/modules/prom/prom-pricing'
import { ProductRepository } from 'src/database/mongoose/repositories/product.repository'
import { ProductVariantRepository } from 'src/database/mongoose/repositories/product-variant.repository'
import { NumbersRepository } from 'src/database/mongoose/repositories/numbers.repository'
import { generateAttrKey, generateSlug } from 'src/common/utils/attribute.utils'
import { publicBrand } from 'src/common/utils/brand.utils'
import { sanitizeRichText } from 'src/common/utils/html.utils'
import { CreateProductDto } from './dto/create-product.dto'
import { UpdateProductDto } from './dto/update-product.dto'
import { ValidateProductDto, ValidateProductResponseDto } from './dto/validate-product.dto'
import { SetVariantImagesDto } from './dto/set-variant-images.dto'
import { AddVariantDto, UpdateVariantDto } from './dto/update-variant.dto'
import { SearchProductsDto } from './dto/search-products.dto'
import { GetPriceSheetQueryDto } from './dto/get-price-sheet-query.dto'
import { isTypedCategory, legacyShapeOf, type LegacyShapeCategory } from './typed-legacy-shape'
import { priceColumnsOf, priceValuesOf, type PriceColumn } from './price-columns'
import { ColorRepository } from 'src/database/mongoose/repositories/color.repository'
import { CategoryRepository } from 'src/database/mongoose/repositories/category.repository'

import { ColorFamily } from 'src/common/types/enums'
import type { ProductVariant } from 'src/database/mongoose/schemas/product-variant.schema'
import {
	MANUFACTURER_PATTERNS,
	MATERIAL_PATTERNS,
	pickAttr,
	pickColor,
	pickVariantLabel,
	type AttrLike
} from './product-attribute.helpers'
import { toPublicAttributes } from './product-public.mappers'
import { SetProductPromotionDto } from './dto/set-product-promotion.dto'
import {
	PromoValidationError,
	resolvePromoPatch,
	type PromoPatch,
	type PromoWriteInput
} from './promo-pricing'

type VariantWithProduct = Awaited<ReturnType<ProductVariantRepository['findVariantWithProduct']>>

/** What a `color_id` on the wire resolves to: the pair stored on the variant, plus its label. */
interface ResolvedColor {
	stored: { color_id: Types.ObjectId | null; color_family: ColorFamily | null }
	/** «Чорний (Black)» — the shopper-facing spelling, already formatted. */
	label: string | null
}

/**
 * Fields a variant write carries that are never stored as sent: `color_id` is replaced by the
 * resolved colour pair, the promo fields go through the promo rules (string date → Date,
 * cross-field checks). Stripping them by name rather than by destructuring keeps the lint clean of
 * never-read bindings.
 */
const WIRE_ONLY_VARIANT_FIELDS = new Set(['color_id', 'promo_percent', 'promo_ends_at'])

function storableVariantFields<T extends object>(
	dto: T
): Omit<T, 'color_id' | 'promo_percent' | 'promo_ends_at'> {
	return Object.fromEntries(
		Object.entries(dto).filter(([key]) => !WIRE_ONLY_VARIANT_FIELDS.has(key))
	) as Omit<T, 'color_id' | 'promo_percent' | 'promo_ends_at'>
}

/**
 * The product page result without `typed`, which is internal to the public read adapter and never
 * spread into a response (TD-0013). Stripped by name like {@link storableVariantFields}, for the
 * same reason: no never-read binding.
 */
function withoutTyped<T extends { typed: unknown }>(found: T): Omit<T, 'typed'> {
	return Object.fromEntries(Object.entries(found).filter(([key]) => key !== 'typed')) as Omit<
		T,
		'typed'
	>
}

/** A stored variant as the rename planner reads it — `_id` is not declared on the schema class. */
type StoredVariant = ProductVariant & { _id: Types.ObjectId }

/** A display-name update; an existing URL is never derived again from its name. */
interface PlannedRename {
	id: Types.ObjectId
	name: string
}

/** A price-sheet row as `ProductVariantRepository.findPriceSheet` projects it. */
export interface PriceSheetRaw {
	id: string
	product_name: string
	slug: string
	v_value: string | null
	sku: string
	color_name_uk?: string | null
	color_name_en?: string | null
	price: number
	sale_price?: number | null
	promo_percent?: number | null
	promo_ends_at?: Date | null
	stock?: number
	stock_updated_at?: Date | null
	image?: string | null
	attributes?: AttrLike[]
	variant_type?: { key?: string; label?: string } | null
	category_id?: string
	attributes_v2?: { k: string; v: unknown }[] | null
	variant_axis?: { key: string } | null
	variant_value?: unknown
	brand_name?: string | null
}

@Injectable()
export class ProductService {
	private readonly logger = new Logger(ProductService.name)

	constructor(
		private readonly productRepository: ProductRepository,
		private readonly productVariantRepository: ProductVariantRepository,
		private readonly numbersRepository: NumbersRepository,
		private readonly colorRepository: ColorRepository,
		private readonly categoryRepository: CategoryRepository,
		/**
		 * Not a registered provider: `@Optional()` leaves it `undefined` and the default takes
		 * over, which is how every write path shares one throttle window without three modules
		 * each owning a copy (see the singleton's own note). A spec passes its own instance.
		 */
		@Optional()
		private readonly revalidation: StorefrontRevalidationService = storefrontRevalidation,
		/** Same arrangement: a promo write tells the feed it is stale without seeing FeedService. */
		@Optional()
		private readonly feedRefresh: FeedRefreshSignal = feedRefreshSignal
	) {}

	/**
	 * The promo fields a write may store (TD-0012), or a 400 the admin can act on. The DTO has
	 * already checked the percent range and the date format; this adds the cross-field rules.
	 */
	private toPromoPatch(
		input: PromoWriteInput,
		existing: { promo_percent: number | null } | null
	): PromoPatch {
		try {
			return resolvePromoPatch(input, existing)
		} catch (err) {
			if (err instanceof PromoValidationError) {
				throw new BadRequestException({
					statusCode: 400,
					error: 'Bad Request',
					code: err.code,
					message: err.message
				})
			}
			throw err
		}
	}

	/** Whether a write mentioned the promotion at all — what decides if the feed is told. */
	private static mentionsPromo(input: PromoWriteInput): boolean {
		return input.promo_percent !== undefined || input.promo_ends_at !== undefined
	}

	/**
	 * Admin view of a variant: the stored document plus what the shop pays for it, so the admin
	 * sees a promotion that would sell below cost. Admin-only by construction — the public
	 * mappers never spread a document.
	 */
	private withSupplierPrice<T extends { prom_base_price?: number | null }>(variant: T) {
		return { ...variant, supplier_price: supplierPriceOf(variant) }
	}

	/**
	 * One promotion for every variant of a product, or none (TD-0012). A bulk `updateMany` —
	 * no transaction needed, and a draft variant takes the promo too so it comes up on sale
	 * when activated.
	 */
	async setProductPromotion(productId: string, dto: SetProductPromotionDto) {
		this.assertObjectId(productId, 'Product not found')
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')

		const patch = this.toPromoPatch(
			{ promo_percent: dto.promo_percent, promo_ends_at: dto.promo_ends_at ?? null },
			null
		)
		const { matched, modified } = await this.productVariantRepository.setPromoByProductId(
			productId,
			{
				promo_percent: patch.promo_percent ?? null,
				promo_ends_at: patch.promo_ends_at ?? null
			}
		)
		this.revalidation.revalidate('products', 'product promotion')
		this.feedRefresh.request('product promotion')
		const variants = await this.productVariantRepository.findByProductId(productId)
		return { matched, modified, variants: variants.map(v => this.withSupplierPrice(v)) }
	}

	/**
	 * Resolves an incoming `color_id` into the pair actually stored on a variant.
	 *
	 * `color_family` is denormalized from the dictionary (TD-0002 §5.2.2), so it can never be
	 * accepted from the client — it is looked up here, on every write, or the catalogue filter
	 * ends up disagreeing with the colour shown on the product. A `color_id` the dictionary does
	 * not know is refused rather than stored as a dangling reference.
	 *
	 * Returns `undefined` when the request said nothing about colour, so a partial update leaves
	 * the existing values alone.
	 */
	private async resolveColor(
		colorId: string | null | undefined
	): Promise<ResolvedColor | undefined> {
		if (colorId === undefined) return undefined
		if (colorId === null || colorId === '')
			return { stored: { color_id: null, color_family: null }, label: null }

		if (!Types.ObjectId.isValid(colorId)) throw new BadRequestException('Unknown colour')
		const color = await this.colorRepository.findById(colorId)
		if (!color) throw new BadRequestException('Unknown colour')

		return {
			stored: { color_id: color._id, color_family: color.family },
			label: formatColorLabel(color.name_uk, color.name_en)
		}
	}

	/** Dictionary spelling behind a colour already stored on a variant, formatted for a shopper. */
	private async storedColorLabel(colorId: Types.ObjectId | null | undefined) {
		if (!colorId) return null
		const color = await this.colorRepository.findById(String(colorId))
		return color ? formatColorLabel(color.name_uk, color.name_en) : null
	}

	private async generateSku(): Promise<string> {
		const num = await this.numbersRepository.increment('sku')
		return `FL-${String(num).padStart(6, '0')}`
	}

	async search(dto: SearchProductsDto, visibleCategoryIds?: string[]) {
		const { q, page = 1, limit = 20 } = dto

		const [textResults, skuResults, categoryIds] = await Promise.all([
			this.productRepository.findByTextSearch(q),
			this.productVariantRepository.findBySkuPrefix(q),
			this.categoryRepository.findIdsByNameMatch(q)
		])

		// A query that names a category («філамент», «Філамент») lists the whole category. The
		// text index is on product names, and after migration 3k those read «Kingroon PLA Silk»
		// — the word the shopper types most is now in the category, not the product.
		const categoryProductIds = await this.productRepository.findIdsByCategoryIds(categoryIds)
		const seen = new Set(textResults.map(r => String(r._id)))
		const productIds = [
			...textResults.map(r => r._id),
			...categoryProductIds.filter(id => !seen.has(String(id)))
		]
		const skuVariantIds = skuResults.map(r => r._id)

		return this.productVariantRepository.findSearchResults({
			productIds,
			skuVariantIds,
			page,
			limit,
			categoryIds: visibleCategoryIds?.map(id => new Types.ObjectId(id))
		})
	}

	findAll() {
		return this.productRepository.findAll({})
	}

	/**
	 * Paginated variant list for the public price-sheet table, grouped by category: each category
	 * on the page comes with its own characteristic columns (`priceColumnsOf`, owner 2026-11-06)
	 * and each row with its values for them. The repository already restricts rows to ACTIVE
	 * variants and to public fields; this mapper only reshapes them.
	 */
	async getPriceSheet(
		query: GetPriceSheetQueryDto,
		/**
		 * Publicly visible product categories (TD-0013) and the content of those a page lists — a
		 * v2 one formats its products. Only the page's categories are read (Plan-0010 D06).
		 */
		visible?: {
			ids: string[]
			content: (ids: string[]) => Promise<Map<string, LegacyShapeCategory & { name: string }>>
		}
	) {
		const { q, page = 1, limit = 50 } = query
		const allowedIds = query.category_id
			? [query.category_id].filter(id => !visible || visible.ids.includes(id))
			: visible?.ids
		const result = await this.productVariantRepository.findPriceSheet({
			q,
			page,
			limit,
			inStockOnly: query.in_stock === 'true',
			categoryIds: allowedIds?.map(id => new Types.ObjectId(id))
		})
		const byId =
			visible && (await visible.content(result.items.map(item => item.category_id ?? '')))
		const items = result.items.map(item => {
			// A v2 product in the legacy shape: the same fields, read from its typed values.
			const category = byId?.get(item.category_id ?? '')
			if (!isTypedCategory(category)) return item
			const shape = legacyShapeOf(category, item)
			return {
				...item,
				// v2: the brand entity or the characteristic marked `brand`, never a label match.
				manufacturer: shape.manufacturer,
				attributes: shape.attributes,
				variant_type: shape.variant && {
					key: shape.variant.key,
					label: shape.variant.label
				},
				v_value: shape.variant?.value ?? null
			}
		})
		const total = result.total

		const categories = new Map<
			string,
			{ id: string; name: string; columns: PriceColumn[]; variant_column: boolean }
		>()
		const rows = items.map(item => {
			const attributes = Array.isArray(item.attributes) ? item.attributes : []
			const categoryId = item.category_id ?? ''
			const category = byId?.get(categoryId)
			if (category && !categories.has(categoryId))
				categories.set(categoryId, {
					id: categoryId,
					name: category.name,
					columns: priceColumnsOf(category),
					variant_column: false
				})
			// «Назва» is the product's name: a variation no column shows (a v1 category, an axis
			// that is not a filter) keeps the «Варіант» column, or its SKUs would read the same.
			const section = categories.get(categoryId)
			const axisKey = item.variant_axis?.key
			if (
				section &&
				(!section.columns.length ||
					(axisKey && !section.columns.some(column => column.key === axisKey)))
			)
				section.variant_column = true
			return {
				id: item.id,
				slug: item.slug,
				image: item.image ?? null,
				name: item.product_name,
				category_id: categoryId,
				values: priceValuesOf(category, {
					...item,
					color_label: formatColorLabel(item.color_name_uk, item.color_name_en)
				}),
				manufacturer:
					'manufacturer' in item
						? item.manufacturer
						: pickAttr(attributes, MANUFACTURER_PATTERNS),
				// Deprecated (owner, 2026-11-06): the sheet shows the category's columns; kept for a
				// storefront deployed ahead of this backend, and null once a category is typed.
				material: isTypedCategory(category)
					? null
					: pickAttr(attributes, MATERIAL_PATTERNS),
				// Dictionary first: after the colour migration `v_value` is the English name, so
				// deriving the label from the variant alone would flip the sheet to English.
				// Kept a plain string — the storefront validates this field as one.
				color:
					formatColorLabel(item.color_name_uk, item.color_name_en) ??
					pickColor(item.v_value, attributes, item.variant_type),
				variant_label: pickVariantLabel(
					item.v_value,
					item.variant_type,
					formatColorLabel(item.color_name_uk, item.color_name_en) ??
						pickColor(item.v_value, attributes, item.variant_type)
				),
				article: item.sku || null,
				price: item.price,
				sale_price: item.sale_price ?? null,
				promo_percent: item.promo_percent ?? null,
				promo_ends_at: item.promo_ends_at ?? null,
				in_stock: (item.stock ?? 0) > 0,
				stock: item.stock ?? 0,
				synced_at: item.stock_updated_at ?? null
			}
		})

		return { items: rows, categories: [...categories.values()], total, page, limit }
	}

	getAllVariantSlugs(): Promise<Array<{ slug: string; updatedAt: Date }>> {
		return this.productVariantRepository.findAllSlugs()
	}

	async getVariantCount(): Promise<{ count: number }> {
		const count = await this.productVariantRepository.countAll()
		return { count }
	}

	async getCatalog(rawQuery: Record<string, string>) {
		const { category_id, page, limit, price_min, price_max, sort, color_family, ...rest } =
			rawQuery

		if (!category_id) throw new BadRequestException('category_id is required')
		if (!Types.ObjectId.isValid(category_id)) {
			throw new BadRequestException('category_id is not a valid id')
		}

		// The facets are the category's own dimensions (TD-0008 §5.3): the keys come from here,
		// never from the query string, so a stray parameter cannot name a `$facet` branch. An
		// unknown category yields an empty catalogue with empty facets, as it always has.
		const category = await this.categoryRepository.findById(category_id)
		const facetKeys = category?.required_attributes.map(attr => attr.key) ?? []

		const attrFilters: Record<string, string[]> = {}
		for (const [key, value] of Object.entries(rest)) {
			if (!CATALOG_RESERVED_KEYS.has(key) && typeof value === 'string') {
				attrFilters[key] = splitFilterValues(value)
			}
		}

		return this.productVariantRepository.findCatalogItems({
			category_id,
			page: parseWholeParam(page, { fallback: 1, min: 1 }),
			limit: parseWholeParam(limit, { fallback: 20, min: 1, max: 100 }),
			price_min: parsePriceParam(price_min),
			price_max: parsePriceParam(price_max),
			sort: sort ?? 'newest',
			attrFilters,
			// Colour lives on the variant, not in `product.attributes`, so it cannot go through
			// `attrFilters` — an `$elemMatch` on `attributes` would match nothing at all.
			// `typeof`, not just truthiness: a repeated `?color_family=a&color_family=b` arrives
			// as an array, and `.split` on one is a 500.
			colorFamilies: typeof color_family === 'string' ? splitFilterValues(color_family) : [],
			facetKeys
		})
	}

	/**
	 * Public product page. DRAFT variants are a 404 here (the repository filters them); ARCHIVED
	 * ones come back with their status so the storefront renders «Знято з продажу» (TD-0006 §5.4).
	 * `manufacturer` is the «Виробник» attribute — the same helper the price sheet uses — and
	 * never the vendor: `Vendor` is the supplier, not the brand.
	 */
	async getVariantBySlug(slug: string) {
		const result = await this.productVariantRepository.findVariantWithProduct(slug)
		if (!result) throw new NotFoundException('Variant not found')
		// Units belong to the category, so the specification table can only print «1 кг» once the
		// category is joined (I-27). Looked up by the slug the repository already resolved — the
		// product projection carries no `category_id`; a payload without a category simply has no
		// units, exactly as before.
		const categorySlug: string | null =
			typeof result.category_slug === 'string' ? result.category_slug : null
		const category = categorySlug
			? await this.categoryRepository.findBySlug(categorySlug)
			: null
		return this.legacyDetail(result, category)
	}

	/**
	 * The v1 product page payload for an already-resolved variant and its category. Shared with
	 * the public read adapter, which resolves the category through the visibility-checked
	 * public projection instead of the raw repository.
	 */
	legacyDetail(
		found: NonNullable<VariantWithProduct>,
		category: {
			required_attributes?: { key: string; unit?: string | null }[] | null
		} | null
	) {
		const result = withoutTyped(found)
		const attributes: AttrLike[] = Array.isArray(result.product.attributes)
			? result.product.attributes
			: []
		return {
			...result,
			product: {
				id: result.product.id,
				name: result.product.name,
				description: result.product.description,
				variant_type: result.product.variant_type,
				attributes: toPublicAttributes(attributes, category?.required_attributes),
				// «OEM» marks a product with no brand (owner, 2026-12-14): no schema.org Brand for it.
				manufacturer: publicBrand(pickAttr(attributes, MANUFACTURER_PATTERNS))
			}
		}
	}

	async findById(id: string) {
		this.assertObjectId(id, 'Product not found')
		const product = await this.productRepository.findById(id)
		if (!product) throw new NotFoundException('Product not found')
		return product
	}

	/** A malformed id is "not found", never a BSONError 500. */
	private assertObjectId(id: string, message: string): void {
		if (!Types.ObjectId.isValid(id)) throw new NotFoundException(message)
	}

	async create(dto: CreateProductDto) {
		const attributes = dto.attributes?.map(attr => ({
			k: generateAttrKey(attr.l),
			l: attr.l,
			v: attr.v
		}))

		const { variants, ...productData } = withSanitizedDescription(dto)
		// Every refusal the promo rules can raise is raised here, before the product document
		// exists: there is no transaction to roll a half-created product back with.
		const promoPatches = (variants ?? []).map(variant => this.toPromoPatch(variant, null))

		// The DTO carries the ids as validated hex strings (`@IsMongoId`); the schema holds them as
		// ObjectIds — the same conversion Mongoose would otherwise make on save.
		const product = await this.productRepository.create({
			...productData,
			category_id: new Types.ObjectId(productData.category_id),
			vendor_id: new Types.ObjectId(productData.vendor_id),
			attributes
		})

		const createdVariants = variants?.length
			? await Promise.all(
					variants.map(async (variant, index) => {
						const systemSku = await this.generateSku()
						const slug = generateSlug(
							variant.v_value ? `${product.name} ${variant.v_value}` : product.name
						)
						const variantData = storableVariantFields(variant)
						const color = await this.resolveColor(variant.color_id)
						return this.productVariantRepository.create({
							...variantData,
							...(color?.stored ?? {}),
							...promoPatches[index],
							sku: systemSku,
							vendor_product_sku: variant.vendor_product_sku ?? systemSku,
							product_id: product._id,
							category_id: new Types.ObjectId(String(product.category_id)),
							name: variantName(product.name, variant.v_value, color?.label ?? null),
							slug,
							stock: variant.stock ?? 0,
							images: variant.images ?? []
						})
					})
				)
			: []

		this.revalidation.revalidate('products', 'product create')
		if (variants?.some(v => ProductService.mentionsPromo(v))) {
			this.feedRefresh.request('product create with promotion')
		}
		return { ...product.toObject(), variants: createdVariants.map(v => v.toObject()) }
	}

	async update(id: string, dto: UpdateProductDto) {
		const attributes = dto.attributes?.map(attr => ({
			k: generateAttrKey(attr.l),
			l: attr.l,
			v: attr.v
		}))
		const current = await this.productRepository.findById(id)
		if (!current) throw new NotFoundException('Product not found')

		const renaming = dto.name !== undefined && dto.name !== current.name
		const rename = renaming ? await this.planVariantRename(id, dto.name!) : null

		const updated = await this.productRepository.update(
			{ _id: id },
			{
				...withSanitizedDescription(dto),
				attributes
			}
		)
		if (!updated) throw new NotFoundException('Product not found')

		// Variants denormalize category_id — keep them in sync when the product is moved.
		if (dto.category_id) {
			await this.productVariantRepository.updateCategoryByProductId(
				id,
				String(dto.category_id)
			)
		}

		if (rename) await this.applyVariantRename(rename)

		// After the derived writes, not before: the storefront must re-read a finished state, or
		// it caches the product with its variants still half-renamed for another hour.
		this.revalidation.revalidate('products', 'product update')
		return updated
	}

	private async applyVariantRename(planned: PlannedRename[]): Promise<void> {
		await Promise.all(
			planned.map(p => this.productVariantRepository.update({ _id: p.id }, { name: p.name }))
		)
	}

	private async planVariantRename(
		productId: string,
		productName: string
	): Promise<PlannedRename[]> {
		const variants = (await this.productVariantRepository.findByProductId(
			productId
		)) as StoredVariant[]
		if (!variants.length) return []

		const colorIds = variants.map(v => v.color_id).filter((id): id is Types.ObjectId => !!id)
		const colors = colorIds.length ? await this.colorRepository.findByIds(colorIds) : []
		const nameByColorId = new Map(
			colors.map(c => [String(c._id), formatColorLabel(c.name_uk, c.name_en)])
		)

		const planned = variants.map(v => ({
			id: v._id,
			name: variantName(
				productName,
				v.v_value,
				v.color_id ? (nameByColorId.get(String(v.color_id)) ?? null) : null
			)
		}))

		return planned
	}

	async delete(id: string) {
		const deleted = await this.productRepository.delete({ _id: id })
		if (!deleted) throw new NotFoundException('Product not found')
		this.revalidation.revalidate('products', 'product delete')
		return { message: 'Product deleted' }
	}

	async validate(dto: ValidateProductDto): Promise<ValidateProductResponseDto> {
		const [slugResults, skuResults] = await Promise.all([
			Promise.all(dto.slugs.map(slug => this.productVariantRepository.findBySlug(slug))),
			Promise.all(dto.skus.map(sku => this.productVariantRepository.findBySku(sku)))
		])

		return {
			slugs: dto.slugs.filter((_, i) => !!slugResults[i]),
			skus: dto.skus.filter((_, i) => !!skuResults[i])
		}
	}

	/** Admin only — returns full variant documents (incl. supplier fields) for editing. */
	async getVariants(productId: string) {
		if (!Types.ObjectId.isValid(productId)) throw new NotFoundException('Product not found')
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')
		const variants = await this.productVariantRepository.findByProductId(productId)
		return variants.map(v => this.withSupplierPrice(v))
	}

	/** Admin only — returns the full variant document (incl. supplier fields) for editing. */
	async getVariant(productId: string, variantId: string) {
		// A malformed id must be a 404, not a BSONError-turned-500 from `new ObjectId()`.
		if (!Types.ObjectId.isValid(productId) || !Types.ObjectId.isValid(variantId)) {
			throw new NotFoundException('Variant not found')
		}
		const variant = await this.productVariantRepository.findOne({
			_id: new Types.ObjectId(variantId),
			product_id: new Types.ObjectId(productId)
		})
		if (!variant) throw new NotFoundException('Variant not found')
		return this.withSupplierPrice(variant.toObject())
	}

	async addVariant(productId: string, dto: AddVariantDto) {
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')

		const systemSku = await this.generateSku()
		const variantData = storableVariantFields(dto)
		const color = await this.resolveColor(dto.color_id)
		const created = await this.productVariantRepository.create({
			...variantData,
			...(color?.stored ?? {}),
			...this.toPromoPatch(dto, null),
			sku: systemSku,
			vendor_product_sku: dto.vendor_product_sku ?? systemSku,
			product_id: product._id,
			category_id: new Types.ObjectId(String(product.category_id)),
			name: variantName(product.name, dto.v_value, color?.label ?? null),
			slug: generateSlug(dto.v_value ? `${product.name} ${dto.v_value}` : product.name),
			stock: dto.stock ?? 0,
			images: dto.images ?? []
		})
		this.revalidation.revalidate('products', 'variant create')
		if (ProductService.mentionsPromo(dto))
			this.feedRefresh.request('variant create with promotion')
		return created
	}

	async updateVariant(productId: string, variantId: string, dto: UpdateVariantDto) {
		this.assertObjectId(productId, 'Product not found')
		this.assertObjectId(variantId, 'Variant not found')
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')

		const existing = await this.productVariantRepository.findOne({
			_id: new Types.ObjectId(variantId),
			product_id: new Types.ObjectId(productId)
		})
		if (!existing) throw new NotFoundException('Variant not found')

		const patch: UpdateQuery<ProductVariant> = { ...dto }
		// Wire values; the stored ones come from the promo rules (string date → Date, cross-field
		// checks). `price_updated_at` is deliberately not stamped: the regular price did not move.
		delete patch.promo_percent
		delete patch.promo_ends_at
		Object.assign(patch, this.toPromoPatch(dto, existing))
		const color = await this.resolveColor(dto.color_id)
		if (color) Object.assign(patch, color.stored)

		// `'field' in dto` is true even when the caller never sent it: `target: ES2023` gives every
		// declared DTO field an own property. Reading it as "the client mentioned this" made a
		// stock-only PATCH rewrite name and slug from an undefined value — collapsing the variant's
		// address onto the product's — and stamped both freshness dates on edits that touched
		// neither, which shoppers see as "synced just now" on the price sheet. Compare with
		// `undefined` throughout.
		if (dto.v_value !== undefined || color) {
			// Either half can be the one that moved: a request that changes only the colour still
			// needs a new name, and one that changes only `v_value` needs the colour already stored.
			const vValue = dto.v_value !== undefined ? dto.v_value : existing.v_value
			const colorLabel = color ? color.label : await this.storedColorLabel(existing.color_id)
			patch.name = variantName(product.name, vValue, colorLabel)
		}
		if (dto.price !== undefined) patch.price_updated_at = new Date()
		if (dto.stock !== undefined) patch.stock_updated_at = new Date()

		const updated = await this.productVariantRepository.update(
			{
				_id: new Types.ObjectId(variantId),
				product_id: new Types.ObjectId(productId)
			},
			patch
		)
		if (!updated) throw new NotFoundException('Variant not found')
		// Price, stock, weight and status all arrive through here, and every one of them is on
		// the page, in the `Product` JSON-LD and in the Merchant feed: an «у наявності» the feed
		// already contradicts is the worst of the four, so it may not wait out the hour.
		this.revalidation.revalidate('products', 'variant update')
		if (ProductService.mentionsPromo(dto)) this.feedRefresh.request('variant promotion')
		return updated
	}

	async deleteVariant(productId: string, variantId: string) {
		this.assertObjectId(productId, 'Product not found')
		this.assertObjectId(variantId, 'Variant not found')
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')

		const deleted = await this.productVariantRepository.delete({
			_id: new Types.ObjectId(variantId),
			product_id: new Types.ObjectId(productId)
		})
		if (!deleted) throw new NotFoundException('Variant not found')
		this.revalidation.revalidate('products', 'variant delete')
		return { message: 'Variant deleted' }
	}

	async setVariantImages(productId: string, variantId: string, dto: SetVariantImagesDto) {
		this.assertObjectId(productId, 'Product not found')
		this.assertObjectId(variantId, 'Variant not found')
		const product = await this.productRepository.findById(productId)
		if (!product) throw new NotFoundException('Product not found')

		const updated = await this.productVariantRepository.update(
			{
				_id: new Types.ObjectId(variantId),
				product_id: new Types.ObjectId(productId)
			},
			{ $set: { images: dto.images } }
		)
		if (!updated) throw new NotFoundException('Variant not found')
		this.revalidation.revalidate('products', 'variant images')
		return updated
	}
}

/**
 * Product descriptions are admin-authored HTML rendered with `dangerouslySetInnerHTML` on the
 * product page, so they go through the same allowlist as landing copy (TD-0002 §5.2.3 asked
 * for a shared helper). `json` is the editor's own delta and is never rendered as markup.
 */
function withSanitizedDescription<T extends { description?: { json: unknown; html: string } }>(
	dto: T
): T {
	if (!dto.description) return dto
	return {
		...dto,
		description: { ...dto.description, html: sanitizeRichText(dto.description.html) }
	}
}

/**
 * The shopper-facing name of a variant.
 *
 * `v_value` holds the canonical English dictionary spelling (`colors.name_en`) and the slug
 * is built from it, but the name shown in the catalogue listing, the price sheet, the cart
 * and the order snapshot is the shopper-facing «Чорний (Black)» — Ukrainian first, the
 * manufacturer's own spelling in brackets, the same form the product page prints. Storing it
 * here is what makes the cart, the order snapshot and the confirmation e-mail agree with the
 * page the shopper bought from, none of which joins the dictionary itself (Plan-0005 C1). Deriving the name from `v_value` instead renamed every migrated
 * variant to English on the first save, one product at a time, leaving the catalogue in two
 * languages. The dictionary wins whenever the variant points at it; `v_value` is the fallback
 * for variants that carry no colour.
 *
 * Exported because a colour rename has to rebuild the very same string (`ColorService.update`,
 * I-f): two implementations of this rule would put the catalogue card and the product page in
 * two different languages again, which is the bug it was written to end.
 */
export function variantName(
	productName: string,
	vValue: string | null | undefined,
	colorLabel: string | null
): string {
	// `||`, not `??`: a dictionary row saved with a blank name would otherwise swallow the
	// suffix entirely and silently rename the variant to the bare product name.
	const suffix = colorLabel?.trim() || vValue
	return suffix ? `${productName} — ${suffix}` : productName
}

/**
 * "Чорний (Black)" — the Ukrainian name a shopper reads plus the canonical name a reseller
 * orders by (TD-0002 §5.2.2). Null when the variant has no dictionary colour, so the caller
 * can fall back to the attribute-derived one.
 */
export function formatColorLabel(
	nameUk: string | null | undefined,
	nameEn: string | null | undefined
): string | null {
	// Trimmed before the emptiness checks, not after: a dictionary row saved with a blank-looking
	// `name_uk` is truthy as a string, and the untrimmed version answered « (Black)» — a label
	// starting with a space, which reached the price sheet and now the variant name too.
	const uk = nameUk?.trim()
	const en = nameEn?.trim()
	if (!uk && !en) return null
	if (!uk) return en as string
	if (!en || en === uk) return uk
	return `${uk} (${en})`
}

/**
 * Query parameters the catalogue handles itself. Everything else is treated as a product
 * attribute filter, so a new reserved parameter MUST be listed here — otherwise it is sent to
 * Mongo as `attributes.k` and silently matches nothing.
 */
const CATALOG_RESERVED_KEYS = new Set([
	'category_id',
	'page',
	'limit',
	'price_min',
	'price_max',
	'sort',
	'color_family'
])

/**
 * A catalogue query parameter as a whole number.
 *
 * Anything unreadable falls back to the default: `?limit=abc`, an empty `?limit=`, or a repeated
 * `?page=1&page=2` that Express hands over as an array (hence the `typeof` check — the declared
 * `Record<string, string>` is a hope, not a guarantee). `parseInt('abc')` is `NaN`, and `NaN`
 * passes through `Math.min`/`Math.max` unchanged: it used to reach `$skip`/`$limit` and make the
 * aggregation throw, so `/filament?limit=abc` was an error screen instead of the first page.
 * A readable number outside the bounds is clamped rather than refused — someone editing the URL
 * still gets a page.
 */
function parseWholeParam(
	raw: unknown,
	{ fallback, min, max }: { fallback: number; min: number; max?: number }
): number {
	if (typeof raw !== 'string' || !raw.trim()) return fallback
	const value = Number(raw)
	if (!Number.isFinite(value)) return fallback
	const bounded = Math.max(min, Math.floor(value))
	return max === undefined ? bounded : Math.min(max, bounded)
}

/**
 * A price bound, or `undefined` (no bound at all) when the value is not a readable number.
 * `parseFloat('abc')` is `NaN`, which Mongo happily compares against and matches nothing — the
 * shopper saw an empty catalogue with no way to tell why.
 */
function parsePriceParam(raw: unknown): number | undefined {
	if (typeof raw !== 'string' || !raw.trim()) return undefined
	const value = Number(raw)
	return Number.isFinite(value) ? value : undefined
}

/** `?polymer=PLA,PETG` is an OR within one dimension. Values may never contain a comma. */
function splitFilterValues(value: string): string[] {
	return value
		.split(',')
		.map(v => v.trim())
		.filter(Boolean)
}
