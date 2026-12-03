// Soltar un archivo de movimientos en cualquier pantalla lo lleva a Importar.
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '@/ui/Icon'
import { C } from '@/ui/kit'
import { toast } from '@/ui/Toast'
import { IMPORT_EXT, dropImportFile } from '@/lib/importDrop'

const isFile = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

export function GlobalFileDrop() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [over, setOver] = useState(false)

  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => { if (!isFile(e)) return; e.preventDefault(); depth++; setOver(true) }
    const overH = (e: DragEvent) => { if (!isFile(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' }
    const leave = (e: DragEvent) => { if (!isFile(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false) }
    const drop = (e: DragEvent) => {
      if (!isFile(e)) return
      e.preventDefault(); depth = 0; setOver(false)
      const f = e.dataTransfer?.files[0]
      if (!f) return
      if (!IMPORT_EXT.test(f.name)) { toast('Solo se pueden importar archivos CSV o Excel', { error: true }); return }
      dropImportFile(f)
      if (pathname !== '/importar') nav('/importar')
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', overH)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', overH)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [nav, pathname])

  if (!over) return null
  return (
    <div style={{ position: 'fixed', inset: 12, zIndex: 1000, pointerEvents: 'none', border: '2px dashed var(--c-5b52f0)', borderRadius: 28, background: 'color-mix(in srgb, var(--c-0f1015) 82%, transparent)', backdropFilter: 'blur(2px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: C.text }}>
      <span style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--avatar)', color: C.accentText, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="file" size={30} /></span>
      <span style={{ fontWeight: 800, fontSize: 18 }}>Suelta para importar movimientos</span>
    </div>
  )
}
