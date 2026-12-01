'use client'

import { useState } from 'react'

export const MAX_FAMILIARES = 10

/** Cuántos renglones del grupo familiar había escritos (al volver de un error o recuperar el borrador). */
function cargados(valores: Record<string, string | undefined>): number {
  let n = 0
  for (let i = 1; i <= MAX_FAMILIARES; i++) if (valores[`f${i}_apellido`]?.trim()) n = i
  return n
}

/**
 * Grupo familiar conviviente del titular, en la pantalla de apertura (solo en las leyes que lo piden).
 * Los casilleros van con prefijo "f<n>_" y se guardan como personas del grupo familiar del solicitante 1.
 */
export function BloqueFamilia({ valores }: { valores: Record<string, string | undefined> }) {
  const [renglones, setRenglones] = useState(() => cargados(valores))
  const v = (i: number, k: string) => valores[`f${i}_${k}`] ?? ''

  return (
    <section className="tarjeta grid gap-4 p-5">
      <div>
        <h2 className="text-xl">Grupo familiar que vive con el titular</h2>
        <p className="mt-1 text-sm text-tenue">
          Hijos, padres u otros familiares que viven en la casa (el cónyuge va en su recuadro). Va a la solicitud, la DDJJ y el relevamiento social.
          Si ahora no lo sabés, se puede cargar después desde la ficha.
        </p>
      </div>
      {Array.from({ length: renglones }, (_, k) => k + 1).map((i) => (
        <fieldset key={i} className="grid gap-3 rounded-lg border border-linea p-4">
          <legend className="px-1 text-sm font-semibold">Persona {i}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5"><span className="text-sm font-semibold">Apellido</span><input name={`f${i}_apellido`} defaultValue={v(i, 'apellido')} className="campo" /></label>
            <label className="grid gap-1.5"><span className="text-sm font-semibold">Nombre</span><input name={`f${i}_nombre`} defaultValue={v(i, 'nombre')} className="campo" /></label>
            <label className="grid gap-1.5"><span className="text-sm font-semibold">DNI</span><input name={`f${i}_dni`} defaultValue={v(i, 'dni')} inputMode="numeric" placeholder="Ej.: 45.123.456" className="campo" /></label>
            <label className="grid gap-1.5"><span className="text-sm font-semibold">Edad</span><input name={`f${i}_edad`} defaultValue={v(i, 'edad')} inputMode="numeric" maxLength={3} placeholder="Ej.: 15" className="campo sm:max-w-32" /></label>
            <label className="grid gap-1.5"><span className="text-sm font-semibold">Vínculo con el titular</span><input name={`f${i}_vinculo`} defaultValue={v(i, 'vinculo')} placeholder="Hijo, madre, nieta…" className="campo" /></label>
            <label className="grid gap-1.5"><span className="text-sm font-semibold">Ocupación</span><input name={`f${i}_ocupacion`} defaultValue={v(i, 'ocupacion')} placeholder="Estudiante, jubilada…" className="campo" /></label>
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {renglones < MAX_FAMILIARES && (
          <button type="button" className="boton" onClick={() => setRenglones((n) => n + 1)}>
            + Agregar {renglones ? 'otra persona' : 'una persona del grupo familiar'}
          </button>
        )}
        {renglones > 0 && (
          <button type="button" className="boton" onClick={() => setRenglones((n) => n - 1)}>Quitar la última</button>
        )}
      </div>
      {renglones > 3 && <p className="text-sm text-tenue">Los formularios de Catastro tienen lugar para 3 personas: las demás se agregan a mano en el papel.</p>}
    </section>
  )
}
