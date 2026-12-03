// Resumen del periodo en formato historia, tipo "Wrapped": pantallas a pantalla
// completa que avanzan solas o tocando. Se llega desde el aviso de nómina o Inicio.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { dashApi, type Wrapped as WrappedData } from '@/lib/api'
import { changePct, parseCloseRange } from '@/lib/cycles'
import { CatTile, Icon } from '@/ui/Icon'
import { MerchantTile } from '@/ui/tx'
import { Spinner, useMoney } from '@/ui/kit'

const STEP_MS = 6500
const FONT = "'Manrope', sans-serif"
const BGS = [
  'linear-gradient(160deg, #5b4ff0 0%, #2a1f8f 55%, #0f0c2e 100%)',
  'linear-gradient(160deg, #0f9f86 0%, #0b5a4c 55%, #04201b 100%)',
  'linear-gradient(160deg, #e0457b 0%, #8a1c48 55%, #2a0716 100%)',
  'linear-gradient(160deg, #f08a24 0%, #9a3d0c 55%, #2b1003 100%)',
  'linear-gradient(160deg, #2f7cf6 0%, #183f9c 55%, #070f2b 100%)',
  'linear-gradient(160deg, #9b5cf6 0%, #4c1d95 55%, #160a2e 100%)',
  'linear-gradient(160deg, #d9b310 0%, #7a5a05 55%, #221802 100%)',
]

/** Mes que más días ocupa el periodo: 25 sep – 26 oct → "octubre". */
export function periodMonth(start: string, end: string): string {
  const a = new Date(`${start}T12:00:00`).getTime()
  const b = new Date(`${end}T12:00:00`).getTime()
  return new Date((a + b) / 2).toLocaleDateString('es-ES', { month: 'long' })
}

type Slide = { key: string; body: ReactNode }

export default function Wrapped() {
  const [sp] = useSearchParams()
  const range = parseCloseRange(sp.get('start'), sp.get('end'))
  const q = useQuery({
    queryKey: ['wrapped', range?.start ?? null, range?.end ?? null],
    queryFn: () => dashApi.wrapped(range?.start, range?.end),
    retry: false,
  })
  const nav = useNavigate()
  const close = () => (window.history.length > 1 ? nav(-1) : nav('/'))

  const shell: CSSProperties = { position: 'fixed', inset: 0, zIndex: 200, background: '#0b0b12', color: '#fff', fontFamily: FONT, display: 'flex', alignItems: 'center', justifyContent: 'center' }
  if (q.isLoading) return <div style={shell}><Spinner size={28} /></div>
  if (q.isError || !q.data) {
    return (
      <div style={{ ...shell, flexDirection: 'column', gap: 16, padding: 24, textAlign: 'center' }}>
        <p style={{ margin: 0, fontWeight: 800, fontSize: 20 }}>Aún no hay un mes cerrado que resumir</p>
        <button type="button" onClick={close} style={pillBtn(true)}>Volver</button>
      </div>
    )
  }
  return <Story d={q.data} onClose={close} />
}

function pillBtn(primary: boolean): CSSProperties {
  return { height: 48, padding: '0 22px', border: 0, borderRadius: 99, font: `800 15px ${FONT}`, cursor: 'pointer',
    background: primary ? '#fff' : 'rgba(255,255,255,.16)', color: primary ? '#111' : '#fff' }
}

function Story({ d, onClose }: { d: WrappedData; onClose: () => void }) {
  const money = useMoney()
  const nav = useNavigate()
  const eur = (v: number) => money(v, { euro: true, decimals: v >= 100 ? 0 : 2 })
  const month = periodMonth(d.start, d.end)
  const slides = useMemo(() => buildSlides(d, eur, month), [d, month]) // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  const last = slides.length - 1
  const go = (n: number) => setI(Math.max(0, Math.min(last, n)))

  // Avance automático (salvo en la última, que tiene botones).
  useEffect(() => {
    if (paused || i >= last) return
    const t = setTimeout(() => setI(n => n + 1), STEP_MS)
    return () => clearTimeout(t)
  }, [i, paused, last])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') go(i + 1)
      else if (e.key === 'ArrowLeft') go(i - 1)
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  // Toque corto: izquierda atrás, derecha adelante. Mantener pulsado pausa.
  const down = useRef(0)
  const onDown = () => { down.current = Date.now(); setPaused(true) }
  const onUp = (e: PointerEvent) => {
    setPaused(false)
    if (Date.now() - down.current > 350) return
    if ((e.target as HTMLElement).closest('button')) return
    const x = e.clientX / window.innerWidth
    go(x < 0.3 ? i - 1 : i + 1)
  }

  return (
    <div onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => setPaused(false)}
      style={{ position: 'fixed', inset: 0, zIndex: 200, background: '#000', color: '#fff', fontFamily: FONT, userSelect: 'none', touchAction: 'manipulation', display: 'flex', justifyContent: 'center' }}>
      <style>{`
        @keyframes fm-wr-in { from { opacity: 0; transform: translateY(18px) } to { opacity: 1; transform: none } }
        @keyframes fm-wr-bar { from { width: 0 } to { width: 100% } }
        .fm-wr > * { animation: fm-wr-in .6s cubic-bezier(.2,.8,.2,1) both }
        .fm-wr > *:nth-child(2) { animation-delay: .15s } .fm-wr > *:nth-child(3) { animation-delay: .3s }
        .fm-wr > *:nth-child(4) { animation-delay: .45s } .fm-wr > *:nth-child(5) { animation-delay: .6s }
      `}</style>
      <div style={{ position: 'relative', width: '100%', maxWidth: 480, height: '100%', background: BGS[i % BGS.length], transition: 'background .5s', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top) + 10px)', left: 12, right: 12, display: 'flex', gap: 4, zIndex: 2 }}>
          {slides.map((s, n) => (
            <span key={s.key} style={{ flex: 1, height: 3, borderRadius: 2, background: 'rgba(255,255,255,.3)', overflow: 'hidden' }}>
              <span key={n === i ? `on-${i}` : 'off'} style={{ display: 'block', height: '100%', background: '#fff', width: n < i ? '100%' : n > i ? 0 : undefined,
                animation: n === i && i < last ? `fm-wr-bar ${STEP_MS}ms linear both` : undefined, animationPlayState: paused ? 'paused' : 'running', ...(n === i && i === last ? { width: '100%' } : {}) }} />
            </span>
          ))}
        </div>
        <button type="button" aria-label="Cerrar" onClick={onClose}
          style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top) + 22px)', right: 12, zIndex: 3, width: 40, height: 40, border: 0, borderRadius: '50%', background: 'rgba(0,0,0,.25)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
          <Icon name="close" size={20} />
        </button>
        <div key={slides[i].key} className="fm-wr" style={{ position: 'absolute', inset: 0, padding: 'calc(env(safe-area-inset-top) + 84px) 28px calc(env(safe-area-inset-bottom) + 40px)', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14 }}>
          {slides[i].body}
          {i === last && (
            <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
              <button type="button" style={pillBtn(true)} onClick={() => nav(`/cierre?start=${d.start}&end=${d.end}`, { replace: true })}>Ver el cierre</button>
              <button type="button" style={pillBtn(false)} onClick={() => go(0)}>Otra vez</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const kicker: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 800, opacity: 0.8, letterSpacing: '0.02em' }
const huge: CSSProperties = { margin: 0, fontSize: 'clamp(44px, 14vw, 64px)', fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1 }
const big: CSSProperties = { margin: 0, fontSize: 'clamp(30px, 9vw, 40px)', fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.08 }
const text: CSSProperties = { margin: 0, fontSize: 18, fontWeight: 700, opacity: 0.9, lineHeight: 1.35 }

function buildSlides(d: WrappedData, eur: (v: number) => string, month: string): Slide[] {
  const out: Slide[] = []
  const spentPct = changePct(d.spent, d.previous.spent)

  out.push({ key: 'intro', body: <>
    <p style={kicker}>Tu {month}</p>
    <p style={huge}>Así ha ido el mes</p>
    <p style={text}>{d.count} gastos en {d.days} días. Vamos a verlos.</p>
  </> })

  out.push({ key: 'spent', body: <>
    <p style={kicker}>En total gastaste</p>
    <p style={huge}>{eur(d.spent)}</p>
    <p style={text}>Unos {eur(d.per_day)} al día.</p>
    {spentPct != null && Math.abs(spentPct) >= 1 && (
      <p style={{ ...text, fontWeight: 800 }}>{Math.abs(Math.round(spentPct))} % {spentPct < 0 ? 'menos' : 'más'} que el mes anterior.</p>
    )}
  </> })

  const top = d.top_categories[0]
  if (top) {
    out.push({ key: 'category', body: <>
      <p style={kicker}>Tu categoría del mes</p>
      <CatTile name={top.name} size={84} radius={26} />
      <p style={big}>{top.name}</p>
      <p style={text}>{eur(top.amount)}, el {Math.round(top.pct)} % de todo lo que gastaste.</p>
      {d.top_categories.length > 1 && (
        <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
          {d.top_categories.slice(0, 5).map((c, n) => (
            <div key={c.category_id ?? 'none'} style={{ display: 'grid', gridTemplateColumns: '22px minmax(0,1fr) auto', gap: 10, alignItems: 'center', fontWeight: 800, fontSize: 15 }}>
              <span style={{ opacity: 0.7 }}>{n + 1}</span>
              <span style={{ position: 'relative', height: 30, borderRadius: 10, background: 'rgba(255,255,255,.12)', overflow: 'hidden' }}>
                <span style={{ position: 'absolute', inset: 0, width: `${Math.max(8, (c.amount / top.amount) * 100)}%`, background: 'rgba(255,255,255,.28)', borderRadius: 10 }} />
                <span style={{ position: 'relative', lineHeight: '30px', paddingLeft: 10, whiteSpace: 'nowrap' }}>{c.name}</span>
              </span>
              <span>{eur(c.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </> })
  }

  if (d.top_merchant) {
    const m = d.top_merchant
    out.push({ key: 'merchant', body: <>
      <p style={kicker}>Donde más dinero dejaste</p>
      <MerchantTile name={m.name} merchant={m.merchant} size={84} radius={26} />
      <p style={big}>{m.name}</p>
      <p style={text}>{eur(m.amount)} en {m.count === 1 ? 'una sola compra' : `${m.count} compras`}.</p>
    </> })
  }

  const f = d.frequent_merchant
  if (f && f.name !== d.top_merchant?.name) {
    out.push({ key: 'frequent', body: <>
      <p style={kicker}>Tu sitio de siempre</p>
      <MerchantTile name={f.name} merchant={f.merchant} size={84} radius={26} />
      <p style={big}>{f.name}</p>
      <p style={text}>Fuiste {f.count} veces, {eur(f.amount)} en total.</p>
    </> })
  }

  if (d.biggest) {
    const b = d.biggest
    const day = new Date(`${b.date}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
    out.push({ key: 'biggest', body: <>
      <p style={kicker}>Tu compra más grande</p>
      <p style={huge}>{eur(b.amount)}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <MerchantTile name={b.name} merchant={b.merchant} size={48} radius={16} />
        <p style={{ ...text, fontWeight: 800 }}>{b.name}</p>
      </div>
      <p style={text}>El {day}.</p>
    </> })
  }

  if (d.top_weekday) {
    out.push({ key: 'weekday', body: <>
      <p style={kicker}>Tu día más caro</p>
      <p style={huge}>Los {d.top_weekday.name.endsWith('s') ? d.top_weekday.name : `${d.top_weekday.name}s`}</p>
      <p style={text}>Se llevaron {eur(d.top_weekday.amount)} del mes.</p>
      {d.no_spend_days > 0 && <p style={{ ...text, fontWeight: 800 }}>Y {d.no_spend_days === 1 ? 'tuviste 1 día' : `tuviste ${d.no_spend_days} días`} sin gastar nada.</p>}
    </> })
  }

  if (d.merchant_count > 0) {
    out.push({ key: 'new', body: <>
      <p style={kicker}>Comercios</p>
      <p style={huge}>{d.merchant_count}</p>
      <p style={text}>sitios distintos donde pagaste con tarjeta.</p>
      {d.new_merchants > 0 && <p style={{ ...text, fontWeight: 800 }}>{d.new_merchants === 1 ? '1 era nuevo' : `${d.new_merchants} eran nuevos`} para ti.</p>}
    </> })
  }

  const rate = d.income > 0 ? Math.round((d.saved / d.income) * 100) : null
  out.push({ key: 'end', body: <>
    <p style={kicker}>{d.saved >= 0 ? 'Al final del mes ahorraste' : 'Este mes gastaste de más'}</p>
    <p style={huge}>{eur(Math.abs(d.saved))}</p>
    {rate != null && d.saved > 0 && <p style={text}>El {rate} % de lo que entró.</p>}
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
      <Stat k="Entró" v={eur(d.income)} />
      <Stat k="Salió" v={eur(d.spent)} />
      <Stat k="Gastos" v={String(d.count)} />
      <Stat k="Al día" v={eur(d.per_day)} />
    </div>
  </> })
  return out
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ background: 'rgba(255,255,255,.12)', borderRadius: 18, padding: '12px 14px' }}>
      <span style={{ display: 'block', fontSize: 13, fontWeight: 700, opacity: 0.75 }}>{k}</span>
      <span style={{ display: 'block', fontSize: 20, fontWeight: 800, marginTop: 2 }}>{v}</span>
    </div>
  )
}
