import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AlertCircle, AlertTriangle, ChevronRight, GripVertical, Layers, MapPinned, Plus, Search } from 'lucide-react'
import DistintivoArea from '../DistintivoArea/DistintivoArea.jsx'
import GeocercaDetalle from '../GeocercaDetalle/GeocercaDetalle.jsx'
import Skeleton, { AvisoCarga } from '../Skeleton/Skeleton.jsx'
import { fueraDeFaena, malUbicado } from '../../pages/Mapa/geo.js'
import * as geocercas from '../../services/geocercasService.js'
import styles from './GeocercasPanel.module.css'
import { mensajeDeError } from '../../services/errores.js'

const NOMBRE = { area: 'área', zona: 'zona' }

// En "Área 51 - Chancado Primario" con código 51 el prefijo repite el distintivo, así que la fila muestra solo el resto
const PATRON_AREA = /^área\s+(\S+)\s*[-–]\s*(.+)$/i

const nombreEnLista = (area) => {
  const m = PATRON_AREA.exec(area.nombre)
  return m && area.codigo && m[1].toLowerCase() === area.codigo.toLowerCase() ? m[2] : area.nombre
}

const FORM_VACIO = { nombre: '', descripcion: '', codigo: '', icono: '' }

// Las áreas solo se mueven en vertical, dentro de la lista
const soloVertical = ({ transform }) => ({ ...transform, x: 0 })

const nombreDe = (areas, id) => areas.find((a) => a.idArea === id)?.nombre ?? 'el área'

// Textos que dnd-kit anuncia al lector de pantalla mientras se arrastra con teclado o puntero
const accesibilidad = (areas) => ({
  screenReaderInstructions: {
    draggable:
      'Para mover el área, presiona espacio o Enter, usa las flechas arriba y abajo, y vuelve a presionar espacio o Enter para soltarla. Escape cancela.',
  },
  announcements: {
    onDragStart: ({ active }) => `Moviendo ${nombreDe(areas, active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${nombreDe(areas, active.id)} pasa a la posición de ${nombreDe(areas, over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${nombreDe(areas, active.id)} quedó en la posición de ${nombreDe(areas, over.id)}.`
        : 'Se canceló el movimiento.',
    onDragCancel: () => 'Se canceló el movimiento.',
  },
})

/**
 * Grupo del listado (área + sus zonas) que se puede arrastrar desde su asa. dnd-kit mueve el elemento con
 * un transform calculado en cada cuadro, por eso es el único estilo en línea del panel.
 */
function GrupoOrdenable({ id, nombre, ordenable, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !ordenable,
  })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`${styles.grupo} ${isDragging ? styles.arrastrando : ''}`}
    >
      {children(
        ordenable && (
          <button
            ref={setActivatorNodeRef}
            type="button"
            className={styles.asa}
            aria-label={`Mover ${nombre}`}
            data-tooltip="Arrastra para cambiar el orden"
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} />
          </button>
        ),
      )}
    </li>
  )
}

const normalizar = (texto) =>
  (texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

const FILAS_SKELETON = [1, 2, 3, 4, 5, 6]

/**
 * Edición de geocercas (JEFE_TURNO y ADMIN). Las geometrías se dibujan en el mapa con Terra Draw a través de
 * `mapa` (ref de MapaPlanta); el Backend valida que el polígono sea válido y que cada zona quede dentro
 * de su área. La geocerca seleccionada y la acción en curso se muestran en una tarjeta flotante sobre el
 * mapa (`destino`, nodo que provee la página), para que la lista conserve todo el alto del panel.
 */
function GeocercasPanel({
  areas,
  zonas,
  seleccion,
  onSeleccionar,
  mapa,
  destino,
  onEditando,
  onGuardado,
  onVerMapa,
  onReordenar,
  cargando,
}) {
  const [accion, setAccion] = useState(null)
  const [form, setForm] = useState(FORM_VACIO)
  const [error, setError] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [abiertas, setAbiertas] = useState(() => new Set())
  const [poligonoDibujado, setPoligonoDibujado] = useState(null)
  const [puntos, setPuntos] = useState(0)
  const [errorOrden, setErrorOrden] = useState(null)

  // El arrastre empieza tras mover 5px el puntero (un toque simple en el asa no hace nada); con teclado, espacio o Enter
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const alSoltar = ({ active, over }) => {
    if (!over || active.id === over.id) return
    const ids = areas.map((a) => a.idArea)
    setErrorOrden(null)
    onReordenar(arrayMove(ids, ids.indexOf(active.id), ids.indexOf(over.id))).catch((e) => setErrorOrden(mensajeDeError(e, 'No se pudo guardar el nuevo orden.')))
  }

  // Al salir del modo edición no debe quedar nada a medio dibujar
  useEffect(
    () => () => {
      mapa.current?.cancelarDibujo()
      onEditando(null)
    },
    [mapa, onEditando],
  )

  // Con el polígono ya cerrado (ajustando o llenando los datos), se sigue cada ajuste de vértices para avisar si sale de la faena
  const conPoligono = accion?.fase === 'ajustando' || accion?.fase === 'datos'
  useEffect(() => {
    if (!conPoligono) return
    return mapa.current?.observarGeometria(setPoligonoDibujado)
  }, [conPoligono, mapa])

  // Mientras se dibuja se cuentan los puntos: "Cerrar figura" se habilita con 3
  const dibujando = accion?.fase === 'dibujando'
  useEffect(() => {
    if (!dibujando) return
    return mapa.current?.observarDibujo(setPuntos)
  }, [dibujando, mapa])

  const buscar = (entidad, id) =>
    entidad === 'area' ? areas.find((a) => a.idArea === id) : zonas.find((z) => z.idZona === id)

  const seleccionado = seleccion && seleccion.tipo !== 'maquina' ? buscar(seleccion.tipo, seleccion.id) : null

  const limpiar = () => {
    mapa.current?.cancelarDibujo()
    onEditando(null)
    setAccion(null)
    setError(null)
  }

  // Al cerrar la figura (tocando el primer punto o con "Cerrar figura") se pasa a ajustar los vértices
  const empezarDibujo = () => {
    setPuntos(0)
    mapa.current.dibujar(() => setAccion((a) => a && { ...a, fase: 'ajustando' }))
  }

  // Crear es un asistente de 3 pasos (dibujar, ajustar, datos): en teléfono el formulario taparía el mapa
  // mientras se mueven los vértices, así que aparece recién al terminar la forma
  const crear = (entidad, idArea) => {
    limpiar()
    setForm(FORM_VACIO)
    // La página agranda el mapa mientras hay una geocerca en edición (id null: aún no existe)
    onEditando({ tipo: entidad, id: null })
    setAccion({ tipo: 'crear', entidad, idArea, fase: 'dibujando', pasos: 3 })
    onVerMapa()
    empezarDibujo()
  }

  const editarForma = (entidad, item, redibujar) => {
    limpiar()
    const id = entidad === 'area' ? item.idArea : item.idZona
    onEditando({ tipo: entidad, id })
    onVerMapa()
    if (redibujar || !item.poligono) {
      setAccion({ tipo: 'forma', entidad, id, fase: 'dibujando', pasos: 2 })
      empezarDibujo()
    } else {
      setAccion({ tipo: 'forma', entidad, id, fase: 'ajustando', pasos: 1 })
      mapa.current.editarForma(item.poligono)
    }
  }

  // Desde "ajustar": descarta la figura y se vuelve a marcar desde cero
  const volverADibujar = () => {
    setError(null)
    setAccion((a) => ({ ...a, fase: 'dibujando', pasos: a.tipo === 'crear' ? 3 : 2 }))
    empezarDibujo()
  }

  const irAFase = (fase) => {
    setError(null)
    setAccion((a) => ({ ...a, fase }))
  }

  const editarDatos = (entidad, item) => {
    limpiar()
    setForm({
      nombre: item.nombre,
      descripcion: item.descripcion ?? '',
      codigo: item.codigo ?? '',
      icono: item.icono ?? '',
    })
    setAccion({ tipo: 'datos', entidad, id: entidad === 'area' ? item.idArea : item.idZona })
  }

  const confirmarDesactivar = (entidad, item) => {
    limpiar()
    setAccion({ tipo: 'desactivar', entidad, id: entidad === 'area' ? item.idArea : item.idZona })
  }

  const guardar = async (event) => {
    event?.preventDefault()
    setError(null)
    const { tipo, entidad, id, idArea } = accion
    const poligono = tipo === 'crear' || tipo === 'forma' ? mapa.current.geometria() : null
    if ((tipo === 'crear' || tipo === 'forma') && !poligono) return setError('Primero dibuja el polígono en el mapa.')
    if ((tipo === 'crear' || tipo === 'datos') && !form.nombre.trim()) return setError('Ingresa un nombre.')

    const datos = { nombre: form.nombre.trim(), descripcion: form.descripcion.trim() || null }
    if (entidad === 'area') Object.assign(datos, { codigo: form.codigo.trim() || null, icono: form.icono || null })
    setGuardando(true)
    try {
      let nueva = seleccion
      if (tipo === 'crear' && entidad === 'area') {
        const { idArea: nuevaId } = await geocercas.crearArea({ ...datos, poligono })
        nueva = { tipo: 'area', id: nuevaId }
      } else if (tipo === 'crear') {
        const { idZona } = await geocercas.crearZona(idArea, { ...datos, poligono })
        nueva = { tipo: 'zona', id: idZona }
      } else if (tipo === 'forma') {
        await (entidad === 'area' ? geocercas.editarArea(id, { poligono }) : geocercas.editarZona(id, { poligono }))
      } else if (tipo === 'datos') {
        await (entidad === 'area' ? geocercas.editarArea(id, datos) : geocercas.editarZona(id, datos))
      } else if (tipo === 'desactivar') {
        await (entidad === 'area' ? geocercas.desactivarArea(id) : geocercas.desactivarZona(id))
        nueva = null
      }
      limpiar()
      await onGuardado(nueva)
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudieron guardar los cambios.'))
    } finally {
      setGuardando(false)
    }
  }

  const titulo = () => {
    if (!accion) return null
    const item = accion.id ? buscar(accion.entidad, accion.id) : null
    if (accion.tipo === 'crear') {
      const area = accion.idArea ? buscar('area', accion.idArea) : null
      return accion.entidad === 'area' ? 'Nueva área' : `Nueva zona en ${area?.nombre ?? 'el área'}`
    }
    if (accion.tipo === 'forma') return `Forma de ${item?.nombre}`
    if (accion.tipo === 'datos') return `Datos de ${item?.nombre}`
    return `¿Desactivar ${NOMBRE[accion.entidad]} ${item?.nombre}?`
  }

  const zonasDe = (idArea) => zonas.filter((z) => z.idArea === idArea)

  const seleccionar = (entidad, item) => {
    const id = entidad === 'area' ? item.idArea : item.idZona
    // Un segundo clic sobre la geocerca ya seleccionada la deselecciona
    if (seleccion?.tipo === entidad && seleccion.id === id) return onSeleccionar(null)
    onSeleccionar({ tipo: entidad, id })
    onVerMapa()
    // Una geocerca mal ubicada (lejos de la faena) no se encuadra: se redibuja sobre la mina
    if (item.poligono && !malUbicado(item.poligono)) mapa.current?.enfocar(item.poligono)
  }

  const alternar = (idArea) =>
    setAbiertas((prev) => {
      const sig = new Set(prev)
      if (sig.has(idArea)) sig.delete(idArea)
      else sig.add(idArea)
      return sig
    })

  // En la lista basta un ícono; el detalle de la tarjeta flotante explica el problema
  const aviso = (item) => {
    const motivo = !item.poligono ? 'Sin polígono' : fueraDeFaena(item.poligono) ? 'Fuera de la faena' : null
    return (
      motivo && (
        <span className={styles.aviso} data-tooltip={motivo}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span className={styles.visuallyHidden}>{motivo}</span>
        </span>
      )
    )
  }

  const conProblema = [...areas, ...zonas].filter((g) => !g.poligono || fueraDeFaena(g.poligono)).length

  // Un área aparece si coincide su nombre o el de alguna de sus zonas; en ese caso se muestran solo las zonas que coinciden
  const termino = normalizar(busqueda.trim())
  const grupos = areas
    .map((a) => {
      const propias = zonasDe(a.idArea)
      if (!termino) return { area: a, zonas: propias }
      const coincideArea = normalizar(a.nombre).includes(termino) || normalizar(a.codigo) === termino
      const coincidentes = propias.filter((z) => normalizar(z.nombre).includes(termino))
      if (!coincideArea && coincidentes.length === 0) return null
      return { area: a, zonas: coincideArea ? propias : coincidentes }
    })
    .filter(Boolean)

  const idAreaSeleccionada =
    seleccion?.tipo === 'area' ? seleccion.id : seleccion?.tipo === 'zona' ? buscar('zona', seleccion.id)?.idArea : null

  // Con una búsqueda la lista está filtrada, y durante una acción el orden no debe cambiar bajo el formulario
  const ordenable = !termino && !accion && areas.length > 1

  const estaAbierta = (idArea) => Boolean(termino) || abiertas.has(idArea) || idAreaSeleccionada === idArea

  return (
    <aside className={styles.geocercasPanel}>
      <header className={styles.header}>
        <h2 className={styles.title}>
          <Layers size={18} className={styles.titleIcon} />
          Geocercas
        </h2>
        <button type="button" className={styles.primario} onClick={() => crear('area')} disabled={guardando}>
          <Plus size={16} /> Nueva área
        </button>
      </header>

      {destino &&
        createPortal(
          <GeocercaDetalle
            accion={accion}
            titulo={titulo()}
            form={form}
            onForm={setForm}
            error={error}
            guardando={guardando}
            onGuardar={guardar}
            fueraDeFaena={conPoligono && fueraDeFaena(poligonoDibujado)}
            onCancelar={limpiar}
            puntos={puntos}
            onDeshacerPunto={() => mapa.current?.deshacerPunto()}
            onCerrarFigura={() => mapa.current?.cerrarFigura()}
            onVolverADibujar={volverADibujar}
            onContinuar={() => irAFase('datos')}
            onAtras={() => irAFase('ajustando')}
            geocerca={seleccionado}
            tipo={seleccion?.tipo}
            onCerrar={() => onSeleccionar(null)}
            onEditarForma={(redibujar) => editarForma(seleccion.tipo, seleccionado, redibujar)}
            onEditarDatos={() => editarDatos(seleccion.tipo, seleccionado)}
            onNuevaZona={() => crear('zona', seleccionado.idArea)}
            onDesactivar={() => confirmarDesactivar(seleccion.tipo, seleccionado)}
          />,
          destino,
        )}

      {areas.length > 0 && (
        <div className={styles.herramientas}>
          <label className={styles.search}>
            <Search size={16} className={styles.searchIcon} />
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Buscar área o zona…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </label>
          <p className={styles.resumen}>
            {areas.length} {areas.length === 1 ? 'área' : 'áreas'} · {zonas.length}{' '}
            {zonas.length === 1 ? 'zona' : 'zonas'}
            {conProblema > 0 && (
              <span className={styles.resumenAviso}>
                <AlertTriangle size={13} /> {conProblema} por revisar
              </span>
            )}
          </p>
        </div>
      )}

      {errorOrden && (
        <p className={styles.errorOrden} role="alert">
          <AlertCircle size={15} /> {errorOrden}
        </p>
      )}

      <DndContext
        sensors={sensores}
        collisionDetection={closestCenter}
        modifiers={[soloVertical]}
        onDragEnd={alSoltar}
        accessibility={accesibilidad(areas)}
      >
        <SortableContext items={grupos.map((g) => g.area.idArea)} strategy={verticalListSortingStrategy}>
          {cargando && <AvisoCarga texto="Cargando geocercas…" />}
          <ul className={styles.lista}>
            {cargando &&
              FILAS_SKELETON.map((n) => (
                <li key={n} className={styles.skFila} aria-hidden="true">
                  <Skeleton className={styles.skDistintivo} />
                  <Skeleton className={styles.skNombre} />
                </li>
              ))}
            {!cargando && areas.length === 0 && (
              <li className={styles.vacio}>Aún no hay áreas. Crea la primera con “Nueva área”.</li>
            )}
            {areas.length > 0 && grupos.length === 0 && (
              <li className={styles.vacio}>Ninguna área o zona coincide con “{busqueda.trim()}”.</li>
            )}
            {grupos.map(({ area: a, zonas: zonasArea }) => {
              const abierta = estaAbierta(a.idArea)
              const total = zonasDe(a.idArea).length
              return (
                <GrupoOrdenable key={a.idArea} id={a.idArea} nombre={a.nombre} ordenable={ordenable}>
                  {(asa) => (
                    <>
                      <div
                        className={`${styles.fila} ${seleccion?.tipo === 'area' && seleccion.id === a.idArea ? styles.itemActivo : ''}`}
                      >
                        <button
                          type="button"
                          className={`${styles.toggle} ${abierta ? styles.toggleAbierto : ''}`}
                          onClick={() => alternar(a.idArea)}
                          disabled={total === 0 || Boolean(termino)}
                          aria-expanded={total > 0 ? abierta : undefined}
                          aria-label={abierta ? `Ocultar zonas de ${a.nombre}` : `Mostrar zonas de ${a.nombre}`}
                        >
                          {total > 0 && <ChevronRight size={16} className={styles.chevron} />}
                        </button>
                        <button
                          type="button"
                          className={styles.item}
                          onClick={() => seleccionar('area', a)}
                          data-tooltip={a.nombre}
                          data-tooltip-lado="derecha"
                          data-tooltip-recortado={nombreEnLista(a) === a.nombre ? true : undefined}
                        >
                          <DistintivoArea codigo={a.codigo} icono={a.icono} />
                          <span className={styles.itemNombre}>{nombreEnLista(a)}</span>
                          {aviso(a)}
                          {total > 0 && (
                            <span className={styles.conteo} data-tooltip={`${total} ${total === 1 ? 'zona' : 'zonas'}`}>
                              {total}
                            </span>
                          )}
                        </button>
                        {asa}
                      </div>
                      {abierta && zonasArea.length > 0 && (
                        <ul className={styles.sublista}>
                          {zonasArea.map((z) => (
                            <li key={z.idZona}>
                              <button
                                type="button"
                                className={`${styles.item} ${styles.itemZona} ${
                                  seleccion?.tipo === 'zona' && seleccion.id === z.idZona ? styles.itemActivo : ''
                                }`}
                                onClick={() => seleccionar('zona', z)}
                                data-tooltip={z.nombre}
                                data-tooltip-lado="derecha"
                                data-tooltip-recortado
                              >
                                <MapPinned size={14} className={styles.iconoZona} />
                                <span className={styles.itemNombre}>{z.nombre}</span>
                                {aviso(z)}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </GrupoOrdenable>
              )
            })}
          </ul>
        </SortableContext>
      </DndContext>
    </aside>
  )
}

export default GeocercasPanel
