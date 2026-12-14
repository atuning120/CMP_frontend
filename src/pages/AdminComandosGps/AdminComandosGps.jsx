import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Info, LoaderCircle, RotateCcw, Send, SquareTerminal, TriangleAlert } from 'lucide-react'
import DialogoConfirmacion from '../../components/DialogoConfirmacion/DialogoConfirmacion.jsx'
import PestanasAdmin from '../../components/PestanasAdmin/PestanasAdmin.jsx'
import Skeleton, { AvisoCarga } from '../../components/Skeleton/Skeleton.jsx'
import { CLAVES, errorSinDatos, useComandosGps, useDispositivosGps } from '../../hooks/consultas.js'
import {
  comandoDelicado,
  CONSULTAS_RAPIDAS,
  demoraRespuesta,
  enviarComandoGps,
  estadoComando,
  formatearMomento,
  haceCuanto,
  normalizarComando,
} from '../../services/gpsService.js'
import { mensajeDeError } from '../../services/errores.js'
import styles from './AdminComandosGps.module.css'

const SIN_DATOS = []
const FILAS_SKELETON = [1, 2, 3]
// Lo que cabe en el paquete que recibe el GPS
const LARGO_MAXIMO = 200

// Clase de cada tono de estadoComando (borde del comando y color del chip)
const TONOS = { ok: styles.tonoOk, espera: styles.tonoEspera, alerta: styles.tonoAlerta, error: styles.tonoError }

const etiquetaGps = (d) => `${d.maquina?.nombre ?? 'Sin máquina'} · ${d.imei}${d.activo ? '' : ' (de baja)'}`

/**
 * Comandos a los GPS (solo ADMIN): el mismo texto que por SMS (STATUS#, MODE,2,60,0,1,0,0,1#…), pero por la conexión
 * que el GPS ya tiene con el adaptador, sin gastar SMS. El Backend lo guarda, el adaptador lo entrega cuando el equipo
 * se conecta y la respuesta aparece en el historial (se refresca solo mientras haya comandos esperando).
 */
function AdminComandosGps() {
  const queryClient = useQueryClient()
  const dispositivosQuery = useDispositivosGps()
  const dispositivos = dispositivosQuery.data ?? SIN_DATOS
  // '' = ninguno elegido: el historial muestra todos
  const [idGps, setIdGps] = useState('')
  const comandosQuery = useComandosGps(idGps ? Number(idGps) : null)
  const comandos = comandosQuery.data ?? SIN_DATOS
  const errorHistorial = errorSinDatos(comandosQuery)
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  // Comando que reinicia o reconfigura el GPS, esperando confirmación
  const [confirmando, setConfirmando] = useState(null)

  const gps = dispositivos.find((d) => String(d.idGps) === idGps) ?? null

  const mandar = async (comando) => {
    setEnviando(true)
    setError(null)
    try {
      await enviarComandoGps(gps.idGps, comando)
      setTexto('')
      await queryClient.invalidateQueries({ queryKey: CLAVES.comandosGps })
    } catch (err) {
      setError(mensajeDeError(err, 'No se pudo enviar el comando.'))
    } finally {
      setEnviando(false)
    }
  }

  const alEnviar = (e) => {
    e.preventDefault()
    const comando = normalizarComando(texto)
    if (!gps || !comando || enviando) return
    if (!comando.endsWith('#')) {
      setError('El comando debe terminar en #, por ejemplo STATUS#')
      return
    }
    if (comandoDelicado(comando)) setConfirmando(comando)
    else mandar(comando)
  }

  const repetir = (c) => {
    setIdGps(String(c.gps.idGps))
    setTexto(c.texto)
    setError(null)
  }

  const renderComando = (c) => {
    const estado = estadoComando(c.estado)
    const demora = demoraRespuesta(c.enviado, c.respondido)
    return (
      <li key={c.idComando} className={`${styles.comando} ${TONOS[estado.tono]}`}>
        <div className={styles.cabecera}>
          <code className={styles.texto}>{c.texto}</code>
          <span className={`${styles.chip} ${TONOS[estado.tono]}`}>
            {estado.abierto && c.estado !== 'SIN_RESPUESTA' && <LoaderCircle size={13} className={styles.girando} aria-hidden="true" />}
            {estado.etiqueta}
          </span>
        </div>
        <p className={styles.datos}>
          {!idGps && `${c.gps.maquina ?? 'Sin máquina'} · ${c.gps.imei} · `}
          {formatearMomento(c.creado)}
          {c.usuario && ` · ${c.usuario}`}
          {demora && ` · respondió en ${demora}`}
        </p>
        {c.respuesta && (
          <pre className={styles.respuesta} aria-label={c.estado === 'RECHAZADO' ? 'Motivo del rechazo' : 'Respuesta del GPS'}>
            {c.respuesta}
          </pre>
        )}
        {c.estado === 'SIN_RESPUESTA' && (
          <p className={styles.ayuda}>El GPS no contestó en 5 minutos. Si contesta más tarde, la respuesta igual aparece aquí.</p>
        )}
        {(c.estado === 'SIN_RESPUESTA' || c.estado === 'EXPIRADO') && (
          <div className={styles.botones}>
            <button type="button" className={styles.accion} onClick={() => repetir(c)}>
              <RotateCcw size={15} aria-hidden="true" /> Volver a escribirlo
            </button>
          </div>
        )}
      </li>
    )
  }

  return (
    <section className={styles.adminComandosGps}>
      <PestanasAdmin />

      <header className={styles.header}>
        <h1 className={styles.title}>
          <SquareTerminal size={22} className={styles.titleIcon} aria-hidden="true" />
          Comandos GPS
        </h1>
        <p className={styles.subtitle}>Consulta o configura los GPS con el mismo texto que por SMS, sin gastar SMS.</p>
      </header>

      <p className={styles.nota}>
        <Info size={16} className={styles.notaIcono} aria-hidden="true" />
        El comando viaja por la conexión que el GPS tiene con el servidor. Si el GPS está detenido puede estar dormido: el
        comando espera hasta que vuelva a conectarse (máximo 24 h). SERVER, APN y FACTORY no se pueden mandar desde aquí
        porque podrían dejar el GPS sin conexión: esos, por SMS.
      </p>

      <form className={styles.consola} onSubmit={alEnviar}>
        <label className={styles.campo}>
          <span className={styles.etiqueta}>GPS</span>
          <select
            className={styles.select}
            value={idGps}
            onChange={(e) => {
              setIdGps(e.target.value)
              setError(null)
            }}
            disabled={dispositivosQuery.isPending}
          >
            <option value="">{dispositivosQuery.isPending ? 'Cargando los GPS…' : 'Elige un GPS…'}</option>
            {dispositivos.map((d) => (
              <option key={d.idGps} value={d.idGps}>
                {etiquetaGps(d)}
              </option>
            ))}
          </select>
        </label>
        {gps && (
          <p className={styles.estadoGps}>
            {gps.ultimaPosicion
              ? `Último dato: ${haceCuanto(gps.ultimaPosicion.fechaHora, dispositivosQuery.dataUpdatedAt).toLowerCase()}${
                  typeof gps.ultimaPosicion.bateria === 'number' ? ` · batería ${gps.ultimaPosicion.bateria} %` : ''
                }`
              : 'Este GPS todavía no ha enviado posiciones.'}
          </p>
        )}

        <div className={styles.atajos} role="group" aria-label="Consultas rápidas">
          {CONSULTAS_RAPIDAS.map((c) => (
            <button
              key={c.texto}
              type="button"
              className={styles.atajo}
              onClick={() => setTexto(c.texto)}
              disabled={!gps}
              data-tooltip={c.descripcion}
            >
              {c.texto}
            </button>
          ))}
        </div>

        <div className={styles.fila}>
          <input
            className={styles.input}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Por ejemplo STATUS# o MODE,2,60,0,1,0,0,1#"
            maxLength={LARGO_MAXIMO}
            spellCheck={false}
            autoComplete="off"
            aria-label="Comando"
            disabled={!gps}
          />
          <button type="submit" className={styles.primario} disabled={!gps || !texto.trim() || enviando}>
            {enviando ? <LoaderCircle size={18} className={styles.girando} aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
            Enviar
          </button>
        </div>

        {error && (
          <p className={styles.error} role="alert">
            <AlertCircle size={16} aria-hidden="true" /> {error}
          </p>
        )}
      </form>

      <h2 className={styles.subtitulo}>{gps ? `Historial de ${gps.maquina?.nombre ?? gps.imei}` : 'Últimos comandos de todos los GPS'}</h2>

      {errorHistorial && (
        <p className={styles.error} role="alert">
          <AlertCircle size={16} aria-hidden="true" /> {errorHistorial}
        </p>
      )}

      {comandosQuery.isPending ? (
        <>
          <AvisoCarga texto="Cargando los comandos…" />
          <ul className={styles.comandos}>
            {FILAS_SKELETON.map((n) => (
              <li key={n} className={styles.comando}>
                <Skeleton className={styles.skTitulo} />
                <Skeleton className={styles.skLinea} />
              </li>
            ))}
          </ul>
        </>
      ) : comandos.length ? (
        <ul className={styles.comandos} aria-live="polite">
          {comandos.map(renderComando)}
        </ul>
      ) : (
        !errorHistorial && <p className={styles.vacio}>{gps ? 'Todavía no se le han mandado comandos a este GPS.' : 'Todavía no hay comandos.'}</p>
      )}

      {confirmando && (
        <DialogoConfirmacion
          titulo={confirmando === 'RESET#' ? '¿Reiniciar el GPS?' : '¿Cambiar la configuración del GPS?'}
          mensaje={
            confirmando === 'RESET#'
              ? `${gps?.maquina?.nombre ?? gps?.imei} se reinicia y deja de reportar unos minutos hasta volver a conectarse.`
              : `Se manda ${confirmando} a ${gps?.maquina?.nombre ?? gps?.imei}. Cambia cada cuánto reporta y cuánto le dura la batería.`
          }
          icono={<TriangleAlert size={20} />}
          textoConfirmar="Enviar"
          onConfirmar={() => {
            const comando = confirmando
            setConfirmando(null)
            mandar(comando)
          }}
          onCancelar={() => setConfirmando(null)}
        />
      )}
    </section>
  )
}

export default AdminComandosGps
