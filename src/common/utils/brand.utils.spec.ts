import { isUnbrandedPlaceholder, publicBrand } from './brand.utils'

describe('isUnbrandedPlaceholder', () => {
	it.each(['OEM', 'oem', ' Oem ', 'ОЕМ', 'ЕОМ', 'еом', 'EOM', 'OЕM'])(
		'«%s» is the placeholder',
		v => expect(isUnbrandedPlaceholder(v)).toBe(true)
	)

	it.each(['Parkside', 'UKC', 'OEMax', 'OEM Parts', 'MEO', '', null, undefined])(
		'«%s» is not',
		v => expect(isUnbrandedPlaceholder(v)).toBe(false)
	)
})

describe('publicBrand', () => {
	it('keeps a real brand and drops the placeholder', () => {
		expect(publicBrand('Parkside')).toBe('Parkside')
		expect(publicBrand('ЕОМ')).toBeNull()
		expect(publicBrand(null)).toBeNull()
	})
})
