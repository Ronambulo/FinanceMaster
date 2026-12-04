// Plan y sus pantallas (tableros Plan, PCPlan, Presupuestos, Recurrentes, Objetivos, Deudas, MesAMes y Logros).
import { scrollToTop } from '@/app/scroller'
import { cur as curSym } from '@/lib/format'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  budgetApi, catApi, dashApi, debtApi, exportApi, goalApi, recurringApi, shareApi, txApi,
  type MonthlyDetailRow,
  type BudgetStatus, type Category, type Debt, type Goal, type MonthlyTrend, type RecurringGroup, type UpcomingRecurring,
} from '@/lib/api'
import { isModuleOn, type ModuleId } from '@/lib/preferences'
import { usePreferencesStore } from '@/store/preferences'
import { BROKERS, visibleAccounts } from '@/lib/accounts'
import { categoriesFor, monthKey, parseAmount, shortDate } from '@/lib/movements'
import {
  TONE_COLORS, badges, bestMonth, budgetTone, budgetTotals, daysLeftInMonth, debtTotals, debtsSummary,
  goalSub, goalTarget, goalsReserved, lastGreenMonth, linePoints, longMonth, longestStreak, monthlySummary,
  periodText, recurringMonthDays, recurringMonthly, recurringWhen, savingsAverage, streakDays,
} from '@/lib/plan'
import { PCHeader, useIsPC } from '@/app/Shell'
import { usePayrollCycle } from '@/hooks/usePayrollCycle'
import { usePeriodWords } from '@/hooks/usePeriodWords'
import { bestCycle, calendarCycles, cycleAverage, cycleDaysLeft, cycleEstimatedEnd, cycleMonth, cycleRows, previousSpendAligned } from '@/lib/cycles'
import { CatPickSheet } from '@/ui/CatPick'
import { confirm } from '@/ui/Confirm'
import { Icon, catTone, toneColors, toneIcon, CatGlyph, CatTile, type AnyIcon } from '@/ui/Icon'
import { MerchantTile } from '@/ui/tx'
import { toast } from '@/ui/Toast'
import {
  Btn, C, Divider, Empty, Field, Header, Label, PickField, Pill, Ring, RoundBtn, Section, Segmented, Sheet, SheetOption,
  Skeleton, SubHeader, Switch, useMoney,
} from '@/ui/kit'

const card: CSSProperties = { background: C.card, borderRadius: 24, boxShadow: 'var(--sh-card)' }
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'No se pudo guardar')
const todayIso = () => new Date().toISOString().slice(0, 10)

/** En PC las subpantallas van en una columna de 680 px. */
function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const pc = useIsPC()
  return <div style={pc ? { maxWidth: wide ? 1400 : 680, paddingBottom: wide ? 32 : 0 } : { paddingBottom: 40 }}>{children}</div>
}

/** Cifra de resumen en PC. */
function StatCard({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <section style={{ ...card, padding: '16px 20px', minWidth: 0 }}>
      <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>{label}</p>
      <p style={{ margin: '2px 0 0', fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em', color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</p>
    </section>
  )
}
const pcLabel: CSSProperties = { margin: '20px 4px 8px' }
const thStyle: CSSProperties = { fontSize: 12, fontWeight: 500, color: C.muted, whiteSpace: 'nowrap' }
const numCell: CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const cellText: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
function TableHead({ cols, labels, right = [] }: { cols: string; labels: string[]; right?: number[] }) {
  return (
    <div aria-hidden="true" style={{ display: 'grid', gridTemplateColumns: cols, gap: 16, padding: '12px 0 8px' }}>
      {labels.map((l, i) => <span key={i} style={{ ...thStyle, textAlign: right.includes(i) ? 'right' : 'left' }}>{l}</span>)}
    </div>
  )
}
const dayMonth = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })

/** Calendario del mes con los cargos fijos de cada día. */
function RecurringCalendar({ groups, today }: { groups: RecurringGroup[]; today: Date }) {
  const money = useMoney()
  const y = today.getFullYear()
  const m = today.getMonth()
  const days = useMemo(() => recurringMonthDays(groups, y, m), [groups, y, m])
  const n = new Date(y, m + 1, 0).getDate()
  const lead = (new Date(y, m, 1).getDay() + 6) % 7
  const title = new Date(y, m, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
  const amt = (gs: RecurringGroup[]) => gs.reduce((a, g) => a + Math.abs(g.avg_amount ?? 0), 0)
  const total = [...days.values()].reduce((a, gs) => a + amt(gs), 0)
  const left = [...days.entries()].filter(([d]) => d >= today.getDate()).reduce((a, [, gs]) => a + amt(gs), 0)
  return (
    <section style={{ ...card, padding: '20px 20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <span style={{ fontWeight: 600, fontSize: 17, textTransform: 'capitalize' }}>{title}</span>
        <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>{money(total, { euro: true, decimals: 0 })}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, marginTop: 16 }}>
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(d => <span key={d} style={{ textAlign: 'center', fontSize: 12, fontWeight: 500, color: C.muted, paddingBottom: 4 }}>{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: n }, (_, i) => {
          const d = i + 1
          const hits = days.get(d) ?? []
          const isToday = d === today.getDate()
          const past = d < today.getDate()
          return (
            <div key={d} title={hits.length ? hits.map(g => `${g.display_name} ${money(-Math.abs(g.avg_amount ?? 0))}`).join('\n') : undefined}
              style={{ height: 46, borderRadius: 12, background: hits.length ? C.field : 'transparent', boxShadow: isToday ? `inset 0 0 0 2px ${C.accent}` : undefined, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, opacity: past ? 0.45 : 1 }}>
              <span style={{ fontSize: 13, fontWeight: hits.length || isToday ? 600 : 500, color: hits.length || isToday ? C.text : C.muted }}>{d}</span>
              {hits.length > 0 && <span style={{ fontSize: 10, fontWeight: 600, color: C.red, lineHeight: 1 }}>{fmt0(amt(hits))}</span>}
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
        <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>Queda por pagar este mes</span>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{money(left, { euro: true })}</span>
      </div>
    </section>
  )
}

function useModule(id: ModuleId) {
  const prefs = usePreferencesStore(s => s.prefs)
  return isModuleOn(prefs, id)
}

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries()
}

// ── Hub ─────────────────────────────────────────────────────────────────────

interface Tile { id: ModuleId; to: string; icon: AnyIcon; title: string; sub: string }

/** Ingresos y gastos de los últimos `n` ciclos de nómina (como Inicio y Mes a mes),
 *  con la forma de la tendencia mensual: `month` es el mes al que pertenece cada ciclo. */
function useCycleTrend(n: number, enabled = true) {
  const payroll = usePayrollCycle(0)
  const today = useMemo(() => new Date(), [])
  const cycles = useMemo(
    () => (payroll.cycles.length ? payroll.cycles.slice(-n) : calendarCycles(today, n)),
    [payroll.cycles, n, today],
  )
  const range = cycles.length ? { date_from: cycles[0].start, date_to: cycles[cycles.length - 1].end } : null
  const detail = useQuery({
    queryKey: ['cycles-detail', range],
    queryFn: () => dashApi.monthlyDetail(range!),
    enabled: enabled && !payroll.loading && !!range,
  })
  const data = useMemo<MonthlyTrend[] | undefined>(
    () => detail.data && cycleRows(cycles, detail.data).map(r => ({ month: cycleMonth(r), income: r.income, expenses: r.expenses, savings: r.savings })),
    [detail.data, cycles],
  )
  return { data, isLoading: payroll.loading || detail.isLoading }
}

/** Último día del mes natural de una fecha 'YYYY-MM-DD' (sin nómina, el periodo es el mes entero). */
function monthEnd(iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** Estado de los presupuestos del ciclo de nómina actual. */
function useBudgetStatus(enabled = true) {
  const payroll = usePayrollCycle(0)
  // El ciclo abierto acaba en hoy + 45 días; para prorratear el límite se usa su fin estimado.
  const from = payroll.periodStart
  // Si la nómina se retrasa, hoy ya pasó el fin estimado: no dejar fuera los últimos movimientos.
  const est = payroll.cycles.length ? cycleEstimatedEnd(payroll.cycles, payroll.selectedCycleIdx) : monthEnd(payroll.periodStart)
  const today = new Date().toLocaleDateString('sv')
  const to = payroll.isLatestCycle && est && est < today ? today : est
  return useQuery({
    queryKey: ['budgets', 'status', from, to],
    queryFn: () => budgetApi.status(undefined, from, to),
    enabled: enabled && !payroll.loading && !!from && !!to,
  })
}

function usePlanData() {
  const prefs = usePreferencesStore(s => s.prefs)
  const on = (id: ModuleId) => isModuleOn(prefs, id)
  const trend = useCycleTrend(6, on('monthly'))
  const budgets = useBudgetStatus(on('budgets'))
  const upcoming = useQuery({ queryKey: ['upcoming', 30], queryFn: () => dashApi.upcoming(30), enabled: on('recurring') })
  const goals = useQuery({ queryKey: ['goals'], queryFn: goalApi.list, enabled: on('goals') })
  const debts = useQuery({ queryKey: ['debts'], queryFn: debtApi.list, enabled: on('debts') })
  const streak = useStreak(on('achievements'))
  const shares = useQuery({ queryKey: ['shares'], queryFn: shareApi.list, enabled: on('shared') })
  const w = usePeriodWords()
  // Presupuestos, recurrentes y objetivos se ven enteros; el resto va en la lista de abajo.
  const more: Tile[] = [
    { id: 'debts' as const, to: '/deudas', icon: 'receipt' as const, title: 'Deudas', sub: debts.data ? debtsSummary(debts.data) : '' },
    { id: 'monthly' as const, to: '/monthly', icon: 'calendar' as const, title: w.each, sub: trend.data ? monthlySummary(trend.data) : '' },
    { id: 'shared' as const, to: '/compartidos', icon: 'group' as const, title: 'Compartidos', sub: shares.data ? (shares.data.total_owed > 0 ? `Te deben ${fmt0(shares.data.total_owed)} ${curSym()}` : 'Todo saldado') : '' },
    { id: 'achievements' as const, to: '/logros', icon: 'trophy' as const, title: 'Logros', sub: streak.current > 0 ? `Racha de ${streak.current} ${streak.current === 1 ? 'día' : 'días'}` : 'Empieza tu racha' },
  ].filter(t => on(t.id))
  return { budgets, upcoming, goals, more, on }
}

/** Título de una tarjeta del resumen con su enlace a la pantalla completa. */
function CardHead({ title, to, pc }: { title: string; to: string; pc?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
      <h2 style={{ margin: 0, fontSize: pc ? 18 : 17, fontWeight: 600 }}>{title}</h2>
      <Link to={to} style={{ fontSize: 13, fontWeight: 600, color: C.accentText, display: 'flex', alignItems: 'center', gap: 2, minHeight: 32 }}>
        Ver todos<Icon name="chev-r" size={14} />
      </Link>
    </div>
  )
}

/** Barra de un presupuesto con el arrastre a la vista: lo que se debe de ciclos anteriores
 *  aparece rayado en rojo al principio (ya está "gastado"), y lo que sobra alarga la barra
 *  con un tramo verde al final. */
function CarryBar({ b, color, height }: { b: BudgetStatus; color: string; height: number }) {
  const carry = b.carryover ?? 0
  const base = Math.max(0, b.limit ?? b.budgeted - carry)
  const owed = Math.max(0, -carry)
  const extra = Math.max(0, carry)
  const total = Math.max(base + extra, owed + b.spent, 1e-9)
  // Lo que pasa del disponible (límite − deuda + extra) va rayado al final.
  const over = Math.max(0, owed + b.spent - (base + extra))
  const inLimit = b.spent - over
  const w = (n: number) => `${Math.min(100, (n / total) * 100)}%`
  const hatch = `repeating-linear-gradient(-45deg, ${C.red} 0 2px, color-mix(in srgb, ${C.red} 22%, transparent) 2px 6px)`
  const seg = (style: CSSProperties) => <span style={{ position: 'absolute', top: 0, bottom: 0, ...style }} />
  return (
    <span style={{ position: 'relative', display: 'block', height, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
      {extra > 0 && seg({ left: w(base), width: w(extra), background: `color-mix(in srgb, ${C.green} 26%, transparent)` })}
      {owed > 0 && seg({ left: 0, width: w(owed), background: hatch })}
      {inLimit > 0 && seg({ left: w(owed), width: w(inLimit), background: over > 0.005 ? C.red : color, borderRadius: over > 0.005 ? 0 : '0 99px 99px 0' })}
      {over > 0.005 && seg({ right: 0, width: w(over), background: hatch, borderLeft: `2px solid ${C.card}` })}
    </span>
  )
}

/** Para el icono: un grupo usa el de su primera categoría. */
const glyphOf = (b: BudgetStatus) => b.category_names?.[0] ?? b.category_name

function BudgetMini({ b, pc }: { b: BudgetStatus; pc?: boolean }) {
  const t = catTone(glyphOf(b), 'expense')
  const col = toneColors(t)
  const over = b.pct_used > 100
  const size = pc ? 36 : 34
  return (
    <Link to="/presupuestos" style={{ display: 'grid', gridTemplateColumns: `${size}px minmax(0, 1fr)`, gap: 12, alignItems: 'center', padding: pc ? '12px 0' : '11px 0', color: C.text }}>
      <span aria-hidden="true" style={{ width: size, height: size, borderRadius: size / 2, background: over ? 'var(--c-3a1a1e)' : col.bg, color: over ? C.red : col.fg, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><CatGlyph name={glyphOf(b)} tone={t} size={16} /></span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, gap: 8 }}>
          <span style={{ fontWeight: 600, ...cellText }}>{b.category_name}</span>
          <span style={{ fontWeight: 500, color: over ? C.red : C.muted, whiteSpace: 'nowrap' }}>{fmt0(b.spent)} de {fmt0(b.budgeted)} {curSym()}</span>
        </span>
        <CarryBar b={b} color={col.fg} height={8} />
      </span>
    </Link>
  )
}

function BudgetsCard({ list, loading, pc, onNew }: { list: BudgetStatus[] | undefined; loading: boolean; pc?: boolean; onNew: () => void }) {
  const money = useMoney()
  const payroll = usePayrollCycle(0)
  // Los que más se acercan al límite, primero.
  const sorted = useMemo(() => [...(list ?? [])].sort((a, b) => b.pct_used - a.pct_used), [list])
  const tot = budgetTotals(sorted)
  const pct = Math.round(tot.ratio * 100)
  const left = payroll.cycles.length ? cycleDaysLeft(payroll.cycles, new Date()) : daysLeftInMonth(new Date())
  const leftText = `Quedan ${left} ${left === 1 ? 'día' : 'días'}`
  const ring = <Ring ratio={tot.ratio} size={pc ? 60 : 54} stroke={pc ? 7 : 6} color="var(--c-8b85ff)"><span style={{ fontSize: 13, fontWeight: 600 }}>{pct} %</span></Ring>
  const stat = (label: string, value: ReactNode) => (
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
      <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>{label}</span>
      <span style={{ fontSize: 24, fontWeight: 600, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>{value}</span>
    </div>
  )
  const newBtn = !pc && (
    <Btn kind="secondary" icon="plus" height={44} onClick={onNew} style={{ margin: '4px 0 6px', background: C.field, boxShadow: 'none', fontSize: 14, padding: '0 16px 0 12px' }}>Nuevo presupuesto</Btn>
  )
  return (
    <section style={{ ...card, padding: pc ? '20px 24px 14px' : '18px 18px 8px', ...(pc ? { flex: '999 1 560px', minWidth: 0 } : { margin: '16px 16px 0' }) }}>
      <CardHead title="Presupuestos" to="/presupuestos" pc={pc} />
      {loading ? <Skeleton h={pc ? 200 : 160} r={16} style={{ margin: '8px 0 12px' }} /> : sorted.length === 0 ? (
        <>
          <p style={{ margin: '4px 0 12px', color: C.muted, fontWeight: 500, fontSize: 14 }}>Pon un límite a lo que gastas en una categoría o en varias.</p>
          {newBtn}
        </>
      ) : (
        <>
          {pc ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginTop: 12, paddingBottom: 16, borderBottom: `1px solid ${C.line}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                {ring}
                {stat('Gastado', money(tot.spent, { euro: true, decimals: 0 }))}
              </div>
              {stat('Límite total', money(tot.budgeted, { euro: true, decimals: 0 }))}
              {stat('Te quedan', money(Math.max(0, tot.budgeted - tot.spent), { euro: true, decimals: 0 }))}
              {stat('Días restantes', left)}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 8, paddingBottom: 16, borderBottom: `1px solid ${C.line}` }}>
              {ring}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                  {money(tot.spent, { euro: true, decimals: 0 })} <span style={{ fontSize: 14, color: C.muted, fontWeight: 500 }}>de {money(tot.budgeted, { euro: true, decimals: 0 })}</span>
                </span>
                <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{leftText}</span>
              </div>
            </div>
          )}
          <div style={pc ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', columnGap: 32, marginTop: 6 } : undefined}>
            {sorted.slice(0, pc ? 8 : 6).map(b => <BudgetMini key={b.budget_id} b={b} pc={pc} />)}
          </div>
          {newBtn}
        </>
      )}
    </section>
  )
}

/** "Hoy", "Mañana" o "Vie, 5 dic". */
function chargeWhen(iso: string, today: Date): string {
  const w = recurringWhen(iso, null, today)
  if (w === 'Hoy' || w === 'Mañana') return w
  const s = dayMonth(iso)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function ChargesCard({ list, loading, until, pc }: { list: UpcomingRecurring[] | undefined; loading: boolean; until: string | null; pc?: boolean }) {
  const money = useMoney()
  const w = usePeriodWords()
  const today = new Date()
  const dated = (list ?? []).filter(u => u.next_expected_date).sort((a, b) => a.next_expected_date!.localeCompare(b.next_expected_date!))
  const pending = until ? dated.filter(u => u.next_expected_date!.slice(0, 10) <= until).reduce((a, u) => a + Math.abs(u.avg_amount ?? 0), 0) : null
  return (
    <section style={{ ...card, padding: pc ? '18px 22px 8px' : '18px 18px 8px', margin: pc ? 0 : '12px 16px 0' }}>
      <CardHead title="Próximos cargos" to="/recurrentes" pc={pc} />
      {loading ? <Skeleton h={130} r={16} style={{ margin: '8px 0 12px' }} /> : dated.length === 0 ? (
        <p style={{ margin: '4px 0 12px', color: C.muted, fontWeight: 500, fontSize: 14 }}>Nada en los próximos 30 días</p>
      ) : (
        <>
          {dated.slice(0, pc ? 4 : 3).map(u => (
            <div key={u.id} style={{ display: 'grid', gridTemplateColumns: `${pc ? 38 : 40}px minmax(0, 1fr) auto`, gap: 12, alignItems: 'center', padding: pc ? '8px 0' : '10px 0' }}>
              <MerchantTile name={u.display_name} merchant={u.merchant} category={u.category?.name} type={u.category?.type ?? 'expense'} size={pc ? 38 : 40} radius={pc ? 13 : 14} />
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontWeight: 600, fontSize: pc ? 14 : 15, ...cellText }}>{u.display_name}</span>
                <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{chargeWhen(u.next_expected_date!, today)}</span>
              </span>
              <span style={{ fontWeight: 600, fontSize: pc ? 14 : undefined, whiteSpace: 'nowrap' }}>{money(-Math.abs(u.avg_amount ?? 0))}</span>
            </div>
          ))}
          {pending != null && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '12px 0 12px', borderTop: `1px solid ${C.line}`, marginTop: pc ? 4 : 2 }}>
              <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>Queda por pagar {w.this}</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{money(pending, { euro: true })}</span>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function GoalsCard({ list, loading, pc }: { list: Goal[] | undefined; loading: boolean; pc?: boolean }) {
  const active = (list ?? []).filter(g => g.is_active)
  const today = new Date()
  return (
    <section style={{ ...card, padding: pc ? '18px 22px 12px' : '18px 18px 16px', margin: pc ? 0 : '12px 16px 0' }}>
      <CardHead title="Objetivos" to="/objetivos" pc={pc} />
      {loading ? <Skeleton h={90} r={16} style={{ margin: '8px 0 4px' }} /> : active.length === 0 ? (
        <p style={{ margin: '4px 0 0', color: C.muted, fontWeight: 500, fontSize: 14 }}>Ahorra para algo concreto y mira cómo avanza.</p>
      ) : active.slice(0, 3).map(g => {
        const look = goalLook(g)
        const target = goalTarget(g)
        const pct = Math.round(g.progress_pct)
        const amount = target != null ? `${fmtAuto(g.current_amount)} de ${fmt0(target)} ${curSym()}` : goalSub(g, today)
        return (
          <Link key={g.id} to="/objetivos" style={{ display: 'flex', flexDirection: 'column', gap: pc ? 7 : 8, padding: pc ? '8px 0' : '10px 0', color: C.text }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14 }}>
              <span style={{ fontWeight: 600, ...cellText }}>{g.name}</span>
              <span style={{ fontWeight: 600, color: pc ? C.muted : undefined, whiteSpace: 'nowrap' }}>{pc ? amount : `${pct} %`}</span>
            </span>
            <span style={{ display: 'block', height: pc ? 7 : 8, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
              <span style={{ display: 'block', width: `${Math.min(100, Math.max(0, pct))}%`, height: '100%', borderRadius: 99, background: look.color }} />
            </span>
            {!pc && <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{amount}</span>}
          </Link>
        )
      })}
    </section>
  )
}

function MoreIcon({ t, size }: { t: Tile; size: number }) {
  return <span style={{ width: size, height: size, borderRadius: size === 40 ? 14 : 12, background: C.soft, color: C.accentText, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon name={t.icon} size={size === 40 ? 20 : 18} /></span>
}

export default function Plan() {
  const pc = useIsPC()
  const d = usePlanData()
  const payroll = usePayrollCycle(0)
  const [newBudget, setNewBudget] = useState(false)
  const month = payroll.isPayrollCycle ? payroll.cycleRangeLabel : longMonth(monthKey(new Date()))
  // Fin del periodo actual, para lo que queda por pagar.
  const until = payroll.cycles.length ? cycleEstimatedEnd(payroll.cycles, payroll.selectedCycleIdx) : monthEnd(payroll.periodStart)
  const budgets = d.on('budgets') && <BudgetsCard list={d.budgets.data} loading={d.budgets.isLoading} pc={pc} onNew={() => setNewBudget(true)} />
  const charges = d.on('recurring') && <ChargesCard list={d.upcoming.data} loading={d.upcoming.isLoading} until={until ?? null} pc={pc} />
  const goals = d.on('goals') && <GoalsCard list={d.goals.data} loading={d.goals.isLoading} pc={pc} />
  const sheet = newBudget && <BudgetSheet budget={null} onClose={() => setNewBudget(false)} />

  if (pc) {
    const side = charges || goals
    return (
      <>
        <PCHeader title="Plan" sub={month} search={false} add={false}
          actions={d.on('budgets') ? <Btn icon="plus" height={44} onClick={() => setNewBudget(true)} style={{ width: 'auto', padding: '0 18px 0 14px', fontSize: 14, borderRadius: 14 }}>Nuevo presupuesto</Btn> : undefined} />
        <div style={{ maxWidth: 1400, display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 32 }}>
          {(budgets || side) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch' }}>
              {budgets}
              {side && <div style={{ flex: '1 1 340px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>{charges}{goals}</div>}
            </div>
          )}
          {d.more.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
              {d.more.map(t => (
                <Link key={t.id} to={t.to} style={{ ...card, borderRadius: 22, padding: '16px 20px', color: C.text, display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) 16px', gap: 12, alignItems: 'center', minHeight: 72 }}>
                  <MoreIcon t={t} size={40} />
                  <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontWeight: 600, fontSize: 15 }}>{t.title}</span>
                    <span style={{ fontSize: 13, color: C.muted, fontWeight: 500, ...cellText }}>{t.sub || ' '}</span>
                  </span>
                  <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={16} /></span>
                </Link>
              ))}
            </div>
          )}
        </div>
        {sheet}
      </>
    )
  }

  return (
    <div style={{ paddingBottom: 40 }}>
      <Header title="Plan" sub={month} />
      {budgets}
      {charges}
      {goals}
      {d.more.length > 0 && (
        <section style={{ ...card, margin: '12px 16px 0', padding: '4px 20px' }}>
          {d.more.map((t, i) => (
            <Link key={t.id} to={t.to} style={{ display: 'grid', gridTemplateColumns: '36px minmax(0, 1fr) auto 16px', gap: 12, alignItems: 'center', minHeight: 56, color: C.text, borderTop: i > 0 ? `1px solid ${C.line}` : undefined }}>
              <MoreIcon t={t} size={36} />
              <span style={{ fontWeight: 600, fontSize: 15 }}>{t.title}</span>
              <span style={{ fontSize: 13, color: C.muted, fontWeight: 500, whiteSpace: 'nowrap' }}>{t.sub}</span>
              <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={16} /></span>
            </Link>
          ))}
        </section>
      )}
      {sheet}
    </div>
  )
}

const fmt0 = (n: number) => Math.round(n).toLocaleString('es-ES')
const fmt2 = (n: number) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "650" o "620,40": sin decimales si es entero. */
const fmtAuto = (n: number) => (Number.isInteger(Math.round(n * 100) / 100) ? fmt0(n) : fmt2(n))

// ── Presupuestos ────────────────────────────────────────────────────────────

export function Presupuestos() {
  const money = useMoney()
  const payroll = usePayrollCycle(0)
  const status = useBudgetStatus()
  const [edit, setEdit] = useState<BudgetStatus | 'new' | null>(null)
  const list = status.data ?? []
  const tot = budgetTotals(list)
  const pct = Math.round(tot.ratio * 100)
  const left = payroll.cycles.length ? cycleDaysLeft(payroll.cycles, new Date()) : daysLeftInMonth(new Date())

  return (
    <Page>
      <SubHeader title="Presupuestos" back="/plan" actions={<RoundBtn icon="plus" label="Nuevo presupuesto" onClick={() => setEdit('new')} />} />
      {status.isLoading ? (
        <div style={{ margin: '16px 16px 0' }}><Skeleton h={100} /></div>
      ) : list.length === 0 ? (
        <Empty icon="pie" title="Sin presupuestos" text="Pon un límite a lo que gastas en una categoría o en varias." action={<Btn icon="plus" onClick={() => setEdit('new')}>Nuevo presupuesto</Btn>} />
      ) : (
        <>
          <section style={{ ...card, margin: '16px 16px 0', padding: '20px 20px' }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
              <Ring ratio={tot.ratio} size={64} stroke={8} color="var(--c-8b85ff)">{pct} %</Ring>
              <div>
                <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Gastado de {fmt0(tot.budgeted)} {curSym()}</p>
                <p style={{ margin: 0, fontSize: 26, fontWeight: 600 }}>{money(tot.spent, { euro: true })}</p>
                <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>Quedan {left} {left === 1 ? 'día' : 'días'}</span>
              </div>
            </div>
          </section>
          <Section style={{ margin: '12px 16px 0' }}>
            {list.map((b, i) => (
              <div key={b.budget_id}>
                {i > 0 && <Divider margin="0" />}
                <BudgetRow b={b} onClick={() => setEdit(b)} />
              </div>
            ))}
          </Section>
        </>
      )}
      {edit && <BudgetSheet budget={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Page>
  )
}

function BudgetRow({ b, onClick }: { b: BudgetStatus; onClick: () => void }) {
  const tone = TONE_COLORS[budgetTone(b.pct_used)]
  return (
    <a role="button" tabIndex={0} onClick={onClick} onKeyDown={e => e.key === 'Enter' && onClick()} style={{ display: 'block', padding: '12px 0', color: C.text, cursor: 'pointer' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '36px 1fr auto', gap: 12, alignItems: 'center' }}>
        <CatTile name={glyphOf(b)} type="expense" size={36} radius={18} icon={17} />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.category_name}</span>
          <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{fmt2(b.spent)} de {fmtAuto(b.budgeted)} {curSym()}</span>
        </span>
        <span style={{ background: tone.bg, color: tone.fg, borderRadius: 99, padding: '4px 12px', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' }}>{Math.round(b.pct_used)} %</span>
      </div>
      <div style={{ margin: '12px 0 0 48px' }}>
        <CarryBar b={b} color={tone.fg} height={8} />
      </div>
    </a>
  )
}

function BudgetSheet({ budget, onClose }: { budget: BudgetStatus | null; onClose: () => void }) {
  const invalidate = useInvalidate()
  const categories = useQuery({ queryKey: ['categories'], queryFn: catApi.list })
  const [ids, setIds] = useState<number[]>(budget?.category_ids?.length ? budget.category_ids : budget?.category_id ? [budget.category_id] : [])
  const [name, setName] = useState(budget?.name ?? '')
  const [pick, setPick] = useState(false)
  const [amount, setAmount] = useState(budget ? fmtAuto(budget.amount ?? budget.budgeted) : '')
  const byId = new Map((categories.data ?? []).map(c => [c.id, c.name]))
  // Mientras cargan las categorías, los nombres que ya trae el presupuesto.
  const names = ids.map((id, i) => byId.get(id) ?? budget?.category_names?.[i] ?? budget?.category_name ?? '')
  const group = ids.length > 1
  const value = parseAmount(amount)
  const valid = !!value && value > 0 && ids.length > 0
  const save = useMutation({
    mutationFn: () => {
      const cats = { category_ids: ids, name: group ? name.trim() : '' }
      return budget
        ? budgetApi.update(budget.budget_id, { amount: value!, ...cats })
        : budgetApi.create({ ...cats, amount: value!, is_recurring: true, month: null })
    },
    onSuccess: () => { invalidate(); toast(budget ? 'Presupuesto guardado' : 'Presupuesto creado'); onClose() },
    onError: e => toast(errText(e), { error: true }),
  })
  async function remove() {
    if (!budget) return
    const ok = await confirm({ title: 'Eliminar presupuesto', text: `Se quitará el límite de ${budget.category_name}.`, action: 'Eliminar', danger: true })
    if (!ok) return
    try { await budgetApi.delete(budget.budget_id); invalidate(); toast('Presupuesto eliminado'); onClose() } catch (e) { toast(errText(e), { error: true }) }
  }
  return (
    <>
      <Sheet open onClose={onClose} title={budget ? budget.category_name : 'Nuevo presupuesto'}>
        <PickField label={group ? 'Categorías' : 'Categoría'} onClick={() => setPick(true)} lead={names[0] ? <CatTile name={names[0]} type="expense" size={32} radius={16} icon={16} /> : undefined}>
          {names.length ? names.join(', ') : 'Elegir categorías'}
        </PickField>
        {group && <Field label="Nombre" placeholder={names.join(', ')} value={name} maxLength={40} onChange={e => setName(e.target.value)} />}
        <Field label="Límite al mes" inputMode="decimal" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} trail={<span style={{ color: C.muted, fontWeight: 500 }}>{curSym()}</span>}
          onKeyDown={e => { if (e.key === 'Enter' && valid) save.mutate() }} autoFocus={!!budget} />
        {budget && !!budget.carryover && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 4px 12px', fontSize: 14, fontWeight: 500 }}>
            <span style={{ color: C.muted }}>{budget.carryover > 0 ? 'Sobrante de ciclos anteriores' : 'Exceso de ciclos anteriores'}</span>
            <span style={{ color: budget.carryover > 0 ? C.green : C.red, whiteSpace: 'nowrap' }}>{budget.carryover > 0 ? '+' : '−'}{fmt2(Math.abs(budget.carryover))} {curSym()}</span>
          </div>
        )}
        <Btn disabled={!valid || save.isPending} onClick={() => save.mutate()} style={{ marginTop: 6 }}>Guardar</Btn>
        {budget && <Btn kind="ghost" onClick={remove} style={{ marginTop: 8, color: C.red }}>Eliminar presupuesto</Btn>}
      </Sheet>
      <CatPickSheet open={pick} title="Categorías" categories={categoriesFor(categories.data ?? [], 'expense')} multi={{ selected: ids, onChange: setIds }} onClose={() => setPick(false)} />
    </>
  )
}

// ── Recurrentes ─────────────────────────────────────────────────────────────

export function Recurrentes() {
  const money = useMoney()
  const nav = useNavigate()
  const invalidate = useInvalidate()
  const groups = useQuery({ queryKey: ['recurring'], queryFn: recurringApi.list })
  const [add, setAdd] = useState(false)
  const [open, setOpen] = useState<RecurringGroup | null>(null)
  const today = new Date()
  const all = groups.data ?? []
  const active = useMemo(() => all.filter(g => g.is_active).sort((a, b) => (a.next_expected_date ?? '9999').localeCompare(b.next_expected_date ?? '9999')), [all])
  // Sugerencias: detectados que aún no se han añadido ni descartado.
  const suggested = all.filter(g => !g.is_active && !g.is_dismissed)
  const dismissed = all.filter(g => !g.is_active && g.is_dismissed)
  const [showDismissed, setShowDismissed] = useState(false)
  const restore = async (g: RecurringGroup) => {
    try { await recurringApi.update(g.id, { is_dismissed: false }); invalidate(); toast(`${g.display_name} vuelve a sugerencias`) } catch (e) { toast(errText(e), { error: true }) }
  }
  const remove = async (g: RecurringGroup) => {
    const ok = await confirm({ title: 'Eliminar recurrente', text: `Se eliminará ${g.display_name}. Sus movimientos no cambian.`, action: 'Eliminar', danger: true })
    if (!ok) return
    try { await recurringApi.delete(g.id); setOpen(null); invalidate(); toast('Recurrente eliminado') } catch (e) { toast(errText(e), { error: true }) }
  }
  const detect = useMutation({
    mutationFn: recurringApi.detect,
    onSuccess: () => { invalidate(); toast('Recurrentes actualizados') },
    onError: e => toast(errText(e), { error: true }),
  })
  const toggle = async (g: RecurringGroup, on: boolean) => {
    try { await recurringApi.update(g.id, { is_active: on }); invalidate(); toast(on ? `${g.display_name} añadido` : `${g.display_name} pausado`, on ? {} : { undo: () => { recurringApi.update(g.id, { is_active: true }).then(invalidate) } }) } catch (e) { toast(errText(e), { error: true }) }
  }
  // Descartar: deja de contar y la búsqueda automática no lo vuelve a proponer.
  const dismiss = async (g: RecurringGroup) => {
    const was = { is_active: g.is_active, is_dismissed: !!g.is_dismissed }
    try {
      await recurringApi.update(g.id, { is_active: false, is_dismissed: true }); invalidate()
      toast(g.is_active ? `${g.display_name} ya no es recurrente` : 'Sugerencia descartada', { undo: () => { recurringApi.update(g.id, was).then(invalidate) } })
    } catch (e) { toast(errText(e), { error: true }) }
  }

  const pc = useIsPC()
  const monthly = recurringMonthly(all)
  const activeList = (
    <Section style={pc ? { margin: 0 } : undefined}>
      {active.map((g, i) => (
        <div key={g.id}>
          {i > 0 && <Divider margin="0" />}
          <a role="button" tabIndex={0} onClick={() => setOpen(g)} onKeyDown={e => e.key === 'Enter' && setOpen(g)} style={{ display: 'grid', gridTemplateColumns: pc ? '40px minmax(0, 1fr) minmax(0, 200px) 110px' : '40px minmax(0, 1fr) auto', gap: 12, alignItems: 'center', padding: '12px 0', color: C.text, cursor: 'pointer' }}>
            <MerchantTile name={g.display_name} merchant={g.merchant} category={g.category?.name} type={g.category?.type ?? 'expense'} />
            {pc ? (
              <>
                <span style={{ minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.display_name}</span>
                <span style={{ minWidth: 0, fontSize: 13, color: C.muted, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{recurringWhen(g.next_expected_date, g.period_days, today)}</span>
              </>
            ) : (
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.display_name}</span>
                <span style={{ display: 'block', fontSize: 12, color: C.muted, fontWeight: 400 }}>{recurringWhen(g.next_expected_date, g.period_days, today)}</span>
              </span>
            )}
            <span style={{ fontWeight: 600, whiteSpace: 'nowrap', textAlign: 'right' }}>{g.avg_amount != null ? money(-Math.abs(g.avg_amount)) : ''}</span>
          </a>
        </div>
      ))}
    </Section>
  )
  const suggestCard = (g: RecurringGroup) => (
    <section key={g.id} style={{ ...card, margin: pc ? '0 0 10px' : '0 16px 10px', padding: '16px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ width: 40, height: 40, borderRadius: 14, background: C.soft, color: C.accentText, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon name="repeat" size={20} /></span>
        <span role="button" tabIndex={0} onClick={() => setOpen(g)} onKeyDown={e => e.key === 'Enter' && setOpen(g)} style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
          <span style={{ display: 'block', fontWeight: 600 }}>¿{g.display_name} es recurrente?</span>
          <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{g.avg_amount != null ? `${fmt2(Math.abs(g.avg_amount))} ${curSym()} ` : ''}{recurringWhen(null, g.period_days, today).toLowerCase()}</span>
        </span>
        <button type="button" aria-label={`Descartar ${g.display_name}`} title="Descartar" onClick={() => dismiss(g)} style={{ width: 34, height: 34, flex: 'none', border: 0, borderRadius: 10, background: C.field, color: C.muted, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}><Icon name="close" size={16} /></button>
        <button type="button" onClick={() => toggle(g, true)} style={{ height: 34, padding: '0 16px', border: 0, borderRadius: 10, background: C.accent, color: C.white, font: "600 13px 'Manrope', sans-serif", cursor: 'pointer' }}>Añadir</button>
      </div>
    </section>
  )
  // Cambios de precio y cargos que no han llegado.
  const changed = active.filter(g => g.change)
  const ack = async (g: RecurringGroup) => {
    try { await recurringApi.ackChange(g.id); invalidate() } catch (e) { toast(errText(e), { error: true }) }
  }
  const pause = async (g: RecurringGroup) => { await ack(g); toggle(g, false) }
  const changeCard = (g: RecurringGroup) => {
    const c = g.change!
    const eur = (v: number) => `${fmt2(v)} ${curSym()}`
    const title = c.kind === 'missed' ? `${g.display_name} no se ha cobrado`
      : `${g.display_name} ha ${c.kind === 'up' ? 'subido' : 'bajado'} ${eur(Math.abs(c.amount - (c.previous ?? 0)))}`
    const sub = c.kind === 'missed' ? `Tocaba el ${dayMonth(c.date)}` : `Antes ${eur(c.previous ?? 0)}, ahora ${eur(c.amount)}`
    const btn: CSSProperties = { height: 34, padding: '0 16px', border: 0, borderRadius: 10, font: "600 13px 'Manrope', sans-serif", cursor: 'pointer', flex: 'none' }
    return (
      <section key={g.id} style={{ ...card, margin: pc ? '0 0 10px' : '0 16px 10px', padding: '16px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <MerchantTile name={g.display_name} merchant={g.merchant} category={g.category?.name} type={g.category?.type ?? 'expense'} />
          <span role="button" tabIndex={0} onClick={() => setOpen(g)} onKeyDown={e => e.key === 'Enter' && setOpen(g)} style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
            <span style={{ display: 'block', fontWeight: 600, color: c.kind === 'up' ? C.red : c.kind === 'down' ? C.green : C.text }}>{title}</span>
            <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{sub}</span>
          </span>
          {c.kind === 'missed' ? (
            <>
              <button type="button" aria-label={`${g.display_name} sigue activo`} title="Sigue activo" onClick={() => ack(g)} style={{ ...btn, width: 34, padding: 0, background: C.field, color: C.muted, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="close" size={16} /></button>
              <button type="button" onClick={() => pause(g)} style={{ ...btn, background: C.accent, color: C.white }}>Pausar</button>
            </>
          ) : (
            <button type="button" onClick={() => ack(g)} style={{ ...btn, background: C.field, color: C.text }}>Entendido</button>
          )}
        </div>
      </section>
    )
  }

  const dismissedBlock = dismissed.length > 0 && (
    <>
      <button type="button" aria-expanded={showDismissed} onClick={() => setShowDismissed(s => !s)} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: pc ? '18px 4px 8px' : '18px 20px 8px', padding: 0, border: 0, background: 'transparent', color: C.muted, font: "500 13px 'Manrope', sans-serif", cursor: 'pointer' }}>
        Descartados ({dismissed.length})
        <span style={{ display: 'flex', transform: showDismissed ? 'rotate(180deg)' : undefined }}><Icon name="chev-d" size={14} /></span>
      </button>
      {showDismissed && (
        <Section style={pc ? { margin: 0 } : undefined}>
          {dismissed.map((g, i) => (
            <div key={g.id}>
              {i > 0 && <Divider margin="0" />}
              <div style={{ display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) auto', gap: 12, alignItems: 'center', padding: '12px 0' }}>
                <MerchantTile name={g.display_name} merchant={g.merchant} category={g.category?.name} type={g.category?.type ?? 'expense'} />
                <span style={{ minWidth: 0, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: C.muted }}>{g.display_name}</span>
                <button type="button" onClick={() => restore(g)} style={{ height: 34, padding: '0 16px', border: 0, borderRadius: 10, background: C.field, color: C.text, font: "600 13px 'Manrope', sans-serif", cursor: 'pointer' }}>Restaurar</button>
              </div>
            </div>
          ))}
        </Section>
      )}
    </>
  )
  const RCOLS = '40px minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) 110px'
  const activeTable = (
    <Section style={{ margin: 0 }} pad="6px 18px">
      <TableHead cols={RCOLS} labels={['', 'Recurrente', 'Próximo cargo', 'Frecuencia', 'Categoría', 'Importe']} right={[5]} />
      {active.map(g => (
        <div key={g.id}>
          <Divider margin="0" />
          <a role="button" tabIndex={0} onClick={() => setOpen(g)} onKeyDown={e => e.key === 'Enter' && setOpen(g)}
            style={{ display: 'grid', gridTemplateColumns: RCOLS, gap: 16, alignItems: 'center', padding: '12px 0', color: C.text, cursor: 'pointer' }}>
            <MerchantTile name={g.display_name} merchant={g.merchant} category={g.category?.name} type={g.category?.type ?? 'expense'} />
            <span style={{ ...cellText, fontWeight: 600 }}>{g.display_name}</span>
            <span style={{ ...cellText, fontWeight: 600, textTransform: 'capitalize' }}>{g.next_expected_date ? dayMonth(g.next_expected_date) : '—'}</span>
            <span style={{ ...cellText, color: C.muted, fontWeight: 500 }}>{periodText(g.period_days).replace(/^c/, 'C')}</span>
            <span style={{ ...cellText, color: C.muted, fontWeight: 500 }}>{g.category?.name ?? '—'}</span>
            <span style={{ ...numCell, fontWeight: 600 }}>{g.avg_amount != null ? money(-Math.abs(g.avg_amount)) : ''}</span>
          </a>
        </div>
      ))}
    </Section>
  )

  return (
    <Page wide>
      <SubHeader title="Recurrentes" back="/plan" actions={<RoundBtn icon="plus" label="Nuevo recurrente" onClick={() => setAdd(true)} />} />
      {groups.isLoading ? (
        <div style={{ margin: '16px 16px 0' }}><Skeleton h={90} /></div>
      ) : all.length === 0 ? (
        <Empty icon="repeat" title="Sin recurrentes" text="Busca suscripciones y pagos fijos en tus movimientos." action={<Btn icon="search" disabled={detect.isPending} onClick={() => detect.mutate()}>{detect.isPending ? 'Buscando' : 'Buscar recurrentes'}</Btn>} />
      ) : pc ? (
        <div style={{ margin: '16px 16px 0', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: 16, alignItems: 'start' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
              <StatCard label="Al mes en fijos" value={money(monthly, { euro: true })} />
              <StatCard label="Al año" value={money(monthly * 12, { euro: true })} />
              <StatCard label="Activos" value={active.length} />
            </div>
            {changed.length > 0 && <><Label style={pcLabel}>Cambios</Label>{changed.map(changeCard)}</>}
            {active.length > 0 && <><Label style={pcLabel}>Próximos</Label>{activeTable}</>}
          </div>
          <div style={{ display: 'grid', gap: 0, position: 'sticky', top: 16 }}>
            <RecurringCalendar groups={active} today={today} />
            {suggested.length > 0 && <><Label style={pcLabel}>Detectado</Label>{suggested.slice(0, 8).map(suggestCard)}</>}
            {dismissedBlock}
          </div>
        </div>
      ) : (
        <>
          <section style={{ ...card, margin: '16px 16px 0', padding: '16px 20px' }}>
            <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Al mes en fijos</p>
            <p style={{ margin: 0, fontSize: 30, fontWeight: 600 }}>{money(monthly, { euro: true })}</p>
          </section>
          {changed.length > 0 && <><Label>Cambios</Label>{changed.map(changeCard)}</>}
          {active.length > 0 && <><Label>Próximos</Label>{activeList}</>}
          {suggested.length > 0 && <><Label>Detectado</Label>{suggested.slice(0, 3).map(suggestCard)}</>}
          {dismissedBlock}
        </>
      )}
      <Sheet open={add} onClose={() => setAdd(false)} title="Nuevo recurrente">
        <SheetOption icon="search" title={detect.isPending ? 'Buscando…' : 'Buscar automáticamente'} sub="Revisa tus movimientos" onClick={() => { detect.mutate(); setAdd(false) }} />
        <SheetOption icon="text-unordered" title="Desde un movimiento" sub="Abre uno y márcalo como recurrente" onClick={() => { setAdd(false); nav('/transacciones') }} />
      </Sheet>
      {open && <RecurringSheet group={all.find(g => g.id === open.id) ?? open} onClose={() => setOpen(null)}
        onAdd={g => { setOpen(null); toggle(g, true) }} onDismiss={g => { setOpen(null); dismiss(g) }} onDelete={remove} />}
    </Page>
  )
}

function RecurringSheet({ group: g, onClose, onAdd, onDismiss, onDelete }: {
  group: RecurringGroup; onClose: () => void; onAdd: (g: RecurringGroup) => void; onDismiss: (g: RecurringGroup) => void; onDelete: (g: RecurringGroup) => void
}) {
  const nav = useNavigate()
  const invalidate = useInvalidate()
  const options = g.amount_options ?? []
  const current = g.avg_amount != null ? Math.round(Math.abs(g.avg_amount) * 100) / 100 : null
  const manual = !!g.amount_is_manual
  const auto = async () => {
    if (!manual) return
    try { await recurringApi.update(g.id, { amount_is_manual: false }); invalidate(); toast('Importe automático') } catch (e) { toast(errText(e), { error: true }) }
  }
  const pick = async (amount: number) => {
    if (manual && amount === current) return
    try { await recurringApi.update(g.id, { avg_amount: amount }); invalidate(); toast(`Importe: ${fmt2(amount)} ${curSym()}`) } catch (e) { toast(errText(e), { error: true }) }
  }
  return (
    <Sheet open onClose={onClose} title={g.display_name}>
      {options.length > 1 && (
        <>
          <p style={{ margin: '0 0 2px', fontSize: 13, color: C.muted, fontWeight: 500 }}>Importe</p>
          {options.slice(0, 6).map(o => (
            <SheetOption key={o.amount} selected={manual && o.amount === current} title={`${fmt2(o.amount)} ${curSym()}`}
              sub={o.count === 1 ? `1 vez · ${shortDate(o.last_date)}` : `${o.count} veces · último ${shortDate(o.last_date)}`} onClick={() => pick(o.amount)} />
          ))}
          <SheetOption selected={!manual} title="Automático" sub={!manual && current != null ? `Media: ${fmt2(current)} ${curSym()}` : 'Media de sus movimientos'} onClick={auto} />
          <Divider margin="8px 0" />
        </>
      )}
      {!g.is_active && <SheetOption icon="plus" title="Añadir como recurrente" onClick={() => onAdd(g)} />}
      <SheetOption icon="receipt" title="Ver movimientos" onClick={() => { onClose(); nav(`/comercio/${encodeURIComponent(g.display_name)}`) }} />
      <SheetOption icon="close" title={g.is_active ? 'No es recurrente' : 'Descartar sugerencia'} onClick={() => onDismiss(g)} />
      <SheetOption icon="delete" title="Eliminar" onClick={() => onDelete(g)} />
    </Sheet>
  )
}

// ── Objetivos ───────────────────────────────────────────────────────────────

function goalLook(g: Goal): { icon: AnyIcon; color: string } {
  const t = catTone(g.category ?? g.name)
  if (t === 'otros') return { icon: 'umbrella', color: 'var(--c-8b85ff)' }
  return { icon: toneIcon(t), color: toneColors(t).fg }
}

export function Objetivos() {
  const money = useMoney()
  const goals = useQuery({ queryKey: ['goals'], queryFn: goalApi.list })
  const [edit, setEdit] = useState<Goal | 'new' | null>(null)
  const [contribute, setContribute] = useState(false)
  const list = (goals.data ?? []).filter(g => g.is_active)
  const today = new Date()

  const pc = useIsPC()
  const goalCard = (g: Goal) => {
    const look = goalLook(g)
    const target = goalTarget(g)
    const pct = Math.round(g.progress_pct)
    return (
      <a key={g.id} role="button" tabIndex={0} onClick={() => setEdit(g)} onKeyDown={e => e.key === 'Enter' && setEdit(g)} style={{ ...card, display: 'block', margin: pc ? 0 : '12px 16px 0', padding: '16px 20px', color: C.text, cursor: 'pointer' }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <span style={{ width: 44, height: 44, borderRadius: 15, background: C.field, color: look.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon name={look.icon} size={22} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 600 }}>{g.name}</span>
            <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{goalSub(g, today)}</span>
          </div>
          <span style={{ fontWeight: 600 }}>{pct} %</span>
        </div>
        <div style={{ marginTop: 16 }}>
          <div style={{ height: 8, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}><div style={{ width: `${Math.min(100, Math.max(0, pct))}%`, height: '100%', borderRadius: 99, background: look.color }} /></div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
          <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>{fmtAuto(g.current_amount)} {curSym()}</span>
          {target != null && <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>de {fmtAuto(target)} {curSym()}</span>}
        </div>
      </a>
    )
  }
  const saved = list.reduce((a, g) => a + g.current_amount, 0)
  const targets = list.map(goalTarget).filter((t): t is number => t != null)
  const targetSum = targets.reduce((a, t) => a + t, 0)
  const contributeBtn = <Btn kind="secondary" icon="plus" onClick={() => setContribute(true)} style={{ background: C.card, boxShadow: 'var(--sh-card)' }}>Aportar a un objetivo</Btn>
  const goalCardPC = (g: Goal) => {
    const look = goalLook(g)
    const target = goalTarget(g)
    const pct = Math.round(g.progress_pct)
    return (
      <a key={g.id} role="button" tabIndex={0} onClick={() => setEdit(g)} onKeyDown={e => e.key === 'Enter' && setEdit(g)}
        style={{ ...card, display: 'flex', flexDirection: 'column', gap: 20, padding: '20px 24px', color: C.text, cursor: 'pointer' }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <Ring ratio={pct / 100} size={60} stroke={6} color={look.color}><span style={{ color: look.color, display: 'flex' }}><Icon name={look.icon} size={22} /></span></Ring>
          <div style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 600, fontSize: 17, ...cellText }}>{g.name}</span>
            <span style={{ display: 'block', fontSize: 13, color: C.muted, fontWeight: 500, ...cellText }}>{goalSub(g, today)}</span>
          </div>
          <span style={{ fontWeight: 600, fontSize: 18 }}>{pct} %</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginTop: 'auto' }}>
          <span style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>{money(g.current_amount, { euro: true })}</span>
          {target != null && <span style={{ fontSize: 14, color: C.muted, fontWeight: 500, whiteSpace: 'nowrap' }}>de {money(target, { euro: true, decimals: 0 })}</span>}
        </div>
      </a>
    )
  }

  return (
    <Page wide>
      <SubHeader title="Objetivos" back="/plan" actions={<RoundBtn icon="plus" label="Nuevo objetivo" onClick={() => setEdit('new')} />} />
      {goals.isLoading ? (
        <div style={{ margin: '12px 16px 0' }}><Skeleton h={120} /></div>
      ) : list.length === 0 ? (
        <Empty icon="safe-open" title="Sin objetivos" text="Ahorra para algo concreto y mira cómo avanza." action={<Btn icon="plus" onClick={() => setEdit('new')}>Nuevo objetivo</Btn>} />
      ) : pc ? (
        <div style={{ margin: '16px 16px 0' }}>
          <section style={{ ...card, padding: '20px 24px', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Ahorrado en objetivos</p>
                  <p style={{ margin: '2px 0 0', fontSize: 36, fontWeight: 600, letterSpacing: '-0.03em' }}>{money(saved, { euro: true })}</p>
                </div>
                <Btn kind="secondary" icon="plus" height={40} onClick={() => setContribute(true)} style={{ width: 'auto', padding: '0 16px 0 12px', background: C.field, boxShadow: 'none', fontSize: 14 }}>Aportar</Btn>
              </div>
              {targetSum > 0 && (
                <div style={{ marginTop: 'auto', paddingTop: 16 }}>
                  <div style={{ height: 8, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, (saved / targetSum) * 100)}%`, height: '100%', borderRadius: 99, background: C.accent }} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 13, color: C.muted, fontWeight: 500 }}>
                    <span>{list.length} {list.length === 1 ? 'objetivo' : 'objetivos'}</span>
                    <span>de {money(targetSum, { euro: true, decimals: 0 })}</span>
                  </div>
                </div>
              )}
            </section>
          <Label style={pcLabel}>Objetivos</Label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
            {list.map(goalCardPC)}
          </div>
        </div>
      ) : (
        <>
          {list.map(goalCard)}
          <div style={{ margin: '16px 16px 0' }}>{contributeBtn}</div>
        </>
      )}
      {edit && <GoalSheet goal={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {contribute && <ContributeSheet goals={list} onClose={() => setContribute(false)} />}
    </Page>
  )
}

function GoalSheet({ goal, onClose }: { goal: Goal | null; onClose: () => void }) {
  const invalidate = useInvalidate()
  const [name, setName] = useState(goal?.name ?? '')
  const [target, setTarget] = useState(goal?.target_amount ? fmtAuto(goal.target_amount) : '')
  const [deadline, setDeadline] = useState(goal?.deadline?.slice(0, 10) ?? '')
  const [auto, setAuto] = useState(goal?.auto_mode === 'amount' || goal?.auto_mode === 'percent')
  const [mode, setMode] = useState<'amount' | 'percent'>(goal?.auto_mode === 'percent' ? 'percent' : 'amount')
  const [autoVal, setAutoVal] = useState(goal?.auto_value ? fmtAuto(goal.auto_value) : '')
  const value = parseAmount(target)
  const autoNum = parseAmount(autoVal)
  const autoOk = !auto || (!!autoNum && autoNum > 0 && (mode === 'amount' || autoNum <= 100))
  const valid = name.trim().length > 0 && !!value && value > 0 && autoOk
  const save = useMutation({
    mutationFn: () => {
      const data = {
        name: name.trim(), type: 'EURO_TARGET' as const, target_amount: value!, deadline: deadline || null,
        auto_mode: auto ? mode : 'off' as const, auto_value: auto ? autoNum! : null,
      }
      return goal ? goalApi.update(goal.id, data) : goalApi.create({ ...data, current_amount: 0 })
    },
    onSuccess: () => { invalidate(); toast(goal ? 'Objetivo guardado' : 'Objetivo creado'); onClose() },
    onError: e => toast(errText(e), { error: true }),
  })
  async function remove() {
    if (!goal) return
    const ok = await confirm({ title: 'Eliminar objetivo', text: `Se eliminará ${goal.name}. Tus movimientos no cambian.`, action: 'Eliminar', danger: true })
    if (!ok) return
    try { await goalApi.delete(goal.id); invalidate(); toast('Objetivo eliminado'); onClose() } catch (e) { toast(errText(e), { error: true }) }
  }
  return (
    <Sheet open onClose={onClose} title={goal ? goal.name : 'Nuevo objetivo'}>
      <Field label="Nombre" placeholder="Vacaciones" value={name} onChange={e => setName(e.target.value)} autoFocus={!goal} />
      <Field label="Cantidad" inputMode="decimal" placeholder="0,00" value={target} onChange={e => setTarget(e.target.value)} trail={<span style={{ color: C.muted, fontWeight: 500 }}>{curSym()}</span>} />
      <Field label="Fecha límite" type="date" value={deadline} onChange={e => setDeadline(e.target.value)} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: C.field, borderRadius: 16, padding: '0 16px', height: 52, margin: '0 0 12px' }}>
        <span style={{ flex: 1, fontWeight: 600 }}>Aportar con cada nómina</span>
        <Switch on={auto} onChange={setAuto} label="Aportar con cada nómina" />
      </div>
      {auto && (
        <>
          <Segmented label="Tipo de aportación" value={mode} onChange={setMode}
            options={[['amount', `Fijo (${curSym()})`], ['percent', '% de la nómina']]} style={{ marginBottom: 12 }} />
          <Field label={mode === 'amount' ? 'Cantidad por nómina' : 'Porcentaje de la nómina'} inputMode="decimal"
            placeholder={mode === 'amount' ? '0,00' : '10'} value={autoVal} onChange={e => setAutoVal(e.target.value)}
            trail={<span style={{ color: C.muted, fontWeight: 500 }}>{mode === 'amount' ? curSym() : '%'}</span>} />
        </>
      )}
      <Btn disabled={!valid || save.isPending} onClick={() => save.mutate()} style={{ marginTop: 6 }}>Guardar</Btn>
      {goal && <Btn kind="ghost" onClick={remove} style={{ marginTop: 8, color: C.red }}>Eliminar objetivo</Btn>}
    </Sheet>
  )
}

function ContributeSheet({ goals, onClose }: { goals: Goal[]; onClose: () => void }) {
  const invalidate = useInvalidate()
  const [goal, setGoal] = useState<Goal | null>(goals.length === 1 ? goals[0] : null)
  const [amount, setAmount] = useState('')
  const value = parseAmount(amount)
  const save = useMutation({
    mutationFn: () => goalApi.update(goal!.id, { current_amount: Math.round((goal!.current_amount + value!) * 100) / 100 }),
    onSuccess: () => {
      const g = goal!
      invalidate()
      toast(`${fmtAuto(value!)} ${curSym()} a ${g.name}`, { undo: () => { goalApi.update(g.id, { current_amount: g.current_amount }).then(invalidate) } })
      onClose()
    },
    onError: e => toast(errText(e), { error: true }),
  })
  if (!goal) {
    return (
      <Sheet open onClose={onClose} title="Aportar a">
        {goals.map(g => <SheetOption key={g.id} icon={goalLook(g).icon} title={g.name} sub={`${Math.round(g.progress_pct)} %`} onClick={() => setGoal(g)} />)}
      </Sheet>
    )
  }
  return (
    <Sheet open onClose={onClose} title={`Aportar a ${goal.name}`}>
      <Field label="Cantidad" inputMode="decimal" placeholder="0,00" value={amount} autoFocus onChange={e => setAmount(e.target.value)} trail={<span style={{ color: C.muted, fontWeight: 500 }}>{curSym()}</span>}
        onKeyDown={e => { if (e.key === 'Enter' && value) save.mutate() }} />
      <Btn disabled={!value || value <= 0 || save.isPending} onClick={() => save.mutate()} style={{ marginTop: 6 }}>Aportar</Btn>
    </Sheet>
  )
}

// ── Deudas ──────────────────────────────────────────────────────────────────

function debtSub(d: Debt): string {
  if (d.description) return d.description
  if (d.payments.length > 0) {
    const last = d.payments.reduce((a, p) => (p.payment_date > a ? p.payment_date : a), '')
    return `${d.payments.length} ${d.payments.length === 1 ? 'pago' : 'pagos'} · último el ${shortDate(last)}`
  }
  if (d.due_date) return `Vence el ${new Date(`${d.due_date.slice(0, 10)}T00:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`
  return `De ${fmt2(d.total_amount)} ${curSym()}`
}

export function Deudas() {
  const money = useMoney()
  const debts = useQuery({ queryKey: ['debts'], queryFn: debtApi.list })
  const [edit, setEdit] = useState<'new' | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const setOpen = (d: Debt | null) => setOpenId(d?.id ?? null)
  const open = (debts.data ?? []).find(d => d.id === openId) ?? null
  const list = (debts.data ?? []).filter(d => !d.is_settled)
  const settled = (debts.data ?? []).filter(d => d.is_settled)
  const tot = debtTotals(list)
  const owed = list.filter(d => d.direction === 'OWED_TO_ME')
  const owe = list.filter(d => d.direction === 'I_OWE')

  const pc = useIsPC()
  const group = (items: Debt[], positive: boolean, style?: CSSProperties) => (
    <Section style={style}>
      {items.map((d, i) => (
        <div key={d.id}>
          {i > 0 && <Divider />}
          <a role="button" tabIndex={0} onClick={() => setOpen(d)} onKeyDown={e => e.key === 'Enter' && setOpen(d)} style={{ display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) auto 18px', gap: 12, alignItems: 'center', padding: '9px 0', color: C.text, cursor: 'pointer' }}>
            <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: '50%', background: C.field, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>{d.name.trim().charAt(0).toUpperCase()}</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
              <span style={{ display: 'block', fontSize: 12, color: C.muted, fontWeight: 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{debtSub(d)}</span>
            </span>
            {d.is_settled
              ? <span style={{ fontWeight: 500, textAlign: 'right', whiteSpace: 'nowrap', color: C.muted }}>{money(d.total_amount)}</span>
              : <span style={{ fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap', color: positive ? C.green : C.red }}>{money(positive ? d.remaining_amount : -d.remaining_amount, { sign: true })}</span>}
            <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={18} /></span>
          </a>
        </div>
      ))}
    </Section>
  )

  const DCOLS = '40px minmax(0, 1.2fr) minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) 18px'
  const table = (items: Debt[], positive: boolean) => (
    <Section style={{ margin: 0 }} pad="6px 18px">
      <TableHead cols={DCOLS} labels={['', 'Persona', 'Concepto', 'Vence', 'Pagado', 'Pendiente', '']} right={[4, 5]} />
      {items.map(d => (
        <div key={d.id}>
          <Divider margin="0" />
          <a role="button" tabIndex={0} onClick={() => setOpen(d)} onKeyDown={e => e.key === 'Enter' && setOpen(d)}
            style={{ display: 'grid', gridTemplateColumns: DCOLS, gap: 16, alignItems: 'center', padding: '12px 0', color: C.text, cursor: 'pointer' }}>
            <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: '50%', background: C.field, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>{d.name.trim().charAt(0).toUpperCase()}</span>
            <span style={{ ...cellText, fontWeight: 600 }}>{d.name}</span>
            <span style={{ ...cellText, color: d.description ? C.text : C.muted, fontWeight: 500 }}>{d.description || '—'}</span>
            <span style={{ ...cellText, color: C.muted, fontWeight: 500 }}>{d.due_date ? shortDate(d.due_date) : '—'}</span>
            <span style={{ ...numCell, color: C.muted, fontWeight: 500 }}>{money(d.is_settled ? d.total_amount : d.paid_amount)}</span>
            <span style={{ ...numCell, fontWeight: 500, color: d.is_settled ? C.muted : positive ? C.green : C.red }}>
              {d.is_settled ? '—' : money(positive ? d.remaining_amount : -d.remaining_amount, { sign: true })}
            </span>
            <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={18} /></span>
          </a>
        </div>
      ))}
    </Section>
  )
  const net = tot.owedToMe - tot.iOwe
  const both = tot.owedToMe + tot.iOwe
  const debtHero = (
    <section style={{ ...card, padding: '24px 24px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)', gap: 24, alignItems: 'end' }}>
        <div>
          <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Balance</p>
          <p style={{ margin: '2px 0 0', fontSize: 40, fontWeight: 600, letterSpacing: '-0.03em', color: net > 0 ? C.green : net < 0 ? C.red : C.text }}>{money(net, { euro: true, sign: net !== 0 })}</p>
        </div>
        <div>
          <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Te deben</p>
          <p style={{ margin: '2px 0 0', fontSize: 24, fontWeight: 600, color: C.green }}>{money(tot.owedToMe, { euro: true })}</p>
        </div>
        <div>
          <p style={{ margin: 0, fontSize: 13, color: C.muted, fontWeight: 500 }}>Debes</p>
          <p style={{ margin: '2px 0 0', fontSize: 24, fontWeight: 600, color: C.red }}>{money(tot.iOwe, { euro: true })}</p>
        </div>
      </div>
      {both > 0 && (
        <div style={{ display: 'flex', gap: 4, height: 8, marginTop: 20 }}>
          {tot.owedToMe > 0 && <div style={{ flex: tot.owedToMe, borderRadius: 99, background: C.green }} />}
          {tot.iOwe > 0 && <div style={{ flex: tot.iOwe, borderRadius: 99, background: C.red }} />}
        </div>
      )}
    </section>
  )

  return (
    <Page wide={pc}>
      <SubHeader title="Deudas" back="/plan" actions={<RoundBtn icon="plus" label="Nueva deuda" onClick={() => setEdit('new')} />} />
      {debts.isLoading ? (
        <div style={{ margin: '16px 16px 0' }}><Skeleton h={80} /></div>
      ) : list.length === 0 && settled.length === 0 ? (
        <Empty icon="receipt" title="Todo al día" text="Apunta lo que te deben o lo que debes." action={<Btn icon="plus" onClick={() => setEdit('new')}>Nueva deuda</Btn>} />
      ) : pc ? (
        <div style={{ margin: '16px 16px 0' }}>
          {debtHero}
          {owed.length > 0 && <><Label style={pcLabel}>Te deben</Label>{table(owed, true)}</>}
          {owe.length > 0 && <><Label style={pcLabel}>Debes</Label>{table(owe, false)}</>}
          {settled.length > 0 && <><Label style={pcLabel}>Saldadas</Label>{table(settled, true)}</>}
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '16px 16px 0' }}>
            <section style={{ ...card, margin: 0, padding: '16px 16px' }}>
              <span style={{ display: 'block', fontSize: 13, color: C.muted, fontWeight: 500 }}>Te deben</span>
              <span style={{ display: 'block', fontSize: 22, fontWeight: 600, color: C.green }}>{money(tot.owedToMe)}</span>
            </section>
            <section style={{ ...card, margin: 0, padding: '16px 16px' }}>
              <span style={{ display: 'block', fontSize: 13, color: C.muted, fontWeight: 500 }}>Debes</span>
              <span style={{ display: 'block', fontSize: 22, fontWeight: 600, color: C.red }}>{money(tot.iOwe)}</span>
            </section>
          </div>
          {owed.length > 0 && <><Label>Te deben</Label>{group(owed, true)}</>}
          {owe.length > 0 && <><Label>Debes</Label>{group(owe, false)}</>}
          {settled.length > 0 && <><Label>Saldadas</Label>{group(settled, true)}</>}
        </>
      )}
      {edit && <DebtSheet onClose={() => setEdit(null)} />}
      {open && <DebtDetailSheet debt={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function DebtSheet({ onClose }: { onClose: () => void }) {
  const invalidate = useInvalidate()
  const [direction, setDirection] = useState<'OWED_TO_ME' | 'I_OWE'>('OWED_TO_ME')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [desc, setDesc] = useState('')
  const value = parseAmount(amount)
  const valid = name.trim().length > 0 && !!value && value > 0
  const save = useMutation({
    mutationFn: () => debtApi.create({ name: name.trim(), total_amount: value!, direction, description: desc.trim() || null }),
    onSuccess: () => { invalidate(); toast('Deuda apuntada'); onClose() },
    onError: e => toast(errText(e), { error: true }),
  })
  return (
    <Sheet open onClose={onClose} title="Nueva deuda">
      <Segmented label="Tipo" value={direction} onChange={setDirection} options={[['OWED_TO_ME', 'Me deben'], ['I_OWE', 'Debo']]} style={{ margin: '0 0 16px' }} />
      <Field label={direction === 'OWED_TO_ME' ? 'Quién' : 'A quién o qué'} placeholder={direction === 'OWED_TO_ME' ? 'Laura' : 'Préstamo coche'} value={name} onChange={e => setName(e.target.value)} autoFocus />
      <Field label="Cantidad" inputMode="decimal" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} trail={<span style={{ color: C.muted, fontWeight: 500 }}>{curSym()}</span>} />
      <Field label="Concepto" placeholder="Cena del sábado" value={desc} onChange={e => setDesc(e.target.value)} />
      <Btn disabled={!valid || save.isPending} onClick={() => save.mutate()} style={{ marginTop: 6 }}>Guardar</Btn>
    </Sheet>
  )
}

function DebtDetailSheet({ debt, onClose }: { debt: Debt; onClose: () => void }) {
  const money = useMoney()
  const invalidate = useInvalidate()
  const [amount, setAmount] = useState(fmtAuto(debt.remaining_amount))
  const [date, setDate] = useState(todayIso())
  const value = parseAmount(amount)
  const pay = useMutation({
    mutationFn: () => debtApi.addPayment(debt.id, { amount: value!, payment_date: date || todayIso() }),
    onSuccess: () => { invalidate(); toast(value! >= debt.remaining_amount ? 'Deuda saldada' : 'Pago apuntado'); onClose() },
    onError: e => toast(errText(e), { error: true }),
  })
  async function remove() {
    const ok = await confirm({ title: 'Eliminar deuda', text: `Se eliminará ${debt.name} y sus pagos.`, action: 'Eliminar', danger: true })
    if (!ok) return
    try { await debtApi.delete(debt.id); invalidate(); toast('Deuda eliminada'); onClose() } catch (e) { toast(errText(e), { error: true }) }
  }
  async function removePayment(id: number) {
    const ok = await confirm({ title: 'Quitar pago', text: 'La deuda volverá a sumar ese importe.', action: 'Quitar', danger: true })
    if (!ok) return
    try { await debtApi.deletePayment(debt.id, id); invalidate(); toast('Pago quitado') } catch (e) { toast(errText(e), { error: true }) }
  }
  const owedToMe = debt.direction === 'OWED_TO_ME'
  const year = String(new Date().getFullYear())
  const payments = [...debt.payments].sort((a, b) => b.payment_date.localeCompare(a.payment_date))
  return (
    <Sheet open onClose={onClose} title={debt.name}>
      <div style={{ display: 'flex', justifyContent: 'space-between', margin: '0 4px 16px', fontWeight: 600 }}>
        <span style={{ color: C.muted }}>Quedan</span>
        <span style={{ color: owedToMe ? C.green : C.red }}>{money(debt.remaining_amount, { euro: true })}</span>
      </div>
      {!debt.is_settled && <>
        <Field label={owedToMe ? 'Te ha devuelto' : 'Has pagado'} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} trail={<span style={{ color: C.muted, fontWeight: 500 }}>{curSym()}</span>} />
        <Field label="Fecha" type="date" value={date} max={todayIso()} onChange={e => setDate(e.target.value)} />
        <Btn disabled={!value || value <= 0 || pay.isPending} onClick={() => pay.mutate()} style={{ marginTop: 6 }}>Apuntar pago</Btn>
      </>}
      {payments.length > 0 && <>
        <Label style={{ margin: '20px 4px 8px' }}>Pagos</Label>
        <div style={{ background: C.field, borderRadius: 18, padding: '2px 16px' }}>
          {payments.map((p, i) => (
            <div key={p.id}>
              {i > 0 && <Divider margin="0" />}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto 32px', gap: 12, alignItems: 'center', padding: '12px 0' }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 600 }}>{shortDate(p.payment_date)}{p.payment_date.slice(0, 4) !== year ? ` ${p.payment_date.slice(0, 4)}` : ''}</span>
                  {p.note && <span style={{ display: 'block', fontSize: 12, color: C.muted, fontWeight: 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.note}</span>}
                </span>
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{money(p.amount, { euro: true })}</span>
                <button type="button" aria-label={`Quitar pago del ${shortDate(p.payment_date)}`} onClick={() => removePayment(p.id)}
                  style={{ width: 32, height: 32, border: 0, borderRadius: 99, background: 'transparent', color: C.muted, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </>}
      <Btn kind="ghost" onClick={remove} style={{ marginTop: 8, color: C.red }}>Eliminar deuda</Btn>
    </Sheet>
  )
}

// ── Mes a mes ───────────────────────────────────────────────────────────────

function SavingsLine({ values, id, sel, height = 80, labels }: { values: number[]; id: string; sel?: number; height?: number; labels?: string[] }) {
  const w = 318
  const h = height
  const pts = linePoints(values, w, h, 6)
  if (pts.length < 2) return null
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  const dot = pts[sel ?? pts.length - 1] ?? last
  return (
    <div style={{ position: 'relative' }}>
      <svg role="img" aria-label="Evolución" width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--c-6fe0a5)" stopOpacity="0.32" />
            <stop offset="1" stopColor="var(--c-6fe0a5)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line} L${last[0].toFixed(1)} ${h} L${pts[0][0].toFixed(1)} ${h} Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="var(--c-6fe0a5)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span aria-hidden="true" style={{ position: 'absolute', left: `${(dot[0] / w) * 100}%`, top: dot[1], width: 9, height: 9, borderRadius: '50%', background: 'var(--c-6fe0a5)', border: '2px solid var(--c-1a1b23)', transform: 'translate(-50%, -50%)' }} />
      {labels && (
        <div aria-hidden="true" style={{ position: 'relative', height: 18, marginTop: 8 }}>
          {labels.map((l, i) => (
            <span key={i} style={{ position: 'absolute', left: `${(pts[i][0] / w) * 100}%`, transform: 'translateX(-50%)', fontSize: 11, fontWeight: 500, color: i === (sel ?? pts.length - 1) ? C.text : C.muted, whiteSpace: 'nowrap' }}>{l}</span>
          ))}
        </div>
      )}
    </div>
  )
}

/** PDF con el resumen y los movimientos de un mes o ciclo. */
async function exportCyclePdf(title: string, income: number, expenses: number, rows: MonthlyDetailRow[], file: string) {
  const [{ default: JsPDF }, { default: autoTable }, { formatEuro }] = await Promise.all([import('jspdf'), import('jspdf-autotable'), import('@/lib/format')])
  const doc = new JsPDF()
  doc.setFontSize(15)
  doc.text(`Resumen ${title}`, 14, 16)
  doc.setFontSize(10)
  doc.text(`Ingresos: ${formatEuro(income)}   Gastos: ${formatEuro(expenses)}   Ahorro: ${formatEuro(income - expenses, { sign: true })}`, 14, 24)
  autoTable(doc, {
    startY: 30,
    head: [['Fecha', 'Nombre', 'Categoría', 'Importe']],
    body: [...rows].sort((a, b) => a.date.localeCompare(b.date)).map(r => [r.date, r.name ?? '', r.category_name, formatEuro(r.amount, { sign: true })]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [40, 40, 60] },
    columnStyles: { 3: { halign: 'right' } },
  })
  doc.save(`${file}.pdf`)
}

export function MesAMes() {
  const money = useMoney()
  const nav = useNavigate()
  const today = useMemo(() => new Date(), [])
  const payroll = usePayrollCycle(0)
  const cycles = useMemo(
    () => (payroll.cycles.length ? payroll.cycles.slice(-10) : calendarCycles(today, 6)),
    [payroll.cycles, today],
  )
  const range = cycles.length ? { date_from: cycles[0].start, date_to: cycles[cycles.length - 1].end } : null
  const detail = useQuery({
    queryKey: ['cycles-detail', range],
    queryFn: () => dashApi.monthlyDetail(range!),
    enabled: !payroll.loading && !!range,
  })
  const rows = useMemo(() => cycleRows(cycles, detail.data ?? []), [cycles, detail.data])
  // Por defecto, el ciclo actual (el último).
  const [selKey, setSelKey] = useState<string | null>(null)
  const idx = Math.max(0, selKey ? rows.findIndex(r => r.key === selKey) : rows.length - 1)
  const cur = rows[idx]
  const prev = idx > 0 ? rows[idx - 1] : null
  const best = bestCycle(rows)
  const loading = payroll.loading || detail.isLoading
  const w = usePeriodWords()
  const isCycle = w.isCycle
  const unit = w.unit
  const name = (r: { label: string; start: string }) => (isCycle ? r.label : longMonth(r.start.slice(0, 7)))
  const investOn = usePreferencesStore(s => isModuleOn(s.prefs, 'investments'))
  const invested = useQuery({
    queryKey: ['monthly-investments', cur?.start, cur?.end],
    queryFn: () => dashApi.monthlyInvestments({ date_from: cur!.start, date_to: cur!.end }),
    enabled: investOn && !!cur,
  })
  const [exp, setExp] = useState(false)
  const [busy, setBusy] = useState(false)
  async function doExport(kind: 'pdf' | 'xlsx') {
    if (!cur) return
    setBusy(true)
    try {
      if (kind === 'xlsx') {
        await exportApi.download({ format: 'xlsx', period: 'range', date_from: cur.start, date_to: cur.end, sections: ['transactions', 'categories_by_month'] })
      } else {
        const rows = (detail.data ?? []).filter(r => r.date >= cur.start && r.date <= cur.end)
        await exportCyclePdf(name(cur), cur.income, cur.expenses, rows, `financemaster-${cur.start}_${cur.end}`)
      }
      setExp(false)
    } catch (e) { toast(e instanceof Error ? e.message : 'No se pudo exportar', { error: true }) }
    finally { setBusy(false) }
  }

  const pc = useIsPC()
  const select = (i: number) => {
    if (!rows[i]) return
    setSelKey(i === rows.length - 1 ? null : rows[i].key)
    if (!pc) scrollToTop(true)
  }

  let compare: ReactNode = null
  if (cur && prev && !loading) {
    const before = previousSpendAligned(cur, prev, detail.data ?? [], today)
    const diff = Math.round(cur.expenses - before)
    if (before > 0 && diff !== 0) {
      compare = (
        <Pill tone={diff < 0 ? 'green' : 'red'}>
          {money(Math.abs(diff), { decimals: 0, euro: true })} {diff < 0 ? 'menos' : 'más'} de gasto que el {unit} anterior
        </Pill>
      )
    }
  }

  const arrow = (dir: 'l' | 'r') => {
    const off = dir === 'l' ? idx === 0 : idx === rows.length - 1
    return (
      <RoundBtn icon={dir === 'l' ? 'chev-l' : 'chev-r'} label={`${unit} ${dir === 'l' ? 'anterior' : 'siguiente'}`} size={38} iconSize={18} bg={C.field}
        disabled={off} onClick={() => select(dir === 'l' ? idx - 1 : idx + 1)} style={{ opacity: off ? 0.35 : 1 }} />
    )
  }
  const tile = (icon: 'transfer-in' | 'transfer-out', label: string, color: string, value: number) => (
    <div style={{ background: C.field, borderRadius: 16, padding: '12px 12px' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500, color }}><Icon name={icon} size={15} />{label}</span>
      <span style={{ display: 'block', fontSize: 17, fontWeight: 600, marginTop: 2 }}>{money(value)}</span>
    </div>
  )

  const heroCard = cur && (
    <section style={{ ...card, margin: pc ? 0 : '16px 16px 0', borderRadius: 24, padding: '16px 16px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {arrow('l')}
        <div style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 12, color: C.muted, fontWeight: 500 }}>{cur.isOpen ? (isCycle ? 'Ciclo actual' : 'Este mes') : (isCycle ? 'Ciclo' : 'Mes')}</p>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{name(cur)}</p>
        </div>
        {arrow('r')}
      </div>
      <p style={{ margin: '16px 0 0', fontSize: 14, color: C.muted, fontWeight: 500 }}>{cur.isOpen ? 'Llevas ahorrado' : 'Ahorraste'}</p>
      <p style={{ margin: '2px 0 0', fontSize: 40, fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.05 }}>{money(cur.savings, { euro: true, sign: true })}</p>
      {compare && <div style={{ marginTop: 12 }}>{compare}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 16 }}>
        {tile('transfer-in', 'Entró', C.green, cur.income)}
        {tile('transfer-out', 'Salió', C.red, cur.expenses)}
      </div>
      {investOn && (invested.data?.invested ?? 0) > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: C.field, borderRadius: 16, padding: '12px 12px', marginTop: 12 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500, color: C.accentText }}><Icon name="invest" size={15} />Invertido</span>
          <span style={{ fontSize: 17, fontWeight: 600 }}>{money(invested.data!.invested)}</span>
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        <Btn kind="ghost" height={44} onClick={() => nav(`/transacciones?periodo=${cur.key}`)}>Ver movimientos</Btn>
      </div>
    </section>
  )
  const chartCard = rows.length > 1 && (
    <section style={{ ...card, margin: pc ? 0 : '12px 16px 0', padding: '16px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: 0 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Ahorro</h2>
        <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>media {money(cycleAverage(rows), { decimals: 0 })} {curSym()}/{unit}</span>
      </div>
      <div style={{ marginTop: 12 }}><SavingsLine values={rows.map(r => r.savings)} sel={idx} id="g-mesames" /></div>
    </section>
  )
  const short = (r: (typeof rows)[number]) => new Date(`${r.start}T00:00:00`).toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')
  const chartPC = rows.length > 1 && (
    <section style={{ ...card, padding: '20px 24px', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Ahorro por {unit}</h2>
        <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>media {money(cycleAverage(rows), { decimals: 0 })} {curSym()}/{unit}</span>
      </div>
      <div style={{ marginTop: 'auto', paddingTop: 20 }}><SavingsLine values={rows.map(r => r.savings)} sel={idx} id="g-mesames-pc" height={190} labels={rows.map(short)} /></div>
    </section>
  )
  const MCOLS = 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr) 18px'
  const tablePC = (
    <Section style={{ margin: 0 }} pad="6px 18px">
      <TableHead cols={MCOLS} labels={[isCycle ? 'Ciclo' : 'Mes', 'Entró', 'Salió', 'Ahorro', 'Tasa de ahorro', '']} right={[1, 2, 3]} />
      {[...rows].reverse().map(r => {
        const ri = rows.indexOf(r)
        const active = ri === idx
        const rate = r.income > 0 ? r.savings / r.income : null
        return (
          <div key={r.key}>
            <Divider margin="0" />
            <button type="button" onClick={() => select(ri)} aria-pressed={active}
              style={{ width: 'calc(100% + 16px)', margin: '0 -8px', display: 'grid', gridTemplateColumns: MCOLS, gap: 16, alignItems: 'center', padding: '12px 8px', border: 0, borderRadius: 14, background: active ? C.field : 'transparent', color: C.text, font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={cellText}>{name(r)}</span>
                {r.key === best && <Pill>Mejor</Pill>}
              </span>
              <span style={{ ...numCell, color: C.green, fontWeight: 600 }}>{money(r.income, { decimals: 0 })}</span>
              <span style={{ ...numCell, color: C.muted, fontWeight: 500 }}>{money(-Math.abs(r.expenses), { decimals: 0, sign: true })}</span>
              <span style={{ ...numCell, fontWeight: 600 }}>{money(r.savings, { decimals: 0, sign: true })}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <span style={{ flex: 1, height: 6, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
                  {rate != null && <span style={{ display: 'block', width: `${Math.min(100, Math.abs(rate) * 100)}%`, height: '100%', borderRadius: 99, background: rate >= 0 ? C.green : C.red }} />}
                </span>
                <span style={{ width: 44, textAlign: 'right', fontSize: 13, fontWeight: 500, color: rate == null ? C.muted : rate >= 0 ? C.text : C.red }}>{rate != null ? `${Math.round(rate * 100)} %` : '—'}</span>
              </span>
              <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={18} /></span>
            </button>
          </div>
        )
      })}
    </Section>
  )
  const listCard = (
    <Section style={{ margin: pc ? 0 : '12px 16px 0' }}>
      {[...rows].reverse().map((r, i) => {
        const ri = rows.length - 1 - i
        const active = ri === idx
        return (
          <div key={r.key}>
            {i > 0 && <Divider margin="0" />}
            <button type="button" onClick={() => select(ri)} aria-pressed={active}
              style={{ width: 'calc(100% + 16px)', margin: '0 -8px', display: 'grid', gridTemplateColumns: '1fr auto auto 18px', gap: 16, alignItems: 'center', padding: '12px 8px', border: 0, borderRadius: 14, background: active ? C.field : 'transparent', color: C.text, font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                {name(r)}
                {r.key === best && <Pill>Mejor</Pill>}
              </span>
              <span style={{ textAlign: 'right' }}>
                <span style={{ color: C.green, fontWeight: 600 }}>{money(r.income, { decimals: 0 })}</span>
                <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: C.muted }}>{money(-Math.abs(r.expenses), { decimals: 0, sign: true })}</span>
              </span>
              <span style={{ fontWeight: 600, minWidth: 64, textAlign: 'right' }}>{money(r.savings, { decimals: 0, sign: true })}</span>
              <span style={{ color: C.muted, display: 'flex' }}><Icon name="chev-r" size={18} /></span>
            </button>
          </div>
        )
      })}
    </Section>
  )

  return (
    <Page wide>
      <SubHeader title={w.each} back="/plan" actions={cur && !loading ? <RoundBtn icon="export" label="Exportar" onClick={() => setExp(true)} /> : null} />
      {loading ? (
        <div style={{ margin: '16px 16px 0', display: 'grid', gap: 12 }}><Skeleton h={230} r={24} /><Skeleton h={130} r={24} /></div>
      ) : !cur ? (
        <Empty icon="calendar" title={w.none} text={`Cuando tengas movimientos verás aquí cada ${w.unit}.`} />
      ) : pc ? (
        <div style={{ margin: '16px 16px 0' }}>
          <div style={{ display: 'grid', gridTemplateColumns: chartPC ? 'minmax(0, 1fr) minmax(0, 1.6fr)' : 'minmax(0, 1fr)', gap: 16 }}>
            {heroCard}
            {chartPC}
          </div>
          <Label style={pcLabel}>{isCycle ? 'Todos los ciclos' : 'Todos los meses'}</Label>
          {tablePC}
        </div>
      ) : (
        <>
          {heroCard}
          {chartCard}
          {listCard}
        </>
      )}
      <Sheet open={exp} onClose={() => !busy && setExp(false)} title={cur ? `Exportar ${name(cur)}` : 'Exportar'}>
        <SheetOption icon="file" title="PDF" onClick={() => doExport('pdf')} />
        <SheetOption icon="download" title="Excel" onClick={() => doExport('xlsx')} />
      </Sheet>
    </Page>
  )
}

// ── Logros ──────────────────────────────────────────────────────────────────

/** Racha actual y récord a partir de los movimientos de los últimos 90 días. */
function useStreak(enabled = true) {
  const from = new Date()
  from.setDate(from.getDate() - 90)
  const q = useQuery({
    queryKey: ['transactions', 'streak'],
    queryFn: () => txApi.list({ date_from: from.toISOString().slice(0, 10), page: 1, page_size: 200 }),
    enabled,
    staleTime: 60_000,
  })
  const dates = (q.data?.items ?? []).map(t => t.date)
  return { current: streakDays(dates, new Date()), best: longestStreak(dates), total: q.data?.total ?? 0, loading: q.isLoading }
}

export function Logros() {
  const streak = useStreak()
  const trend = useCycleTrend(6)
  const goals = useQuery({ queryKey: ['goals'], queryFn: goalApi.list })
  const debts = useQuery({ queryKey: ['debts'], queryFn: debtApi.list })
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: dashApi.accounts })
  const all = useQuery({ queryKey: ['transactions', 'count'], queryFn: () => txApi.list({ page: 1, page_size: 1 }) })
  const list = badges({
    streak: streak.current,
    greenMonth: lastGreenMonth(trend.data ?? []),
    goals: goals.data?.length ?? 0,
    hasBroker: (accounts.data ?? []).some(a => BROKERS.includes(a.source)),
    txCount: all.data?.total ?? 0,
    debts: debts.data ?? [],
  })
  const best = Math.max(streak.best, streak.current)
  return (
    <Page>
      <SubHeader title="Logros" back="/plan" />
      <section style={{ ...card, margin: '16px 16px 0', padding: '20px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ width: 52, height: 52, borderRadius: 18, background: 'var(--c-3a2e14)', color: 'var(--c-ffc979)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon name="flame" size={26} /></span>
          <div>
            <p style={{ margin: 0, fontSize: 26, fontWeight: 600 }}>{streak.current} {streak.current === 1 ? 'día' : 'días'}</p>
            <span style={{ fontSize: 13, color: C.muted, fontWeight: 500 }}>de racha. Tu récord: {best}</span>
          </div>
        </div>
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, margin: '12px 16px 0' }}>
        {list.map(b => (
          <div key={b.id} style={{ ...card, borderRadius: 22, padding: '16px 12px', textAlign: 'center', opacity: b.unlocked ? 1 : 0.5 }}>
            <span style={{ width: 56, height: 56, borderRadius: '50%', background: b.unlocked ? 'var(--avatar)' : C.field, color: b.unlocked ? C.accentText : C.muted, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={b.icon} size={26} /></span>
            <span style={{ display: 'block', fontWeight: 600, fontSize: 14, marginTop: 8 }}>{b.title}</span>
            <span style={{ fontSize: 12, color: C.muted, fontWeight: 400 }}>{b.sub}</span>
          </div>
        ))}
      </div>
    </Page>
  )
}

/** Guarda de módulo: si está apagado, la ruta vuelve a Plan. */
export function useModuleGuard(id: ModuleId) {
  return useModule(id)
}
