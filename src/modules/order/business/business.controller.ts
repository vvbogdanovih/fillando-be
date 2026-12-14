import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ENDPOINTS } from 'src/common/constants'
import { Roles } from 'src/common/decorators/roles.decorator'
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard'
import { RolesGuard } from 'src/common/guards/roles.guard'
import { Role } from 'src/common/types/enums'
import { GetOrderStatsQueryDto } from '../dto/get-order-stats-query.dto'
import { BusinessStatsDto } from './business.dto'
import { BusinessAnalyticsService } from './business.service'

@Controller(ENDPOINTS.ANALYTICS.BASE)
@ApiTags('Admin analytics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class BusinessAnalyticsController {
	constructor(private readonly analytics: BusinessAnalyticsService) {}

	@Get()
	@Header('Cache-Control', 'private, no-store')
	@ApiOperation({
		summary: 'Оплачені й виконані замовлення за датою оформлення та денні показники Google Ads'
	})
	@ApiOkResponse({ type: BusinessStatsDto })
	getStats(@Query() query: GetOrderStatsQueryDto) {
		return this.analytics.getStats(query)
	}
}
