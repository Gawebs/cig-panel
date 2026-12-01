'use client'

import { textoError } from '@/lib/errores'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  borrarRelevamiento, expedienteDeApertura, idReal, listarAperturas,
  estaPendiente, guardarExpedientes, listarExpedientes, listarRelevamientos, pedirAlmacenamientoPersistente,
  type AperturaCampo, type ExpedienteCampo, type RelevamientoCampo,
} from '@/lib/campo/almacen'
import { sincronizarPendientes } from '@/lib/campo/sincronizar'
import { Relevamiento } from './relevamiento'
import { nombrePropio } from '@/lib/ortografia'
import { EscanearQr } from './escanear-qr'
import { NuevoExpedienteCampo, guardarConfigCampo, leerConfigCampo, type ConfigCampo } from './nuevo'

const LEYES: Record<string, string> = { ley_pierri: 'Pierri', ley_5670: 'La Milagrosa', ley_8162: 'Menem' }
const ROLES_CAMPO = ['relevamiento', 'armado', 'subdireccion', 'direccion']
const ROLES_APERTURA = ['armado', 'subdireccion', 'direccion']
const ESTADOS_EDITABLES = ['en_armado', 'devuelto', 'listo_para_revisar', 'observado']

function useEnLinea() {
  const [enLinea, setEnLinea] = useState(true)
  useEffect(() => {
    const actualizar = () => setEnLinea(navigator.onLine)
    actualizar()
    window.addEventListener('online', actualizar)
    window.addEventListener('offline', actualizar)
    return () => {
      window.removeEventListener('online', actualizar)
      window.removeEventListener('offline', actualizar)
    }
  }, [])
  return enLinea
}

/** Trae del servidor los expedientes en armado de los municipios del usuario y los guarda para usar sin señal. */
async function traerExpedientes(): Promise<{ lista?: ExpedienteCampo[]; error?: string; sinSesion?: boolean }> {
  const supabase = createClient()
  const { data: usuario } = await supabase.auth.getUser()
  if (!usuario.user) return { sinSesion: true }
  const { data: membresias } = await supabase.from('memberships').select('municipality_id, roles').eq('user_id', usuario.user.id)
  const municipios = (membresias ?? []).filter((m) => (m.roles as string[]).some((r) => ROLES_CAMPO.includes(r))).map((m) => m.municipality_id)
  if (!municipios.length) return { error: 'Tu usuario no tiene permiso para relevar.' }
  // Leyes del municipio y permiso para abrir expedientes: se guardan para poder abrir sin señal.
  const principal = (membresias ?? []).find((m) => m.municipality_id === municipios[0])
  const { data: marcos } = await supabase
    .from('municipality_frameworks')
    .select('legal_frameworks(id, nombre_corto, config)')
    .eq('municipality_id', municipios[0])
    .eq('activo', true)
  const leyes = (marcos ?? []).map((m) => {
    const l = m.legal_frameworks as unknown as { id: string; nombre_corto: string; config: { grupo_familiar?: boolean } }
    return { id: l.id, nombre: l.nombre_corto, grupoFamiliar: Boolean(l.config?.grupo_familiar) }
  }).sort((a, b) => (a.id === 'ley_pierri' ? -1 : b.id === 'ley_pierri' ? 1 : a.nombre.localeCompare(b.nombre)))
  if (leyes.length) guardarConfigCampo({ municipioId: municipios[0], puedeAbrir: ((principal?.roles ?? []) as string[]).some((r) => ROLES_APERTURA.includes(r)), leyes })
  const { data, error } = await supabase
    .from('case_files')
    .select('id, municipality_id, numero_interno, framework_id, domicilio_inmueble, assigned_to, neighborhoods(nombre), case_people(id, rol, solicitante_numero, apellido, nombre), field_surveys(id)')
    .in('municipality_id', municipios)
    .in('estado', ESTADOS_EDITABLES)
    .order('created_at', { ascending: false })
    .limit(300)
  if (error) return { error: textoError(error) }
  const lista = (data ?? []).map((e) => {
    const personas = (e.case_people ?? []) as { id: string; rol: string; solicitante_numero: number; apellido: string; nombre: string }[]
    const titular = personas.find((p) => p.rol === 'solicitante' && p.solicitante_numero === 1)
    const barrio = e.neighborhoods as unknown as { nombre: string } | null
    const rel = e.field_surveys as unknown as { id: string }[] | { id: string } | null
    return {
      id: e.id,
      municipioId: e.municipality_id,
      numero: e.numero_interno,
      ley: e.framework_id,
      titular: titular ? `${titular.apellido}, ${titular.nombre}`.replace(/, $/, '') : 'Sin titular',
      titularId: titular?.id ?? null,
      domicilio: e.domicilio_inmueble,
      barrio: barrio?.nombre ?? null,
      asignadoAMi: e.assigned_to === usuario.user!.id,
      relevamientoId: Array.isArray(rel) ? (rel[0]?.id ?? null) : (rel?.id ?? null),
    } satisfies ExpedienteCampo
  })
  await guardarExpedientes(lista)
  return { lista }
}

export function AppCampo() {
  const enLinea = useEnLinea()
  const [expedientes, setExpedientes] = useState<ExpedienteCampo[]>([])
  const [relevamientos, setRelevamientos] = useState<RelevamientoCampo[]>([])
  const [elegido, setElegido] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error' | 'info'; texto: string } | null>(null)
  // Relevamientos guardados en el celular de expedientes que ya no existen (se borraron).
  const [borrados, setBorrados] = useState<string[]>([])
  // En una computadora (mouse y pantalla ancha) esta app muestra lo guardado en esa computadora, no lo del relevador.
  const [enCompu, setEnCompu] = useState(false)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- se mide una vez, solo existe en el navegador
    setEnCompu(window.matchMedia('(pointer: fine) and (min-width: 900px)').matches)
  }, [])
  const [sinSesion, setSinSesion] = useState(false)
  const [subiendo, setSubiendo] = useState(false)
  const [cargado, setCargado] = useState(false)
  const [aperturas, setAperturas] = useState<AperturaCampo[]>([])
  const [config, setConfig] = useState<ConfigCampo | null>(null)
  const [creando, setCreando] = useState(false)

  const recargarLocal = useCallback(async () => {
    const [e, r, a] = await Promise.all([listarExpedientes(), listarRelevamientos(), listarAperturas()])
    // Los abiertos en el celular (todavía sin número) van primero.
    setExpedientes([...a.sort((x, y) => y.creado - x.creado).map(expedienteDeApertura), ...e.filter((x) => !a.some((ap) => ap.expedienteId === x.id))])
    setRelevamientos(r)
    setAperturas(a)
    setConfig(leerConfigCampo())
    setCargado(true)
  }, [])

  const sincronizar = useCallback(async () => {
    if (!navigator.onLine) return
    const pendientes = (await listarRelevamientos()).filter(estaPendiente)
    const nuevos = await listarAperturas()
    if (!pendientes.length && !nuevos.length) return
    setSubiendo(true)
    setAviso({ tipo: 'info', texto: nuevos.length ? 'Abriendo en el sistema los expedientes nuevos…' : `Subiendo ${pendientes.length === 1 ? 'un relevamiento' : `${pendientes.length} relevamientos`}…` })
    try {
      const nums = Object.fromEntries((await listarExpedientes()).map((e) => [e.id, e.numero]))
      const { subidos, errores, sinConexion, borrados: deBorrados, abiertos } = await sincronizarPendientes(nums)
      setBorrados(deBorrados)
      const textoAbiertos = abiertos.length ? `${abiertos.length === 1 ? 'Expediente abierto en el sistema' : 'Expedientes abiertos en el sistema'}: ${abiertos.join(', ')}. ` : ''
      if (sinConexion) setAviso({ tipo: 'info', texto: `${textoAbiertos}No hay conexión con el servidor. Lo cargado queda guardado en el celular y se sube cuando vuelva la señal.` })
      else if (errores.length) setAviso({ tipo: 'error', texto: textoAbiertos + errores.join(' · ') })
      else if (subidos || abiertos.length) setAviso({ tipo: 'ok', texto: textoAbiertos + (subidos ? (subidos === 1 ? 'Relevamiento subido al expediente.' : `${subidos} relevamientos subidos.`) : '') })
      else setAviso(null)
      // Los recién abiertos ya tienen número: se trae la lista del sistema.
      if (abiertos.length) await traerExpedientes().catch(() => null)
    } finally {
      setSubiendo(false)
      await recargarLocal()
    }
  }, [recargarLocal])

  const actualizarDesdeServidor = useCallback(async () => {
    if (!navigator.onLine) return
    const r = await traerExpedientes().catch(() => ({ error: 'Sin conexión con el servidor.' }) as const)
    if ('sinSesion' in r && r.sinSesion) setSinSesion(true)
    else if ('error' in r && r.error && !/fetch|network|conexión/i.test(r.error)) setAviso({ tipo: 'error', texto: r.error })
    await recargarLocal()
    await sincronizar()
  }, [recargarLocal, sincronizar])

  // Inicio: datos guardados en el celular primero; después, si hay señal, lo nuevo del servidor.
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
    }
    pedirAlmacenamientoPersistente()
    const leerUrl = () => setElegido(new URLSearchParams(window.location.search).get('e'))
    leerUrl()
    window.addEventListener('popstate', leerUrl)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde el almacenamiento del celular
    recargarLocal().then(actualizarDesdeServidor)
    return () => window.removeEventListener('popstate', leerUrl)
  }, [recargarLocal, actualizarDesdeServidor])

  // Al volver la señal, sube lo pendiente.
  useEffect(() => {
    window.addEventListener('online', sincronizar)
    return () => window.removeEventListener('online', sincronizar)
  }, [sincronizar])

  const abrir = (id: string | null) => {
    const url = id ? `/campo?e=${id}` : '/campo'
    window.history.pushState(null, '', url)
    setElegido(id)
    setCreando(false)
    window.scrollTo(0, 0)
  }

  const pendientes = relevamientos.filter(estaPendiente).length + aperturas.length
  // Un expediente abierto en el celular cambia de id al crearse en el sistema: se sigue mostrando el mismo.
  const expediente = expedientes.find((e) => e.id === elegido) ?? (elegido ? expedientes.find((e) => e.id === idReal(elegido)) : undefined)

  const filtrados = expedientes
    .filter((e) => {
      const q = busqueda.trim().toLowerCase()
      return !q || [e.numero, e.titular, e.domicilio, e.barrio].some((x) => x?.toLowerCase().includes(q))
    })
    .sort((a, b) => Number(b.asignadoAMi) - Number(a.asignadoAMi))

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="degrade sticky top-0 z-20 text-white shadow">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          {expediente || creando ? (
            <button onClick={() => abrir(null)} className="-ml-2 rounded-md px-2 py-1 text-2xl leading-none hover:bg-white/15" aria-label="Volver a la lista">‹</button>
          ) : null}
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-wider opacity-85">Relevamiento</p>
            <p className="truncate font-titulo text-lg leading-tight">{creando ? 'Nuevo expediente' : expediente ? `${expediente.numero} · ${expediente.titular}` : 'Expedientes para visitar'}</p>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${enLinea ? 'bg-white/20' : 'bg-black/30'}`}>
            {enLinea ? 'Con señal' : 'Sin señal'}
          </span>
        </div>
        {(pendientes > 0 || subiendo) && (
          <div className="bg-black/15">
            <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-1.5 text-sm">
              <span>{subiendo ? 'Subiendo…' : `${pendientes} sin subir${enLinea ? '' : ': se suben solos cuando haya señal'}`}</span>
              {enLinea && !subiendo && <button onClick={sincronizar} className="rounded bg-white/20 px-2 py-0.5 font-semibold">Subir ahora</button>}
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-4">
        {aviso && (
          <p
            role="status"
            className={`mb-3 rounded-lg px-3 py-2 text-sm ${aviso.tipo === 'ok' ? 'bg-ok-suave text-ok' : aviso.tipo === 'error' ? 'bg-error-suave text-error' : 'bg-azul-suave text-azul'}`}
          >
            {aviso.texto}
          </p>
        )}
        {enCompu && (
          <div role="note" className="mb-3 grid gap-1 rounded-lg border border-azul bg-azul-suave px-3 py-2 text-sm text-azul">
            <p>
              <strong>Esta es la aplicación del celular.</strong> En esta computadora se ve solo lo que se cargó en esta computadora, no lo que hizo el relevador en la calle.
              El relevamiento se hace desde el celular.
            </p>
            <a href={elegido ? `/expedientes/${elegido}/relevamiento` : '/expedientes'} className="w-fit font-semibold underline">
              {elegido ? 'Ver lo que cargó el relevador en este expediente →' : 'Ir a los expedientes para ver lo que cargó el relevador →'}
            </a>
          </div>
        )}
        {borrados.length > 0 && (
          <div role="alert" className="mb-3 grid gap-2 rounded-lg bg-aviso-suave px-3 py-2 text-sm text-aviso">
            <p>
              <strong>{borrados.length === 1 ? 'Hay un relevamiento' : `Hay ${borrados.length} relevamientos`} en este celular de un expediente que ya no existe</strong> (se borró del sistema, por ejemplo uno de prueba).
              No se puede subir. Si no lo necesitás, descartalo.
            </p>
            <button
              type="button"
              className="boton min-h-9 w-fit text-sm"
              onClick={async () => {
                for (const id of borrados) await borrarRelevamiento(id)
                setBorrados([])
                setAviso({ tipo: 'ok', texto: 'Listo: se quitó del celular.' })
                await recargarLocal()
              }}
            >
              Descartar
            </button>
          </div>
        )}
        {sinSesion && (
          <p className="mb-3 rounded-lg bg-aviso-suave px-3 py-2 text-sm">
            Tu sesión venció. Lo que está en el celular no se pierde. <a href="/ingresar" className="font-semibold underline">Ingresá de nuevo</a> para subirlo.
          </p>
        )}

        {creando && config ? (
          <NuevoExpedienteCampo
            config={config}
            alCancelar={() => abrir(null)}
            alGuardar={async (a, relevarAhora) => {
              await recargarLocal()
              abrir(relevarAhora ? a.id : null)
              setAviso({ tipo: 'ok', texto: `Expediente de ${nombrePropio(a.titular.apellido)} guardado en el celular. ${navigator.onLine ? 'Se está abriendo en el sistema.' : 'Se abre en el sistema cuando haya señal.'}` })
              sincronizar()
            }}
          />
        ) : expediente ? (
          <Relevamiento key={elegido ?? expediente.id} expediente={expediente} enLinea={enLinea} alGuardar={recargarLocal} alTerminar={() => { abrir(null); sincronizar() }} />
        ) : (
          <>
            {config?.puedeAbrir && (
              <button type="button" onClick={() => { setCreando(true); window.scrollTo(0, 0) }} className="boton-principal mb-3 w-full">
                + Nuevo expediente
              </button>
            )}
            <EscanearQr enLinea={enLinea} />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por número, titular, domicilio o barrio"
              className="campo mb-3"
              aria-label="Buscar expediente"
            />
            {!cargado ? (
              <p className="text-tenue">Cargando…</p>
            ) : filtrados.length === 0 ? (
              <p className="tarjeta p-4 text-tenue">
                {expedientes.length === 0
                  ? enLinea ? 'No hay expedientes en armado para relevar.' : 'Todavía no hay expedientes guardados en este celular. Abrí la aplicación una vez con señal.'
                  : 'Ningún expediente coincide con la búsqueda.'}
              </p>
            ) : (
              <ul className="grid gap-2">
                {filtrados.map((e) => {
                  const rel = relevamientos.find((r) => r.expedienteId === e.id)
                  return (
                    <li key={e.id}>
                      <button onClick={() => abrir(e.id)} className="tarjeta flex w-full items-start gap-3 p-3 text-left hover:border-azul">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold">{e.titular}</p>
                          <p className="text-sm text-tenue">{[e.domicilio, e.barrio].filter(Boolean).join(' · ') || 'Sin domicilio cargado'}</p>
                          <p className="mt-1 text-xs text-tenue">{e.numero} · {LEYES[e.ley] ?? e.ley}{e.provisorio ? ' · Abierto en este celular, sin subir' : e.asignadoAMi ? ' · Asignado a vos' : ''}</p>
                        </div>
                        {rel && (
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${rel.estado === 'completo' ? 'bg-ok-suave text-ok' : 'bg-aviso-suave text-aviso'}`}>
                            {rel.estado === 'completo' ? (estaPendiente(rel) ? 'Terminado, sin subir' : 'Terminado') : 'Empezado'}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="mt-6 text-center text-xs text-tenue">
              Todo lo que cargás queda guardado en este celular aunque no haya señal, y se sube solo cuando vuelve la conexión.
            </p>
          </>
        )}
      </main>
    </div>
  )
}
