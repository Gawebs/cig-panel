'use server'

import { mensajeValidacion, textoError } from '@/lib/errores'
import { nombrePropio, oracion, soloNumeros } from '@/lib/ortografia'
import { normalizarCuil } from '@/lib/dni'
import { completarBarrioDeLaLey } from '@/lib/barrio-ley'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { obtenerContexto, tieneRol } from '@/lib/sesion'
import type { AperturaCampo } from '@/lib/campo/almacen'
import { fusionar, leerAntes, type Valor } from '@/lib/fusion'

z.config(z.locales.es())

export type Resultado = { error?: string; ok?: string; id?: string; valores?: Record<string, string> } | undefined

/** Devuelve lo que se escribió, para que el formulario no se vacíe cuando hay un error. */
function conValores(formData: FormData, error: string): Resultado {
  const valores: Record<string, string> = {}
  formData.forEach((v, k) => { if (typeof v === 'string' && !k.startsWith('$ACTION')) valores[k] = v })
  return { error, valores }
}

const texto = (max = 120) => z.string().trim().max(max)
// Nombres, apellidos, ciudades y domicilios se guardan con mayúscula inicial (ver ortografia.ts).
const propio = (max = 120) => opcional(max).transform((v) => (v ? nombrePropio(v) : v))
// El DNI se acepta con puntos o espacios ("28.123.456") y se guarda solo con los números.
const dniCampo = z.string().optional()
  .transform((v) => (v === undefined ? undefined : soloNumeros(v.trim()) || null))
  .refine((v) => !v || /^\d{7,8}$/.test(v), 'El DNI tiene que tener 7 u 8 números.')
// Campo que la pantalla puede no mandar: si no viene, no se toca (undefined no se envía a la base);
// si viene vacío, se guarda como null.
const opcional = (max = 120) =>
  z.string().trim().max(max).optional().transform((v) => (v === undefined ? undefined : v === '' ? null : v))

/** Datos catastrales que vienen en el formulario (los que no vienen no se tocan; vacío = se borra). */
function catastralesDelFormulario(formData: FormData, previos: Record<string, string> = {}): Record<string, string> {
  const salida = { ...previos }
  for (const k of CLAVES_CATASTRALES) {
    if (!formData.has(k)) continue
    const v = String(formData.get(k) ?? '').trim().slice(0, 60)
    if (v) salida[k] = v
    else delete salida[k]
  }
  return salida
}

/** Inmueble y posesión cargados en la pantalla de apertura (los que no vienen no se tocan). */
function inmuebleDelFormulario(formData: FormData): { error?: string; campos: Record<string, string | boolean | null> } {
  const campos: Record<string, string | boolean | null> = {}
  const f = (k: string) => (formData.has(k) ? String(formData.get(k) ?? '').trim() : undefined)
  const domicilio = f('domicilio_inmueble')
  if (domicilio !== undefined) campos.domicilio_inmueble = nombrePropio(domicilio).slice(0, 160) || null
  const origen = f('origen_posesion')
  if (origen !== undefined) {
    if (origen && origen !== 'compra' && origen !== 'otro') return { error: 'Elegí cómo empezó la posesión.', campos }
    campos.origen_posesion = origen || null
    campos.origen_posesion_detalle = origen === 'otro' ? (f('origen_posesion_detalle') ?? '').slice(0, 200) || null : null
  }
  // En la apertura se pide solo el año: se guarda como 1 de enero y los formularios imprimen solo el año.
  const anio = f('anio_inicio_posesion')
  if (anio !== undefined) {
    if (anio && (!/^\d{4}$/.test(anio) || Number(anio) < 1900 || Number(anio) > new Date().getFullYear())) {
      return { error: 'El año de inicio de la posesión no es válido (ej.: 2005).', campos }
    }
    campos.fecha_inicio_posesion = anio ? `${anio}-01-01` : null
  }
  const fecha = f('fecha_inicio_posesion')
  if (fecha !== undefined) {
    if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: 'La fecha de inicio de la posesión no es válida.', campos }
    campos.fecha_inicio_posesion = fecha || null
  }
  const localidad = f('locality_id')
  if (localidad !== undefined) {
    if (localidad && !/^[0-9a-f-]{36}$/i.test(localidad)) return { error: 'Elegí la localidad de la lista.', campos }
    campos.locality_id = localidad || null
  }
  const ipvdu = f('tiene_documentacion_ipvdu')
  if (ipvdu !== undefined) campos.tiene_documentacion_ipvdu = ipvdu === 'true' ? true : ipvdu === 'false' ? false : null
  return { campos }
}

const esquemaApertura = z.object({
  ley: z.enum(['ley_pierri', 'ley_5670', 'ley_8162']),
  apellido: texto().min(1, 'Falta el apellido del titular.').transform(nombrePropio),
  nombre: texto().transform(nombrePropio),
  dni: dniCampo,
  estado_civil: z.enum(['', 'soltero', 'casado', 'viudo', 'divorciado', 'conviviente']),
  padron: opcional(20),
  padron_confirmacion: opcional(20),
  // CUIL y domicilio: se completan solos al escanear el DNI, o a mano
  cuil: opcional(20)
    .transform((v) => (v ? normalizarCuil(v) : v))
    .refine((v) => !v || /^\d{2}-\d{7,8}-\d$/.test(v), 'El CUIL va con guiones: 20-12345678-3.'),
  telefono: opcional(30),
  correo: opcional(120).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'El correo no es válido: revisalo (ejemplo: nombre@gmail.com).'),
  ciudad: propio(80),
  sexo: z.enum(['', 'F', 'M', 'X']).optional(),
  fecha_nacimiento: opcional(10).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Fecha de nacimiento inválida.'),
  domicilio: propio(160),
  origen_datos: z.string().optional(),
})

export async function abrirExpediente(_prev: Resultado, formData: FormData): Promise<Resultado> {
  const ctx = await obtenerContexto()
  if (!ctx.municipio || !tieneRol(ctx, 'armado', 'subdireccion', 'direccion')) {
    return conValores(formData, 'Tu usuario no puede abrir expedientes.')
  }

  const datos = esquemaApertura.safeParse(Object.fromEntries(formData))
  if (!datos.success) return conValores(formData, mensajeValidacion(datos.error))
  const d = datos.data
  const inmueble = inmuebleDelFormulario(formData)
  if (inmueble.error) return conValores(formData, inmueble.error)

  // Catastro no deja corregir el padrón después de presentado: se confirma dos veces.
  if (d.padron && d.padron !== d.padron_confirmacion) {
    return conValores(formData, 'Los dos padrones no coinciden. Revisalos: Catastro no deja corregirlo después.')
  }

  // El grupo familiar se revisa antes de abrir: si algo está mal, no queda un expediente a medias.
  const familia = familiaresDelFormulario(formData, [d.dni, String(formData.get('c_dni') ?? '')])
  if (familia.error) return conValores(formData, familia.error)

  const supabase = await createClient()
  const { data: id, error } = await supabase.rpc('abrir_expediente', {
    p_municipality: ctx.municipio.id,
    p_framework: d.ley,
    p_padron: d.padron ?? '',
    p_titular: {
      apellido: d.apellido, nombre: d.nombre, dni: d.dni ?? '', estado_civil: d.estado_civil,
      cuil: d.cuil ?? '', sexo: d.sexo ?? '', fecha_nacimiento: d.fecha_nacimiento ?? '', domicilio: d.domicilio ?? '',
      origen_datos: (() => { try { return JSON.parse(d.origen_datos || '{}') } catch { return {} } })(),
    },
  })
  if (error) return conValores(formData, `No se pudo abrir el expediente: ${textoError(error)}`)

  const { data: titular } = await supabase
    .from('case_people')
    .select('id')
    .eq('case_file_id', id)
    .eq('rol', 'solicitante')
    .eq('solicitante_numero', 1)
    .single()

  // Teléfono, correo y ciudad no los recibe abrir_expediente: se guardan aparte en el titular.
  if (titular?.id && (d.telefono || d.ciudad || d.correo)) {
    await supabase.from('case_people').update({ telefono: d.telefono ?? null, ciudad: d.ciudad ?? null, correo: d.correo ?? null }).eq('id', titular.id)
  }

  // Datos catastrales pegados o escritos al abrir (circunscripción, sección, manzana, parcela, matrícula...).
  const catastrales = catastralesDelFormulario(formData)
  if (Object.keys(catastrales).length || Object.keys(inmueble.campos).length) {
    await supabase.from('case_files').update({ ...inmueble.campos, ...(Object.keys(catastrales).length ? { datos_catastrales: catastrales } : {}) }).eq('id', id)
  }

  // La Milagrosa y Menem son de un solo barrio: se pone solo, con su localidad.
  await completarBarrioDeLaLey(supabase, { id, framework_id: d.ley, municipality_id: ctx.municipio.id, neighborhood_id: null, locality_id: null })

  // Si el cónyuge no se pudo guardar, el expediente igual queda abierto (volver a enviar abriría otro):
  // la ficha avisa que falta cargarlo.
  const conyuge = await guardarConyuge(id, formData)
  for (const f of familia.personas) await guardarPersona(id, undefined, f)

  revalidatePath('/')
  // La pantalla sube las fotos del DNI (si hay) y después navega a la ficha.
  const { data: abierto } = await supabase.from('case_files').select('numero_interno').eq('id', id).single()
  return { ok: 'Expediente abierto.', id: `${id}|${titular?.id ?? ''}|${ctx.municipio.id}|${conyuge.id ?? ''}|${abierto?.numero_interno ?? ''}` }
}

const esquemaPersona = z.object({
  id: z.string().uuid().optional().or(z.literal('')),
  rol: z.enum(['solicitante', 'conyuge', 'grupo_familiar']),
  solicitante_numero: z.coerce.number().int().min(1).max(10),
  apellido: texto().min(1, 'Falta el apellido.').transform(nombrePropio),
  nombre: texto().transform(nombrePropio),
  dni: dniCampo,
  cuil: opcional(20).transform((v) => (v ? normalizarCuil(v) : v)).refine((v) => !v || /^\d{2}-\d{7,8}-\d$/.test(v), 'El CUIL va con guiones: 20-12345678-3.'),
  telefono: opcional(30),
  correo: opcional(120).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'El correo no es válido: revisalo (ejemplo: nombre@gmail.com).'),
  domicilio: propio(160),
  ciudad: propio(80),
  estado_civil: z.enum(['', 'soltero', 'casado', 'viudo', 'divorciado', 'conviviente']).optional().transform((v) => (v === undefined ? undefined : v || null)),
  vinculo: opcional(40).transform((v) => (v ? oracion(v) : v)),
  ocupacion: opcional(60).transform((v) => (v ? oracion(v) : v)),
  edad_declarada: z.string().trim().optional()
    .refine((v) => !v || /^\d{1,3}$/.test(v), 'La edad va solo con el número de años.')
    .transform((v) => (v === undefined ? undefined : v ? Number(v) : null)),
  sexo: z.enum(['', 'F', 'M', 'X']).optional().transform((v) => (v === undefined ? undefined : v || null)),
  fecha_nacimiento: opcional(10).refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Fecha de nacimiento inválida.'),
  origen_datos: z.string().optional().transform((v) => {
    try {
      return v ? (JSON.parse(v) as Record<string, string>) : undefined
    } catch {
      return undefined
    }
  }),
})

/**
 * Corrige lo cargado al abrir el expediente (titular y padrón), desde la misma pantalla de apertura.
 * La ley no se cambia acá: define formularios y documentos ya generados.
 */
export async function corregirDatosIniciales(expedienteId: string, titularId: string, _prev: Resultado, formData: FormData): Promise<Resultado> {
  await obtenerContexto()
  const supabase = await createClient()
  const { data: exp } = await supabase.from('case_files').select('padron, datos_catastrales').eq('id', expedienteId).maybeSingle()
  if (!exp) return conValores(formData, 'No se encontró el expediente.')

  const inmueble = inmuebleDelFormulario(formData)
  if (inmueble.error) return conValores(formData, inmueble.error)
  const padron = String(formData.get('padron') ?? '').replace(/\s/g, '')
  if (padron && !/^\d{1,12}$/.test(padron)) return conValores(formData, 'El padrón va solo con números, sin puntos ni espacios.')
  // Catastro no deja corregir el padrón después de presentado: si cambia, se confirma dos veces.
  if (padron !== (exp.padron ?? '') && padron !== String(formData.get('padron_confirmacion') ?? '').replace(/\s/g, '')) {
    return conValores(formData, 'Cambiaste el padrón: repetilo en el segundo casillero, los dos tienen que coincidir.')
  }

  // El titular se guarda con las mismas reglas que en Personas (DNI repetido, CUIL, correo, de dónde salió cada dato).
  const persona = new FormData()
  for (const k of ['apellido', 'nombre', 'dni', 'estado_civil', 'cuil', 'telefono', 'correo', 'domicilio', 'ciudad', 'sexo', 'fecha_nacimiento', 'origen_datos']) {
    const v = formData.get(k)
    if (typeof v === 'string') persona.set(k, v)
  }
  const cuil = String(persona.get('cuil') ?? '').trim()
  if (/^\d{11}$/.test(cuil)) persona.set('cuil', `${cuil.slice(0, 2)}-${cuil.slice(2, 10)}-${cuil.slice(10)}`)
  persona.set('id', titularId)
  persona.set('rol', 'solicitante')
  persona.set('solicitante_numero', '1')
  const r = await guardarPersona(expedienteId, undefined, persona)
  if (r?.error) return conValores(formData, r.error)

  {
    const datos_catastrales = catastralesDelFormulario(formData, (exp.datos_catastrales ?? {}) as Record<string, string>)
    const { data, error } = await supabase.from('case_files').update({ padron: padron || null, datos_catastrales, ...inmueble.campos }).eq('id', expedienteId).select('id')
    if (error) return conValores(formData, `No se pudo guardar el padrón: ${textoError(error)}`)
    if (!data?.length) return conValores(formData, 'El expediente ya no se puede editar en este estado.')
  }

  const conyuge = await guardarConyuge(expedienteId, formData)
  if (conyuge.error) return conValores(formData, `No se guardó el cónyuge: ${conyuge.error}`)

  revalidatePath(`/expedientes/${expedienteId}`)
  return { ok: 'Datos corregidos.', id: `${expedienteId}|${titularId}||${conyuge.id ?? ''}` }
}

/**
 * Cónyuge o conviviente cargado en la pantalla de apertura (casilleros "c_"): se guarda como persona con rol
 * cónyuge del solicitante 1, con las mismas reglas que en Personas. Sin apellido no se guarda nada.
 */
/** Personas del grupo familiar escritas en la pantalla de apertura (casilleros "f<n>_"), ya validadas. */
function familiaresDelFormulario(formData: FormData, otrosDni: (string | null | undefined)[]): { error?: string; personas: FormData[] } {
  const personas: FormData[] = []
  const vistos = new Set(otrosDni.map((x) => soloNumeros(x ?? '')).filter(Boolean))
  for (let i = 1; i <= 10; i++) {
    const g = (k: string) => String(formData.get(`f${i}_${k}`) ?? '').trim()
    const apellido = g('apellido')
    const resto = ['nombre', 'dni', 'edad', 'vinculo', 'ocupacion'].some((k) => g(k))
    if (!apellido && !resto) continue
    const quien = `Grupo familiar, persona ${i}`
    if (!apellido) return { error: `${quien}: falta el apellido.`, personas }
    const p = new FormData()
    p.set('rol', 'grupo_familiar')
    p.set('solicitante_numero', '1')
    for (const k of ['apellido', 'nombre', 'dni', 'vinculo', 'ocupacion']) p.set(k, g(k))
    p.set('edad_declarada', g('edad'))
    const r = esquemaPersona.safeParse(Object.fromEntries(p))
    if (!r.success) return { error: `${quien}: ${mensajeValidacion(r.error)}`, personas }
    if (r.data.dni) {
      if (vistos.has(r.data.dni)) return { error: `${quien}: el DNI ${r.data.dni} ya está cargado en otra persona de este expediente.`, personas }
      vistos.add(r.data.dni)
    }
    personas.push(p)
  }
  return { personas }
}

async function guardarConyuge(expedienteId: string, formData: FormData): Promise<{ id?: string; error?: string }> {
  const estadoCivil = String(formData.get('estado_civil') ?? '')
  const apellido = String(formData.get('c_apellido') ?? '').trim()
  if (!apellido || (estadoCivil !== 'casado' && estadoCivil !== 'conviviente')) return {}
  const persona = new FormData()
  for (const k of ['id', 'apellido', 'nombre', 'dni', 'cuil', 'telefono', 'sexo', 'fecha_nacimiento', 'origen_datos']) {
    const v = formData.get(`c_${k}`)
    if (typeof v === 'string') persona.set(k, v)
  }
  const cuil = String(persona.get('cuil') ?? '').trim()
  if (/^\d{11}$/.test(cuil)) persona.set('cuil', `${cuil.slice(0, 2)}-${cuil.slice(2, 10)}-${cuil.slice(10)}`)
  persona.set('rol', 'conyuge')
  persona.set('solicitante_numero', '1')
  persona.set('estado_civil', estadoCivil)
  const r = await guardarPersona(expedienteId, undefined, persona)
  return r?.error ? { error: r.error } : { id: r?.id }
}

const NOMBRE_CAMPO: Record<string, string> = {
  apellido: 'apellido', nombre: 'nombre', dni: 'DNI', cuil: 'CUIL', telefono: 'teléfono', correo: 'correo', domicilio: 'domicilio',
  ciudad: 'ciudad', estado_civil: 'estado civil', vinculo: 'vínculo', ocupacion: 'ocupación', edad_declarada: 'edad', solicitante_numero: 'número de solicitante',
  padron: 'padrón', padron_2: 'segundo padrón', neighborhood_id: 'barrio', locality_id: 'localidad', manzana: 'manzana', lote: 'lote',
  coordenadas: 'coordenadas', notas: 'notas', domicilio_inmueble: 'domicilio del inmueble',
}

/** Aviso cuando otra persona cambió el mismo dato mientras se editaba (ver `fusionar`). */
function avisoConflicto(conflictos: { campo: string; actual: Valor }[]): string {
  const lista = conflictos.map((c) => `${NOMBRE_CAMPO[c.campo] ?? c.campo} (ahora dice “${c.actual ?? ''}”)`).join(', ')
  return `Mientras lo editabas, otra persona cambió: ${lista}. No se guardó nada. Revisá y, si lo tuyo es lo correcto, tocá Guardar de nuevo.`
}

/** Vuelve a la pantalla con lo escrito y con lo que hay hoy en la base como nuevo punto de partida. */
function conConflicto(formData: FormData, conflictos: { campo: string; actual: Valor }[], actual: Record<string, Valor>): Resultado {
  const r = conValores(formData, avisoConflicto(conflictos))
  return { ...r, valores: { ...r?.valores, _antes: JSON.stringify(actual) } }
}

export async function guardarPersona(expedienteId: string, _prev: Resultado, formData: FormData): Promise<Resultado> {
  await obtenerContexto()
  const datos = esquemaPersona.safeParse(Object.fromEntries(formData))
  if (!datos.success) return conValores(formData, mensajeValidacion(datos.error))
  const { id, origen_datos, ...todos } = datos.data
  let campos = todos

  const supabase = await createClient()

  // Si otra persona cambió esta ficha mientras se editaba: se guarda solo lo que se tocó acá, sin pisar lo del otro.
  const antes = leerAntes(formData)
  if (id && antes) {
    const { data: actual } = await supabase.from('case_people').select('*').eq('id', id).eq('case_file_id', expedienteId).maybeSingle()
    if (actual) {
      const { cambios, conflictos } = fusionar(todos as Record<string, Valor>, antes, actual as Record<string, Valor>)
      if (conflictos.length) return conConflicto(formData, conflictos, actual as Record<string, Valor>)
      campos = cambios as typeof todos
    }
  }

  // El mismo DNI no puede estar dos veces en el expediente; en otro expediente, se avisa.
  let avisoDuplicado = ''
  if (campos.dni) {
    const { data: repetido } = await supabase
      .from('case_people')
      .select('id, apellido')
      .eq('case_file_id', expedienteId)
      .eq('dni', campos.dni)
      .neq('id', id || '00000000-0000-0000-0000-000000000000')
      .limit(1)
    if (repetido?.length) {
      return conValores(formData, `El DNI ${campos.dni} ya está cargado en este expediente (${repetido[0].apellido}).`)
    }
    const { data: exp } = await supabase.from('case_files').select('municipality_id').eq('id', expedienteId).single()
    const { data: otros } = await supabase.rpc('buscar_duplicados', {
      p_municipality: exp!.municipality_id, p_padron: '', p_dni: campos.dni, p_excluir: expedienteId,
    })
    if (otros?.length) {
      avisoDuplicado = ` Ojo: este DNI también figura en ${otros.map((o: { numero_interno: string }) => o.numero_interno).join(', ')}.`
    }
  }

  // De dónde salió cada dato (DNI, CUIL calculado, voz, a mano): se suma a lo que ya había.
  let fila: typeof campos & { origen_datos?: Record<string, string> } = campos
  if (origen_datos && Object.keys(origen_datos).length) {
    const previo = id
      ? ((await supabase.from('case_people').select('origen_datos').eq('id', id).maybeSingle()).data?.origen_datos as Record<string, string> | undefined)
      : undefined
    fila = { ...campos, origen_datos: { ...(previo ?? {}), ...origen_datos } }
  }
  // Nada nuevo para guardar (lo único distinto lo había cambiado otra persona y se respetó).
  if (id && !Object.values(fila).some((v) => v !== undefined)) return { ok: 'Guardado. No había cambios tuyos para guardar.', id }
  const consulta = id
    ? supabase.from('case_people').update(fila).eq('id', id).eq('case_file_id', expedienteId).select('id')
    : supabase.from('case_people').insert({ ...fila, case_file_id: expedienteId }).select('id')
  const { data, error } = await consulta
  if (error) return conValores(formData, `No se pudo guardar: ${textoError(error)}`)
  if (!data?.length) return conValores(formData, 'No se pudo guardar: el expediente ya no se puede editar o no tenés permiso.')

  revalidatePath(`/expedientes/${expedienteId}`)
  return { ok: `Guardado. Los datos se actualizan en todos los formularios del expediente.${avisoDuplicado}`, id: data[0].id }
}

export async function quitarPersona(expedienteId: string, personaId: string) {
  await obtenerContexto()
  const supabase = await createClient()
  await supabase.from('case_people').delete().eq('id', personaId).eq('case_file_id', expedienteId)
  revalidatePath(`/expedientes/${expedienteId}`)
}

export async function cambiarEstado(expedienteId: string, estado: string, _prev: Resultado, formData: FormData): Promise<Resultado> {
  await obtenerContexto()
  const nota = String(formData.get('nota') ?? '').trim()
  const supabase = await createClient()
  const { error } = await supabase.rpc('cambiar_estado', { p_case: expedienteId, p_estado: estado, p_nota: nota || null })
  if (error) return { error: textoError(error) }
  revalidatePath(`/expedientes/${expedienteId}`)
  revalidatePath('/')
  return { ok: 'Listo.' }
}

const esquemaInmueble = z.object({
  domicilio_inmueble: opcional(160),
  neighborhood_id: z.string().uuid().or(z.literal('')).transform((v) => v || null),
  locality_id: z.string().uuid().or(z.literal('')).optional().transform((v) => v || null),
  manzana: opcional(20),
  lote: opcional(20),
  coordenadas: opcional(60).refine(
    (v) => !v || /^-?\d{1,2}\.\d+,\s?-?\d{1,3}\.\d+$/.test(v),
    'Las coordenadas van como las da Google Maps: -26.832206,-65.195481',
  ),
  notas: opcional(2000),
})

export async function guardarInmueble(expedienteId: string, _prev: Resultado, formData: FormData): Promise<Resultado> {
  await obtenerContexto()
  const datos = esquemaInmueble.safeParse(Object.fromEntries(formData))
  if (!datos.success) return conValores(formData, mensajeValidacion(datos.error))
  const supabase = await createClient()
  let cambios = { ...datos.data }
  // Si otra persona cambió el inmueble mientras se editaba: se guarda solo lo que se tocó acá.
  const antes = leerAntes(formData)
  if (antes) {
    const { data: actual } = await supabase.from('case_files').select(Object.keys(cambios).join(', ')).eq('id', expedienteId).maybeSingle()
    if (actual) {
      const fila = actual as unknown as Record<string, Valor>
      const r = fusionar(cambios as Record<string, Valor>, antes, fila)
      if (r.conflictos.length) return conConflicto(formData, r.conflictos, fila)
      cambios = r.cambios as typeof cambios
      if (!Object.keys(cambios).length) return { ok: 'Guardado.' }
    }
  }
  // Sin localidad elegida: la del barrio; si el municipio tiene una sola, esa.
  if (('locality_id' in cambios || 'neighborhood_id' in cambios) && !cambios.locality_id) {
    if (cambios.neighborhood_id) {
      const { data: barrio } = await supabase.from('neighborhoods').select('locality_id').eq('id', cambios.neighborhood_id).maybeSingle()
      cambios.locality_id = barrio?.locality_id ?? null
    }
    if (!cambios.locality_id) {
      const { data: exp } = await supabase.from('case_files').select('municipality_id').eq('id', expedienteId).maybeSingle()
      const { data: locs } = exp ? await supabase.from('localities').select('id').eq('municipality_id', exp.municipality_id) : { data: [] }
      if (locs?.length === 1) cambios.locality_id = locs[0].id
    }
  }
  const { data, error } = await supabase.from('case_files').update(cambios).eq('id', expedienteId).select('id')
  if (error) return conValores(formData, `No se pudo guardar: ${textoError(error)}`)
  if (!data?.length) return conValores(formData, 'El expediente ya no se puede editar en este estado.')
  revalidatePath(`/expedientes/${expedienteId}`)
  return { ok: 'Guardado.' }
}

// Datos que se copian de Catastro: padrón (con doble confirmación) y datos catastrales del inmueble.
const CLAVES_CATASTRALES = ['circ', 'secc', 'mzna', 'parcela', 'matricula', 'orden', 'antecedente_dominio', 'libro', 'folio', 'serie', 'anio_dominio'] as const

export async function guardarDatosCatastro(expedienteId: string, _prev: Resultado, formData: FormData): Promise<Resultado> {
  await obtenerContexto()
  const f = (k: string) => String(formData.get(k) ?? '').trim()
  const padron = f('padron').replace(/\s/g, '')
  const padron2 = f('padron_2').replace(/\s/g, '')
  if (padron && !/^\d{1,12}$/.test(padron)) return conValores(formData, 'El padrón va solo con números, sin puntos ni espacios.')
  if (padron2 && !/^\d{1,12}$/.test(padron2)) return conValores(formData, 'El segundo padrón va solo con números, sin puntos ni espacios.')

  const supabase = await createClient()
  const { data: exp } = await supabase.from('case_files').select('municipality_id, padron, datos_catastrales').eq('id', expedienteId).maybeSingle()
  if (!exp) return conValores(formData, 'No se encontró el expediente.')
  // Catastro no deja corregir el padrón después de presentado: si cambia, se confirma dos veces.
  if (padron !== (exp.padron ?? '') && padron !== f('padron_confirmacion').replace(/\s/g, '')) {
    return conValores(formData, 'Repetí el padrón en el segundo casillero: los dos tienen que coincidir.')
  }
  const catastrales = { ...((exp.datos_catastrales ?? {}) as Record<string, string>) }
  for (const k of CLAVES_CATASTRALES) {
    if (!formData.has(k)) continue
    const v = f(k).slice(0, 60)
    if (v) catastrales[k] = v
    else delete catastrales[k]
  }
  const { data, error } = await supabase
    .from('case_files')
    .update({ padron: padron || null, padron_2: padron2 || null, datos_catastrales: catastrales })
    .eq('id', expedienteId)
    .select('id')
  if (error) return conValores(formData, `No se pudo guardar: ${textoError(error)}`)
  if (!data?.length) return conValores(formData, 'El expediente ya no se puede editar en este estado.')

  let aviso = ''
  if (padron) {
    const { data: otros } = await supabase.rpc('buscar_duplicados', { p_municipality: exp.municipality_id, p_padron: padron, p_dni: '', p_excluir: expedienteId })
    if (otros?.length) aviso = ` Ojo: el padrón ${padron} también figura en ${otros.map((o: { numero_interno: string }) => o.numero_interno).join(', ')}.`
  }
  revalidatePath(`/expedientes/${expedienteId}`)
  return { ok: `Guardado.${aviso}` }
}

/**
 * Abre el expediente que se cargó en el celular (aplicación de relevamiento), con las mismas reglas que la pantalla
 * de la computadora. Si la subida se cortó después de crearlo, no lo crea de nuevo: lo encuentra por la marca
 * `apertura_celular` que queda en el titular.
 */
export async function abrirExpedienteDesdeCampo(a: AperturaCampo): Promise<{ error?: string; id?: string; numero?: string; titularId?: string; conyugeId?: string }> {
  const ctx = await obtenerContexto()
  if (!ctx.municipio || ctx.municipio.id !== a.municipioId) return { error: 'El expediente es de otro municipio: entrá con ese municipio elegido.' }
  if (!tieneRol(ctx, 'armado', 'subdireccion', 'direccion')) return { error: 'Tu usuario no puede abrir expedientes. Pedile a la oficina que te habilite.' }
  if (!/^[0-9a-f-]{36}$/i.test(a.id)) return { error: 'Datos inválidos.' }

  const supabase = await createClient()
  const yaAbierto = async () => {
    const { data } = await supabase
      .from('case_people')
      .select('id, case_file_id, case_files!inner(municipality_id, numero_interno)')
      .eq('rol', 'solicitante')
      .eq('origen_datos->>apertura_celular', a.id)
      .limit(1)
    const fila = data?.[0]
    if (!fila) return null
    const { data: cony } = await supabase.from('case_people').select('id').eq('case_file_id', fila.case_file_id).eq('rol', 'conyuge').limit(1)
    const exp = fila.case_files as unknown as { numero_interno: string }
    return { id: fila.case_file_id as string, numero: exp.numero_interno, titularId: fila.id as string, conyugeId: (cony?.[0]?.id as string | undefined) ?? undefined }
  }
  const previo = await yaAbierto()
  if (previo) return previo

  const f = new FormData()
  const t = a.titular
  f.set('ley', a.ley)
  for (const [k, v] of Object.entries({ apellido: t.apellido, nombre: t.nombre, dni: t.dni, estado_civil: t.estado_civil, cuil: t.cuil, telefono: t.telefono, ciudad: t.ciudad, sexo: t.sexo, fecha_nacimiento: t.fecha_nacimiento, domicilio: t.domicilio })) f.set(k, v ?? '')
  f.set('origen_datos', JSON.stringify({ ...t.origen, apertura_celular: a.id }))
  f.set('padron', a.padron)
  f.set('padron_confirmacion', a.padron)
  if (t.domicilio) f.set('domicilio_inmueble', t.domicilio)
  if (a.conyuge) {
    const c = a.conyuge
    for (const [k, v] of Object.entries({ apellido: c.apellido, nombre: c.nombre, dni: c.dni, cuil: c.cuil, telefono: c.telefono, sexo: c.sexo, fecha_nacimiento: c.fecha_nacimiento })) f.set(`c_${k}`, v ?? '')
    f.set('c_origen_datos', JSON.stringify(c.origen))
  }
  a.familia.slice(0, 10).forEach((p, i) => {
    for (const [k, v] of Object.entries(p)) f.set(`f${i + 1}_${k}`, v ?? '')
  })

  const r = await abrirExpediente(undefined, f)
  if (!r?.ok || !r.id) return { error: r?.error ?? 'No se pudo abrir el expediente.' }
  const [id, titularId, , conyugeId, numero] = r.id.split('|')
  return { id, numero, titularId, conyugeId: conyugeId || undefined }
}
