import { describe, expect, it } from 'vitest'
import { coincideTipo } from './alertasService.js'
import { describirAlerta, faltaHorometroFinal, textoAlerta } from '../components/AlertaItem/describirAlerta.js'

// Las alertas que llegan por WebSocket se suman a la lista solo si calzan con el filtro de tipo visible
describe('coincideTipo', () => {
  it.each([
    ['TODO', 'MANTENCION', true],
    ['EXTENDIDOS', 'TURNO_EXTENDIDO', true],
    ['EXTENDIDOS', 'JORNADA_EXTENDIDA', true],
    ['EXTENDIDOS', 'MANTENCION', false],
    ['CIERRES_AUTOMATICOS', 'CIERRE_AUTOMATICO', true],
    ['CIERRES_AUTOMATICOS', 'MANTENCION', false],
    ['MANTENCIONES', 'MANTENCION', true],
    ['MANTENCIONES', 'TURNO_EXTENDIDO', false],
    ['BATERIAS', 'BATERIA_BAJA', true],
    ['BATERIAS', 'MANTENCION', false],
    ['TODO', 'BATERIA_BAJA', true],
  ])('filtro %s, alerta %s: %s', (filtro, tipo, esperado) => {
    expect(coincideTipo({ tipo }, filtro)).toBe(esperado)
  })
})

describe('describirAlerta: mantención o falla', () => {
  const alerta = (fin, estadoTurno = 'EN_CURSO') => ({
    tipo: 'MANTENCION',
    operador: 'Cristian Núñez',
    maquina: { id: 5, nombre: 'CF-05' },
    turno: { estado: estadoTurno, horaInicio: '2026-10-27T08:00:00Z', horaTermino: null },
    area: 'Área 15',
    zona: null,
    detencion: { estado: 'Mantención / Falla Mecánica Inesperada', inicio: '2026-10-27T10:00:00Z', fin },
  })

  it('sigue activa mientras la máquina no cambie de estado', () => {
    const { activa, tono, etiqueta } = describirAlerta(alerta(null))
    expect(activa).toBe(true)
    expect(tono).toBe('peligro')
    expect(etiqueta).toMatch(/^Activa · Detenida hace /)
    expect(textoAlerta(alerta(null))).toBe('Cristian Núñez reportó Falla Mecánica Inesperada en CF-05')
  })

  it('terminada: muestra cuánto duró', () => {
    const { activa, etiqueta } = describirAlerta(alerta('2026-10-27T10:45:00Z'))
    expect(activa).toBe(false)
    expect(etiqueta).toBe('Detenida 45 min')
  })
})

describe('describirAlerta: batería baja de un GPS', () => {
  const alerta = (gps) => ({
    id: 'B-3',
    tipo: 'BATERIA_BAJA',
    fecha: '2026-12-07T10:00:00.000Z',
    operador: null,
    maquina: { id: 7, nombre: 'BULL-2107' },
    turno: null,
    gps: { id: 2, imei: '864032050668829', bateria: 18, bateriaActual: 18, fin: null, ...gps },
  })

  it('activa mientras no lo carguen; en rojo cuando está por apagarse', () => {
    const activa = describirAlerta(alerta())
    expect(activa).toMatchObject({ activa: true, tono: 'aviso', tipo: 'Batería baja de GPS' })
    expect(activa.etiqueta).toBe('Activa · 18 % · cárgalo antes de que se apague')
    expect(describirAlerta(alerta({ bateriaActual: 6 })).tono).toBe('peligro')
  })

  it('terminada: dice cuánto bajó y cuánto duró', () => {
    const terminada = describirAlerta(alerta({ fin: '2026-12-07T12:00:00.000Z', bateriaActual: 40 }))
    expect(terminada.activa).toBe(false)
    expect(terminada.etiqueta).toMatch(/^Bajó a 18 % · terminó tras /)
  })

  it('el texto del aviso no tiene operador', () => {
    expect(textoAlerta(alerta())).toBe('Batería baja en el GPS de BULL-2107')
  })
})

describe('faltaHorometroFinal', () => {
  it.each([
    ['CIERRE_AUTOMATICO', null, true],
    ['CIERRE_AUTOMATICO', 1010, false],
    ['TURNO_EXTENDIDO', null, false],
    ['MANTENCION', null, false],
  ])('alerta %s con horómetro %s: %s', (tipo, horometroFinal, esperado) => {
    expect(faltaHorometroFinal({ tipo, turno: { horometroFinal } })).toBe(esperado)
  })
})
