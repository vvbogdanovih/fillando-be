import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
	ArrayMaxSize,
	ArrayMinSize,
	IsArray,
	IsDateString,
	IsInt,
	IsNumber,
	IsObject,
	Matches,
	Max,
	Min,
	ValidateIf,
	ValidateNested
} from 'class-validator'
import { DAY_PATTERN, MAX_STATS_DAYS } from '../stats/stats.period'

export class AdsDayDto {
	@ApiProperty()
	@Matches(DAY_PATTERN)
	@IsDateString({ strict: true })
	day: string

	@ApiPropertyOptional()
	@ValidateIf((_, v) => v !== undefined)
	@IsNumber({ maxDecimalPlaces: 2 })
	@Min(0)
	@Max(1e9)
	spend?: number

	@ApiPropertyOptional()
	@ValidateIf((_, v) => v !== undefined)
	@IsInt()
	@Min(0)
	@Max(1e9)
	clicks?: number

	@ApiPropertyOptional()
	@ValidateIf((_, v) => v !== undefined)
	@IsInt()
	@Min(0)
	@Max(1e9)
	impressions?: number

	@ApiPropertyOptional()
	@ValidateIf((_, v) => v !== undefined)
	@IsNumber({ maxDecimalPlaces: 2 })
	@Min(0)
	@Max(1e9)
	conversion_value?: number
}

export class AdsImportDto {
	@ApiProperty({ type: [AdsDayDto], maxItems: MAX_STATS_DAYS })
	@IsArray()
	@ArrayMinSize(1)
	@ArrayMaxSize(MAX_STATS_DAYS)
	@IsObject({ each: true })
	@ValidateNested({ each: true })
	@Type(() => AdsDayDto)
	days: AdsDayDto[]
}

export class BusinessSaleDto {
	@ApiProperty() id: string
	@ApiProperty() number: string
	@ApiProperty() day: string
	@ApiProperty() revenue: number
	@ApiProperty({ type: Number, nullable: true }) estimated_cost: number | null
	@ApiProperty() google_click: boolean
	@ApiProperty({ type: Number, nullable: true }) purchase_number: number | null
	@ApiProperty({ type: String, nullable: true }) previous_day: string | null
}

export class BusinessStatsDto {
	@ApiProperty({ type: [BusinessSaleDto] }) sales: BusinessSaleDto[]
	@ApiProperty({ type: [AdsDayDto] }) ads: AdsDayDto[]
	@ApiProperty() customers: number
	@ApiProperty() returning_customers: number
}
