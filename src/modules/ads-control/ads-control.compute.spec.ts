import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { SetAdsModeDto } from './ads-control.dto'
import {
	DEFAULT_ADS_RULES,
	isDisableProposal,
	pickAutopilotTargets,
	roasPercent
} from './ads-control.compute'

const now = new Date('2026-12-15T10:00:00Z')
const weak = { clicks: 218, cost: 1714, conversions: 3, value: 5880 }

describe('ads control rules', () => {
	it('reports the return in whole percent and nothing without spend', () => {
		expect(roasPercent(weak)).toBe(343)
		expect(roasPercent({ cost: 0, value: 0 })).toBeNull()
	})

	it('proposes a SKU with enough clicks and a return under the threshold', () => {
		expect(isDisableProposal(weak, { mode: 'auto' }, DEFAULT_ADS_RULES, now)).toBe(true)
		expect(
			isDisableProposal(
				{ clicks: 81, cost: 300, conversions: 0, value: 0 },
				{ mode: 'auto' },
				DEFAULT_ADS_RULES,
				now
			)
		).toBe(true)
	})

	it('waits for enough clicks', () => {
		expect(
			isDisableProposal(
				{ clicks: 48, cost: 638, conversions: 0, value: 0 },
				{ mode: 'auto' },
				DEFAULT_ADS_RULES,
				now
			)
		).toBe(false)
	})

	it('leaves a SKU that pays for itself alone', () => {
		expect(
			isDisableProposal(
				{ clicks: 681, cost: 2838, conversions: 14, value: 25290 },
				{ mode: 'auto' },
				DEFAULT_ADS_RULES,
				now
			)
		).toBe(false)
	})

	it('never overrules a pinned SKU', () => {
		expect(isDisableProposal(weak, { mode: 'always' }, DEFAULT_ADS_RULES, now)).toBe(false)
		expect(isDisableProposal(weak, { mode: 'off' }, DEFAULT_ADS_RULES, now)).toBe(false)
	})

	it('stays quiet while snoozed and speaks again afterwards', () => {
		const until = new Date('2026-12-20T00:00:00Z')
		expect(
			isDisableProposal(weak, { mode: 'auto', snoozed_until: until }, DEFAULT_ADS_RULES, now)
		).toBe(false)
		expect(
			isDisableProposal(
				weak,
				{ mode: 'auto', snoozed_until: until },
				DEFAULT_ADS_RULES,
				new Date('2026-12-21T00:00:00Z')
			)
		).toBe(true)
	})
})

describe('ads autopilot', () => {
	const rows = [
		{ sku: 'a', cost: 300, proposal: true },
		{ sku: 'b', cost: 1714, proposal: true },
		{ sku: 'c', cost: 9000, proposal: false },
		{ sku: 'd', cost: 500, proposal: true }
	]
	const on = { ...DEFAULT_ADS_RULES, autopilot: true, max_off_per_day: 2 }

	it('does nothing while the owner keeps it off', () => {
		expect(pickAutopilotTargets(rows, DEFAULT_ADS_RULES, 0)).toEqual([])
	})

	it('takes the costliest proposals first, within the daily allowance', () => {
		expect(pickAutopilotTargets(rows, on, 0).map(r => r.sku)).toEqual(['b', 'd'])
		expect(pickAutopilotTargets(rows, on, 1).map(r => r.sku)).toEqual(['b'])
		expect(pickAutopilotTargets(rows, on, 2)).toEqual([])
	})

	it('does not propose a SKU it already holds off, and proposes it again afterwards', () => {
		const until = new Date('2027-01-14T00:00:00Z')
		expect(
			isDisableProposal(weak, { mode: 'auto', auto_off_until: until }, DEFAULT_ADS_RULES, now)
		).toBe(false)
		expect(
			isDisableProposal(
				weak,
				{ mode: 'auto', auto_off_until: until },
				DEFAULT_ADS_RULES,
				new Date('2027-01-15T00:00:00Z')
			)
		).toBe(true)
	})
})

describe('SetAdsModeDto', () => {
	// The RBAC harness runs without validation pipes, so the DTO is checked here.
	const errors = (mode: unknown) => validateSync(plainToInstance(SetAdsModeDto, { mode }))

	it('accepts the three modes and nothing else', () => {
		for (const mode of ['auto', 'always', 'off']) expect(errors(mode)).toHaveLength(0)
		expect(errors('paused')).not.toHaveLength(0)
		expect(errors(undefined)).not.toHaveLength(0)
	})
})
