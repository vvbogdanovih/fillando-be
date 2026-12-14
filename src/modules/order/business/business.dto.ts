import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

/** One Kyiv day of shop-wide Google Ads totals, written by `GoogleAdsSyncService`. */
export class AdsDayDto {
	@ApiProperty() day: string
	@ApiPropertyOptional() spend?: number
	@ApiPropertyOptional() clicks?: number
	@ApiPropertyOptional() impressions?: number
	@ApiPropertyOptional() conversion_value?: number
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
