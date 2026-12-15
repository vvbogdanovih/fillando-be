import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'

/** `auto` — the rules watch the SKU; `always` / `off` — the owner pinned it. */
export const ADS_MODES = ['auto', 'always', 'off'] as const
export type AdsMode = (typeof ADS_MODES)[number]

/**
 * The owner's advertising decision for one SKU, keyed by the lower-cased SKU — the `g:id` of the
 * Merchant feed and `segments.product_item_id` in Google Ads. Kept outside `product_variants` on
 * purpose: catalogue writes replace variant documents, and an advertising switch must survive
 * them. No document means `auto`.
 */
@Schema({ collection: 'ads_product_modes', timestamps: true })
export class AdsProductMode {
	@Prop({ type: String, required: true })
	_id: string

	@Prop({ type: String, enum: ADS_MODES, default: 'auto' })
	mode: AdsMode

	/** «Залишити на N днів»: the SKU is not proposed again before this instant. */
	@Prop({ type: Date, default: null })
	snoozed_until: Date | null

	/** When the mode was last set by the owner; null for a document that only carries a snooze. */
	@Prop({ type: Date, default: null })
	decided_at: Date | null
}

export const AdsProductModeSchema = SchemaFactory.createForClass(AdsProductMode)
AdsProductModeSchema.index({ mode: 1 })

/** One owner action on the advertising page, kept so it can be read back and undone. */
@Schema({ collection: 'ads_journal', timestamps: true })
export class AdsJournalEntry {
	@Prop({ required: true })
	sku: string

	/** The variant name at the time of the action — the journal must read without a join. */
	@Prop({ required: true })
	name: string

	@Prop({ type: String, enum: ['mode', 'snooze'], required: true })
	action: 'mode' | 'snooze'

	@Prop({ type: String, enum: ADS_MODES, default: null })
	from: AdsMode | null

	@Prop({ type: String, enum: ADS_MODES, default: null })
	to: AdsMode | null

	@Prop({ type: Date, default: null })
	reverted_at: Date | null

	createdAt?: Date
}

export const AdsJournalEntrySchema = SchemaFactory.createForClass(AdsJournalEntry)
AdsJournalEntrySchema.index({ createdAt: -1 })

/** The single `rules` document: when the page proposes to stop advertising a SKU. */
@Schema({ collection: 'ads_settings', timestamps: true })
export class AdsRules {
	@Prop({ type: String, required: true })
	_id: string

	@Prop({ required: true, min: 1 })
	min_clicks: number

	@Prop({ required: true, min: 0 })
	min_roas_percent: number

	@Prop({ required: true, min: 1 })
	snooze_days: number
}

export const AdsRulesSchema = SchemaFactory.createForClass(AdsRules)
