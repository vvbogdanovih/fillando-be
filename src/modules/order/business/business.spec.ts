import { GoogleAdsClient } from './google-ads.client'
import { BadRequestException, type INestApplication, ValidationPipe } from '@nestjs/common'
import { createRbacApp, send } from 'src/common/testing/rbac-harness'
import { Role } from 'src/common/types/enums'
import { businessStats, type SaleSource } from './business.compute'
import { BusinessAnalyticsController } from './business.controller'
import { AdsImportDto } from './business.dto'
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
	it('validates the full batch before writing and only replaces supplied metrics', async () => {
		const bulkWrite = jest.fn()
		const service = new BusinessAnalyticsService({} as never, { bulkWrite } as never)
		const day = '2025-01-02'
		await expect(
			service.importAds([
				{ day, spend: 0 },
				{ day, spend: 1 }
			])
		).rejects.toThrow(BadRequestException)
		await expect(service.importAds([{ day: '2999-01-01', spend: 1 }])).rejects.toThrow(
			BadRequestException
		)
		await expect(service.importAds([{ day, clicks: 1 }])).rejects.toThrow(BadRequestException)
		expect(bulkWrite).not.toHaveBeenCalled()
		await service.importAds([{ day, spend: 0 }])
		expect(bulkWrite).toHaveBeenCalledWith([
			{ updateOne: { filter: { _id: day }, update: { $set: { spend: 0 } }, upsert: true } }
		])
	})
	const pipe = new ValidationPipe({ transform: true, whitelist: true })
	it.each([
		[],
		[{ day: '2026-02-29', spend: 20 }],
		[{ day: '2025-01-01', spend: -1 }],
		[{ day: '2025-01-01', spend: null }],
		[{ day: '2025-01-01', spend: 0.001 }],
		[null]
	])('rejects invalid ad days %j', async (...rows) => {
		await expect(
			pipe.transform({ days: rows }, { metatype: AdsImportDto, type: 'body' })
		).rejects.toThrow(BadRequestException)
	})
})

describe('Admin-only routes', () => {
	let app: INestApplication
	beforeAll(async () => {
		app = await createRbacApp({
			controllers: [BusinessAnalyticsController],
			providers: [
				{ provide: GoogleAdsClient, useValue: { daily: () => [] } },
				{
					provide: BusinessAnalyticsService,
					useValue: { getStats: () => ({}), importAds: () => ({}) }
				}
			]
		})
	})
	afterAll(async () => {
		await app.close()
	})
	it.each([
		['get', '/admin/analytics'],
		['post', '/admin/analytics/google-ads/preview'],
		['put', '/admin/analytics/google-ads']
	] as const)('%s %s', async (method, url) => {
		await send(app, method, url, { body: {} }).expect(401)
		await send(app, method, url, { role: Role.USER, body: {} }).expect(403)
		await send(app, method, url, { role: Role.ADMIN, body: {} }).expect(200)
	})
})
