/** Huella de los valores impresos: si cambia, el papel firmado ya no coincide con la ficha. */
export function huellaDe(valores: Record<string, string>): string {
  const texto = JSON.stringify(Object.keys(valores).sort().map((k) => [k, valores[k].trim()]))
  let h = 5381
  for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/** Lo que se guarda en `case_files.formularios_impresos[clave]`. */
export type RegistroFormulario = {
  /** Huella y fecha de la última impresión. */
  huella: string
  fecha: string
  /** Firmado vigente: se cargó escaneando el papel impreso con esta huella. */
  firmado?: { fecha: string; huella: string; documento: string }
  /** Firmados reemplazados: el archivo se conserva en el depósito y se puede ver desde "Subir firmado". */
  anteriores?: { ruta: string; nombre: string | null; cargado: string; reemplazado: string }[]
}
