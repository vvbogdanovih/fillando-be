import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsIn, IsInt, Max, Min } from 'class-validator'
import { ADS_MODES } from 'src/database/mongoose/schemas/ads-control.schema'
import type { AdsMode } from 'src/database/mongoose/schemas/ads-control.schema'

export class SetAdsModeDto {
	@ApiProperty({
		enum: ADS_MODES,
		description: 'auto — за правилами; always / off — рішення власника'
	})
	@IsIn(ADS_MODES)
	mode: AdsMode
}

export class AdsRulesDto {
	@ApiProperty({ description: 'Мінімум кліків за 28 днів, щоб оцінювати товар' })
	@IsInt()
	@Min(1)
	@Max(100000)
	min_clicks: number

	@ApiProperty({ description: 'Окупність у відсотках, нижче якої товар пропонується вимкнути' })
	@IsInt()
	@Min(0)
	@Max(100000)
	min_roas_percent: number

	@ApiProperty({ description: 'На скільки днів «Залишити» прибирає товар із пропозицій' })
	@IsInt()
	@Min(1)
	@Max(365)
	snooze_days: number

	@ApiProperty({
		description: 'Автопілот: правила самі знімають товари в режимі «Авто» з реклами'
	})
	@IsBoolean()
	autopilot: boolean

	@ApiProperty({ description: 'На скільки днів автопілот знімає товар з реклами' })
	@IsInt()
	@Min(1)
	@Max(365)
	retry_days: number

	@ApiProperty({ description: 'Скільки товарів автопілот може вимкнути за добу' })
	@IsInt()
	@Min(1)
	@Max(50)
	max_off_per_day: number
}

export class AdsPeriodDto {
	@ApiProperty() from: string
	@ApiProperty() to: string
}

export class AdsTotalsDto {
	@ApiProperty() cost: number
	@ApiProperty() value: number
	@ApiProperty() clicks: number
	@ApiProperty() conversions: number
	@ApiProperty({ type: Number, nullable: true }) roas_percent: number | null
	@ApiProperty({ description: 'Активні SKU' }) total: number
	@ApiProperty({ description: 'Активні SKU в режимі «не рекламувати»' }) off: number
	@ApiProperty({ description: 'Активні SKU, тимчасово вимкнені автопілотом' }) auto_off: number
}

export class AdsProductRowDto {
	@ApiProperty() sku: string
	@ApiProperty() name: string
	@ApiProperty() slug: string
	@ApiProperty() clicks: number
	@ApiProperty() cost: number
	@ApiProperty() conversions: number
	@ApiProperty() value: number
	@ApiProperty({ type: Number, nullable: true }) roas_percent: number | null
	@ApiProperty({ enum: ADS_MODES }) mode: AdsMode
	@ApiProperty({ type: String, format: 'date-time', nullable: true }) decided_at: string | null
	@ApiProperty({ type: String, format: 'date-time', nullable: true }) snoozed_until: string | null
	@ApiProperty({
		type: String,
		format: 'date-time',
		nullable: true,
		description: 'Вимкнено автопілотом до'
	})
	auto_off_until: string | null
	@ApiProperty({ description: 'Правила радять зняти товар з реклами' }) proposal: boolean
}

export class AdsJournalEntryDto {
	@ApiProperty() id: string
	@ApiProperty() sku: string
	@ApiProperty() name: string
	@ApiProperty({ enum: ['mode', 'snooze', 'auto_off'] }) action: 'mode' | 'snooze' | 'auto_off'
	@ApiProperty({ enum: ['owner', 'auto'] }) actor: 'owner' | 'auto'
	@ApiProperty({ type: String, nullable: true }) reason: string | null
	@ApiProperty({ enum: ADS_MODES, nullable: true }) from: AdsMode | null
	@ApiProperty({ enum: ADS_MODES, nullable: true }) to: AdsMode | null
	@ApiProperty({ type: String, format: 'date-time' }) created_at: string
	@ApiProperty({ type: String, format: 'date-time', nullable: true }) reverted_at: string | null
}

export class AdsOverviewDto {
	@ApiProperty({ type: AdsPeriodDto }) period: AdsPeriodDto
	@ApiProperty({
		type: String,
		format: 'date-time',
		nullable: true,
		description: 'Коли прочитано Google Ads'
	})
	fetched_at: string | null
	@ApiProperty({ type: String, nullable: true, description: 'Чому немає статистики Google Ads' })
	stats_error: string | null
	@ApiProperty({ type: AdsRulesDto }) rules: AdsRulesDto
	@ApiProperty({ type: AdsTotalsDto }) totals: AdsTotalsDto
	@ApiProperty({ type: [AdsProductRowDto] }) rows: AdsProductRowDto[]
	@ApiProperty({ type: [AdsJournalEntryDto] }) journal: AdsJournalEntryDto[]
}
