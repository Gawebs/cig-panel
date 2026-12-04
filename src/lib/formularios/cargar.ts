import 'server-only'
import type { createClient } from '@/lib/supabase/server'
import { plantillaDe, valoresDesdeFicha, type FichaExpediente, type FichaPersona, type Plantilla } from './plantillas'
import { huellaDe, type RegistroFormulario } from './huella'
import { observacionesEfectivas, type Observaciones } from '@/lib/relevamiento/observaciones'
import { datosFaltantes, type ExpedienteDatos, type PersonaDatos } from '@/lib/datos-obligatorios'

type Cliente = Awaited<ReturnType<typeof createClient>>

export type FormularioCargado = {
  exp: Record<string, unknown> & { numero_interno: string; estado: string; framework_id: string; municipality_id: string; formularios_impresos: unknown }
  personas: FichaPersona[]
  plantilla: Plantilla | null
  valores: Record<string, string>
  /** Huella de los datos actuales de la ficha: si no coincide con la impresa, el papel quedó viejo. */
  huellaActual: string
  /** Lo que falta para que el formulario salga completo. Con algo acá no se imprime. */
  faltan: string[]
  /** El último cargado de cada requisito que se dibuja dentro del formulario (croquis, fotos). */
  documentosImagen: Record<string, string>
  registro: RegistroFormulario | null
}

/** Arma los valores de un formulario desde la ficha, y dice qué le falta para poder imprimirlo. */
export async function cargarFormulario(supabase: Cliente, id: string, clave: string): Promise<FormularioCargado | null> {
  const { data: exp } = await supabase
    .from('case_files')
    .select('numero_interno, estado, framework_id, municipality_id, domicilio_inmueble, departamento, padron, ubicacion, origen_posesion, origen_posesion_detalle, fecha_inicio_posesion, fecha_apertura, datos_catastrales, valores_formularios, formularios_impresos, coordenadas, numero_expediente_catastro, tiene_documentacion_ipvdu, localities(nombre), municipalities(departamento), legal_frameworks(config, nombre_corto)')
    .eq('id', id)
    .maybeSingle()
  if (!exp) return null

  const plantilla = plantillaDe(exp.framework_id, clave)
  const [{ data: personas }, { data: relevamiento }, { data: docsImagen }] = await Promise.all([
    supabase.from('case_people').select('*').eq('case_file_id', id),
    supabase.from('field_surveys').select('fecha, observaciones, respuestas').eq('case_file_id', id).maybeSingle(),
    plantilla?.imagenes?.length
      ? supabase.from('case_documents').select('id, requisito').eq('case_file_id', id).in('requisito', [...new Set(plantilla.imagenes.map((i) => i.requisito))]).order('created_at')
      : Promise.resolve({ data: [] as { id: string; requisito: string }[] }),
  ])
  const documentosImagen = Object.fromEntries((docsImagen ?? []).map((d) => [d.requisito, d.id]))
  const registro = ((exp.formularios_impresos ?? {}) as Record<string, RegistroFormulario>)[clave] ?? null

  if (!plantilla) {
    return { exp, personas: (personas ?? []) as FichaPersona[], plantilla, valores: {}, huellaActual: '', faltan: [], documentosImagen, registro }
  }

  const ficha: FichaExpediente = {
    ...exp,
    localidad: (exp.localities as unknown as { nombre: string } | null)?.nombre ?? null,
    departamento: exp.departamento ?? (exp.municipalities as unknown as { departamento: string | null } | null)?.departamento ?? null,
    datos_catastrales: (exp.datos_catastrales ?? {}) as Record<string, string>,
    valores_formularios: (exp.valores_formularios ?? {}) as Record<string, Record<string, string>>,
    marco: ((exp.legal_frameworks as unknown as { config: { ley_provincial?: string; decreto_reglamentario?: string } } | null)?.config) ?? {},
    relevamiento: relevamiento
      ? {
          fecha: relevamiento.fecha,
          observaciones: observacionesEfectivas({
            observaciones: relevamiento.observaciones as Observaciones,
            respuestas: relevamiento.respuestas as Record<string, { texto: string }>,
          }),
        }
      : null,
  }
  const valores = valoresDesdeFicha(plantilla, ficha, (personas ?? []) as FichaPersona[])

  // Completo = todos los datos obligatorios del expediente + las fotos y el croquis que van dibujados adentro.
  const faltan = datosFaltantes(exp as unknown as ExpedienteDatos, (personas ?? []) as unknown as PersonaDatos[]).map((f) => f.texto)
  const sinCargar = new Map<string, string>()
  for (const im of plantilla.imagenes ?? []) {
    if (!documentosImagen[im.requisito] && !sinCargar.has(im.requisito)) sinCargar.set(im.requisito, im.etiqueta.replace(/^Foto del? .*/, 'Fotos del inmueble'))
  }
  for (const etiqueta of sinCargar.values()) faltan.push(`${etiqueta}: todavía no está cargado en el expediente`)

  return { exp, personas: (personas ?? []) as FichaPersona[], plantilla, valores, huellaActual: huellaDe(valores), faltan, documentosImagen, registro }
}
