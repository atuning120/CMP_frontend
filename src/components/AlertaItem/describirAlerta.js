import { AlarmClockOff, AlertTriangle, BatteryLow, Layers, Wrench } from 'lucide-react'
import { formatearDuracion } from '../../pages/Historial/fechas.js'

// Con esto o menos la alerta de batería baja se muestra en rojo: el GPS está por apagarse
const BATERIA_CRITICA = 10

const minutosEntre = (desde, hasta) => ((hasta ? new Date(hasta).getTime() : Date.now()) - new Date(desde).getTime()) / 60000

// "Mantención / Falla Mecánica Inesperada" -> "Falla Mecánica Inesperada": la categoría ya la dice el tipo de alerta
const nombreEstadoSinCategoria = (nombre) => nombre.replace(/^[^/]+\/\s*/, '')

// Mantención o falla que marcó el operador (en rojo en el mapa): activa mientras la máquina siga en ese estado
function describirDetencion(alerta) {
  const { detencion, turno } = alerta
  const activa = turno.estado === 'EN_CURSO' && !detencion.fin
  const duracion = formatearDuracion(minutosEntre(detencion.inicio, detencion.fin))
  const etiqueta = activa ? `Detenida hace ${duracion}` : `Detenida ${duracion}`
  return {
    tipo: 'Mantención o falla',
    icono: Wrench,
    tono: 'peligro',
    activa,
    frase: { antes: '', despues: ` reportó ${nombreEstadoSinCategoria(detencion.estado)} en ` },
    etiqueta: activa ? `Activa · ${etiqueta}` : etiqueta,
    ubicacion: [alerta.area, alerta.zona].filter(Boolean).join(' · '),
    jornada: null,
  }
}

// GPS con batería baja (solo panel web): activa mientras no lo carguen o lo saquen de la máquina
function describirBateria(alerta) {
  const { gps } = alerta
  const activa = !gps.fin
  const actual = gps.bateriaActual ?? gps.bateria
  const duracion = formatearDuracion(minutosEntre(alerta.fecha, gps.fin))
  return {
    tipo: 'Batería baja de GPS',
    icono: BatteryLow,
    tono: activa && actual <= BATERIA_CRITICA ? 'peligro' : 'aviso',
    activa,
    frase: { antes: 'Batería baja en el GPS de ', despues: '' },
    etiqueta: activa ? `Activa · ${actual} % · cárgalo antes de que se apague` : `Bajó a ${gps.bateria} % · terminó tras ${duracion}`,
    ubicacion: '',
    jornada: null,
  }
}

/**
 * Lo que muestran la lista y los avisos de una alerta (igual que AlertaCard de la app móvil): icono, tono, si sigue
 * activa (turno o jornada extendidos que siguen abiertos, o máquina que sigue detenida: los que todavía requieren
 * acción), la frase de qué pasó (en partes, para resaltar operador y máquina) y la etiqueta con el estado.
 */
export function describirAlerta(alerta) {
  if (alerta.tipo === 'MANTENCION' && alerta.detencion) return describirDetencion(alerta)
  if (alerta.tipo === 'BATERIA_BAJA' && alerta.gps) return describirBateria(alerta)
  const { turno } = alerta
  const esCierreAutomatico = alerta.tipo === 'CIERRE_AUTOMATICO'
  const jornada = alerta.tipo === 'JORNADA_EXTENDIDA' ? (alerta.jornada ?? null) : null
  const activa = !esCierreAutomatico && turno.estado === 'EN_CURSO'
  const duracion = formatearDuracion(minutosEntre(turno.horaInicio, turno.horaTermino))
  const pasoLas10 = activa ? 'lleva más de 10 h' : 'superó las 10 h'

  const frase = esCierreAutomatico
    ? { antes: 'Se cerró automáticamente el turno de ', despues: ' en ' }
    : jornada
      ? { antes: '', despues: ` ${pasoLas10} de jornada sumando turnos; ahora en ` }
      : { antes: '', despues: ` ${pasoLas10} de turno en ` }

  const etiqueta = esCierreAutomatico
    ? `Cierre automático tras ${duracion} · posible olvido de cierre`
    : jornada
      ? `${formatearDuracion(jornada.horas * 60)} en ${jornada.turnos} turnos${activa ? ' y sigue trabajando' : ''}`
      : activa
        ? `Turno abierto hace ${duracion}`
        : `Turno de ${duracion}${turno.estado === 'CERRADO_AUTO' ? ' · se cerró automáticamente' : ''}`

  return {
    // Qué tipo de alerta es, en palabras: el icono y el color lo dicen solo a la vista
    tipo: esCierreAutomatico ? 'Cierre automático' : jornada ? 'Jornada extendida' : 'Turno extendido',
    icono: esCierreAutomatico ? AlarmClockOff : jornada ? Layers : AlertTriangle,
    tono: esCierreAutomatico ? 'peligro' : 'aviso',
    activa,
    frase,
    etiqueta: activa ? `Activa · ${etiqueta}` : etiqueta,
    ubicacion: [alerta.area, alerta.zona].filter(Boolean).join(' · '),
    jornada,
  }
}

// El sistema cerró el turno sin horómetro final: el jefe de turno puede regularizarlo desde la alerta
export const faltaHorometroFinal = (alerta) => alerta.tipo === 'CIERRE_AUTOMATICO' && alerta.turno.horometroFinal == null

// La frase completa en texto plano (avisos emergentes y lectores de pantalla)
export function textoAlerta(alerta) {
  const { frase } = describirAlerta(alerta)
  return `${frase.antes}${alerta.operador ?? ''}${frase.despues}${alerta.maquina.nombre}`
}
