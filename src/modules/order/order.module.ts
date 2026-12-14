import { GoogleAdsClient } from './business/google-ads.client'
import { GoogleAdsSyncService } from './business/google-ads-sync.service'
import {
	GoogleAdsDay,
	GoogleAdsDaySchema
} from 'src/database/mongoose/schemas/google-ads-day.schema'
import { BusinessAnalyticsController } from './business/business.controller'
import { BusinessAnalyticsService } from './business/business.service'
import { LegacyCatalogWritePolicy } from '../catalog-safety/legacy-catalog-write.interceptor'
import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Order, OrderSchema } from 'src/database/mongoose/schemas/order.schema'
import {
	DiscountCoupon,
	DiscountCouponSchema
} from 'src/database/mongoose/schemas/discount-coupon.schema'
import { OrderRepository } from 'src/database/mongoose/repositories/order.repository'
import { DiscountCouponRepository } from 'src/database/mongoose/repositories/discount-coupon.repository'
import { NumbersModule } from 'src/modules/numbers/numbers.module'
import { ProductModule } from 'src/modules/product/product.module'
import { CategoryModule } from 'src/modules/category/category.module'
import { EmailModule } from 'src/modules/email/email.module'
import { OrderService } from './order.service'
import { OrderController } from './order.controller'
import { InvoicePdfProvider } from './invoice/invoice-pdf.provider'
import { ReportProvider } from './report/report.provider'
import { NovaPostTrackingClient } from './tracking/nova-post-tracking.client'
import { DeliveryTrackingService } from './tracking/delivery-tracking.service'
import { DeliveryTrackingCronService } from './tracking/delivery-tracking-cron.service'

@Module({
	imports: [
		MongooseModule.forFeature([
			{ name: Order.name, schema: OrderSchema },
			{ name: GoogleAdsDay.name, schema: GoogleAdsDaySchema },
			{ name: DiscountCoupon.name, schema: DiscountCouponSchema }
		]),
		NumbersModule,
		ProductModule,
		CategoryModule,
		EmailModule
	],
	controllers: [OrderController, BusinessAnalyticsController],
	providers: [
		GoogleAdsClient,
		GoogleAdsSyncService,
		BusinessAnalyticsService,
		LegacyCatalogWritePolicy,
		OrderService,
		OrderRepository,
		DiscountCouponRepository,
		InvoicePdfProvider,
		ReportProvider,
		NovaPostTrackingClient,
		DeliveryTrackingService,
		DeliveryTrackingCronService
	],
	exports: [OrderService]
})
export class OrderModule {}
