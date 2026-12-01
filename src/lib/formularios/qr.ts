import { BarcodeFormat, EncodeHintType, QRCodeWriter } from '@zxing/library'
import { rgb, type PDFPage } from 'pdf-lib'

/**
 * Código QR impreso en cada hoja de un formulario: al escanearlo con el celular se abre la pantalla
 * para subir ese formulario ya firmado, en su expediente. Va el número interno (no el id) para que el código
 * sea chico y se lea fácil aunque la impresión no sea buena.
 */
export const CODIGO_FORMULARIO: Record<string, string> = {
  solicitud: 's', ddjj: 'd', relevamiento_social: 'r', anexo_i: 'a',
}
export const FORMULARIO_DE_CODIGO: Record<string, string> = Object.fromEntries(Object.entries(CODIGO_FORMULARIO).map(([k, v]) => [v, k]))

export function urlQr(origen: string, numero: string, formulario: string): string | null {
  const codigo = CODIGO_FORMULARIO[formulario]
  return codigo && numero ? `${origen.replace(/\/$/, '')}/q/${numero}/${codigo}` : null
}

/** Lugar libre en todos los formularios de Catastro: arriba a la derecha, en el encabezado (medido con PyMuPDF). */
export const LUGAR_QR = { x0: 514, y0: 30, lado: 44 }

/** Dibuja el código en la hoja (coordenadas desde arriba, como en las plantillas), con fondo blanco. */
export function dibujarQr(pagina: PDFPage, texto: string, lugar = LUGAR_QR) {
  const matriz = new QRCodeWriter().encode(texto, BarcodeFormat.QR_CODE, 0, 0, new Map([[EncodeHintType.MARGIN, 0]]))
  const n = matriz.getWidth()
  const modulo = lugar.lado / n
  const alto = pagina.getHeight()
  const borde = 3.5 // margen blanco: sin él, el gris del encabezado confunde al lector
  pagina.drawRectangle({
    x: lugar.x0 - borde, y: alto - lugar.y0 - lugar.lado - borde, width: lugar.lado + borde * 2, height: lugar.lado + borde * 2, color: rgb(1, 1, 1),
  })
  for (let y = 0; y < n; y++) {
    // Módulos seguidos de una misma fila en un solo rectángulo: menos dibujos, el PDF pesa menos.
    let x = 0
    while (x < n) {
      if (!matriz.get(x, y)) { x++; continue }
      let fin = x
      while (fin + 1 < n && matriz.get(fin + 1, y)) fin++
      pagina.drawRectangle({
        x: lugar.x0 + x * modulo, y: alto - lugar.y0 - (y + 1) * modulo, width: (fin - x + 1) * modulo, height: modulo, color: rgb(0, 0, 0),
      })
      x = fin + 1
    }
  }
}
