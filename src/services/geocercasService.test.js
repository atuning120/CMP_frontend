import { describe, expect, it } from 'vitest'
import { editaGeocercas } from './geocercasService.js'

describe('editaGeocercas', () => {
  it('los jefes de turno y los administradores editan las geocercas', () => {
    expect(editaGeocercas({ rol: 'JEFE_TURNO' })).toBe(true)
    expect(editaGeocercas({ rol: 'ADMIN' })).toBe(true)
  })

  it('el visor, el operador y sin sesión solo las ven', () => {
    expect(editaGeocercas({ rol: 'VISOR' })).toBe(false)
    expect(editaGeocercas({ rol: 'OPERADOR' })).toBe(false)
    expect(editaGeocercas(null)).toBe(false)
  })
})
