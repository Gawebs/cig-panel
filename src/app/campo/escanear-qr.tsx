'use client'

import { useRef, useState } from 'react'
import { leerQr } from '@/lib/escaneo'

/**
 * Botón para subir un formulario ya firmado: se le saca una foto al código QR de la hoja y se abre
 * la pantalla para cargarlo en su expediente. Necesita señal (el documento se sube en el momento).
 */
export function EscanearQr({ enLinea }: { enLinea: boolean }) {
  const entrada = useRef<HTMLInputElement>(null)
  const [estado, setEstado] = useState<{ tipo: 'leyendo' | 'error'; texto: string } | null>(null)

  const leer = async (lista: File[]) => {
    const foto = lista[0]
    if (!foto) return
    setEstado({ tipo: 'leyendo', texto: 'Leyendo el código…' })
    const texto = await leerQr(foto).catch(() => null)
    const ruta = texto ? /\/q\/[A-Za-z0-9-]{1,40}\/[a-z]{1,3}$/.exec(texto)?.[0] : null
    if (!ruta) {
      setEstado({ tipo: 'error', texto: 'No se pudo leer el código. Acercá el celular al cuadradito de arriba a la derecha de la hoja, que llene la foto, y probá de nuevo.' })
      return
    }
    window.location.assign(ruta)
  }

  return (
    <div className="mb-3 grid gap-1.5">
      <input ref={entrada} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); void leer(f); e.target.value = '' }} />
      <button type="button" disabled={!enLinea || estado?.tipo === 'leyendo'} onClick={() => entrada.current?.click()} className="boton w-full">
        Subir un formulario firmado (escanear el QR)
      </button>
      {!enLinea && <p className="text-xs text-tenue">Para subir un formulario firmado hace falta señal.</p>}
      {estado && <p className={`text-sm ${estado.tipo === 'error' ? 'text-error' : 'text-azul'}`}>{estado.texto}</p>}
    </div>
  )
}
