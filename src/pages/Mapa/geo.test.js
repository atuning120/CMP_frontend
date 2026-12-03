import { describe, expect, it } from 'vitest'
import {
  actualizarGps,
  reconciliarGps,
  aUtm,
  estadoMaquina,
  fueraDeFaena,
  malUbicado,
  posicionarMaquinas,
  puntoBordeNorte,
  puntoInterior,
} from './geo.js'

const cuadrado = (lon, lat, lado = 0.002) => ({
  type: 'Polygon',
  coordinates: [[[lon, lat], [lon + lado, lat], [lon + lado, lat + lado], [lon, lat + lado], [lon, lat]]],
})

const maquina = (cambios = {}) => ({
  idMaquina: 1,
  nombre: 'CF-01',
  estado: 'ACTIVA',
  operadorActual: null,
  idAreaActual: null,
  idZonaActual: null,
  ...cambios,
})

describe('aUtm', () => {
  it('convierte el rajo de Los Colorados a UTM 19S', () => {
    const utm = aUtm(-70.8085, -28.2999)
    expect(utm.zona).toBe(19)
    expect(utm.hemisferio).toBe('S')
    // Valores de referencia con precisión métrica
    expect(utm.este).toBeCloseTo(322662, -1)
    expect(utm.norte).toBeCloseTo(6868248, -1)
  })

  it('el meridiano central de la zona da 500 000 E', () => {
    expect(aUtm(-69, 0)).toMatchObject({ zona: 19, hemisferio: 'N', este: 500000, norte: 0 })
  })
})

describe('fueraDeFaena', () => {
  it('una geocerca sobre la mina está en la faena', () => {
    expect(fueraDeFaena(cuadrado(-70.81, -28.30))).toBe(false)
  })

  it('un polígono que cubre casi todo el límite (UTM 19S) está dentro', () => {
    // Esquinas del límite en WGS84: suroeste -70.85457, -28.32606 y noreste -70.76456, -28.27369. La grilla UTM está
    // levemente girada respecto de lon/lat, así que el rectángulo de prueba queda unos metros hacia dentro
    const casiTodo = {
      type: 'Polygon',
      coordinates: [[[-70.853, -28.3255], [-70.766, -28.3255], [-70.766, -28.274], [-70.853, -28.274], [-70.853, -28.3255]]],
    }
    expect(fueraDeFaena(casiTodo)).toBe(false)
  })

  it('basta un vértice fuera del límite para estar fuera', () => {
    // Cruza el borde este (~ -70.7635)
    expect(fueraDeFaena(cuadrado(-70.766, -28.30, 0.004))).toBe(true)
  })

  it('una geocerca cerca de la mina pero fuera del límite está fuera', () => {
    expect(fueraDeFaena(cuadrado(-70.75, -28.30))).toBe(true)
  })

  it('detecta polígonos lejos de la mina (p. ej. latitud con el signo invertido)', () => {
    expect(fueraDeFaena(cuadrado(-70.79, 28.52))).toBe(true)
  })

  it('sin polígono no se considera fuera', () => {
    expect(fueraDeFaena(null)).toBe(false)
  })
})

describe('puntoBordeNorte', () => {
  it('en un cuadrado queda al centro del borde norte', () => {
    const [lon, lat] = puntoBordeNorte(cuadrado(0, 0, 2))
    expect(lon).toBeCloseTo(1)
    expect(lat).toBeCloseTo(2)
  })

  it('en un polígono diagonal queda sobre el borde y no en la esquina norte del bbox', () => {
    // Franja delgada del suroeste al noreste
    const diagonal = { type: 'Polygon', coordinates: [[[0, 0], [10, 9], [10, 10], [0, 1], [0, 0]]] }
    const [lon, lat] = puntoBordeNorte(diagonal)
    expect(lon).toBeCloseTo(5)
    expect(lat).toBeCloseTo(5.5)
  })

  it('en una forma en U abierta al norte queda en el fondo de la U, sobre el borde', () => {
    const u = {
      type: 'Polygon',
      coordinates: [[[0, 0], [10, 0], [10, 10], [8, 10], [8, 2], [2, 2], [2, 10], [0, 10], [0, 0]]],
    }
    const [lon, lat] = puntoBordeNorte(u)
    expect(lon).toBeCloseTo(5)
    expect(lat).toBeCloseTo(2)
  })
})

describe('malUbicado', () => {
  it('fuera del límite pero a pocos km de la mina no está mal ubicado: se puede ajustar', () => {
    expect(malUbicado(cuadrado(-70.75, -28.30))).toBe(false)
  })

  it('a decenas de km sí (se redibuja)', () => {
    expect(malUbicado(cuadrado(-70.79, 28.52))).toBe(true)
  })
})

describe('estadoMaquina', () => {
  const sinAlertas = new Set()

  it.each([
    ['dada de baja', maquina({ estado: 'BAJA', operadorActual: 'Ana' }), 'fuera'],
    ['con turno en curso', maquina({ operadorActual: 'Ana' }), 'operando'],
    ['activa sin turno', maquina(), 'detenida'],
  ])('%s -> %s', (_caso, m, esperado) => {
    expect(estadoMaquina(m, sinAlertas)).toBe(esperado)
  })

  it('una alerta tiene prioridad sobre "operando"', () => {
    expect(estadoMaquina(maquina({ operadorActual: 'Ana' }), new Set([1]))).toBe('alerta')
  })

  it('una máquina dada de baja sigue "fuera" aunque tenga alerta', () => {
    expect(estadoMaquina(maquina({ estado: 'BAJA' }), new Set([1]))).toBe('fuera')
  })
})

describe('posicionarMaquinas', () => {
  const area = { idArea: 10, poligono: cuadrado(-70.81, -28.30, 0.01) }
  const zona = { idZona: 20, idArea: 10, poligono: cuadrado(-70.808, -28.298) }

  it('ubica una máquina en un punto dentro de la zona de su turno', () => {
    const [p] = posicionarMaquinas([maquina({ operadorActual: 'Ana', idAreaActual: 10, idZonaActual: 20 })], [area], [zona])
    expect(p.lngLat).toEqual(puntoInterior(zona.poligono))
    expect(p.indice).toBe(0)
  })

  it('sin zona usa el área', () => {
    const [p] = posicionarMaquinas([maquina({ operadorActual: 'Ana', idAreaActual: 10 })], [area], [zona])
    expect(p.lngLat).toEqual(puntoInterior(area.poligono))
  })

  it('no ubica máquinas sin turno en curso ni sin polígono', () => {
    const sinTurno = maquina({ idZonaActual: 20 })
    const sinPoligono = maquina({ idMaquina: 2, operadorActual: 'Luis', idAreaActual: 99 })
    expect(posicionarMaquinas([sinTurno, sinPoligono], [area], [zona])).toEqual([])
  })

  it('reparte varias máquinas de la misma zona con índices distintos', () => {
    const enZona = (idMaquina) => maquina({ idMaquina, operadorActual: 'Op', idAreaActual: 10, idZonaActual: 20 })
    const posiciones = posicionarMaquinas([enZona(1), enZona(2), enZona(3)], [area], [zona])
    expect(posiciones.map((p) => p.indice)).toEqual([0, 1, 2])
  })

  describe('con GPS', () => {
    const AHORA = Date.parse('2026-10-21T13:00:00Z')
    const gps = (fechaHora) => new Map([[1, { idMaquina: 1, fechaHora, latitud: -28.31, longitud: -70.82 }]])

    it('usa la posición GPS reciente, aunque la máquina no tenga turno', () => {
      const [p] = posicionarMaquinas([maquina()], [area], [zona], gps('2026-10-21T12:58:00Z'), AHORA)
      expect(p.lngLat).toEqual([-70.82, -28.31])
      expect(p.gps).toEqual(expect.objectContaining({ idMaquina: 1 }))
    })

    it('con una posición GPS antigua vuelve a la zona del turno', () => {
      const conTurno = maquina({ operadorActual: 'Ana', idAreaActual: 10, idZonaActual: 20 })
      const [p] = posicionarMaquinas([conTurno], [area], [zona], gps('2026-10-21T12:30:00Z'), AHORA)
      expect(p.lngLat).toEqual(puntoInterior(zona.poligono))
      expect(p.gps).toBeNull()
    })

    it('un GPS real conserva su última posición, sin turno y con turno, marcada sin datos', () => {
      const real = new Map([[1, { ...gps('2026-10-20T20:00:00Z').get(1), gpsReal: true }]])
      const conTurno = maquina({ operadorActual: 'Ana', idAreaActual: 10, idZonaActual: 20 })
      for (const m of [maquina(), conTurno]) {
        expect(posicionarMaquinas([m], [area], [zona], real, AHORA)).toEqual([expect.objectContaining({ lngLat: [-70.82, -28.31], sinDatos: true })])
      }
      expect(posicionarMaquinas([maquina()], [area], [zona], gps('2026-10-21T12:58:00Z'), AHORA)[0].sinDatos).toBe(false)
    })
  })
})

describe('actualizarGps', () => {
  const posicion = (idMaquina, fechaHora) => ({ idMaquina, fechaHora, latitud: -28.3, longitud: -70.8 })

  it('se queda con la posición más reciente de cada máquina', () => {
    const inicial = new Map([[1, posicion(1, '2026-10-21T13:00:00Z')]])
    const siguiente = actualizarGps(inicial, [posicion(1, '2026-10-21T12:50:00Z'), posicion(2, '2026-10-21T12:55:00Z')])
    expect(siguiente.get(1).fechaHora).toBe('2026-10-21T13:00:00Z')
    expect(siguiente.get(2).fechaHora).toBe('2026-10-21T12:55:00Z')
    expect(inicial.has(2)).toBe(false)
  })

  it('devuelve el mismo Map si nada cambió', () => {
    const inicial = new Map([[1, posicion(1, '2026-10-21T13:00:00Z')]])
    expect(actualizarGps(inicial, [posicion(1, '2026-10-21T12:00:00Z')])).toBe(inicial)
  })
})

describe('reconciliarGps', () => {
  const real = { idMaquina: 1, fechaHora: '2026-10-21T13:00:00Z', latitud: -28.3, longitud: -70.8, gpsReal: true }

  it('una máquina que ya no tiene su GPS deja de verse, y aparece la que lo recibió', () => {
    const gps = new Map([[1, real]])
    const siguiente = reconciliarGps(gps, [{ ...real, idMaquina: 2 }])
    expect(siguiente.has(1)).toBe(false)
    expect(siguiente.get(2)).toMatchObject({ idMaquina: 2, gpsReal: true })
  })

  it('manda la respuesta aunque lo guardado sea más nuevo', () => {
    const gps = new Map([[1, real]])
    const delTelefono = { ...real, fechaHora: '2026-10-21T12:00:00Z', gpsReal: false }
    expect(reconciliarGps(gps, [delTelefono]).get(1)).toBe(delTelefono)
  })

  it('conserva lo más nuevo que llegó por WebSocket durante la consulta', () => {
    const gps = new Map([[1, real]])
    expect(reconciliarGps(gps, [], new Set([1])).get(1)).toBe(real)
    expect(reconciliarGps(gps, [{ ...real, fechaHora: '2026-10-21T12:00:00Z' }], new Set([1])).get(1)).toBe(real)
  })

  it('devuelve el mismo Map si nada cambió', () => {
    const gps = new Map([[1, real]])
    expect(reconciliarGps(gps, [{ ...real }])).toBe(gps)
  })
})
