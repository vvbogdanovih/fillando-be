import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { OrderStatus, PaymentStatus } from 'src/common/types/enums'
import { GoogleAdsDay } from 'src/database/mongoose/schemas/google-ads-day.schema'
import { Order } from 'src/database/mongoose/schemas/order.schema'
import { GetOrderStatsQueryDto } from '../dto/get-order-stats-query.dto'
import { storeDayEnd, storeDayStart } from '../report/report.period'
import { resolveStatsPeriod } from '../stats/stats.period'
import { businessStats, type PriorBuyer, type SaleSource } from './business.compute'

@Injectable()
export class BusinessAnalyticsService {
	constructor(
		@InjectModel(Order.name) private readonly orders: Model<Order>,
		@InjectModel(GoogleAdsDay.name) private readonly ads: Model<GoogleAdsDay>
	) {}

	async getStats(query: GetOrderStatsQueryDto) {
		const { dateFrom, dateTo } = resolveStatsPeriod(query)
		const start = storeDayStart(dateFrom)
		const settled = { order_status: OrderStatus.COMPLETED, payment_status: PaymentStatus.PAID }
		const [orders, prior, days] = await Promise.all([
			this.orders
				.find({ ...settled, createdAt: { $gte: start, $lte: storeDayEnd(dateTo) } })
				.select(
					'order_number createdAt total_price customer.phone items.price items.list_price items.quantity attribution.consent attribution.gclid attribution.gbraid attribution.wbraid'
				)
				.sort({ createdAt: 1, _id: 1 })
				.lean<SaleSource[]>()
				.exec(),
			this.orders
				.aggregate<PriorBuyer>([
					{ $match: { ...settled, createdAt: { $lt: start } } },
					{
						$group: {
							_id: '$customer.phone',
							last: { $max: '$createdAt' },
							count: { $sum: 1 }
						}
					},
					{ $project: { _id: 0, phone: '$_id', last: 1, count: 1 } }
				])
				.exec(),
			this.ads
				.find({ _id: { $gte: dateFrom, $lte: dateTo } })
				.select('spend clicks impressions conversion_value')
				.sort({ _id: 1 })
				.lean()
				.exec()
		])
		return businessStats(
			orders,
			prior,
			days.map(({ _id, spend, clicks, impressions, conversion_value }) => ({
				day: _id,
				spend,
				clicks,
				impressions,
				conversion_value
			}))
		)
	}
}
