import { CatalogSitemapModule } from './modules/catalog-safety/catalog-sitemap'
import { APP_INTERCEPTOR } from '@nestjs/core'
import {
	LegacyCatalogWriteInterceptor,
	LegacyCatalogWritePolicy
} from './modules/catalog-safety/legacy-catalog-write.interceptor'
import { PartnerApiModule, PartnerTokenAdminModule } from './modules/partner-api/partner-api.module'
import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { ScheduleModule } from '@nestjs/schedule'
import { ThrottlerModule } from '@nestjs/throttler'
import { isInternalRequest } from './common/guards/internal-request.util'
import { throttlerTracker } from './common/guards/throttler-tracker.util'
import { LoggerModule } from 'nestjs-pino'
import type { IncomingMessage } from 'node:http'
import { stdSerializers } from 'pino-http'

import { AuthModule } from './modules/auth/auth.module'
import { VendorModule } from './modules/vendor/vendor.module'
import { CategoryModule } from './modules/category/category.module'
import { ProductModule } from './modules/product/product.module'
import { ColorModule } from './modules/color/color.module'
import { LandingModule } from './modules/landing/landing.module'
import { StorefrontModule } from './modules/storefront/storefront.module'
import { CatalogRoutesModule } from './modules/catalog-routes/catalog-routes.module'
import { UploadModule } from './modules/upload/upload.module'
import { NumbersModule } from './modules/numbers/numbers.module'
import { CartModule } from './modules/cart/cart.module'
import { EmailModule } from './modules/email/email.module'
import { PaymentDetailsModule } from './modules/payment-details/payment-details.module'
import { PaymentProvidersModule } from './modules/payment-providers/payment-providers.module'
import { LiqpayModule } from './modules/liqpay/liqpay.module'
import { NovaPostModule } from './modules/nova-post/nova-post.module'
import { PromModule } from './modules/prom/prom.module'
import { FeedModule } from './modules/feed/feed.module'
import { AdsControlModule } from './modules/ads-control/ads-control.module'
import { OrderModule } from './modules/order/order.module'
import { DiscountCouponModule } from './modules/discount-coupon/discount-coupon.module'
import { UsersModule } from './modules/users/users.module'
import { WholesaleInquiryModule } from './modules/wholesale-inquiry/wholesale-inquiry.module'
import { ENV } from './common/constants'
import { StorefrontPurgeModule } from './common/services/storefront-purge-outbox'

@Module({
	imports: [
		CatalogSitemapModule,
		PartnerApiModule,
		PartnerTokenAdminModule,
		LoggerModule.forRoot({
			pinoHttp: {
				level: ENV.LOG_LEVEL,
				transport:
					ENV.NODE_ENV !== 'production'
						? { target: 'pino-pretty', options: { colorize: true } }
						: undefined,
				autoLogging: true,
				// The order payment-status lookup carries its access token in the query string
				// and is polled by the success page — keep it (and auth material) out of logs.
				redact: {
					paths: ['req.query.token', 'req.headers.cookie', 'req.headers.authorization'],
					censor: '[redacted]'
				},
				serializers: {
					req: (req: IncomingMessage) => {
						const serialized = stdSerializers.req(req)
						serialized.url = serialized.url.replace(/([?&]token=)[^&]*/, '$1[redacted]')
						return serialized
					}
				}
			}
		}),
		// Rate limiting is opt-in per endpoint (@UseGuards(ThrottlerGuard) + @Throttle) — there is
		// deliberately no APP_GUARD: a global per-IP limit would throttle our own SSR traffic and
		// the public catalogue. `default` is the ceiling for any guarded handler without @Throttle.
		ThrottlerModule.forRoot({
			throttlers: [{ name: 'default', ttl: 60_000, limit: 20 }],
			skipIf: isInternalRequest,
			getTracker: throttlerTracker
		}),
		MongooseModule.forRoot(ENV.DATABASE_URL),
		ScheduleModule.forRoot(),
		StorefrontPurgeModule,
		AuthModule,
		VendorModule,
		CategoryModule,
		ProductModule,
		ColorModule,
		LandingModule,
		StorefrontModule,
		CatalogRoutesModule,
		UploadModule,
		NumbersModule,
		CartModule,
		EmailModule,
		PaymentDetailsModule,
		PaymentProvidersModule,
		LiqpayModule,
		NovaPostModule,
		PromModule,
		FeedModule,
		AdsControlModule,
		OrderModule,
		DiscountCouponModule,
		UsersModule,
		WholesaleInquiryModule
	],
	controllers: [],
	providers: [
		LegacyCatalogWritePolicy,
		{ provide: APP_INTERCEPTOR, useClass: LegacyCatalogWriteInterceptor }
	],
	exports: []
})
export class AppModule {}
