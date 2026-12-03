import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useOutletContext } from 'react-router-dom'
import { AlertCircle, ChevronDown, ChevronLeft, ChevronRight, Eye, Info, Layers, Route, Truck } from 'lucide-react'
import FlotaPanel from '../../components/FlotaPanel/FlotaPanel.jsx'
import GeocercasPanel from '../../components/GeocercasPanel/GeocercasPanel.jsx'
import LeyendaMapa from '../../components/LeyendaMapa/LeyendaMapa.jsx'
import MapaPlanta from '../../components/MapaPlanta/MapaPlanta.jsx'
import PuntoEstado from '../../components/PuntoEstado/PuntoEstado.jsx'
import Skeleton from '../../components/Skeleton/Skeleton.jsx'
import TextoFormateado from '../../components/TextoFormateado/TextoFormateado.jsx'
import TrayectoMapa from '../../components/TrayectoMapa/TrayectoMapa.jsx'
import { CLAVES, errorSinDatos, useFlota, useGeocercas, useMaquinasConAlerta } from '../../hooks/consultas.js'
import { puedeVerAlertas, suscribirEstadosOperacionales } from '../../services/flotaService.js'
import { editaGeocercas, reordenarAreas } from '../../services/geocercasService.js'
import { useSesion } from '../../services/session.js'
import { haceCuanto as haceCuantoTiempo } from '../../services/gpsService.js'
import {
  obtenerRecorridoMaquina,
  obtenerRecorridoTurno,
  obtenerUltimasPosiciones,
  suscribirPosiciones,
} from '../../services/trackingService.js'
import { agregarAlRecorrido, distanciaRecorridoKm, geojsonRecorrido, horaTrayecto, inicioDelDia } from './recorrido.js'
import {
  actualizarEstadoOperacional,
  actualizarGps,
  reconciliarGps,
  categoriaMaquina,
  ETIQUETA_ESTADO,
  estadoMaquina,
  posicionarMaquinas,
  puntoInterior,
} from './geo.js'
import styles from './Mapa.module.css'

// La flota cambia con los turnos: se refresca cada minuto mientras la página está abierta
const REFRESCO_FLOTA_MS = 60_000
const REFRESCO_GPS_MS = 5 * 60_000

// Preferencia de cada usuario en su navegador: el panel lateral contraído o expandido
const CLAVE_PANEL = 'mapa.panelContraido'
const leerContraido = () => {
  try {
    return localStorage.getItem(CLAVE_PANEL) === '1'
  } catch {
    return false
  }
}
// Alto (px) que la tarjeta del trayecto ocupa al pie del mapa en teléfono
const MARGEN_TRAYECTO = 176
// Teléfono (también apaisado): el panel es una hoja que se desliza sobre el mapa. La misma consulta que en Mapa.module.css
const CON_HOJA = '(max-width: 640px), (max-width: 900px) and (max-height: 500px)'
// Con la hoja abierta queda a la vista una franja del mapa
const APERTURA_HOJA = 0.7
const formatoHoras = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })

// Mientras no llega cada respuesta (referencias estables para los useMemo)
const SIN_GEOCERCAS = { areas: [], zonas: [] }
const SIN_MAQUINAS = []
const SIN_ALERTAS = new Set()
const SIN_GPS = new Map()

// "hace 3 min" desde la fecha de una posición GPS
const haceCuanto = (fechaHora, ahora) => {
  const minutos = Math.floor((ahora - Date.parse(fechaHora)) / 60_000)
  return minutos < 1 ? 'hace menos de 1 min' : `hace ${minutos} min`
}

function Mapa() {
  const sesion = useSesion()
  const editor = editaGeocercas(sesion)
  const mapaRef = useRef(null)
  const seccionMapaRef = useRef(null)
  const paginaRef = useRef(null)
  const queryClient = useQueryClient()
  // Al volver al mapa se dibuja lo último recibido (caché) mientras se actualiza en segundo plano
  const geocercasQuery = useGeocercas()
  const flotaQuery = useFlota({ refetchInterval: REFRESCO_FLOTA_MS })
  const alertasQuery = useMaquinasConAlerta({ refetchInterval: REFRESCO_FLOTA_MS })
  // Última posición GPS de cada máquina (idMaquina -> posición): las de /tracking/ultimas al abrir (y al recuperar la
  // conexión) se suman a las que llegan por WebSocket. Si el tracking falla el mapa sigue con la zona de cada turno
  // Cuándo llegó por WebSocket la última posición de cada máquina (idMaquina -> Date.now()): lo que llega mientras se
  // piden las últimas posiciones no viene en la respuesta y no se debe perder
  const llegadasRef = useRef(new Map())
  const gpsQuery = useQuery({
    queryKey: CLAVES.gps,
    queryFn: async () => {
      const inicio = Date.now()
      const posiciones = await obtenerUltimasPosiciones()
      const recibidasDurante = new Set(
        [...llegadasRef.current].filter(([, llegada]) => llegada >= inicio).map(([idMaquina]) => idMaquina),
      )
      return reconciliarGps(queryClient.getQueryData(CLAVES.gps) ?? SIN_GPS, posiciones, recibidasDurante)
    },
    // Sin el WebSocket (fuera del mapa) se pierden posiciones: al volver siempre se piden las últimas
    staleTime: 0,
    // Un GPS que cambió de máquina avisa por el WebSocket; esto cubre un aviso perdido
    refetchInterval: REFRESCO_GPS_MS,
    refetchOnWindowFocus: false,
  })
  const geocercas = geocercasQuery.data ?? SIN_GEOCERCAS
  const flota = flotaQuery.data ?? SIN_MAQUINAS
  const conAlerta = alertasQuery.data ?? SIN_ALERTAS
  const gps = gpsQuery.data ?? SIN_GPS
  const cargandoGeocercas = geocercasQuery.isPending
  const cargandoFlota = flotaQuery.isPending
  const error = errorSinDatos(geocercasQuery) ?? errorSinDatos(flotaQuery)
  // Hora de referencia para descartar posiciones GPS viejas; avanza cada minuto y con cada posición nueva
  const [ahora, setAhora] = useState(() => Date.now())
  const [modo, setModo] = useState('flota')
  const [preferenciaContraido, setContraido] = useState(leerContraido)
  // Durante el recorrido guiado el panel se muestra expandido (sin tocar la preferencia guardada)
  const recorridoActivo = useOutletContext()?.recorridoActivo ?? false
  const contraido = preferenciaContraido && !recorridoActivo
  const [seleccion, setSeleccion] = useState(null)
  const [destinoDetalle, setDestinoDetalle] = useState(null)
  const [editando, setEditando] = useState(null)
  const [filtro, setFiltro] = useState('todas')
  const [busqueda, setBusqueda] = useState('')
  // Trayecto que se dibuja: { idMaquina, nombre, tipo: 'turno' | 'hoy', idTurno, desde } o null
  const [trayecto, setTrayecto] = useState(null)
  const encuadradoRef = useRef(null)
  const claveTrayecto = trayecto
    ? [...CLAVES.recorrido, trayecto.tipo, trayecto.idTurno ?? trayecto.idMaquina, trayecto.desde]
    : CLAVES.recorrido
  const trayectoQuery = useQuery({
    queryKey: claveTrayecto,
    queryFn: () =>
      trayecto.tipo === 'turno'
        ? obtenerRecorridoTurno(trayecto.idTurno)
        : obtenerRecorridoMaquina(trayecto.idMaquina, trayecto.desde),
    enabled: Boolean(trayecto),
    // Mientras está abierto lo mantiene al día el WebSocket; al volver a abrirlo se pide de nuevo
    refetchOnWindowFocus: false,
  })
  const puntosTrayecto = trayecto ? trayectoQuery.data?.puntos : undefined
  const geojsonTrayecto = useMemo(() => (puntosTrayecto ? geojsonRecorrido(puntosTrayecto) : null), [puntosTrayecto])
  const kmTrayecto = useMemo(() => (puntosTrayecto ? distanciaRecorridoKm(puntosTrayecto) : 0), [puntosTrayecto])

  useEffect(() => {
    const intervalo = setInterval(() => setAhora(Date.now()), REFRESCO_FLOTA_MS)
    return () => clearInterval(intervalo)
  }, [])

  // Posiciones GPS en tiempo real por WebSocket
  useEffect(() => {
    let vigente = true
    const agregar = (posiciones) => {
      if (!vigente) return
      const llegada = Date.now()
      posiciones.forEach((p) => llegadasRef.current.set(p.idMaquina, llegada))
      queryClient.setQueryData(CLAVES.gps, (actual) => actualizarGps(actual ?? SIN_GPS, posiciones))
      // El trayecto abierto ("hasta ahora") crece con la máquina
      queryClient.setQueriesData({ queryKey: CLAVES.recorrido }, (recorrido) => agregarAlRecorrido(recorrido, posiciones))
      setAhora(Date.now())
    }
    const desuscribir = suscribirPosiciones({
      alRecibir: agregar,
      // El marcador del GPS pasa a su máquina nueva sin esperar a que el equipo vuelva a reportar
      alReasignar: () => vigente && queryClient.invalidateQueries({ queryKey: CLAVES.gps }),
      alReconectar: () => {
        queryClient.invalidateQueries({ queryKey: CLAVES.gps })
        // Lo que llegó durante el corte no pasó por el WebSocket
        queryClient.invalidateQueries({ queryKey: CLAVES.recorrido })
      },
    })
    return () => {
      vigente = false
      desuscribir()
    }
  }, [queryClient])

  // Estado operacional en tiempo real por WebSocket: el punto de la máquina cambia de color sin esperar el refresco
  useEffect(() => {
    const aplicar = (cambio) => {
      const flota = queryClient.getQueryData(CLAVES.flota)
      const siguiente = flota && actualizarEstadoOperacional(flota, cambio)
      if (siguiente) queryClient.setQueryData(CLAVES.flota, siguiente)
      else queryClient.invalidateQueries({ queryKey: CLAVES.flota })
    }
    return suscribirEstadosOperacionales({
      alRecibir: aplicar,
      alReconectar: () => queryClient.invalidateQueries({ queryKey: CLAVES.flota }),
    })
  }, [queryClient])

  // Al terminar el turno del trayecto (la flota ya no lo trae como actual) se pide de nuevo: el Backend lo devuelve
  // cerrado en su hora de término y deja de sumar las posiciones del turno siguiente
  const maquinaTrayecto = trayecto && flota.find((m) => m.idMaquina === trayecto.idMaquina)
  const turnoVigente = trayecto?.tipo === 'turno' && maquinaTrayecto?.idTurnoActual
  useEffect(() => {
    if (trayecto?.tipo !== 'turno' || flotaQuery.isPending || turnoVigente === trayecto.idTurno) return
    if (trayectoQuery.data?.hasta === null) queryClient.invalidateQueries({ queryKey: claveTrayecto })
    // claveTrayecto se deriva de trayecto
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trayecto, turnoVigente, flotaQuery.isPending, trayectoQuery.data?.hasta, queryClient])

  // Encuadra el trayecto la primera vez que llega (no con cada posición nueva, para no mover el mapa al usuario)
  useEffect(() => {
    if (!trayecto || !geojsonTrayecto || puntosTrayecto.length === 0) return
    const clave = claveTrayecto.join('|')
    if (encuadradoRef.current === clave) return
    encuadradoRef.current = clave
    mapaRef.current?.enfocar(geojsonTrayecto, MARGEN_TRAYECTO)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trayecto, geojsonTrayecto, puntosTrayecto])

  const verTrayecto = (maquina, tipo) => {
    encuadradoRef.current = null
    setTrayecto({
      idMaquina: maquina.idMaquina,
      nombre: maquina.nombre,
      tipo,
      idTurno: tipo === 'turno' ? maquina.idTurnoActual : null,
      desde: tipo === 'hoy' ? inicioDelDia() : null,
    })
    // En teléfono la ficha de la máquina taparía el trayecto que se acaba de pedir
    if (matchMedia(CON_HOJA).matches) setSeleccion(null)
  }

  const cerrarTrayecto = () => {
    encuadradoRef.current = null
    setTrayecto(null)
  }

  const { areas, zonas } = geocercas
  const nombreArea = useMemo(() => new Map(areas.map((a) => [a.idArea, a.nombre])), [areas])

  // Máquinas con su estado, el texto de ubicación y si tienen punto en el mapa
  const posiciones = useMemo(() => posicionarMaquinas(flota, areas, zonas, gps, ahora), [flota, areas, zonas, gps, ahora])
  const items = useMemo(() => {
    const enMapa = new Set(posiciones.map((p) => p.maquina.idMaquina))
    return flota.map((maquina) => {
      const area = nombreArea.get(maquina.idAreaActual)
      const ubicacion =
        maquina.ubicacionActual && area && maquina.ubicacionActual !== area
          ? `${maquina.ubicacionActual} · ${area}`
          : maquina.ubicacionActual
      return { maquina, estado: estadoMaquina(maquina, conAlerta), ubicacion, enMapa: enMapa.has(maquina.idMaquina) }
    })
  }, [flota, posiciones, nombreArea, conAlerta])

  const conteos = useMemo(
    () => ({
      todas: items.length,
      operando: items.filter((i) => i.estado === 'operando' || i.estado === 'alerta').length,
      alertas: items.filter((i) => i.estado === 'alerta').length,
      fuera: items.filter((i) => i.estado === 'fuera').length,
    }),
    [items],
  )

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase()
    return items.filter((i) => {
      if (filtro === 'operando' && i.estado !== 'operando' && i.estado !== 'alerta') return false
      if (filtro === 'alertas' && i.estado !== 'alerta') return false
      if (!texto) return true
      const { maquina } = i
      return [maquina.nombre, maquina.tipoMaquina, maquina.modelo, maquina.operadorActual, i.ubicacion]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(texto))
    })
  }, [items, filtro, busqueda])

  const marcadores = useMemo(() => {
    const estados = new Map(items.map((i) => [i.maquina.idMaquina, i.estado]))
    return posiciones.map((p) => ({ ...p, estado: estados.get(p.maquina.idMaquina), categoria: categoriaMaquina(p.maquina) }))
  }, [posiciones, items])

  // En pantalla angosta la lista va bajo el mapa: se vuelve a él para ver lo elegido o dibujar
  const verMapa = useCallback(() => {
    if (!matchMedia('(max-width: 900px)').matches) return
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    // Con la hoja el mapa no se mueve de su lugar: lo que se baja es la hoja
    if (matchMedia(CON_HOJA).matches) paginaRef.current?.scrollTo({ top: 0, behavior })
    else seccionMapaRef.current?.scrollIntoView({ behavior, block: 'start' })
  }, [])

  // Hoja del teléfono: se abre deslizándola (es el scroll de la página) o tocando su asa
  const [hojaAbierta, setHojaAbierta] = useState(false)
  const alternarHoja = () => {
    if (hojaAbierta) return verMapa()
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    paginaRef.current?.scrollTo({ top: seccionMapaRef.current.offsetHeight * APERTURA_HOJA, behavior })
  }

  const seleccionarMaquina = (idMaquina) => {
    setSeleccion({ tipo: 'maquina', id: idMaquina })
    const posicion = posiciones.find((p) => p.maquina.idMaquina === idMaquina)
    if (posicion) {
      mapaRef.current?.enfocar(posicion.lngLat)
      verMapa()
    }
  }

  const cambiarModo = (nuevo) => {
    setModo(nuevo)
    setSeleccion(null)
  }

  const alternarPanel = (valor) => {
    setContraido(valor)
    try {
      localStorage.setItem(CLAVE_PANEL, valor ? '1' : '0')
    } catch {
      // Sin localStorage la preferencia dura solo esta visita
    }
  }

  // Desde la barra contraída: abre el panel en la sección elegida
  const abrirEn = (nuevo) => {
    if (nuevo !== modo) cambiarModo(nuevo)
    alternarPanel(false)
  }

  // El listado cambia de inmediato; si el Backend rechaza el orden se recarga el vigente
  const alReordenar = useCallback(
    async (idsAreas) => {
      // Una recarga en curso pisaría el orden nuevo con el anterior
      await queryClient.cancelQueries({ queryKey: CLAVES.geocercas })
      queryClient.setQueryData(CLAVES.geocercas, (g) => {
        const porId = new Map(g.areas.map((a) => [a.idArea, a]))
        return { ...g, areas: idsAreas.map((id) => porId.get(id)) }
      })
      try {
        await reordenarAreas(idsAreas)
      } catch (e) {
        await queryClient.invalidateQueries({ queryKey: CLAVES.geocercas })
        throw e
      }
    },
    [queryClient],
  )

  // La geocerca ya quedó guardada: si la recarga falla se verá en el próximo refresco
  const alGuardar = useCallback(
    async (nuevaSeleccion) => {
      await queryClient.invalidateQueries({ queryKey: CLAVES.geocercas })
      setSeleccion(nuevaSeleccion)
    },
    [queryClient],
  )

  // Tarjeta flotante sobre la máquina, zona o área seleccionada
  const popup = useMemo(() => {
    if (!seleccion || editando) return null
    if (seleccion.tipo === 'maquina') {
      const posicion = marcadores.find((p) => p.maquina.idMaquina === seleccion.id)
      const item = items.find((i) => i.maquina.idMaquina === seleccion.id)
      if (!posicion || !item) return null
      const { maquina, estado, ubicacion } = item
      return {
        clave: `maquina-${maquina.idMaquina}`,
        lngLat: posicion.lngLat,
        contenido: (
          <div className={styles.tarjeta}>
            <strong className={styles.tarjetaTitulo}>
              {maquina.nombre} · {[maquina.tipoMaquina, maquina.modelo].filter(Boolean).join(' ')}
            </strong>
            {maquina.operadorActual && <span>Operador: {maquina.operadorActual}</span>}
            {maquina.operadorActual && (
              <span className={styles.tarjetaCategoria}>
                <PuntoEstado categoria={categoriaMaquina(maquina)} className={styles.tarjetaPunto} />
                {maquina.estadoOperacional?.nombre ?? 'Sin estado operacional registrado'}
              </span>
            )}
            <span>{ubicacion}</span>
            {maquina.horometroActual !== null && <span>Horómetro: {formatoHoras.format(maquina.horometroActual)} h</span>}
            {posicion.sinDatos && (
              <span className={styles.tarjetaSinDatos}>
                Sin datos desde {haceCuantoTiempo(posicion.gps.fechaHora, ahora).toLowerCase()} · última posición{' '}
                {horaTrayecto(posicion.gps.fechaHora)}
              </span>
            )}
            {posicion.gps && !posicion.sinDatos && (
              <span>
                GPS {haceCuanto(posicion.gps.fechaHora, ahora)}
                {posicion.gps.velocidad !== null && ` · ${formatoHoras.format(posicion.gps.velocidad)} km/h`}
              </span>
            )}
            <span className={`${styles.tarjetaEstado} ${styles[estado]}`}>{ETIQUETA_ESTADO[estado]}</span>
            <div className={styles.tarjetaTrayecto} role="group" aria-label="Ver trayecto">
              <Route size={14} className={styles.tarjetaTrayectoIcono} />
              <span>Trayecto</span>
              {[
                maquina.idTurnoActual && { tipo: 'turno', etiqueta: 'Del turno' },
                { tipo: 'hoy', etiqueta: 'De hoy' },
              ]
                .filter(Boolean)
                .map(({ tipo, etiqueta }) => {
                  const activo = trayecto?.idMaquina === maquina.idMaquina && trayecto.tipo === tipo
                  return (
                    <button
                      key={tipo}
                      type="button"
                      className={`${styles.tarjetaTrayectoBoton} ${activo ? styles.tarjetaTrayectoActivo : ''}`}
                      aria-pressed={activo}
                      onClick={() => (activo ? cerrarTrayecto() : verTrayecto(maquina, tipo))}
                    >
                      {etiqueta}
                    </button>
                  )
                })}
            </div>
          </div>
        ),
      }
    }
    const geocerca =
      seleccion.tipo === 'area'
        ? areas.find((a) => a.idArea === seleccion.id)
        : zonas.find((z) => z.idZona === seleccion.id)
    if (!geocerca?.poligono || modo === 'geocercas') return null
    const maquinasDentro = marcadores.filter((p) =>
      seleccion.tipo === 'area' ? p.maquina.idAreaActual === seleccion.id : p.maquina.idZonaActual === seleccion.id,
    ).length
    return {
      clave: `${seleccion.tipo}-${seleccion.id}`,
      lngLat: puntoInterior(geocerca.poligono),
      contenido: (
        <div className={styles.tarjeta}>
          <span className={styles.tarjetaTipo}>{seleccion.tipo === 'area' ? 'Área' : 'Zona de trabajo'}</span>
          <strong className={styles.tarjetaTitulo}>{geocerca.nombre}</strong>
          {seleccion.tipo === 'zona' && <span>{nombreArea.get(geocerca.idArea)}</span>}
          {geocerca.descripcion && <TextoFormateado texto={geocerca.descripcion} />}
          <span>
            {maquinasDentro === 0 ? 'Sin máquinas operando' : `${maquinasDentro} máquina${maquinasDentro === 1 ? '' : 's'} operando`}
          </span>
        </div>
      ),
    }
  }, [seleccion, editando, marcadores, items, areas, zonas, modo, nombreArea, ahora, trayecto])

  const overlay = (
    <>
      <span className={`${styles.chip} ${styles.chipPlanta}`}>
        <span className={styles.chipPunto} />
        Planta Mina Los Colorados (MLC)
      </span>
      {/* Qué muestra la columna izquierda: la flota o, para un jefe de turno o administrador, la edición de geocercas */}
      {editor && (
        <span className={styles.modos} role="radiogroup" aria-label="Contenido del panel lateral" data-recorrido="mapa-modos">
          <button
            type="button"
            role="radio"
            aria-checked={modo === 'flota'}
            className={`${styles.modo} ${modo === 'flota' ? styles.modoActivo : ''}`}
            onClick={() => cambiarModo('flota')}
          >
            <Truck size={14} /> Flota
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={modo === 'geocercas'}
            className={`${styles.modo} ${modo === 'geocercas' ? styles.modoGeocercas : ''}`}
            onClick={() => cambiarModo('geocercas')}
          >
            <Layers size={14} /> Geocercas
          </button>
        </span>
      )}
      {sesion?.rol === 'VISOR' && (
        <span className={styles.chip} data-recorrido="solo-lectura">
          <Eye size={14} /> Solo lectura
        </span>
      )}
    </>
  )

  return (
    <div
      ref={paginaRef}
      className={`${styles.mapaPage} ${contraido ? styles.contraido : ''} ${editando ? styles.editandoGeocerca : ''} ${recorridoActivo ? styles.enRecorrido : ''}`}
      onScroll={(e) => e.target === e.currentTarget && setHojaAbierta(e.currentTarget.scrollTop > 40)}
    >
      <div id="panel-lateral-mapa" className={styles.lateral}>
        {!contraido && (
          <button
            type="button"
            className={styles.asa}
            onClick={alternarHoja}
            aria-expanded={hojaAbierta}
            aria-label={hojaAbierta ? 'Bajar la lista y ver el mapa' : 'Subir la lista'}
          >
            {hojaAbierta ? (
              <span className={styles.asaTexto}>
                <ChevronDown size={16} /> Ver mapa
              </span>
            ) : (
              <span className={styles.asaBarra} />
            )}
          </button>
        )}
        {contraido ? (
          <nav className={styles.rail} aria-label="Panel lateral contraído">
            {/* Secciones: al elegir una, el panel se expande en ella */}
            <div className={styles.railSecciones}>
              <button
                type="button"
                className={`${styles.railBoton} ${modo === 'flota' ? styles.railActivo : ''}`}
                onClick={() => abrirEn('flota')}
                aria-label={`Flota: ${items.length} equipos`}
                data-tooltip="Flota"
                data-tooltip-lado="derecha"
              >
                <span className={styles.railIcono}>
                  <Truck size={20} />
                  <span className={styles.railInsignia}>{items.length}</span>
                </span>
                <span className={styles.railTexto}>Flota</span>
              </button>
              {editor && (
                <button
                  type="button"
                  className={`${styles.railBoton} ${modo === 'geocercas' ? styles.railActivo : ''}`}
                  onClick={() => abrirEn('geocercas')}
                  aria-label={`Geocercas: ${areas.length} áreas`}
                  data-tooltip="Geocercas"
                  data-tooltip-lado="derecha"
                >
                  <span className={styles.railIcono}>
                    <Layers size={20} />
                    {!cargandoGeocercas && <span className={styles.railInsignia}>{areas.length}</span>}
                  </span>
                  <span className={styles.railTexto}>Geocercas</span>
                </button>
              )}
            </div>

            {/* Resumen del estado de la flota, visible aunque el panel esté contraído */}
            <ul className={styles.railResumen} aria-label="Resumen de la flota">
              <li className={styles.railDato} data-tooltip="Operando ahora" data-tooltip-lado="derecha" tabIndex={0}>
                <span className={`${styles.railPunto} ${styles.railOperando}`} />
                {cargandoFlota ? (
                  <Skeleton className={styles.skRailNumero} />
                ) : (
                  <span className={styles.railNumero}>{conteos.operando}</span>
                )}
                <span className={styles.visuallyHidden}>operando</span>
              </li>
              {puedeVerAlertas(sesion) && (
                <li
                  className={styles.railDato}
                  data-tooltip="Con alerta"
                  data-tooltip-detalle="Turno de más de 10 h"
                  data-tooltip-lado="derecha"
                  tabIndex={0}
                >
                  <span className={`${styles.railPunto} ${styles.railAlerta}`} />
                  {cargandoFlota ? (
                    <Skeleton className={styles.skRailNumero} />
                  ) : (
                    <span className={styles.railNumero}>{conteos.alertas}</span>
                  )}
                  <span className={styles.visuallyHidden}>con alerta</span>
                </li>
              )}
              <li className={styles.railDato} data-tooltip="Fuera de servicio" data-tooltip-lado="derecha" tabIndex={0}>
                <span className={`${styles.railPunto} ${styles.railFuera}`} />
                {cargandoFlota ? (
                  <Skeleton className={styles.skRailNumero} />
                ) : (
                  <span className={styles.railNumero}>{conteos.fuera}</span>
                )}
                <span className={styles.visuallyHidden}>fuera de servicio</span>
              </li>
            </ul>

            {/* Al pie: la leyenda del mapa, que con el panel expandido va al final de la lista */}
            <div className={styles.railInfo}>
              <button type="button" className={styles.railInfoBoton} aria-label="Leyenda del mapa" aria-describedby="leyenda-barra">
                <Info size={18} />
              </button>
              <div id="leyenda-barra" role="tooltip" className={styles.railLeyenda}>
                <LeyendaMapa conAlertas={puedeVerAlertas(sesion)} />
              </div>
            </div>
          </nav>
        ) : modo === 'geocercas' ? (
          <GeocercasPanel
            areas={areas}
            zonas={zonas}
            seleccion={seleccion}
            onSeleccionar={setSeleccion}
            mapa={mapaRef}
            destino={destinoDetalle}
            onEditando={setEditando}
            onGuardado={alGuardar}
            onVerMapa={verMapa}
            onReordenar={alReordenar}
            cargando={cargandoGeocercas}
          />
        ) : (
          <FlotaPanel
            items={visibles}
            total={items.length}
            filtro={filtro}
            onFiltro={setFiltro}
            busqueda={busqueda}
            onBusqueda={setBusqueda}
            conteos={conteos}
            seleccionada={seleccion?.tipo === 'maquina' ? seleccion.id : null}
            onSeleccionar={seleccionarMaquina}
            cargando={cargandoGeocercas || cargandoFlota}
            conAlertas={puedeVerAlertas(sesion)}
          />
        )}
      </div>

      <section ref={seccionMapaRef} className={styles.mapa} aria-label="Mapa de la planta" data-recorrido="mapa">
        {/* Un único control para contraer y expandir, siempre en el mismo lugar: la pestaña del borde.
            Mientras se dibuja una geocerca no se contrae (se perdería el dibujo) */}
        <button
          type="button"
          className={styles.alternar}
          onClick={() => alternarPanel(!contraido)}
          aria-expanded={!contraido}
          aria-controls="panel-lateral-mapa"
          aria-label={contraido ? 'Expandir panel lateral' : 'Contraer panel lateral'}
          data-tooltip={contraido ? 'Expandir panel' : 'Contraer panel'}
          data-tooltip-lado="derecha"
          data-recorrido="panel-alternar"
          disabled={!contraido && Boolean(editando)}
        >
          {contraido ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
        <MapaPlanta
          ref={mapaRef}
          areas={areas}
          zonas={zonas}
          maquinas={marcadores}
          recorrido={geojsonTrayecto}
          seleccion={seleccion}
          onSeleccionar={setSeleccion}
          editando={editando}
          popup={popup}
          overlay={overlay}
        />
        {/* Tarjeta flotante de la geocerca seleccionada (la llena GeocercasPanel con un portal) */}
        <div ref={setDestinoDetalle} className={styles.detalleGeocerca} />
        {trayecto && (
          <TrayectoMapa
            trayecto={trayecto}
            consulta={trayectoQuery}
            distanciaKm={kmTrayecto}
            conTurno={trayecto.tipo === 'turno' || Boolean(maquinaTrayecto?.idTurnoActual)}
            onTipo={(tipo) => maquinaTrayecto && verTrayecto(maquinaTrayecto, tipo)}
            onCerrar={cerrarTrayecto}
            oculta={Boolean(popup) || (modo === 'geocercas' && Boolean(seleccion || editando))}
          />
        )}
        {error && (
          <p className={styles.error} role="alert">
            <AlertCircle size={16} /> {error}
          </p>
        )}
      </section>
    </div>
  )
}

export default Mapa
