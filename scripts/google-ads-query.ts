import { GoogleAdsClient } from '../src/modules/order/business/google-ads.client'

/**
 * Prints any read-only Google Ads report as JSON, straight from the account.
 *   yarn ads:query "SELECT campaign.name, metrics.cost_micros FROM campaign
 *                   WHERE segments.date DURING LAST_30_DAYS"
 * Money comes in micros (1 000 000 = 1 ₴). Needs GOOGLE_ADS_CUSTOMER_ID and the service account
 * key in `.env`. The endpoint only searches — nothing in the account can be changed from here.
 */
async function run() {
	const query = process.argv.slice(2).join(' ').trim()
	if (!/^select\s/i.test(query)) throw new Error('Передай GAQL-запит: yarn ads:query "SELECT …"')
	const rows = await new GoogleAdsClient().search(query)
	console.log(JSON.stringify(rows, null, 2))
	console.error(rows.length + ' rows')
}
run().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : 'Google Ads error')
	process.exitCode = 1
})
