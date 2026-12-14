import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { SchedulerRegistry } from '@nestjs/schedule'
import { CronJob } from 'cron'
import { Model } from 'mongoose'
import { ENV } from 'src/common/constants'
import { GoogleAdsDay } from 'src/database/mongoose/schemas/google-ads-day.schema'
import { storeDayKey } from '../report/report.period'
import { addDays, enumerateDays, MAX_STATS_DAYS } from '../stats/stats.period'
import { GoogleAdsClient } from './google-ads.client'

const JOB_NAME = 'google-ads-daily-sync'
/** Every hour at :20, so today's spend stays close to what the Ads account shows. */
const SCHEDULE = '20 * * * *'
/**
 * Google keeps crediting conversions to the day of the click for the whole conversion window
 * (30 days by default), so a day's value is not final when the day ends. Each run re-reads it.
 */
export const REFRESH_DAYS = 30

/**
 * Copies shop-wide Google Ads totals into `google_ads_days`, the collection the admin analytics
 * read. Gated by `RUN_CRON` like the other schedules, so a second replica never runs two.
 */
@Injectable()
export class GoogleAdsSyncService implements OnApplicationBootstrap {
	private readonly logger = new Logger(GoogleAdsSyncService.name)
	private running = false

	constructor(
		private readonly client: GoogleAdsClient,
		@InjectModel(GoogleAdsDay.name) private readonly days: Model<GoogleAdsDay>,
		private readonly schedulerRegistry: SchedulerRegistry
	) {}

	onApplicationBootstrap(): void {
		if (!ENV.RUN_CRON) {
			this.logger.log('RUN_CRON is off — Google Ads sync not registered')
			return
		}
		if (!this.client.configured) {
			this.logger.log('Google Ads is not configured — sync not registered')
			return
		}

		const job = new CronJob(SCHEDULE, () => {
			void this.run(REFRESH_DAYS)
		})
		this.schedulerRegistry.addCronJob(JOB_NAME, job)
		job.start()
		this.logger.log('Google Ads sync registered (hourly at :20)')

		// One long read per start fills the history on the first deploy and any gap left by downtime.
		void this.run(MAX_STATS_DAYS)
	}

	private async run(windowDays: number): Promise<void> {
		if (this.running) {
			this.logger.log('Google Ads sync skipped — a run is already in progress')
			return
		}
		this.running = true
		try {
			const summary = await this.sync(windowDays)
			this.logger.log(`Google Ads sync done: ${JSON.stringify(summary)}`)
		} catch (err) {
			this.logger.error(`Google Ads sync failed: ${(err as Error).message}`)
		} finally {
			this.running = false
		}
	}

	/**
	 * Reads the last `windowDays` Kyiv days ending today and stores them. Google's figures replace
	 * what is stored for the days it reports. It returns no row for a day without activity, so the
	 * silent days of the window are recorded as zero — only where nothing is stored yet, so an
	 * assumed zero never replaces a reported figure, and a later report still overwrites the zero.
	 */
	async sync(windowDays: number, now: Date = new Date()) {
		const to = storeDayKey(now)
		const from = addDays(to, -(windowDays - 1))
		const reported = await this.client.daily(from, to)

		const known = new Set(reported.map(d => d.day))
		const silent = enumerateDays(from, to).filter(day => !known.has(day))
		const zero = { spend: 0, clicks: 0, impressions: 0, conversion_value: 0 }

		await this.days.bulkWrite([
			...reported.map(({ day, ...metrics }) => ({
				updateOne: { filter: { _id: day }, update: { $set: metrics }, upsert: true }
			})),
			...silent.map(day => ({
				updateOne: { filter: { _id: day }, update: { $setOnInsert: zero }, upsert: true }
			}))
		])
		return { from, to, updated: reported.length, zeroed: silent.length }
	}
}
