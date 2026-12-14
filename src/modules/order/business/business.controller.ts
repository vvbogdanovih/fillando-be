import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	Post,
	Put,
	Query,
	UseGuards
} from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ENDPOINTS } from 'src/common/constants'
import { Roles } from 'src/common/decorators/roles.decorator'
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard'
import { RolesGuard } from 'src/common/guards/roles.guard'
import { Role } from 'src/common/types/enums'
import { GetOrderStatsQueryDto } from '../dto/get-order-stats-query.dto'
import { GoogleAdsClient } from './google-ads.client'
import { resolveStatsPeriod } from '../stats/stats.period'
import { AdsDayDto, AdsImportDto, BusinessStatsDto } from './business.dto'
import { BusinessAnalyticsService } from './business.service'

@Controller(ENDPOINTS.ANALYTICS.BASE)
@ApiTags('Admin analytics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class BusinessAnalyticsController {
	constructor(
		private readonly analytics: BusinessAnalyticsService,
		private readonly ads: GoogleAdsClient
	) {}

	@Get()
	@Header('Cache-Control', 'private, no-store')
	@ApiOperation({
		summary: 'Оплачені й виконані замовлення за датою оформлення та денні показники Google Ads'
	})
	@ApiOkResponse({ type: BusinessStatsDto })
	getStats(@Query() query: GetOrderStatsQueryDto) {
		return this.analytics.getStats(query)
	}

	@Post(ENDPOINTS.ANALYTICS.ADS + '/preview')
	@HttpCode(200)
	@Header('Cache-Control', 'private, no-store')
	@ApiOperation({ summary: 'Отримати денні показники Google Ads без запису у базу' })
	@ApiOkResponse({ type: [AdsDayDto] })
	previewAds(@Query() query: GetOrderStatsQueryDto) {
		const { dateFrom, dateTo } = resolveStatsPeriod(query)
		return this.ads.daily(dateFrom, dateTo)
	}

	@Put(ENDPOINTS.ANALYTICS.ADS)
	@ApiOperation({ summary: 'Оновити передані показники Google Ads за датами, суми у гривнях' })
	@ApiOkResponse({ schema: { type: 'object', properties: { days: { type: 'integer' } } } })
	importAds(@Body() dto: AdsImportDto) {
		return this.analytics.importAds(dto.days)
	}
}
