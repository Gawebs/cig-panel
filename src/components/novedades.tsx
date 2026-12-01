'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { novedades, type Novedad } from '@/actions/novedades'

const CLAVE_VISTO = 'cig-novedades-visto'
const CADA = 60_000

function leerVisto(): string {
  try { return localStorage.getItem(CLAVE_VISTO) ?? '' } catch { return '' }
}

function hace(fecha: string): string {
  const min = Math.round((Date.now() - new Date(fecha).getTime()) / 60_000)
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  return new Date(fecha).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })
}

/**
 * Campanita del panel: lo que hicieron los demás (abrir expedientes, subir documentos o firmados,
 * relevamientos que llegan del celular, cambios de estado). Se revisa cada minuto mientras la pestaña está a la vista.
 */
export function Novedades() {
  const [lista, setLista] = useState<Novedad[]>([])
  const [visto, setVisto] = useState('')
  const [abierto, setAbierto] = useState(false)
  const [aviso, setAviso] = useState<Novedad | null>(null)
  const conocidas = useRef<Set<string> | null>(null)
  const caja = useRef<HTMLDivElement>(null)
  const ruta = usePathname()

  const revisar = useCallback(async () => {
    if (document.visibilityState !== 'visible') return
    try {
      const desde = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString()
      const r = await novedades(desde)
      // Lo que llega mientras la pantalla está abierta se muestra un momento abajo.
      if (conocidas.current) {
        const nueva = r.lista.find((n) => !conocidas.current!.has(n.id))
        if (nueva) setAviso(nueva)
      }
      conocidas.current = new Set(r.lista.map((n) => n.id))
      setLista(r.lista)
      // Primera vez en esta computadora: lo anterior cuenta como visto (no aparecen de golpe los avisos de 3 días).
      if (!leerVisto()) {
        const marca = r.lista[0]?.fecha ?? r.ahora
        try { localStorage.setItem(CLAVE_VISTO, marca) } catch { /* sin almacenamiento */ }
        setVisto(marca)
      }
    } catch { /* sin conexión: se reintenta en el próximo minuto */ }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lo visto se guarda en esta computadora
    setVisto(leerVisto())
    void revisar()
    const t = window.setInterval(revisar, CADA)
    document.addEventListener('visibilitychange', revisar)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', revisar) }
  }, [revisar])

  useEffect(() => {
    if (!aviso) return
    const t = window.setTimeout(() => setAviso(null), 8000)
    return () => window.clearTimeout(t)
  }, [aviso])

  // Cerrar al tocar afuera o al cambiar de pantalla.
  useEffect(() => {
    if (!abierto) return
    const fuera = (e: MouseEvent) => { if (!caja.current?.contains(e.target as Node)) setAbierto(false) }
    document.addEventListener('mousedown', fuera)
    return () => document.removeEventListener('mousedown', fuera)
  }, [abierto])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- al navegar se cierra la lista
  useEffect(() => { setAbierto(false) }, [ruta])

  const sinLeer = lista.filter((n) => !visto || n.fecha > visto).length

  const abrir = () => {
    const ahora = !abierto
    setAbierto(ahora)
    if (ahora && lista.length) {
      const ultima = lista[0].fecha
      try { localStorage.setItem(CLAVE_VISTO, ultima) } catch { /* sin almacenamiento */ }
      // Se marca como visto, pero en esta apertura siguen resaltadas las nuevas.
      window.setTimeout(() => setVisto(ultima), 4000)
    }
  }

  return (
    <div ref={caja} className="relative">
      <button
        type="button"
        onClick={abrir}
        className="relative rounded-md px-3 py-2 hover:bg-white/15"
        aria-label={sinLeer ? `Novedades: ${sinLeer} sin ver` : 'Novedades'}
        aria-expanded={abierto}
      >
        Novedades
        {sinLeer > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-error px-1 text-xs font-bold text-white">{sinLeer > 9 ? '9+' : sinLeer}</span>
        )}
      </button>
      {abierto && (
        <div className="absolute right-0 z-30 mt-1 w-[min(92vw,26rem)] overflow-hidden rounded-xl border border-linea bg-papel text-tinta shadow-lg">
          <p className="border-b border-linea px-4 py-2.5 text-sm font-semibold">Lo que hicieron los demás (últimos 3 días)</p>
          {lista.length === 0 ? (
            <p className="px-4 py-4 text-sm text-tenue">Sin novedades.</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {lista.map((n) => (
                <li key={n.id}>
                  <Link href={n.href} className={`block border-b border-linea px-4 py-2.5 text-sm hover:bg-azul-suave ${!visto || n.fecha > visto ? 'bg-azul-suave/50' : ''}`}>
                    <strong>{n.quien}</strong> {n.texto}
                    <span className="block text-xs text-tenue">{hace(n.fecha)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {aviso && !abierto && (
        <Link
          href={aviso.href}
          role="status"
          className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl border border-linea bg-papel px-4 py-3 text-sm text-tinta shadow-lg"
        >
          <strong>{aviso.quien}</strong> {aviso.texto}
        </Link>
      )}
    </div>
  )
}
