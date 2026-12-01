'use client'

import { useRef, useState } from 'react'
import { LectorDni, type LecturaDni } from '@/components/lector-dni'
import { separarDomicilio } from '@/lib/dni'
import { ESTADOS_CIVILES } from '@/lib/textos'
import { guardarApertura, guardarArchivo, type AperturaCampo, type FamiliarApertura, type PersonaApertura } from '@/lib/campo/almacen'

export interface LeyCampo { id: string; nombre: string; grupoFamiliar: boolean }
export interface ConfigCampo { municipioId: string; puedeAbrir: boolean; leyes: LeyCampo[] }

const CLAVE_CONFIG = 'cig-campo-config'

export function leerConfigCampo(): ConfigCampo | null {
  try {
    const c = JSON.parse(localStorage.getItem(CLAVE_CONFIG) ?? 'null') as ConfigCampo | null
    return c?.leyes?.length ? c : null
  } catch {
    return null
  }
}

export function guardarConfigCampo(c: ConfigCampo) {
  try { localStorage.setItem(CLAVE_CONFIG, JSON.stringify(c)) } catch { /* sin almacenamiento: se vuelve a pedir con señal */ }
}

const PERSONA_VACIA: PersonaApertura = { apellido: '', nombre: '', dni: '', cuil: '', sexo: '', fecha_nacimiento: '', telefono: '', origen: {} }
const FAMILIAR_VACIO: FamiliarApertura = { apellido: '', nombre: '', dni: '', edad: '', vinculo: '', ocupacion: '' }
const soloNumeros = (t: string) => t.replace(/\D/g, '')

function desdeLectura(p: PersonaApertura, l: LecturaDni): PersonaApertura {
  return {
    ...p,
    apellido: l.apellido ?? p.apellido, nombre: l.nombre ?? p.nombre, dni: l.dni ?? p.dni, cuil: l.cuil ?? p.cuil,
    sexo: l.sexo ?? p.sexo, fecha_nacimiento: l.fechaNacimiento ?? p.fecha_nacimiento,
    origen: l.dni ? { ...p.origen, apellido: 'dni_frente', nombre: 'dni_frente', dni: 'dni_frente', sexo: 'dni_frente', fecha_nacimiento: 'dni_frente', cuil: 'cuil_calculado' } : p.origen,
  }
}

function Campo({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return <label className="grid gap-1.5"><span className="text-sm font-semibold">{etiqueta}</span>{children}</label>
}

/** Fotos del DNI que da el lector, guardadas en el celular. */
async function guardarFotos(f: { frente?: File; dorso?: File }): Promise<string[]> {
  return Promise.all([f.frente, f.dorso].filter(Boolean).map((x) => guardarArchivo(x!)))
}

/**
 * Abrir un expediente desde el celular, con o sin señal. Queda guardado en el celular y se crea en el sistema
 * cuando hay conexión (con las mismas reglas que en la computadora). Mientras tanto ya se puede relevar.
 */
export function NuevoExpedienteCampo({ config, alGuardar, alCancelar }: {
  config: ConfigCampo
  alGuardar: (a: AperturaCampo, relevarAhora: boolean) => void
  alCancelar: () => void
}) {
  const [ley, setLey] = useState(config.leyes.length === 1 ? config.leyes[0].id : '')
  const [titular, setTitular] = useState<PersonaApertura>(PERSONA_VACIA)
  const [domicilio, setDomicilio] = useState('')
  const [ciudad, setCiudad] = useState('')
  const [estadoCivil, setEstadoCivil] = useState('')
  const [conyuge, setConyuge] = useState<PersonaApertura>(PERSONA_VACIA)
  const [familia, setFamilia] = useState<FamiliarApertura[]>([])
  const [padron, setPadron] = useState('')
  const [padron2, setPadron2] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const fotosTitular = useRef<{ frente?: File; dorso?: File }>({})
  const fotosConyuge = useRef<{ frente?: File; dorso?: File }>({})
  const elegida = config.leyes.find((l) => l.id === ley)
  const conPareja = estadoCivil === 'casado' || estadoCivil === 'conviviente'

  const leerTitular = (l: LecturaDni) => {
    setTitular((p) => desdeLectura(p, l))
    if (l.domicilio) {
      const s = separarDomicilio(l.domicilio)
      setDomicilio(s.calle)
      if (s.ciudad && !l.ciudad) setCiudad(s.ciudad)
    }
    if (l.ciudad) setCiudad(l.ciudad)
  }

  const cambiarT = (k: keyof PersonaApertura) => (e: React.ChangeEvent<HTMLInputElement>) => setTitular((p) => ({ ...p, [k]: e.target.value }))
  const cambiarC = (k: keyof PersonaApertura) => (e: React.ChangeEvent<HTMLInputElement>) => setConyuge((p) => ({ ...p, [k]: e.target.value }))
  const cambiarF = (i: number, k: keyof FamiliarApertura) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFamilia((l) => l.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))

  const revisar = (): string => {
    if (!elegida) return 'Elegí la ley.'
    if (!titular.apellido.trim()) return 'Falta el apellido del titular (escaneá el DNI o escribilo).'
    const dnis = [titular.dni, conPareja ? conyuge.dni : '', ...familia.map((f) => f.dni)].map(soloNumeros).filter(Boolean)
    if (dnis.some((d) => !/^\d{7,8}$/.test(d))) return 'Hay un DNI mal escrito: tiene que tener 7 u 8 números.'
    if (new Set(dnis).size !== dnis.length) return 'Hay un DNI repetido entre las personas.'
    if (soloNumeros(padron) !== soloNumeros(padron2)) return 'Los dos padrones no coinciden. Revisalos: Catastro no deja corregirlo después.'
    if (familia.some((f) => !f.apellido.trim() && Object.values(f).some((v) => v.trim()))) return 'A una persona del grupo familiar le falta el apellido.'
    if (familia.some((f) => f.edad && !/^\d{1,3}$/.test(f.edad.trim()))) return 'La edad va solo con el número de años.'
    return ''
  }

  const guardar = async (relevarAhora: boolean) => {
    const problema = revisar()
    if (problema) { setError(problema); return }
    setError('')
    setGuardando(true)
    try {
      const a: AperturaCampo = {
        id: crypto.randomUUID(),
        municipioId: config.municipioId,
        ley,
        titular: { ...titular, dni: soloNumeros(titular.dni), domicilio: domicilio.trim(), ciudad: ciudad.trim(), estado_civil: estadoCivil },
        conyuge: conPareja && conyuge.apellido.trim() ? { ...conyuge, dni: soloNumeros(conyuge.dni) } : null,
        familia: elegida?.grupoFamiliar ? familia.filter((f) => f.apellido.trim()).map((f) => ({ ...f, dni: soloNumeros(f.dni) })) : [],
        padron: soloNumeros(padron),
        fotosTitular: await guardarFotos(fotosTitular.current),
        fotosConyuge: conPareja ? await guardarFotos(fotosConyuge.current) : [],
        creado: Date.now(),
      }
      await guardarApertura(a)
      alGuardar(a, relevarAhora)
    } catch {
      setError('No se pudo guardar en el celular. Probá de nuevo.')
      setGuardando(false)
    }
  }

  return (
    <section className="grid gap-4">
      <div className="tarjeta p-4">
        <h2 className="text-xl">Nuevo expediente</h2>
        <p className="mt-1 text-sm text-tenue">
          Se guarda en el celular aunque no haya señal y se abre en el sistema solo cuando vuelve la conexión. Ahí recibe su número.
        </p>
      </div>

      <div className="tarjeta grid gap-3 p-4">
        <h3 className="font-semibold">1. ¿Por qué ley?</h3>
        <div className="grid gap-2">
          {config.leyes.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setLey(l.id)}
              className={`rounded-lg border px-3 py-3 text-left font-semibold ${ley === l.id ? 'border-azul bg-azul text-white' : 'border-linea bg-papel'}`}
            >
              {l.nombre}
            </button>
          ))}
        </div>
      </div>

      {elegida && (
        <>
          <div className="tarjeta grid gap-3 p-4">
            <h3 className="font-semibold">2. Titular</h3>
            <p className="-mt-1 text-sm text-tenue">Escaneá el DNI: los datos se completan solos. Si no se puede, escribilos.</p>
            <LectorDni onLectura={leerTitular} onFotos={(f) => { fotosTitular.current = f }} />
            <Campo etiqueta="Apellido"><input value={titular.apellido} onChange={cambiarT('apellido')} className="campo" /></Campo>
            <Campo etiqueta="Nombre"><input value={titular.nombre} onChange={cambiarT('nombre')} className="campo" /></Campo>
            <Campo etiqueta="DNI"><input value={titular.dni} onChange={cambiarT('dni')} inputMode="numeric" placeholder="Ej.: 28.123.456" className="campo" /></Campo>
            <Campo etiqueta="CUIL"><input value={titular.cuil} onChange={cambiarT('cuil')} inputMode="numeric" placeholder="20-12345678-3" className="campo" /></Campo>
            <Campo etiqueta="Domicilio (calle y número)"><input value={domicilio} onChange={(e) => setDomicilio(e.target.value)} className="campo" /></Campo>
            <Campo etiqueta="Ciudad"><input value={ciudad} onChange={(e) => setCiudad(e.target.value)} className="campo" /></Campo>
            <Campo etiqueta="Teléfono"><input value={titular.telefono} onChange={cambiarT('telefono')} inputMode="tel" className="campo" /></Campo>
            <Campo etiqueta="Estado civil">
              <select value={estadoCivil} onChange={(e) => setEstadoCivil(e.target.value)} className="campo">
                <option value="">Todavía no se sabe</option>
                {ESTADOS_CIVILES.map((e) => <option key={e.valor} value={e.valor}>{e.texto}</option>)}
              </select>
            </Campo>
          </div>

          {conPareja && (
            <div className="tarjeta grid gap-3 p-4">
              <h3 className="font-semibold">Cónyuge o conviviente</h3>
              <p className="-mt-1 text-sm text-tenue">Escaneá acá el DNI de la pareja (no el del titular).</p>
              <LectorDni onLectura={(l) => setConyuge((p) => desdeLectura(p, l))} onFotos={(f) => { fotosConyuge.current = f }} />
              <Campo etiqueta="Apellido"><input value={conyuge.apellido} onChange={cambiarC('apellido')} className="campo" /></Campo>
              <Campo etiqueta="Nombre"><input value={conyuge.nombre} onChange={cambiarC('nombre')} className="campo" /></Campo>
              <Campo etiqueta="DNI"><input value={conyuge.dni} onChange={cambiarC('dni')} inputMode="numeric" placeholder="Ej.: 28.123.456" className="campo" /></Campo>
              <Campo etiqueta="CUIL"><input value={conyuge.cuil} onChange={cambiarC('cuil')} inputMode="numeric" placeholder="27-12345678-3" className="campo" /></Campo>
            </div>
          )}

          {elegida.grupoFamiliar && (
            <div className="tarjeta grid gap-3 p-4">
              <h3 className="font-semibold">Grupo familiar que vive en la casa</h3>
              <p className="-mt-1 text-sm text-tenue">Hijos, padres u otros familiares (el cónyuge va arriba). Si no lo sabés, se carga después.</p>
              {familia.map((f, i) => (
                <fieldset key={i} className="grid gap-3 rounded-lg border border-linea p-3">
                  <legend className="px-1 text-sm font-semibold">Persona {i + 1}</legend>
                  <Campo etiqueta="Apellido"><input value={f.apellido} onChange={cambiarF(i, 'apellido')} className="campo" /></Campo>
                  <Campo etiqueta="Nombre"><input value={f.nombre} onChange={cambiarF(i, 'nombre')} className="campo" /></Campo>
                  <div className="grid grid-cols-2 gap-3">
                    <Campo etiqueta="DNI"><input value={f.dni} onChange={cambiarF(i, 'dni')} inputMode="numeric" className="campo" /></Campo>
                    <Campo etiqueta="Edad"><input value={f.edad} onChange={cambiarF(i, 'edad')} inputMode="numeric" maxLength={3} className="campo" /></Campo>
                  </div>
                  <Campo etiqueta="Vínculo con el titular"><input value={f.vinculo} onChange={cambiarF(i, 'vinculo')} placeholder="Hijo, madre…" className="campo" /></Campo>
                  <Campo etiqueta="Ocupación"><input value={f.ocupacion} onChange={cambiarF(i, 'ocupacion')} placeholder="Estudiante, jubilada…" className="campo" /></Campo>
                  <button type="button" className="boton w-fit text-sm" onClick={() => setFamilia((l) => l.filter((_, j) => j !== i))}>Quitar a esta persona</button>
                </fieldset>
              ))}
              {familia.length < 10 && (
                <button type="button" className="boton" onClick={() => setFamilia((l) => [...l, { ...FAMILIAR_VACIO }])}>
                  + Agregar {familia.length ? 'otra persona' : 'una persona'}
                </button>
              )}
            </div>
          )}

          <div className="tarjeta grid gap-3 p-4">
            <h3 className="font-semibold">3. Padrón</h3>
            <p className="-mt-1 text-sm text-tenue">Si el vecino lo tiene (boleta de Rentas o del agua). Si no, dejalo vacío: lo completa la oficina.</p>
            <div className="grid grid-cols-2 gap-3">
              <Campo etiqueta="Padrón"><input value={padron} onChange={(e) => setPadron(e.target.value)} inputMode="numeric" className="campo" /></Campo>
              <Campo etiqueta="Repetilo"><input value={padron2} onChange={(e) => setPadron2(e.target.value)} inputMode="numeric" className="campo" /></Campo>
            </div>
          </div>

          {error && <p role="alert" className="rounded-lg bg-error-suave px-3 py-2 text-sm text-error">{error}</p>}
          <div className="grid gap-2">
            <button type="button" disabled={guardando} onClick={() => guardar(true)} className="boton-principal">
              {guardando ? 'Guardando…' : 'Guardar y empezar el relevamiento'}
            </button>
            <button type="button" disabled={guardando} onClick={() => guardar(false)} className="boton">Guardar y volver a la lista</button>
          </div>
        </>
      )}
      <button type="button" onClick={alCancelar} className="w-fit text-sm font-semibold text-tenue underline">Cancelar</button>
    </section>
  )
}
