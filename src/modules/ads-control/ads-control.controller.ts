import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	Param,
	Patch,
	Post,
	Put,
	UseGuards
} from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ENDPOINTS } from 'src/common/constants'
import { Roles } from 'src/common/decorators/roles.decorator'
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard'
import { RolesGuard } from 'src/common/guards/roles.guard'
import { Role } from 'src/common/types/enums'
import { AdsJournalEntryDto, AdsOverviewDto, AdsRulesDto, SetAdsModeDto } from './ads-control.dto'
import { AdsControlService } from './ads-control.service'

@Controller(ENDPOINTS.ADS_CONTROL.BASE)
@ApiTags('Admin ads control')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdsControlController {
	constructor(private readonly ads: AdsControlService) {}

	@Get()
	@Header('Cache-Control', 'private, no-store')
	@ApiOperation({
		summary:
			'Реклама товарів: результати Google Shopping за 28 днів, режими, пропозиції й журнал'
	})
	@ApiOkResponse({ type: AdsOverviewDto })
	overview() {
		return this.ads.overview()
	}

	@Patch(ENDPOINTS.ADS_CONTROL.PRODUCT)
	@ApiOperation({ summary: 'Режим реклами одного артикулу: auto / always / off' })
	setMode(@Param('sku') sku: string, @Body() dto: SetAdsModeDto) {
		return this.ads.setMode(sku, dto.mode)
	}

	@Post(ENDPOINTS.ADS_CONTROL.PRODUCT_SNOOZE)
	@HttpCode(200)
	@ApiOperation({ summary: '«Залишити»: не пропонувати артикул до кінця строку з правил' })
	snooze(@Param('sku') sku: string) {
		return this.ads.snooze(sku)
	}

	@Put(ENDPOINTS.ADS_CONTROL.RULES)
	@ApiOperation({ summary: 'Пороги, за якими артикул потрапляє в пропозиції' })
	@ApiOkResponse({ type: AdsRulesDto })
	updateRules(@Body() dto: AdsRulesDto) {
		return this.ads.updateRules(dto)
	}

	@Post(ENDPOINTS.ADS_CONTROL.JOURNAL_REVERT)
	@HttpCode(200)
	@ApiOperation({ summary: 'Відкотити одну зміну з журналу' })
	@ApiOkResponse({ type: AdsJournalEntryDto })
	revert(@Param('id') id: string) {
		return this.ads.revert(id)
	}
}
