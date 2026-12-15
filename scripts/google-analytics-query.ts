import { ENV } from '../src/common/constants'
import { googleAccessToken } from '../src/modules/order/business/google-ads.client'

/**
 * Prints any read-only GA4 report as JSON, straight from the property (Analytics Data API).
 *   yarn -s ga:query '{"dateRanges":[{"startDate":"7daysAgo","endDate":"yesterday"}],
 *                      "dimensions":[{"name":"sessionDefaultChannelGroup"}],
 *                      "metrics":[{"name":"sessions"},{"name":"purchaseRevenue"}]}'
 *   yarn -s ga:query --realtime '{"dimensions":[{"name":"unifiedScreenName"}],"metrics":[{"name":"activeUsers"}]}'
 *   yarn -s ga:query --metadata        # every dimension and metric the property offers
 * The argument is the body of `runReport` (or `runRealtimeReport`). Rows come back flat: one
 * object per row, keyed by dimension and metric name, metrics as numbers. Needs
 * GOOGLE_ANALYTICS_PROPERTY_ID and the service account key in `.env`; the account must be a
 * Viewer of the property. The scope is `analytics.readonly` — nothing can be changed from here.
 */
type Header = { name: string }
type Row = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }
type Report = {
	dimensionHeaders?: Header[]
	metricHeaders?: Header[]
	rows?: Row[]
	rowCount?: number
	error?: { status?: string; message?: string }
	dimensions?: { apiName: string; uiName: string }[]
	metrics?: { apiName: string; uiName: string }[]
}

async function run() {
	const args = process.argv.slice(2)
	const flag = args[0]?.startsWith('--') ? args.shift() : undefined
	const property = ENV.GOOGLE_ANALYTICS_PROPERTY_ID
	if (!property)
		throw new Error('Додай GOOGLE_ANALYTICS_PROPERTY_ID (числовий ID ресурсу GA4) у .env')
	if (flag && flag !== '--realtime' && flag !== '--metadata')
		throw new Error('Невідомий прапорець: ' + flag)

	let body: string | undefined
	if (flag !== '--metadata') {
		const text = args.join(' ').trim()
		try {
			if (!text.startsWith('{')) throw new Error()
			body = JSON.stringify(JSON.parse(text))
		} catch {
			throw new Error('Передай тіло звіту в JSON: yarn -s ga:query \'{"metrics":[…],…}\'')
		}
	}
	const base = 'https://analyticsdata.googleapis.com/v1beta/properties/' + property
	const url =
		flag === '--metadata'
			? base + '/metadata'
			: base + (flag === '--realtime' ? ':runRealtimeReport' : ':runReport')
	const response = await fetch(url, {
		method: body ? 'POST' : 'GET',
		headers: {
			Authorization:
				'Bearer ' +
				(await googleAccessToken('https://www.googleapis.com/auth/analytics.readonly')),
			'Content-Type': 'application/json'
		},
		body,
		redirect: 'error',
		signal: AbortSignal.timeout(25000)
	})
	const report = (await response.json()) as Report
	if (!response.ok)
		throw new Error(
			'GA4 (' +
				(report.error?.status ?? response.status) +
				'): ' +
				(report.error?.message ?? '')
		)

	if (flag === '--metadata') {
		const list = (kind: string, items: Report['dimensions'] = []) =>
			items.map(i => ({ kind, name: i.apiName, title: i.uiName }))
		const all = [...list('dimension', report.dimensions), ...list('metric', report.metrics)]
		console.log(JSON.stringify(all, null, 2))
		console.error(all.length + ' fields')
		return
	}
	const dimensions = report.dimensionHeaders ?? []
	const metrics = report.metricHeaders ?? []
	const rows = (report.rows ?? []).map(row => {
		const flat: Record<string, string | number> = {}
		dimensions.forEach((h, i) => (flat[h.name] = row.dimensionValues?.[i]?.value ?? ''))
		metrics.forEach((h, i) => (flat[h.name] = Number(row.metricValues?.[i]?.value ?? 0)))
		return flat
	})
	console.log(JSON.stringify(rows, null, 2))
	console.error(rows.length + ' rows of ' + (report.rowCount ?? rows.length))
}
run().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : 'GA4 error')
	process.exitCode = 1
})
