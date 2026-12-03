import pointOnFeature from '@turf/point-on-feature'

// Centro del rajo de Mina Los Colorados (WGS84)
export const LOS_COLORADOS = [-70.8085, -28.2999]
// Centro de la vista inicial del mapa: ~1,4 km al norte del centro de la faena, para que se vea la planta (donde se
// trabaja) y no el rajo. LOS_COLORADOS sigue siendo la referencia para detectar geocercas mal ubicadas
export const CENTRO_VISTA_INICIAL = [-70.8088, -28.2874]
// Límite de la faena: rectángulo en UTM 19S entre las esquinas suroeste y noreste de la mina
export const LIMITE_FAENA = { zona: 19, hemisferio: 'S', este: [318188, 326929], norte: [6865281, 6871216] }
// Más allá de esta distancia el polígono está mal ubicado (p. ej. latitud con el signo invertido):
// el mapa no vuela hasta él ni se edita su forma, se redibuja
const RADIO_MAL_UBICADO_KM = 15

const RAD = Math.PI / 180

/** Lon/lat WGS84 -> UTM (fórmulas de Snyder; error sub-métrico, suficiente para mostrar la posición). */
export function aUtm(lon, lat) {
  const a = 6378137
  const f = 1 / 298.257223563
  const k0 = 0.9996
  const e2 = f * (2 - f)
  const ep2 = e2 / (1 - e2)
  const zona = Math.floor((lon + 180) / 6) + 1
  const lon0 = ((zona - 1) * 6 - 180 + 3) * RAD
  const phi = lat * RAD
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2)
  const T = Math.tan(phi) ** 2
  const C = ep2 * Math.cos(phi) ** 2
  const A = Math.cos(phi) * (lon * RAD - lon0)
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi))
  const este = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000
  let norte =
    k0 *
    (M +
      N *
        Math.tan(phi) *
        (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720))
  if (lat < 0) norte += 10000000
  return { zona, hemisferio: lat < 0 ? 'S' : 'N', este, norte }
}

export const distanciaKm = ([lon1, lat1], [lon2, lat2]) => {
  const dLat = (lat2 - lat1) * RAD
  const dLon = (lon2 - lon1) * RAD
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

// Punto garantizado dentro del polígono (el centroide puede caer fuera en formas cóncavas)
export const puntoInterior = (poligono) => pointOnFeature(poligono).geometry.coordinates

// Latitudes donde la vertical de longitud `lon` corta los bordes del polígono
const crucesVerticales = (poligono, lon) =>
  poligono.coordinates.flatMap((anillo) =>
    anillo.slice(1).flatMap((b, i) => {
      const a = anillo[i]
      if (a[0] === b[0]) return a[0] === lon ? [a[1], b[1]] : []
      if ((a[0] - lon) * (b[0] - lon) > 0) return []
      return [a[1] + ((lon - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]
    }),
  )

/**
 * Punto del borde norte del polígono donde va su etiqueta: el borde más alto en la longitud central del
 * polígono (esa vertical siempre lo corta). No usa el norte del bbox: en un polígono diagonal esa esquina
 * queda lejos de la forma.
 */
export function puntoBordeNorte(poligono) {
  const lons = poligono.coordinates[0].map(([lon]) => lon)
  const lon = (Math.min(...lons) + Math.max(...lons)) / 2
  return [lon, Math.max(...crucesVerticales(poligono, lon))]
}

const dentroDeFaena = ([lon, lat]) => {
  const { zona, hemisferio, este, norte } = aUtm(lon, lat)
  const { este: [oeste, esteMax], norte: [sur, norteMax] } = LIMITE_FAENA
  return (
    zona === LIMITE_FAENA.zona &&
    hemisferio === LIMITE_FAENA.hemisferio &&
    este >= oeste &&
    este <= esteMax &&
    norte >= sur &&
    norte <= norteMax
  )
}

// Fuera de la faena si algún vértice queda fuera del límite (el rectángulo es convexo: con todos los
// vértices dentro, el polígono entero está dentro)
export const fueraDeFaena = (poligono) =>
  Boolean(poligono) && poligono.coordinates.some((anillo) => anillo.some((vertice) => !dentroDeFaena(vertice)))

export const malUbicado = (poligono) =>
  Boolean(poligono) && distanciaKm(puntoInterior(poligono), LOS_COLORADOS) > RADIO_MAL_UBICADO_KM

/**
 * Estado operativo de una máquina para el mapa y la lista:
 * - fuera: dada de baja;  - alerta: turno extendido en curso;
 * - operando: con turno en curso;  - detenida: activa pero sin turno.
 */
export function estadoMaquina(maquina, conAlerta) {
  if (maquina.estado === 'BAJA') return 'fuera'
  if (conAlerta.has(maquina.idMaquina)) return 'alerta'
  if (maquina.operadorActual) return 'operando'
  return 'detenida'
}

// Color del punto en el mapa según la categoría del estado operacional vigente del turno (lo elige el operador en la
// app): verde produciendo, amarillo en demora, rojo en mantención o falla. Como en la app, sin categoría es una demora
const CLASE_CATEGORIA = { PRODUCTIVO: 'productivo', DEMORA: 'demora', MANTENCION: 'mantencion' }

/** Clase del color de la máquina en el mapa: null sin turno en curso, 'sinEstado' si el turno aún no registra uno. */
export function categoriaMaquina(maquina) {
  if (!maquina.operadorActual) return null
  if (!maquina.estadoOperacional) return 'sinEstado'
  return CLASE_CATEGORIA[maquina.estadoOperacional.categoria] ?? 'demora'
}

/**
 * Aplica a la flota un cambio de estado operacional recibido por WebSocket, si es más nuevo que el que tiene la
 * máquina. Devuelve el mismo arreglo si nada cambió, o null si la máquina no tiene turno en curso en la flota
 * (el turno empezó después de la última consulta): entonces hay que volver a pedir la flota.
 */
export function actualizarEstadoOperacional(flota, { idMaquina, estadoOperacional }) {
  const maquina = flota.find((m) => m.idMaquina === idMaquina)
  if (!maquina?.operadorActual) return null
  const actual = maquina.estadoOperacional
  if (actual && Date.parse(actual.desde) >= Date.parse(estadoOperacional.desde)) return flota
  return flota.map((m) => (m === maquina ? { ...m, estadoOperacional } : m))
}

export const ETIQUETA_ESTADO = {
  operando: 'Operando',
  alerta: 'Alerta',
  detenida: 'Sin turno',
  fuera: 'Fuera de servicio',
}

// Una posición GPS más antigua que esto ya no dice dónde está la máquina (la app y el LL301 mandan cada 30 s)
export const GPS_VIGENTE_MS = 15 * 60 * 1000

export const gpsVigente = (posicion, ahora) =>
  Boolean(posicion) && ahora - Date.parse(posicion.fechaHora) <= GPS_VIGENTE_MS

/**
 * Posición de cada máquina en el mapa. Con una posición GPS reciente va en ese punto (tenga o no turno). Un GPS real
 * detenido duerme y deja de reportar: conserva su última posición, marcada sinDatos (no se sabe si sigue ahí).
 * Si no, se ubica en un punto interior de la zona (o del área) de su turno en curso; sin turno o sin
 * polígono, no aparece en el mapa.
 * gps: Map idMaquina -> { fechaHora, latitud, longitud, velocidad, gpsReal, ... }
 */
export function posicionarMaquinas(maquinas, areas, zonas, gps = new Map(), ahora = Date.now()) {
  const poligonoZona = new Map(zonas.map((z) => [z.idZona, z.poligono]))
  const poligonoArea = new Map(areas.map((a) => [a.idArea, a.poligono]))
  const puntos = new Map()
  return maquinas.flatMap((m) => {
    const posicion = gps.get(m.idMaquina)
    const vigente = gpsVigente(posicion, ahora)
    if (vigente || posicion?.gpsReal) {
      return [{ maquina: m, lngLat: [posicion.longitud, posicion.latitud], indice: 0, gps: posicion, sinDatos: !vigente }]
    }
    const poligono = poligonoZona.get(m.idZonaActual) ?? poligonoArea.get(m.idAreaActual)
    if (!m.operadorActual || !poligono) return []
    const clave = m.idZonaActual ? `z${m.idZonaActual}` : `a${m.idAreaActual}`
    if (!puntos.has(clave)) puntos.set(clave, { punto: puntoInterior(poligono), cantidad: 0 })
    const grupo = puntos.get(clave)
    // Varias máquinas en la misma zona se reparten alrededor del punto para no taparse
    const indice = grupo.cantidad++
    return [{ maquina: m, lngLat: grupo.punto, indice, gps: null, sinDatos: false }]
  })
}

/**
 * Agrega posiciones nuevas al mapa idMaquina -> posición, quedándose con la más reciente de cada máquina
 * (una posición guardada sin señal puede llegar después de otra más nueva). Devuelve el mismo Map si nada cambió.
 */
export function actualizarGps(gps, posiciones) {
  let siguiente = gps
  for (const p of posiciones) {
    const actual = siguiente.get(p.idMaquina)
    const diferencia = actual ? Date.parse(p.fechaHora) - Date.parse(actual.fechaHora) : 1
    // La misma posición puede dejar de ser del GPS de la máquina (se cambió a otra)
    if (diferencia < 0 || (diferencia === 0 && actual.gpsReal === p.gpsReal)) continue
    if (siguiente === gps) siguiente = new Map(gps)
    siguiente.set(p.idMaquina, p)
  }
  return siguiente
}

const mismaPosicion = (a, b) =>
  a.fechaHora === b.fechaHora && a.gpsReal === b.gpsReal && a.latitud === b.latitud && a.longitud === b.longitud

/**
 * Lista completa de últimas posiciones del Backend: manda sobre lo que ya se tenía (un GPS real que pasó a otra
 * máquina deja de verse en la anterior y aparece en la nueva). Solo se conserva lo más nuevo que llegó por WebSocket
 * mientras se hacía la consulta (`recibidasDurante`: ids de máquina). Devuelve el mismo Map si nada cambió.
 */
export function reconciliarGps(gps, posiciones, recibidasDurante = new Set()) {
  const llegadas = [...recibidasDurante].map((idMaquina) => gps.get(idMaquina)).filter(Boolean)
  const siguiente = actualizarGps(new Map(posiciones.map((p) => [p.idMaquina, p])), llegadas)
  const igual =
    siguiente.size === gps.size && [...siguiente].every(([idMaquina, p]) => gps.has(idMaquina) && mismaPosicion(gps.get(idMaquina), p))
  return igual ? gps : siguiente
}
