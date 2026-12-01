import { describe, expect, it } from 'vitest'
import { fusionar, leerAntes } from './fusion'

describe('fusionar', () => {
  const antes = { telefono: '381111', vinculo: 'Hijo', dni: '30111222' }

  it('lo que no se tocó no se escribe, aunque otro lo haya cambiado', () => {
    const actual = { ...antes, vinculo: 'Nieto' } // otro lo cambió
    const r = fusionar({ telefono: '381999', vinculo: 'Hijo', dni: '30111222' }, antes, actual)
    expect(r.cambios).toEqual({ telefono: '381999' })
    expect(r.conflictos).toEqual([])
  })

  it('si los dos cambiaron el mismo dato a valores distintos, es conflicto', () => {
    const actual = { ...antes, telefono: '381555' }
    const r = fusionar({ ...antes, telefono: '381999' }, antes, actual)
    expect(r.cambios).toEqual({})
    expect(r.conflictos).toEqual([{ campo: 'telefono', actual: '381555', nuevo: '381999' }])
  })

  it('si los dos pusieron lo mismo, no es conflicto', () => {
    const actual = { ...antes, telefono: '381999' }
    expect(fusionar({ ...antes, telefono: '381999' }, antes, actual).conflictos).toEqual([])
  })

  it('puntos, espacios y mayúsculas no cuentan como cambio', () => {
    const r = fusionar({ dni: '30.111.222', vinculo: 'HIJO', telefono: '381111' }, antes, antes)
    expect(r.cambios).toEqual({})
  })

  it('vaciar un dato es un cambio', () => {
    expect(fusionar({ ...antes, telefono: null }, antes, antes).cambios).toEqual({ telefono: null })
  })

  it('lee lo que la pantalla tenía al abrirse', () => {
    const f = new FormData()
    f.set('_antes', JSON.stringify(antes))
    expect(leerAntes(f)).toEqual(antes)
    f.set('_antes', 'roto')
    expect(leerAntes(f)).toBeNull()
  })
})
