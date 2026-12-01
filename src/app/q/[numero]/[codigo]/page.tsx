import { notFound, redirect } from 'next/navigation'
import { FORMULARIO_DE_CODIGO } from '@/lib/formularios/qr'
import { obtenerContexto } from '@/lib/sesion'
import { createClient } from '@/lib/supabase/server'

/** Dirección corta del código QR impreso en los formularios: lleva a subir ese formulario ya firmado. */
export default async function CodigoQr({ params }: { params: Promise<{ numero: string; codigo: string }> }) {
  const { numero, codigo } = await params
  const formulario = FORMULARIO_DE_CODIGO[codigo]
  if (!formulario || !/^[A-Za-z0-9-]{1,40}$/.test(numero)) notFound()

  const ctx = await obtenerContexto()
  const supabase = await createClient()
  const { data } = await supabase
    .from('case_files')
    .select('id, municipality_id')
    .eq('numero_interno', numero.toUpperCase())
    .limit(5)
  // Si el número existiera en dos municipios, primero el que está elegido.
  const exp = (data ?? []).find((e) => e.municipality_id === ctx.municipio?.id) ?? data?.[0]
  if (!exp) notFound()
  redirect(`/expedientes/${exp.id}/firmado/${formulario}`)
}
