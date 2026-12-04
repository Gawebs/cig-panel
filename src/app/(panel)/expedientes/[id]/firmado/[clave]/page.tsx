import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CargaDocumento } from '@/components/carga-documento'
import { confirmarFirmado } from '@/actions/formularios'
import { cargarFormulario } from '@/lib/formularios/cargar'
import { obtenerContexto } from '@/lib/sesion'
import { createClient } from '@/lib/supabase/server'
import { ESTADOS, type EstadoExpediente } from '@/lib/textos'
import { VersionesAnteriores } from './anteriores'

const EDITABLES: EstadoExpediente[] = ['en_armado', 'devuelto', 'listo_para_revisar', 'observado']
type Requisito = { clave: string; paso: number; titulo: string; formulario?: string }

/**
 * Subir el formulario firmado: se imprime completo desde el sistema, se firma, y acá se le sacan fotos
 * a las hojas. Solo se acepta si el papel coincide con los datos actuales de la ficha. Si ya había un
 * firmado, el nuevo lo reemplaza y el anterior queda en "Versiones anteriores" (no se borra).
 */
export default async function SubirFirmado({ params }: { params: Promise<{ id: string; clave: string }> }) {
  const { id, clave } = await params
  const ctx = await obtenerContexto()
  const supabase = await createClient()

  const cargado = await cargarFormulario(supabase, id, clave)
  if (!cargado?.plantilla) notFound()
  const { exp, personas, registro, huellaActual } = cargado

  const ley = exp.legal_frameworks as unknown as { nombre_corto?: string; config: { requisitos: Requisito[] } }
  const requisito = ley.config.requisitos.find((r) => r.formulario === clave)
  if (!requisito) notFound()

  const { data: docs } = await supabase
    .from('case_documents')
    .select('id, nombre_archivo, paginas, tipo_prueba, firmado')
    .eq('case_file_id', id)
    .eq('requisito', requisito.clave)
    .order('created_at')

  const titular = personas.find((p) => p.rol === 'solicitante' && p.solicitante_numero === 1)
  const estado = exp.estado as EstadoExpediente
  const editable = EDITABLES.includes(estado) && ctx.roles.some((r) => ['armado', 'subdireccion', 'direccion', 'relevamiento'].includes(r))
  const desactualizado = Boolean(registro && registro.huella !== huellaActual)
  const puedeSubir = editable && Boolean(registro) && !desactualizado
  const yaCargado = (docs ?? []).length > 0
  const formulario = `/expedientes/${id}/formularios/${clave}`

  return (
    <div className="mx-auto grid max-w-xl gap-4">
      <div>
        <p className="etiqueta">{yaCargado ? 'Reemplazar formulario firmado' : 'Subir formulario firmado'}</p>
        <h1 className="text-2xl">{requisito.titulo}</h1>
        <p className="mt-1 text-tenue">
          {exp.numero_interno} · {titular ? `${titular.apellido}, ${titular.nombre}`.replace(/, $/, '') : 'Sin titular'} · {ley.nombre_corto ?? ''}
        </p>
      </div>

      <section className="tarjeta grid gap-3 p-5">
        {!editable ? (
          <p className="rounded-lg bg-aviso-suave px-3 py-2 text-sm text-aviso">
            El expediente está {ESTADOS[estado]?.texto.toLowerCase() ?? estado}: en este estado no se cargan documentos.
          </p>
        ) : !registro ? (
          <p className="rounded-lg bg-aviso-suave px-3 py-2 text-sm text-aviso">
            Este formulario todavía no se imprimió desde el sistema. Primero{' '}
            <Link href={formulario} className="font-semibold underline">completalo e imprimilo</Link>, hacelo firmar y después volvé acá.
          </p>
        ) : desactualizado ? (
          <div role="alert" className="rounded-lg border border-error bg-error-suave px-3 py-2 text-sm text-error">
            <strong>El papel impreso el {new Date(registro.fecha).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })} ya no coincide con la ficha:</strong> después se cambiaron datos.
            Hay que <Link href={formulario} className="font-semibold underline">volver a imprimirlo</Link>, hacerlo firmar y subir ese.
          </div>
        ) : yaCargado ? (
          <p className="rounded-lg bg-ok-suave px-3 py-2 text-sm text-ok">
            Ya hay un firmado cargado. Si subís otro, el nuevo pasa a ser el que va a Catastro y el anterior queda guardado en “Versiones anteriores”.
          </p>
        ) : (
          <p className="text-sm text-tenue">
            Sacale una foto a cada hoja firmada, en orden, derecha y con buena luz. Revisá que se lean las firmas y tocá Guardar: se unen en un PDF y quedan en el expediente.
          </p>
        )}
        <CargaDocumento
          expedienteId={id}
          municipioId={exp.municipality_id}
          paso={requisito.paso}
          requisito={requisito.clave}
          editable={puedeSubir}
          documentos={docs ?? []}
          sinQuitar
          alCargar={confirmarFirmado.bind(null, id, clave)}
        />
      </section>

      {(registro?.anteriores?.length ?? 0) > 0 && (
        <VersionesAnteriores expedienteId={id} formulario={clave} anteriores={registro!.anteriores!} />
      )}

      <Link href={`/expedientes/${id}?pdf=${requisito.paso}#documentos`} className="w-fit text-sm font-semibold text-azul hover:underline">
        Ver el expediente →
      </Link>
    </div>
  )
}
