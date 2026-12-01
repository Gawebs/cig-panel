/**
 * Dos personas editando lo mismo a la vez: se guarda solo lo que cambió cada una.
 * `antes` es lo que la pantalla mostraba al abrirse; `enviado`, lo que se manda; `actual`, lo que hay hoy en la base.
 * - Lo que el usuario no tocó no se escribe (así no borra lo que otro cambió mientras tanto).
 * - Si tocó un dato que otro también cambió (y a otra cosa), es un conflicto: no se pisa, se avisa.
 */
export type Valor = string | number | boolean | null | undefined

const comparable = (v: Valor) => (v === null || v === undefined ? '' : String(v)).toLowerCase().replace(/[\s.\-_/]/g, '')

export function mismo(a: Valor, b: Valor): boolean {
  return comparable(a) === comparable(b)
}

export function fusionar<T extends Record<string, Valor>>(
  enviado: T,
  antes: Record<string, Valor>,
  actual: Record<string, Valor>,
): { cambios: Partial<T>; conflictos: { campo: keyof T & string; actual: Valor; nuevo: Valor }[] } {
  const cambios: Partial<T> = {}
  const conflictos: { campo: keyof T & string; actual: Valor; nuevo: Valor }[] = []
  for (const campo of Object.keys(enviado) as (keyof T & string)[]) {
    const nuevo = enviado[campo]
    if (nuevo === undefined) continue
    if (mismo(nuevo, antes[campo])) continue // no lo tocó
    if (!mismo(actual[campo], antes[campo]) && !mismo(actual[campo], nuevo)) {
      conflictos.push({ campo, actual: actual[campo], nuevo })
      continue
    }
    cambios[campo] = nuevo
  }
  return { cambios, conflictos }
}

/** Lo que la pantalla tenía al abrirse, para mandarlo junto con el formulario (casillero oculto `_antes`). */
export function leerAntes(formData: FormData): Record<string, Valor> | null {
  const t = formData.get('_antes')
  if (typeof t !== 'string' || !t) return null
  try {
    const v = JSON.parse(t) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Valor>) : null
  } catch {
    return null
  }
}
