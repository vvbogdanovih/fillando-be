import { INestApplication } from '@nestjs/common'
import { createRbacApp, HttpMethod, send } from 'src/common/testing/rbac-harness'
import { Role } from 'src/common/types/enums'
import { AdsControlController } from './ads-control.controller'
import { AdsControlService } from './ads-control.service'

const service = {
	overview: jest.fn().mockResolvedValue({ rows: [] }),
	setMode: jest.fn().mockResolvedValue({ sku: 'fl-000335', mode: 'off' }),
	snooze: jest.fn().mockResolvedValue({ sku: 'fl-000335' }),
	updateRules: jest.fn().mockResolvedValue({}),
	revert: jest.fn().mockResolvedValue({})
}

// Four cells in every row: with three, Jest hands the test its `done` callback as the fourth.
type Row = [method: HttpMethod, path: string, handler: jest.Mock, body: object | undefined]

const ENDPOINTS: Row[] = [
	['get', '/admin/ads', service.overview, undefined],
	['patch', '/admin/ads/products/fl-000335', service.setMode, { mode: 'off' }],
	['post', '/admin/ads/products/fl-000335/snooze', service.snooze, undefined],
	[
		'put',
		'/admin/ads/rules',
		service.updateRules,
		{
			min_clicks: 80,
			min_roas_percent: 500,
			snooze_days: 30,
			autopilot: false,
			retry_days: 30,
			max_off_per_day: 3
		}
	],
	['post', '/admin/ads/journal/65f000000000000000000001/revert', service.revert, undefined]
]

describe('AdsControlController RBAC', () => {
	let app: INestApplication

	beforeAll(async () => {
		app = await createRbacApp({
			controllers: [AdsControlController],
			providers: [{ provide: AdsControlService, useValue: service }]
		})
	})

	afterAll(async () => {
		await app.close()
	})

	beforeEach(() => jest.clearAllMocks())

	it.each(ENDPOINTS)('%s %s → 401 without a token', async (method, path, handler, body) => {
		const res = await send(app, method, path, { body })
		expect(res.status).toBe(401)
		expect(handler).not.toHaveBeenCalled()
	})

	it.each(ENDPOINTS)('%s %s → 403 for USER', async (method, path, handler, body) => {
		const res = await send(app, method, path, { role: Role.USER, body })
		expect(res.status).toBe(403)
		expect(handler).not.toHaveBeenCalled()
	})

	it.each(ENDPOINTS)('%s %s → 2xx for ADMIN', async (method, path, handler, body) => {
		const res = await send(app, method, path, { role: Role.ADMIN, body })
		expect(res.status).toBeGreaterThanOrEqual(200)
		expect(res.status).toBeLessThan(300)
		expect(handler).toHaveBeenCalledTimes(1)
	})
})
