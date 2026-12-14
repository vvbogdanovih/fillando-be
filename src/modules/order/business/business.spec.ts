import { GoogleAdsSyncService } from './google-ads-sync.service'
import { type INestApplication } from '@nestjs/common'
import { createRbacApp, send } from 'src/common/testing/rbac-harness'
import { Role } from 'src/common/types/enums'
import { businessStats, type SaleSource } from './business.compute'
import { BusinessAnalyticsController } from './business.controller'
import { BusinessAnalyticsService } from './business.service'

const sale: SaleSource = {
	_id: '1',
	order_number: 'FL-1',
	total_price: 999.95,
	createdAt: new Date('2026-10-25T22:30:00Z'),
	items: [{ price: 510, list_price: 560, quantity: 2 }],
	customer: { phone: '+380 (67) 123-45-67' },
	attribution: { consent: 'granted', gbraid: 'private-id' }
}

describe('Business analytics', () => {
	it('matches prior and same-day paid buyers and returns no contact or click identifiers', () => {
		const data = businessStats(
			[
				sale,
				{ ...sale, _id: '2', attribution: null },
				{ ...sale, _id: '3', customer: undefined }
			],
			[
				{ phone: '0671234567', count: 1, last: new Date('2026-10-19T12:00Z') },
				{ phone: '+380671234567', count: 2, last: new Date('2026-10-11T12:00Z') }
			],
			[]
		)
		expect(data.sales[0]).toMatchObject({
			purchase_number: 4,
			previous_day: '2026-10-19',
			day: '2026-10-26',
			google_click: true,
			revenue: 999.95,
			estimated_cost: 832
		})
		expect(data.sales[1]).toMatchObject({
			purchase_number: 5,
			previous_day: '2026-10-26',
			google_click: false
		})
		expect(data.sales[2].purchase_number).toBeNull()
		expect(data.customers).toBe(1)
		expect(data.returning_customers).toBe(1)
		expect(JSON.stringify(data)).not.toMatch(/067|private-id|phone|gbraid/)
	})
	it('uses the historical price fallback and keeps unknown costs distinct', () => {
		const { sales } = businessStats(
			[1599, 230, 232, 0].map(price => ({
				...sale,
				items: [{ price, quantity: 1 }],
				attribution: { consent: 'denied', gclid: 'x' }
			})),
			[],
			[]
		)
		expect(sales.map(s => s.estimated_cost)).toEqual([1199.2, 160, null, null])
		expect(sales.some(s => s.google_click)).toBe(false)
		expect(sales.map(s => s.purchase_number)).toEqual([1, 2, 3, 4])
	})
	it('queries paid and completed orders only on both sides of Kyiv midnight', async () => {
		const chain = {
			select: jest.fn().mockReturnThis(),
			sort: jest.fn().mockReturnThis(),
			lean: jest.fn().mockReturnThis(),
			exec: jest.fn().mockResolvedValue([])
		}
		const model = { find: jest.fn(() => chain), aggregate: jest.fn(() => chain) }
		const service = new BusinessAnalyticsService(model as never, model as never)
		await service.getStats({ date_from: '2026-10-25', date_to: '2026-10-25' })
		const filter = { payment_status: 'PAID', order_status: 'COMPLETED' }
		const start = new Date('2026-10-24T21:00:00Z')
		expect(model.find).toHaveBeenCalledWith({
			...filter,
			createdAt: { $gte: start, $lte: new Date('2026-10-25T21:59:59.999Z') }
		})
		expect(model.aggregate).toHaveBeenCalledWith(
			expect.arrayContaining([{ $match: { ...filter, createdAt: { $lt: start } } }])
		)
	})
})

describe('Google Ads sync', () => {
	const now = new Date('2026-12-14T22:30:00Z') // already 15 December in Kyiv
	const build = (reported: object[]) => {
		const daily = jest.fn().mockResolvedValue(reported)
		const bulkWrite = jest.fn()
		const service = new GoogleAdsSyncService(
			{ daily } as never,
			{ bulkWrite } as never,
			{} as never
		)
		return { service, daily, bulkWrite }
	}
	const zero = { spend: 0, clicks: 0, impressions: 0, conversion_value: 0 }
	const silent = (day: string) => ({
		updateOne: { filter: { _id: day }, update: { $setOnInsert: zero }, upsert: true }
	})
	it('replaces reported days and zero-fills silent ones without touching stored figures', async () => {
		const row = { spend: 10.5, clicks: 3, impressions: 40, conversion_value: 99 }
		const { service, daily, bulkWrite } = build([
			{ day: '2026-12-12', ...row },
			{ day: '2026-12-14', ...row }
		])
		await expect(service.sync(5, now)).resolves.toEqual({
			from: '2026-12-11',
			to: '2026-12-15',
			updated: 2,
			zeroed: 3
		})
		expect(daily).toHaveBeenCalledWith('2026-12-11', '2026-12-15')
		expect(bulkWrite).toHaveBeenCalledWith([
			{ updateOne: { filter: { _id: '2026-12-12' }, update: { $set: row }, upsert: true } },
			{ updateOne: { filter: { _id: '2026-12-14' }, update: { $set: row }, upsert: true } },
			silent('2026-12-11'),
			silent('2026-12-13'),
			silent('2026-12-15')
		])
	})
	it('records a window Google reports nothing for as days without spend', async () => {
		const { service, bulkWrite } = build([])
		await expect(service.sync(2, now)).resolves.toMatchObject({ updated: 0, zeroed: 2 })
		expect(bulkWrite).toHaveBeenCalledWith([silent('2026-12-14'), silent('2026-12-15')])
	})
})

describe('Admin-only routes', () => {
	let app: INestApplication
	beforeAll(async () => {
		app = await createRbacApp({
			controllers: [BusinessAnalyticsController],
			providers: [
				{
					provide: BusinessAnalyticsService,
					useValue: { getStats: () => ({}) }
				}
			]
		})
	})
	afterAll(async () => {
		await app.close()
	})
	it.each([['get', '/admin/analytics']] as const)('%s %s', async (method, url) => {
		await send(app, method, url, { body: {} }).expect(401)
		await send(app, method, url, { role: Role.USER, body: {} }).expect(403)
		await send(app, method, url, { role: Role.ADMIN, body: {} }).expect(200)
	})
})
