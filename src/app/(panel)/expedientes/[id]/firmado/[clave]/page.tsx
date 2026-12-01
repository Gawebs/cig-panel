import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CargaDocumento } from '@/components/carga-documento'
import { obtenerContexto } from '@/lib/sesion'
import { createClient } from '@/lib/supabase/server'
import { ESTADOS, type EstadoExpediente } from '@/lib/textos'

const EDITABLES: EstadoExpediente[] = ['en_armado', 'devuelto', 'listo_para_revisar', 'observado']
type Requisito = { clave: string; paso: number; titulo: string; formulario?: string }

/**
 * Se llega escaneando el código QR impreso en el formulario: muestra de qué expediente y formulario es,
 * y deja sacar fotos de las hojas firmadas para subirlas al lugar que les corresponde.
 */
export default async function SubirFirmado({ params }: { params: Promise<{ id: string; clave: string }> }) {
  const { id, clave } = await params
  const ctx = await obtenerContexto()
  const supabase = await createClient()

  const { data: exp } = await supabase
    .from('case_files')
    .select('id, numero_interno, estado, municipality_id, legal_frameworks(nombre_corto, config), case_people(rol, solicitante_numero, apellido, nombre)')
    .eq('id', id)
    .maybeSingle()
  if (!exp) notFound()

  const ley = exp.legal_frameworks as unknown as { nombre_corto: string; config: { requisitos: Requisito[] } }
  const requisito = ley.config.requisitos.find((r) => r.formulario === clave)
  if (!requisito) notFound()

  const { data: docs } = await supabase
    .from('case_documents')
    .select('id, nombre_archivo, paginas, tipo_prueba, firmado')
    .eq('case_file_id', id)
    .eq('requisito', requisito.clave)
    .order('created_at')

  const personas = (exp.case_people ?? []) as { rol: string; solicitante_numero: number; apellido: string; nombre: string }[]
  const titular = personas.find((p) => p.rol === 'solicitante' && p.solicitante_numero === 1)
  const estado = exp.estado as EstadoExpediente
  const editable = EDITABLES.includes(estado) && ctx.roles.some((r) => ['armado', 'subdireccion', 'direccion', 'relevamiento'].includes(r))
  const yaCargado = (docs ?? []).length > 0

  return (
    <div className="mx-auto grid max-w-xl gap-4">
      <div>
        <p className="etiqueta">Subir formulario firmado</p>
        <h1 className="text-2xl">{requisito.titulo}</h1>
        <p className="mt-1 text-tenue">
          {exp.numero_interno} · {titular ? `${titular.apellido}, ${titular.nombre}`.replace(/, $/, '') : 'Sin titular'} · {ley.nombre_corto}
        </p>
      </div>

      <section className="tarjeta grid gap-3 p-5">
        {yaCargado ? (
          <p className="rounded-lg bg-ok-suave px-3 py-2 text-sm text-ok">
            Este formulario ya tiene un firmado cargado. Si el nuevo lo reemplaza, quitá el anterior después de subirlo.
          </p>
        ) : (
          <p className="text-sm text-tenue">
            Sacale una foto a cada hoja firmada, en orden, derecha y con buena luz. Revisá que se lean las firmas y tocá Guardar: se unen en un PDF y quedan en el expediente.
          </p>
        )}
        {!editable && (
          <p className="rounded-lg bg-aviso-suave px-3 py-2 text-sm text-aviso">
            El expediente está {ESTADOS[estado]?.texto.toLowerCase() ?? estado}: en este estado no se cargan documentos.
          </p>
        )}
        <CargaDocumento
          expedienteId={exp.id}
          municipioId={exp.municipality_id}
          paso={requisito.paso}
          requisito={requisito.clave}
          editable={editable}
          documentos={docs ?? []}
        />
      </section>

      <Link href={`/expedientes/${exp.id}?pdf=${requisito.paso}`} className="w-fit text-sm font-semibold text-azul hover:underline">
        Ver el expediente →
      </Link>
    </div>
  )
}
