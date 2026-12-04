import Link from 'next/link'
import { notFound } from 'next/navigation'
import { obtenerContexto } from '@/lib/sesion'
import { createClient } from '@/lib/supabase/server'
import { PLANTILLAS } from '@/lib/formularios/plantillas'
import { cargarFormulario } from '@/lib/formularios/cargar'
import { EditorFormulario } from './editor'
import { PasosExpediente } from '@/components/pasos-expediente'

const EDITABLES = ['en_armado', 'devuelto', 'listo_para_revisar', 'observado']
// Paso 2 del armado: los formularios que salen llenos con los datos iniciales, en este orden.
// El relevamiento social no va acá: se completa después de la visita y se abre desde el paso 3.
const ORDEN = ['solicitud', 'ddjj', 'anexo_i']

export default async function PaginaFormulario({ params }: { params: Promise<{ id: string; clave: string }> }) {
  const { id, clave } = await params
  const ctx = await obtenerContexto()
  const supabase = await createClient()

  const cargado = await cargarFormulario(supabase, id, clave)
  if (!cargado) notFound()
  const { exp, plantilla, valores, faltan, documentosImagen, registro, personas } = cargado

  if (!plantilla) {
    return (
      <div className="grid gap-3">
        <Link href={`/expedientes/${id}`} className="text-sm text-azul hover:underline">← {exp.numero_interno}</Link>
        <h1 className="text-2xl">Este formulario no corresponde a esta ley</h1>
        <p className="text-tenue">Volvé a la ficha y abrí los formularios desde la lista de lo que pide Catastro.</p>
      </div>
    )
  }

  const editable = EDITABLES.includes(exp.estado) && ctx.roles.some((r) => ['armado', 'subdireccion', 'direccion', 'relevamiento'].includes(r))

  // El Anexo I solo hace falta con más de 2 solicitantes: si no, Atrás y Continuar lo saltean.
  const solicitantes = personas.filter((p) => p.rol === 'solicitante').length
  const aplica = (c: string) => Boolean(PLANTILLAS[`${exp.framework_id}/${c}`]) && (c !== 'anexo_i' || solicitantes > 2)
  const enPaso2 = ORDEN.includes(clave)
  const siguienteClave = enPaso2 ? ORDEN.slice(ORDEN.indexOf(clave) + 1).find(aplica) : undefined
  const siguiente = siguienteClave
    ? { href: `/expedientes/${id}/formularios/${siguienteClave}`, texto: `Continuar: ${PLANTILLAS[`${exp.framework_id}/${siguienteClave}`].titulo}` }
    : { href: `/expedientes/${id}`, texto: 'Seguir al paso 3: subir documentos' }
  const anteriorClave = enPaso2 ? ORDEN.slice(0, Math.max(0, ORDEN.indexOf(clave))).reverse().find(aplica) : undefined
  const anterior = anteriorClave
    ? { href: `/expedientes/${id}/formularios/${anteriorClave}`, texto: `Atrás: ${PLANTILLAS[`${exp.framework_id}/${anteriorClave}`].titulo}` }
    : enPaso2
      ? { href: `/expedientes/${id}/datos-iniciales`, texto: 'Atrás: paso 1 (datos iniciales)' }
      : { href: `/expedientes/${id}`, texto: 'Volver al paso 3 (documentos)' }

  return (
    <div className="grid gap-4">
      <PasosExpediente expedienteId={id} actual={enPaso2 ? 2 : 3} primerFormulario={ORDEN.find(aplica) ?? 'solicitud'} />
      <div>
        <Link href={`/expedientes/${id}`} className="text-sm text-azul hover:underline">← {exp.numero_interno}</Link>
        <h1 className="mt-1 text-3xl">{plantilla.titulo}</h1>
        <p className="text-tenue">
          Es el formulario original de Catastro. Los datos salen de la ficha del expediente: si corregís algo acá, se corrige en la ficha y en todos los formularios.
        </p>
      </div>
      <EditorFormulario expedienteId={id} numero={exp.numero_interno} plantilla={plantilla} valoresFicha={valores} editable={editable} impreso={registro} documentosImagen={documentosImagen} siguiente={siguiente} anterior={anterior} faltan={faltan} />
    </div>
  )
}
