'use client'

import { useState } from 'react'
import { enlaceVersionAnterior } from '@/actions/formularios'

/** Firmados reemplazados: ya no van a Catastro, pero se pueden ver. */
export function VersionesAnteriores(props: {
  expedienteId: string
  formulario: string
  anteriores: { ruta: string; cargado: string; reemplazado: string }[]
}) {
  const [error, setError] = useState('')
  const ver = async (ruta: string) => {
    setError('')
    const ventana = window.open('', '_blank')
    const { url, error: e } = await enlaceVersionAnterior(props.expedienteId, props.formulario, ruta)
    if (url && ventana) ventana.location.href = url
    else {
      ventana?.close()
      setError(e ?? 'No se pudo abrir.')
    }
  }
  // Armada a mano y en hora de Argentina: así sale igual en el servidor y en el navegador.
  const fecha = (iso: string) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
    )
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
  }

  return (
    <section className="tarjeta grid gap-2 p-5">
      <h2 className="text-lg">Versiones anteriores</h2>
      <p className="text-sm text-tenue">Firmados que se reemplazaron. Ya no van a Catastro; quedan guardados como respaldo.</p>
      <ul className="grid gap-1 text-sm">
        {[...props.anteriores].reverse().map((a) => (
          <li key={a.ruta} className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => ver(a.ruta)} className="text-azul underline-offset-2 hover:underline">Ver</button>
            <span className="text-tenue">cargado el {fecha(a.cargado)} · reemplazado el {fecha(a.reemplazado)}</span>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </section>
  )
}
