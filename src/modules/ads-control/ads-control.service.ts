import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { isValidObjectId, Model } from 'mongoose'
import { z } from 'zod'
import {
	FeedRefreshSignal,
	feedRefresh as feedRefreshSignal
} from 'src/common/services/feed-refresh.signal'
import { ProductStatus } from 'src/common/types/enums'
import {
	AdsJournalEntry,
	AdsMode,
	AdsProductMode,
	AdsRules
} from 'src/database/mongoose/schemas/ads-control.schema'
import { ProductVariant } from 'src/database/mongoose/schemas/product-variant.schema'
import { GoogleAdsClient } from '../order/business/google-ads.client'
import { storeDayKey, storeDayStart } from '../order/report/report.period'
import { addDays } from '../order/stats/stats.period'
import {
	ADS_WINDOW_DAYS,
	AdsRuleSet,
	AdsStat,
	DEFAULT_ADS_RULES,
	EMPTY_STAT,
	isDisableProposal,
	pickAutopilotTargets,
	roasPercent
} from './ads-control.compute'
import { AdsJournalEntryDto, AdsOverviewDto, AdsRulesDto } from './ads-control.dto'

const RULES_ID = 'rules'
const JOURNAL_LIMIT = 50
/** Google Ads figures move slowly; one read serves the page for half an hour. */
const STATS_TTL_MS = 30 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const count = z.union([z.string(), z.number()]).transform(Number).pipe(z.number().finite())
const statRow = z.object({
	segments: z.object({ productItemId: z.string().min(1) }),
	metrics: z.object({
		clicks: count.default(0),
		costMicros: count.default(0),
		conversions: z.number().finite().default(0),
		conversionsValue: z.number().finite().default(0)
	})
})

const money = (value: number) => Math.round(value * 100) / 100
/** The key both Google Ads and this module use: Google lower-cases the feed's `g:id`. */
const keyOf = (sku: string) => sku.trim().toLowerCase()

type Stats = { from: string; to: string; at: Date; bySku: Map<string, AdsStat> }

/**
 * The owner's control over which SKUs are advertised (Google Shopping). Reads per-SKU results
 * from Google Ads, keeps the owner's mode per SKU, proposes what to switch off by the rules and
 * records every action. It only advises: nothing is switched off without the owner's click.
 * An `off` SKU leaves paid ads through the Merchant feed (`g:excluded_destination`), not
 * through the Ads account — that access stays read-only.
 */
@Injectable()
export class AdsControlService {
	private readonly logger = new Logger(AdsControlService.name)
	private stats: Stats | null = null

	constructor(
		private readonly client: GoogleAdsClient,
		@InjectModel(AdsProductMode.name) private readonly modes: Model<AdsProductMode>,
		@InjectModel(AdsJournalEntry.name) private readonly journal: Model<AdsJournalEntry>,
		@InjectModel(AdsRules.name) private readonly rulesModel: Model<AdsRules>,
		@InjectModel(ProductVariant.name) private readonly variants: Model<ProductVariant>,
		@Optional() private readonly feedRefresh: FeedRefreshSignal = feedRefreshSignal
	) {}

	/** Lower-cased SKUs the owner took out of paid ads — read by the feed on every generation. */
	async offSkus(now = new Date()): Promise<Set<string>> {
		const docs = await this.modes
			.find(
				{ $or: [{ mode: 'off' }, { mode: 'auto', auto_off_until: { $gt: now } }] },
				{ _id: 1 }
			)
			.lean()
		return new Set(docs.map(doc => doc._id))
	}

	async overview(now = new Date(), fresh = false): Promise<AdsOverviewDto> {
		const to = addDays(storeDayKey(now), -1)
		const from = addDays(to, -(ADS_WINDOW_DAYS - 1))

		let stats: Stats | null = null
		let statsError: string | null = null
		try {
			stats = await this.readStats(from, to, now, fresh)
		} catch (err) {
			statsError = err instanceof Error ? err.message : 'Не вдалося прочитати Google Ads.'
			this.logger.warn(`Google Ads product stats failed: ${statsError}`)
		}

		const [rules, modes, variants, journal] = await Promise.all([
			this.rules(),
			this.modes.find().lean(),
			this.variants
				.find({ status: ProductStatus.ACTIVE }, { sku: 1, name: 1, slug: 1 })
				.lean(),
			this.journal.find().sort({ createdAt: -1 }).limit(JOURNAL_LIMIT).lean()
		])
		const modeOf = new Map(modes.map(doc => [doc._id, doc]))

		const rows = variants.map(variant => {
			const key = keyOf(variant.sku)
			const stat = stats?.bySku.get(key) ?? EMPTY_STAT
			const state = modeOf.get(key)
			const mode: AdsMode = state?.mode ?? 'auto'
			const snoozed = state?.snoozed_until ?? null
			const autoOff = mode === 'auto' ? (state?.auto_off_until ?? null) : null
			return {
				sku: variant.sku,
				name: variant.name,
				slug: variant.slug,
				clicks: stat.clicks,
				cost: stat.cost,
				conversions: stat.conversions,
				value: stat.value,
				roas_percent: roasPercent(stat),
				mode,
				decided_at: state?.decided_at?.toISOString() ?? null,
				snoozed_until: snoozed && snoozed > now ? snoozed.toISOString() : null,
				auto_off_until: autoOff && autoOff > now ? autoOff.toISOString() : null,
				proposal: isDisableProposal(
					stat,
					{ mode, snoozed_until: snoozed, auto_off_until: autoOff },
					rules,
					now
				)
			}
		})
		rows.sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name, 'uk'))

		// Account-wide, archived SKUs included: the money was spent whatever the SKU is now.
		const all = [...(stats?.bySku.values() ?? [])]
		const sum = (pick: (stat: AdsStat) => number) => all.reduce((acc, s) => acc + pick(s), 0)
		const cost = money(sum(s => s.cost))
		const value = money(sum(s => s.value))

		return {
			period: { from, to },
			fetched_at: stats?.at.toISOString() ?? null,
			stats_error: statsError,
			rules,
			totals: {
				cost,
				value,
				clicks: sum(s => s.clicks),
				conversions: money(sum(s => s.conversions)),
				roas_percent: roasPercent({ cost, value }),
				total: rows.length,
				off: rows.filter(row => row.mode === 'off').length,
				auto_off: rows.filter(row => row.auto_off_until !== null).length
			},
			rows,
			journal: journal.map(entry => this.toJournalDto(entry))
		}
	}

	async setMode(sku: string, mode: AdsMode) {
		const variant = await this.findVariant(sku)
		const key = keyOf(variant.sku)
		const current = await this.modes.findById(key).lean()
		const from: AdsMode = current?.mode ?? 'auto'
		const autoOff = !!current?.auto_off_until && current.auto_off_until > new Date()
		// Choosing a mode for a SKU the autopilot holds off is a real decision: the hold ends.
		if (from === mode && !autoOff) return { sku: variant.sku, mode }

		// A decision answers the proposal, so the snooze has nothing left to hold back.
		await this.modes.updateOne(
			{ _id: key },
			{ $set: { mode, decided_at: new Date(), snoozed_until: null, auto_off_until: null } },
			{ upsert: true }
		)
		await this.journal.create({
			sku: variant.sku,
			name: variant.name,
			action: 'mode',
			from,
			to: mode
		})
		if (from === 'off' || mode === 'off' || autoOff) this.feedRefresh.request('ads mode')
		return { sku: variant.sku, mode }
	}

	/** «Залишити»: keep advertising and stop proposing the SKU for `snooze_days`. */
	async snooze(sku: string, now = new Date()) {
		const variant = await this.findVariant(sku)
		const rules = await this.rules()
		const until = new Date(now.getTime() + rules.snooze_days * DAY_MS)
		await this.modes.updateOne(
			{ _id: keyOf(variant.sku) },
			{ $set: { snoozed_until: until }, $setOnInsert: { mode: 'auto', decided_at: null } },
			{ upsert: true }
		)
		await this.journal.create({
			sku: variant.sku,
			name: variant.name,
			action: 'snooze',
			from: null,
			to: null
		})
		return { sku: variant.sku, snoozed_until: until.toISOString() }
	}

	async updateRules(dto: AdsRulesDto): Promise<AdsRuleSet> {
		const rules: AdsRuleSet = {
			min_clicks: dto.min_clicks,
			min_roas_percent: dto.min_roas_percent,
			snooze_days: dto.snooze_days,
			autopilot: dto.autopilot,
			retry_days: dto.retry_days,
			max_off_per_day: dto.max_off_per_day
		}
		await this.rulesModel.updateOne({ _id: RULES_ID }, { $set: rules }, { upsert: true })
		return rules
	}

	/**
	 * Undo one journal entry. A mode change is undone only while the SKU still stands where that
	 * entry left it — otherwise a later decision would be silently overwritten.
	 */
	async revert(id: string) {
		const entry = isValidObjectId(id) ? await this.journal.findById(id) : null
		if (!entry) throw new NotFoundException('Запис журналу не знайдено')
		if (entry.reverted_at) throw new ConflictException('Цю зміну вже відкочено')

		const key = keyOf(entry.sku)
		if (entry.action === 'snooze') {
			await this.modes.updateOne({ _id: key }, { $set: { snoozed_until: null } })
		} else if (entry.action === 'auto_off') {
			// Back into ads, and snoozed: without that the next autopilot run would switch the
			// same SKU off again on the same figures.
			const rules = await this.rules()
			await this.modes.updateOne(
				{ _id: key },
				{
					$set: {
						auto_off_until: null,
						snoozed_until: new Date(Date.now() + rules.snooze_days * DAY_MS)
					}
				}
			)
			this.feedRefresh.request('ads mode')
		} else {
			const current = await this.modes.findById(key).lean()
			if ((current?.mode ?? 'auto') !== entry.to)
				throw new ConflictException('Режим цього товару вже змінено пізніше')
			await this.modes.updateOne(
				{ _id: key },
				{ $set: { mode: entry.from ?? 'auto', decided_at: new Date() } },
				{ upsert: true }
			)
			if (entry.from === 'off' || entry.to === 'off') this.feedRefresh.request('ads mode')
		}
		entry.reverted_at = new Date()
		await entry.save()
		return this.toJournalDto(entry.toObject())
	}

	private async rules(): Promise<AdsRuleSet> {
		const doc = await this.rulesModel.findById(RULES_ID).lean()
		return {
			min_clicks: doc?.min_clicks ?? DEFAULT_ADS_RULES.min_clicks,
			min_roas_percent: doc?.min_roas_percent ?? DEFAULT_ADS_RULES.min_roas_percent,
			snooze_days: doc?.snooze_days ?? DEFAULT_ADS_RULES.snooze_days,
			autopilot: doc?.autopilot ?? DEFAULT_ADS_RULES.autopilot,
			retry_days: doc?.retry_days ?? DEFAULT_ADS_RULES.retry_days,
			max_off_per_day: doc?.max_off_per_day ?? DEFAULT_ADS_RULES.max_off_per_day
		}
	}

	/**
	 * One autopilot pass (hourly, `AdsAutopilotCronService`). Acts only when the owner switched
	 * the autopilot on and Google answered with fresh figures; takes the costliest proposals out
	 * of paid ads for `retry_days`, never more than `max_off_per_day` in one Kyiv day.
	 */
	async runAutopilot(now = new Date()): Promise<string[]> {
		if (!(await this.rules()).autopilot) return []
		const overview = await this.overview(now, true)
		if (overview.stats_error || !overview.fetched_at) return []

		const today = await this.journal.countDocuments({
			action: 'auto_off',
			createdAt: { $gte: storeDayStart(storeDayKey(now)) }
		})
		const targets = pickAutopilotTargets(overview.rows, overview.rules, today)
		const until = new Date(now.getTime() + overview.rules.retry_days * DAY_MS)
		for (const row of targets) {
			await this.modes.updateOne(
				{ _id: keyOf(row.sku) },
				{
					$set: { auto_off_until: until },
					$setOnInsert: { mode: 'auto', decided_at: null }
				},
				{ upsert: true }
			)
			await this.journal.create({
				sku: row.sku,
				name: row.name,
				action: 'auto_off',
				actor: 'auto',
				from: null,
				to: null,
				reason: `${row.clicks} кліків, витрачено ${Math.round(row.cost)} ₴, окупність ${row.roas_percent ?? 0} %`
			})
		}
		if (targets.length > 0) {
			this.feedRefresh.request('ads autopilot')
			this.logger.log(`Ads autopilot switched off: ${targets.map(row => row.sku).join(', ')}`)
		}
		return targets.map(row => row.sku)
	}

	private async findVariant(sku: string) {
		const variant = await this.variants.findOne({ sku }, { sku: 1, name: 1 }).lean()
		if (!variant) throw new NotFoundException('Товар з таким артикулом не знайдено')
		return variant
	}

	private async readStats(
		from: string,
		to: string,
		now: Date,
		fresh = false
	): Promise<Stats | null> {
		if (!this.client.configured) return null
		const cached = this.stats
		if (
			!fresh &&
			cached &&
			cached.from === from &&
			cached.to === to &&
			now.getTime() - cached.at.getTime() < STATS_TTL_MS
		)
			return cached

		const rows = z.array(statRow).parse(
			await this.client.search(
				`SELECT segments.product_item_id, metrics.clicks, metrics.cost_micros,
 metrics.conversions, metrics.conversions_value FROM shopping_performance_view
 WHERE segments.date BETWEEN '${from}' AND '${to}'`
			)
		)
		const bySku = new Map<string, AdsStat>()
		for (const { segments, metrics } of rows) {
			const key = keyOf(segments.productItemId)
			const stat = bySku.get(key) ?? { ...EMPTY_STAT }
			stat.clicks += metrics.clicks
			stat.cost = money(stat.cost + metrics.costMicros / 1_000_000)
			stat.conversions = money(stat.conversions + metrics.conversions)
			stat.value = money(stat.value + metrics.conversionsValue)
			bySku.set(key, stat)
		}
		this.stats = { from, to, at: now, bySku }
		return this.stats
	}

	private toJournalDto(
		entry: AdsJournalEntry & { _id: { toString(): string } }
	): AdsJournalEntryDto {
		return {
			id: entry._id.toString(),
			sku: entry.sku,
			name: entry.name,
			action: entry.action,
			actor: entry.actor ?? 'owner',
			reason: entry.reason ?? null,
			from: entry.from ?? null,
			to: entry.to ?? null,
			created_at: (entry.createdAt ?? new Date(0)).toISOString(),
			reverted_at: entry.reverted_at?.toISOString() ?? null
		}
	}
}
