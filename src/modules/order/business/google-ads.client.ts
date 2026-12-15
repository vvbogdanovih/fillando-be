import {
	BadGatewayException,
	BadRequestException,
	Injectable,
	ServiceUnavailableException
} from '@nestjs/common'
import { readFile } from 'node:fs/promises'
import { sign } from 'node:crypto'
import { z } from 'zod'
import { ENV } from 'src/common/constants'
import { storeDayKey } from '../report/report.period'
import { isCalendarDay } from '../stats/stats.period'
import type { AdsDayDto } from './business.dto'

const oauthUrl = 'https://oauth2.googleapis.com/token'
const credentials = z.object({
	type: z.literal('service_account'),
	client_email: z.string().email(),
	private_key: z.string().min(1)
})
const count = z
	.string()
	.regex(/^\d+$/)
	.transform(Number)
	.pipe(z.number().int().safe().nonnegative())
const metrics = z.object({
	costMicros: count,
	clicks: count,
	impressions: count,
	conversionsValue: z.number().finite()
})
const row = z.object({
	customer: z.object({
		currencyCode: z.literal('UAH'),
		timeZone: z.enum(['Europe/Kiev', 'Europe/Kyiv'])
	}),
	segments: z.object({ date: z.string().refine(isCalendarDay) }),
	metrics
})
const page = z.object({ results: z.array(row).default([]), nextPageToken: z.string().optional() })
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

async function google(url: string, options: RequestInit): Promise<unknown> {
	try {
		const response = await fetch(url, {
			...options,
			method: 'POST',
			redirect: 'error',
			signal: AbortSignal.timeout(25000)
		})
		const body: unknown = await response.json()
		if (!response.ok) {
			const detail = z
				.object({ error: z.object({ status: z.string().regex(/^[A-Z_]+$/) }) })
				.safeParse(body)
			const code = detail.success ? detail.data.error.status : response.status
			throw new BadGatewayException(
				'Google ' +
					(url === oauthUrl ? 'OAuth' : 'Ads') +
					' (' +
					code +
					'). Перевір ключ, доступ і квоту.'
			)
		}
		return body
	} catch (e) {
		if (e instanceof BadGatewayException) throw e
		throw new BadGatewayException('Не вдалося отримати відповідь від Google.')
	}
}

/**
 * Access token of the service account. The default scope reads Google Ads; the GA4 script
 * (`scripts/google-analytics-query.ts`) asks for `analytics.readonly` with the same key.
 */
export async function googleAccessToken(scope = 'https://www.googleapis.com/auth/adwords') {
	let assertion: string
	try {
		const raw = ENV.GOOGLE_SERVICE_ACCOUNT_BASE64
			? Buffer.from(ENV.GOOGLE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8')
			: await readFile(ENV.GOOGLE_SERVICE_ACCOUNT_FILE ?? '', 'utf8')
		const key = credentials.parse(JSON.parse(raw))
		const now = Math.floor(Date.now() / 1000)
		const header = encode({ alg: 'RS256', typ: 'JWT' })
		const claims = encode({
			iss: key.client_email,
			scope,
			aud: oauthUrl,
			iat: now,
			exp: now + 3600
		})
		const data = header + '.' + claims
		assertion =
			data +
			'.' +
			sign('RSA-SHA256', Buffer.from(data), key.private_key).toString('base64url')
	} catch {
		throw new ServiceUnavailableException('Перевір ключ сервісного акаунта Google.')
	}
	const result = await google(oauthUrl, {
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion
		})
	})
	const auth = z.object({ access_token: z.string().min(1) }).safeParse(result)
	if (!auth.success) throw new BadGatewayException('Google не підтвердив авторизацію.')
	return auth.data.access_token
}

@Injectable()
export class GoogleAdsClient {
	get configured() {
		return (
			/^\d{10}$/.test(ENV.GOOGLE_ADS_CUSTOMER_ID ?? '') &&
			Boolean(ENV.GOOGLE_SERVICE_ACCOUNT_FILE) !== Boolean(ENV.GOOGLE_SERVICE_ACCOUNT_BASE64)
		)
	}

	async daily(from: string, to: string): Promise<AdsDayDto[]> {
		if (!this.configured) throw new ServiceUnavailableException('Google Ads не налаштовано.')
		if (!isCalendarDay(from) || !isCalendarDay(to) || from > to || to > storeDayKey(new Date()))
			throw new BadRequestException('Перевір дати звіту Google Ads.')
		const query = `SELECT customer.currency_code, customer.time_zone, segments.date,
 metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions_value
 FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}' ORDER BY segments.date`
		const result = page.safeParse(await this.searchPage(await googleAccessToken(), query))
		// At most 366 rows, well below a Google Ads search page. Reject incomplete responses.
		if (!result.success || result.data.nextPageToken)
			throw new BadGatewayException(
				'Перевір формат звіту Google Ads, валюту UAH та київський час.'
			)
		return result.data.results.map(({ segments, metrics: m }) => {
			if (segments.date < from || segments.date > to)
				throw new BadGatewayException('Google Ads повернув дату поза періодом.')
			return {
				day: segments.date,
				spend: Math.round(m.costMicros / 10000) / 100,
				clicks: m.clicks,
				impressions: m.impressions,
				conversion_value: Math.round(m.conversionsValue * 100) / 100
			}
		})
	}

	/**
	 * Any read-only GAQL report, every page, rows as Google returns them (money in micros, in the
	 * account currency). For one-off analysis through `scripts/google-ads-query.ts`; the analytics
	 * themselves read only `daily`.
	 */
	async search(query: string): Promise<unknown[]> {
		if (!this.configured) throw new ServiceUnavailableException('Google Ads не налаштовано.')
		const bearer = await googleAccessToken()
		const rows: unknown[] = []
		let pageToken: string | undefined
		do {
			const body = z
				.object({
					results: z.array(z.unknown()).default([]),
					nextPageToken: z.string().optional()
				})
				.safeParse(await this.searchPage(bearer, query, pageToken))
			if (!body.success) throw new BadGatewayException('Неочікувана відповідь Google Ads.')
			rows.push(...body.data.results)
			pageToken = body.data.nextPageToken
		} while (pageToken)
		return rows
	}

	private searchPage(bearer: string, query: string, pageToken?: string) {
		return google(
			`https://googleads.googleapis.com/v26/customers/${ENV.GOOGLE_ADS_CUSTOMER_ID}/googleAds:search`,
			{
				headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
				body: JSON.stringify({ query, pageToken })
			}
		)
	}
}
