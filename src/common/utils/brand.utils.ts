/**
 * «OEM» is how the shop marks a product with no brand of its own (owner, 2026-12-14): the admin
 * requires a brand on every product, so «OEM» (often typed in Cyrillic, «ОЕМ» or «ЕОМ») stands in.
 * It is not a brand. Google asks for an unbranded product to send no `brand` at all (never "N/A",
 * "Generic" or "No brand"), with `identifier_exists` = false, and search engines read a
 * schema.org Brand the same way. Every place that tells Google or a search engine the brand asks
 * this first.
 */
const LATIN_LOOKALIKES: Record<string, string> = { О: 'O', Е: 'E', М: 'M' }
const PLACEHOLDERS = new Set(['OEM', 'EOM'])

export const isUnbrandedPlaceholder = (brand: string | null | undefined): boolean => {
	if (!brand) return false
	const latin = brand
		.normalize('NFC')
		.trim()
		.toUpperCase()
		.replace(/[ОЕМ]/g, ch => LATIN_LOOKALIKES[ch])
	return PLACEHOLDERS.has(latin)
}

/** The brand a search engine may be told: `null` for none and for the «OEM» placeholder. */
export const publicBrand = (brand: string | null | undefined): string | null =>
	brand && !isUnbrandedPlaceholder(brand) ? brand : null
