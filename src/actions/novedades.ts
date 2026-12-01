'use server'

import { obtenerContexto } from '@/lib/sesion'
import { createClient } from '@/lib/supabase/server'
import { ESTADOS, type EstadoExpediente } from '@/lib/textos'

export interface Novedad {
  id: string
  fecha: string
  texto: string
  quien: string
  expedienteId: string
  numero: string
  /** Adónde lleva: la pestaña del expediente donde está lo nuevo. */
  href: string
}

type Requisito = { clave: string; titulo: string; paso: number }

/**
 * Lo que hicieron los demás en el municipio desde `desde`: expedientes abiertos, documentos subidos,
 * relevamientos que llegaron del celular y cambios de estado. Lo propio no se avisa.
 */
export async function novedades(desde: string): Promise<{ lista: Novedad[]; ahora: string }> {
  const ctx = await obtenerContexto()
  const ahora = new Date().toISOString()
  if (!ctx.municipio) return { lista: [], ahora }
  const fecha = new Date(desde)
  // Nunca más de 3 días para atrás (una computadora que no se abrió en semanas no trae todo).
  const minimo = new Date(Date.now() - 3 * 24 * 3600 * 1000)
  const corte = (Number.isNaN(fecha.getTime()) || fecha < minimo ? minimo : fecha).toISOString()
  const muni = ctx.municipio.id
  const yo = ctx.userId

  const supabase = await createClient()
  const [abiertos, docs, relev, eventos, perfiles, leyes] = await Promise.all([
    supabase.from('case_files').select('id, numero_interno, created_by, created_at').eq('municipality_id', muni).gt('created_at', corte).neq('created_by', yo).limit(30),
    supabase.from('case_documents').select('id, case_file_id, requisito, paso, created_by, created_at, case_files!inner(numero_interno, municipality_id, framework_id)').eq('case_files.municipality_id', muni).gt('created_at', corte).neq('created_by', yo).order('created_at', { ascending: false }).limit(60),
    supabase.from('field_surveys').select('id, case_file_id, relevador, estado, updated_at, case_files!inner(numero_interno, municipality_id)').eq('case_files.municipality_id', muni).gt('updated_at', corte).neq('relevador', yo).limit(30),
    supabase.from('case_events').select('id, case_file_id, a_estado, actor, created_at, case_files!inner(numero_interno)').eq('municipality_id', muni).gt('created_at', corte).neq('actor', yo).not('a_estado', 'is', null).limit(30),
    supabase.from('profiles').select('id, nombre'),
    supabase.from('legal_frameworks').select('id, config'),
  ])

  const nombre = new Map((perfiles.data ?? []).map((p) => [p.id as string, (p.nombre as string) || 'Alguien']))
  const quien = (id: string | null) => (id ? nombre.get(id) ?? 'Alguien' : 'Alguien')
  const requisitos = new Map<string, Requisito>()
  for (const l of leyes.data ?? []) {
    for (const r of ((l.config as { requisitos?: Requisito[] })?.requisitos ?? [])) requisitos.set(`${l.id}/${r.clave}`, r)
  }
  const numeroDe = (x: unknown) => (x as { numero_interno: string } | null)?.numero_interno ?? ''

  const lista: Novedad[] = []
  for (const e of abiertos.data ?? []) {
    lista.push({ id: `a-${e.id}`, fecha: e.created_at, quien: quien(e.created_by), texto: `abrió el expediente ${e.numero_interno}`, expedienteId: e.id, numero: e.numero_interno, href: `/expedientes/${e.id}` })
  }

  // Varias hojas o documentos del mismo tipo seguidos en un expediente: un solo aviso.
  const agrupados = new Map<string, Novedad>()
  for (const d of docs.data ?? []) {
    const exp = d.case_files as unknown as { numero_interno: string; framework_id: string }
    const clave = `${d.case_file_id}/${d.requisito}/${d.created_by}`
    if (agrupados.has(clave)) continue
    const req = requisitos.get(`${exp.framework_id}/${d.requisito}`)
    const titulo = String(req?.titulo ?? String(d.requisito).replace(/_/g, ' ')).replace(/^./, (c: string) => c.toLowerCase())
    agrupados.set(clave, {
      id: `d-${d.id}`, fecha: d.created_at, quien: quien(d.created_by), texto: `subió ${titulo} en ${exp.numero_interno}`,
      expedienteId: d.case_file_id, numero: exp.numero_interno, href: `/expedientes/${d.case_file_id}?pdf=${d.paso}`,
    })
  }
  lista.push(...agrupados.values())

  for (const r of relev.data ?? []) {
    const numero = numeroDe(r.case_files)
    lista.push({
      id: `r-${r.id}-${r.updated_at}`, fecha: r.updated_at, quien: quien(r.relevador),
      texto: `${r.estado === 'completo' ? 'terminó' : 'avanzó con'} el relevamiento de ${numero}`,
      expedienteId: r.case_file_id, numero, href: `/expedientes/${r.case_file_id}/relevamiento`,
    })
  }

  for (const ev of eventos.data ?? []) {
    const numero = numeroDe(ev.case_files)
    const estado = ESTADOS[ev.a_estado as EstadoExpediente]?.texto ?? ev.a_estado
    lista.push({ id: `e-${ev.id}`, fecha: ev.created_at, quien: quien(ev.actor), texto: `pasó ${numero} a “${estado}”`, expedienteId: ev.case_file_id, numero, href: `/expedientes/${ev.case_file_id}` })
  }

  lista.sort((a, b) => b.fecha.localeCompare(a.fecha))
  return { lista: lista.slice(0, 40), ahora }
}
