import { GoogleAdsClient } from '../src/modules/order/business/google-ads.client'
import { resolveStatsPeriod } from '../src/modules/order/stats/stats.period'

async function check() {
	const { dateFrom, dateTo } = resolveStatsPeriod({
		date_from: process.argv[2],
		date_to: process.argv[3]
	})
	const days = await new GoogleAdsClient().daily(dateFrom, dateTo)
	console.log({
		dateFrom,
		dateTo,
		days: days.length,
		clicks: days.reduce((s, d) => s + (d.clicks ?? 0), 0),
		spend: days.reduce((s, d) => s + Math.round((d.spend ?? 0) * 100), 0) / 100,
		value: days.reduce((s, d) => s + Math.round((d.conversion_value ?? 0) * 100), 0) / 100
	})
}
check().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : 'Google Ads error')
	process.exitCode = 1
})
