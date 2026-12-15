import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import {
	AdsJournalEntry,
	AdsJournalEntrySchema,
	AdsProductMode,
	AdsProductModeSchema,
	AdsRules,
	AdsRulesSchema
} from 'src/database/mongoose/schemas/ads-control.schema'
import {
	ProductVariant,
	ProductVariantSchema
} from 'src/database/mongoose/schemas/product-variant.schema'
import { GoogleAdsClient } from '../order/business/google-ads.client'
import { AdsControlController } from './ads-control.controller'
import { AdsAutopilotCronService } from './ads-autopilot-cron.service'
import { AdsControlService } from './ads-control.service'

/**
 * Which SKUs are advertised (owner, 2026-12-15). `GoogleAdsClient` is stateless, so it is
 * provided here again rather than exported from `OrderModule` — the feed imports this module and
 * must not pull the order graph in with it.
 */
@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: AdsProductMode.name, schema: AdsProductModeSchema },
			{ name: AdsJournalEntry.name, schema: AdsJournalEntrySchema },
			{ name: AdsRules.name, schema: AdsRulesSchema },
			{ name: ProductVariant.name, schema: ProductVariantSchema }
		])
	],
	controllers: [AdsControlController],
	providers: [GoogleAdsClient, AdsControlService, AdsAutopilotCronService],
	exports: [AdsControlService]
})
export class AdsControlModule {}
