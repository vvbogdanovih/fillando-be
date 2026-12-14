import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'

/** One shop-wide Google Ads total per Kyiv day. Zero spend and absent data are distinct. */
@Schema({ collection: 'google_ads_days', timestamps: true })
export class GoogleAdsDay {
	@Prop({ type: String, required: true })
	_id: string

	@Prop({ min: 0 })
	spend?: number

	@Prop({ min: 0 })
	clicks?: number

	@Prop({ min: 0 })
	impressions?: number

	@Prop({ min: 0 })
	conversion_value?: number
}

export const GoogleAdsDaySchema = SchemaFactory.createForClass(GoogleAdsDay)
