import type { AdsMode } from 'src/database/mongoose/schemas/ads-control.schema'

/** The trailing window the page judges a SKU on, in whole Kyiv days ending yesterday. */
export const ADS_WINDOW_DAYS = 28

export interface AdsRuleSet {
	min_clicks: number
	min_roas_percent: number
	snooze_days: number
	autopilot: boolean
	retry_days: number
	max_off_per_day: number
}

/**
 * Defaults (owner, 2026-12-15). 80 clicks: at the shop's ~4 % conversion a healthy SKU has under
 * a 5 % chance of no sale in that many. 500 %: the break-even return at a 20 % margin.
 */
export const DEFAULT_ADS_RULES: AdsRuleSet = {
	min_clicks: 80,
	min_roas_percent: 500,
	snooze_days: 30,
	autopilot: false,
	retry_days: 30,
	// A broken Google report must not empty the campaign in one night.
	max_off_per_day: 3
}

export interface AdsStat {
	clicks: number
	cost: number
	conversions: number
	value: number
}

export const EMPTY_STAT: AdsStat = { clicks: 0, cost: 0, conversions: 0, value: 0 }

/** Conversion value per hryvnia spent, in whole percent; null when nothing was spent. */
export function roasPercent(stat: Pick<AdsStat, 'cost' | 'value'>): number | null {
	return stat.cost > 0 ? Math.round((stat.value / stat.cost) * 100) : null
}

/**
 * Whether the page proposes to stop advertising a SKU. Only `auto` SKUs are judged — a pinned
 * one is the owner's decision — and only on enough clicks to tell bad luck from a bad product.
 */
export function isDisableProposal(
	stat: AdsStat,
	state: { mode: AdsMode; snoozed_until?: Date | null; auto_off_until?: Date | null },
	rules: AdsRuleSet,
	now: Date
): boolean {
	if (state.mode !== 'auto') return false
	if (state.snoozed_until && state.snoozed_until.getTime() > now.getTime()) return false
	// Already out of ads by the autopilot: nothing left to propose until it comes back.
	if (state.auto_off_until && state.auto_off_until.getTime() > now.getTime()) return false
	if (stat.clicks < rules.min_clicks) return false
	const roas = roasPercent(stat)
	return roas !== null && roas < rules.min_roas_percent
}

/**
 * What the autopilot switches off in one run: the proposals that waste the most money first,
 * within what is left of the day's allowance.
 */
export function pickAutopilotTargets<T extends { cost: number; proposal: boolean }>(
	rows: T[],
	rules: AdsRuleSet,
	alreadyToday: number
): T[] {
	if (!rules.autopilot) return []
	const left = Math.max(0, rules.max_off_per_day - alreadyToday)
	return rows
		.filter(row => row.proposal)
		.sort((a, b) => b.cost - a.cost)
		.slice(0, left)
}
