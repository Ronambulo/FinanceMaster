// Archivo de movimientos soltado en cualquier pantalla: Importar lo recoge al abrirse
// o, si ya está abierta, en cuanto llega.
let pending: File | null = null
let listener: (() => void) | null = null

export const IMPORT_EXT = /\.(csv|txt|xlsx|xls)$/i

export function dropImportFile(file: File): void {
  pending = file
  listener?.()
}

export function takeImportFile(): File | null {
  const f = pending
  pending = null
  return f
}

/** Importar se suscribe mientras está montada. */
export function onImportFile(fn: () => void): () => void {
  listener = fn
  return () => { if (listener === fn) listener = null }
}
