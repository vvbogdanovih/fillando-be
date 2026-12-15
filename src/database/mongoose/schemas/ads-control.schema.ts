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

	/**
	 * The autopilot took the SKU out of paid ads until this instant. The mode stays `auto`: this
	 * is the rules acting, not the owner's decision, and it ends by itself.
	 */
	@Prop({ type: Date, default: null })
	auto_off_until: Date | null
}

export const AdsProductModeSchema = SchemaFactory.createForClass(AdsProductMode)
AdsProductModeSchema.index({ mode: 1 })
AdsProductModeSchema.index({ auto_off_until: 1 })

/** One action on the advertising page — the owner's or the autopilot's — kept so it can be undone. */
@Schema({ collection: 'ads_journal', timestamps: true })
export class AdsJournalEntry {
	@Prop({ required: true })
	sku: string

	/** The variant name at the time of the action — the journal must read without a join. */
	@Prop({ required: true })
	name: string

	@Prop({ type: String, enum: ['mode', 'snooze', 'auto_off'], required: true })
	action: 'mode' | 'snooze' | 'auto_off'

	@Prop({ type: String, enum: ['owner', 'auto'], default: 'owner' })
	actor: 'owner' | 'auto'

	/** For `auto_off`: the figures the autopilot acted on, as one printable line. */
	@Prop({ type: String, default: null })
	reason: string | null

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

	/** Off: the rules only propose. On: `AdsAutopilotCronService` acts on them for `auto` SKUs. */
	@Prop({ type: Boolean, default: false })
	autopilot: boolean

	/** How long an autopilot switch-off lasts before the SKU gets another chance. */
	@Prop({ type: Number, min: 1 })
	retry_days?: number

	/** The most SKUs the autopilot may switch off in one Kyiv day. */
	@Prop({ type: Number, min: 1 })
	max_off_per_day?: number
}

export const AdsRulesSchema = SchemaFactory.createForClass(AdsRules)
