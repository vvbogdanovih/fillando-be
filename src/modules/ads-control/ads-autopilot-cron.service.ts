import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { SchedulerRegistry } from '@nestjs/schedule'
import { CronJob } from 'cron'
import { ENV } from 'src/common/constants'
import { AdsControlService } from './ads-control.service'

const JOB_NAME = 'ads-autopilot'
/** Hourly at :35 — after the :20 Google Ads sync, before the feed rebuild at the top of the hour. */
const SCHEDULE = '35 * * * *'

/**
 * Runs the autopilot pass every hour. The pass itself does nothing unless the owner switched the
 * autopilot on, so the job is always registered — gated by `RUN_CRON` like every other schedule,
 * which keeps a second replica from switching off twice the daily allowance.
 */
@Injectable()
export class AdsAutopilotCronService implements OnApplicationBootstrap {
	private readonly logger = new Logger(AdsAutopilotCronService.name)
	private running = false

	constructor(
		private readonly ads: AdsControlService,
		private readonly schedulerRegistry: SchedulerRegistry
	) {}

	onApplicationBootstrap(): void {
		if (!ENV.RUN_CRON) {
			this.logger.log('RUN_CRON is off — ads autopilot not registered')
			return
		}
		const job = new CronJob(SCHEDULE, () => void this.run())
		this.schedulerRegistry.addCronJob(JOB_NAME, job)
		job.start()
		this.logger.log('Ads autopilot registered (hourly at :35)')
	}

	async run(): Promise<void> {
		if (this.running) return
		this.running = true
		try {
			await this.ads.runAutopilot()
		} catch (err) {
			this.logger.warn(`Ads autopilot failed: ${(err as Error).message}`)
		} finally {
			this.running = false
		}
	}
}
