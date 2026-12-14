import { estimatePromPrice } from '../../prom/prom-pricing'
import { storeDayKey } from '../report/report.period'
import type { AdsDayDto, BusinessSaleDto, BusinessStatsDto } from './business.dto'

export interface SaleSource {
	_id: { toString(): string }
	order_number: string
	createdAt: Date
	total_price: number
	customer?: { phone?: string }
	items: { list_price?: number | null; price: number; quantity: number }[]
	attribution?: {
		consent: string
		gclid?: string | null
		gbraid?: string | null
		wbraid?: string | null
	} | null
}

export interface PriorBuyer {
	phone?: string
	count: number
	last: Date
}

// The supplier settles at an assumed 80% of the Prom retail price. The order total
// already includes all storefront discounts, while supplier cost uses pre-promotion lines.
function estimatedCost(items: SaleSource['items']) {
	if (!items?.length) return null
	let cents = 0
	for (const item of items) {
		const price = estimatePromPrice(item.list_price ?? item.price)
		if (price === null || !Number.isInteger(item.quantity) || item.quantity < 1) return null
		cents += Math.round(price * 80) * item.quantity
	}
	return cents / 100
}

function buyerKey(phone?: string) {
	const digits = phone?.replace(/\D/g, '')
	return digits && /^(?:38)?0[1-9]\d{8}$/.test(digits) ? digits.slice(-9) : null
}

/** Orders must arrive oldest first, with _id breaking ties. Never expose contact or click IDs. */
export function businessStats(
	orders: SaleSource[],
	prior: PriorBuyer[],
	ads: AdsDayDto[]
): BusinessStatsDto {
	const history = new Map<string, { count: number; day: string }>()
	const buyers = new Set<string>()
	const returning = new Set<string>()
	for (const row of prior) {
		const key = buyerKey(row.phone)
		if (!key) continue
		const prev = history.get(key)
		const day = storeDayKey(row.last)
		history.set(key, {
			count: (prev?.count ?? 0) + row.count,
			day: prev && prev.day > day ? prev.day : day
		})
	}
	const sales = orders.map((order): BusinessSaleDto => {
		const day = storeDayKey(order.createdAt)
		const key = buyerKey(order.customer?.phone)
		const previous = key ? history.get(key) : undefined
		const purchase = key ? (previous?.count ?? 0) + 1 : null
		if (key && purchase) {
			buyers.add(key)
			if (previous) returning.add(key)
			history.set(key, { count: purchase, day })
		}
		const a = order.attribution
		return {
			id: order._id.toString(),
			number: order.order_number,
			day,
			revenue: order.total_price,
			estimated_cost: estimatedCost(order.items),
			google_click:
				a?.consent === 'granted' &&
				[a.gclid, a.gbraid, a.wbraid].some(id => Boolean(id?.trim())),
			purchase_number: purchase,
			previous_day: previous?.day ?? null
		}
	})
	return { sales, ads, customers: buyers.size, returning_customers: returning.size }
}
