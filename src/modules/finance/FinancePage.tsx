import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Gauge, Receipt, ChevronLeft, ChevronRight, Copy, PiggyBank, Plus, Trash2 } from 'lucide-react'
import { Button, EmptyState, Field, Glass, PageHeader, Progress, Sheet, Tabs, fieldCls } from '../../design/ui'
import type { FinanceBudgetRecord, FinanceSavingsContributionRecord, FinanceSavingsGoalRecord, FinanceTransactionRecord, FinanceType } from '../../db/schema'
import { addSavingsGoal, addTransaction, contribute, copyBudgetsFromPreviousMonth, editSavingsGoal, removeContribution, editTransaction, removeBudget, removeSavingsGoal, removeTransaction, setBudget } from '../../db/financeRepo'
import { useFinanceBudgets, useFinanceTransactions, useSavingsContributions, useSavingsGoals } from '../../stores/live'
import { useSettings } from '../../stores/settings'
import { dateKey, fmtDate } from '../../lib/dates'
import { CATEGORIES, categoriesOf, categoryLabel } from './categories'
import { NEAR_LIMIT_PERCENT, contributionsOf, openingOf, filterTransactions, goalProgress, monthBudgets, monthLabel, monthOf, monthTotals, shiftMonth, sortGoals, spentByCategory, type BudgetStatus, type TxFilter } from './logic'
import { formatPaise, paiseToInput, parseRupees } from './money'
import { askConfirm, notify } from '../../stores/feedback'

type Tab = 'transactions' | 'budgets' | 'savings'
const TAB_FEATURE: Record<Tab, string> = { transactions: 'expenses', budgets: 'budgets', savings: 'savings' }
const TAB_LABEL: Record<Tab, string> = { transactions: 'Transactions', budgets: 'Budgets', savings: 'Savings' }

export function FinancePage() {
  const features = useSettings((s) => s.settings.modules.finance.features)
  const [params, setParams] = useSearchParams()
  const [month, setMonth] = useState(monthOf(dateKey()))
  const tabs = (Object.keys(TAB_FEATURE) as Tab[]).filter((t) => features[TAB_FEATURE[t]])
  const wanted = params.get('tab') as Tab | null
  const tab: Tab | undefined = wanted && tabs.includes(wanted) ? wanted : tabs[0]
  const txs = useFinanceTransactions()
  const t = monthTotals(txs, month)
  const thisMonth = monthOf(dateKey())
  return (
    <>
      <PageHeader title="Personal Finance" subtitle="Amounts in INR (₹)" />
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16} /></Button>
        <div className="text-center"><div className="font-medium" aria-live="polite">{monthLabel(month)}</div>
          {month !== thisMonth && <button className="text-xs text-accent" onClick={() => setMonth(thisMonth)}>Back to this month</button>}</div>
        <Button aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16} /></Button>
      </div>
      <div className="mb-3 grid grid-cols-3 gap-2 md:gap-3">
        <Summary label="Income" value={t.income} tone="text-emerald-300" />
        <Summary label="Expenses" value={t.expense} tone="text-rose-300" />
        <Summary label="Net" value={t.net} tone={t.net < 0 ? 'text-rose-300' : 'text-ink'} />
      </div>
      {tabs.length === 0 || !tab ? <Glass className="p-6 text-sm text-ink-dim">All Finance features are turned off. Enable some in Settings; your data is kept.</Glass> : (
        <>
          {tabs.length > 1 && <Tabs value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} options={tabs.map((id) => ({ id, label: TAB_LABEL[id] }))} />}
          <div className="mt-3">
            {tab === 'transactions' && <Transactions month={month} />}
            {tab === 'budgets' && <Budgets month={month} />}
            {tab === 'savings' && <Savings />}
          </div>
        </>
      )}
    </>
  )
}

function Summary({ label, value, tone }: { label: string; value: number; tone: string }) {
  return <Glass className="p-3 md:p-4"><div className="text-xs text-ink-dim">{label}</div><div className={`text-[15px] leading-tight font-semibold break-words sm:text-base md:text-xl ${tone}`}>{value < 0 ? '−' : ''}{formatPaise(Math.abs(value), true)}</div></Glass>
}

// ---------------- Transactions ----------------
function Transactions({ month }: { month: string }) {
  const all = useFinanceTransactions()
  const [type, setType] = useState<TxFilter['type']>('all')
  const [categoryId, setCategoryId] = useState('all')
  const [edit, setEdit] = useState<FinanceTransactionRecord | 'new' | null>(null)
  const today = dateKey()
  const cats = type === 'all' ? CATEGORIES : categoriesOf(type as FinanceType)
  const list = filterTransactions(all, { month, type, categoryId })
  const filtered = type !== 'all' || categoryId !== 'all'
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-28 flex-1"><Field label="Type">
          <select className={fieldCls} value={type} onChange={(e) => { setType(e.target.value as TxFilter['type']); setCategoryId('all') }}>
            <option value="all">All</option><option value="income">Income</option><option value="expense">Expenses</option></select></Field></div>
        <div className="min-w-36 flex-1"><Field label="Category">
          <select className={fieldCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="all">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field></div>
        <Button variant="primary" aria-label="Add transaction" onClick={() => setEdit('new')}><Plus size={16} />Add</Button>
      </div>
      {list.length === 0 ? (
        <Glass><EmptyState icon={Receipt} title={filtered ? 'Nothing matches these filters' : `No transactions in ${monthLabel(month)}`} hint={filtered ? 'Try a different category or type for this month.' : 'Add your first income or expense to see totals, budgets and trends.'} /></Glass>
      ) : (
        <Glass className="divide-y divide-white/8 px-4">
          {list.map((t) => (
            <button key={t.id} className="flex w-full items-center gap-3 py-3 text-left" aria-label={`Edit ${t.type} ${categoryLabel(t.categoryId)} ${formatPaise(t.amountPaise)}`} onClick={() => setEdit(t)}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{categoryLabel(t.categoryId)}</div>
                <div className="line-clamp-2 text-xs text-ink-dim [overflow-wrap:anywhere]">{fmtDate(t.date, today)}{t.note ? ` · ${t.note}` : ''}</div>
              </div>
              <div className={`shrink-0 text-sm font-medium ${t.type === 'income' ? 'text-emerald-300' : 'text-rose-300'}`}>{t.type === 'income' ? '+' : '−'}{formatPaise(t.amountPaise)}</div>
            </button>
          ))}
        </Glass>
      )}
      {edit && <TransactionEditor tx={edit === 'new' ? undefined : edit} defaultDate={month === monthOf(today) ? today : `${month}-01`} onClose={() => setEdit(null)} />}
    </>
  )
}

function TransactionEditor({ tx, defaultDate, onClose }: { tx?: FinanceTransactionRecord; defaultDate: string; onClose: () => void }) {
  const [type, setType] = useState<FinanceType>(tx?.type ?? 'expense')
  const [amount, setAmount] = useState(tx ? paiseToInput(tx.amountPaise) : '')
  const [date, setDate] = useState(tx?.date ?? defaultDate)
  const [categoryId, setCategoryId] = useState(tx?.categoryId ?? categoriesOf(tx?.type ?? 'expense')[0].id)
  const [note, setNote] = useState(tx?.note ?? '')
  const [error, setError] = useState<string>()
  const pickType = (t: FinanceType) => { setType(t); if (!categoriesOf(t).some((c) => c.id === categoryId)) setCategoryId(categoriesOf(t)[0].id) }
  const save = async () => {
    const r = parseRupees(amount)
    if (!r.ok) return setError(r.error)
    if (!date) return setError('Pick a date.')
    const body = { type, amountPaise: r.paise, date, categoryId, note }
    try { if (tx) await editTransaction(tx.id, body); else await addTransaction(body); onClose() } catch (e) { setError((e as Error).message) }
  }
  return (
    <Sheet title={tx ? 'Edit transaction' : 'New transaction'} onClose={onClose}>
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Tabs value={type} onChange={pickType} options={[{ id: 'expense', label: 'Expense' }, { id: 'income', label: 'Income' }]} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount (₹)"><input autoFocus inputMode="decimal" className={fieldCls} placeholder="0.00" value={amount} aria-invalid={!!error} onChange={(e) => { setAmount(e.target.value); setError(undefined) }} /></Field>
          <Field label="Date"><input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Category"><select className={fieldCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>{categoriesOf(type).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
        <Field label="Note (optional)"><input className={fieldCls} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2 pt-2">
          {tx && <Button type="button" className="text-rose-300" onClick={async () => { if (await askConfirm('Delete this transaction?')) { await removeTransaction(tx.id); onClose(); notify('Transaction deleted') } }}><Trash2 size={16} />Delete</Button>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}

// ---------------- Budgets ----------------
function BudgetRow({ s, label, onEdit }: { s: BudgetStatus; label: string; onEdit: () => void }) {
  return (
    <button className="block w-full py-3 text-left" onClick={onEdit} aria-label={`Edit budget ${label}`}>
      <div className="mb-1 flex justify-between gap-2 text-sm"><span className="truncate">{label}</span>
        <span className="shrink-0 text-xs text-ink-dim">{formatPaise(s.spent, true)} of {formatPaise(s.limit, true)}</span></div>
      <Progress value={s.ratio} className={s.exceeded ? '[&>div]:from-rose-500 [&>div]:to-rose-400' : ''} />
      <div className={`mt-1 flex items-center gap-1 text-xs ${s.exceeded ? 'text-rose-300' : s.nearLimit ? 'text-amber-200' : 'text-ink-dim'}`}>
        {s.exceeded ? <><AlertTriangle size={12} />Over budget by {formatPaise(s.over, true)}</> : s.nearLimit ? <>Almost at the limit · {formatPaise(s.remaining, true)} left</> : <>{formatPaise(s.remaining, true)} left</>}
      </div>
    </button>
  )
}

function Budgets({ month }: { month: string }) {
  const budgets = useFinanceBudgets(), txs = useFinanceTransactions()
  const [edit, setEdit] = useState<{ categoryId?: string } | null>(null)
  const [copyMsg, setCopyMsg] = useState<string>()
  const mb = monthBudgets(budgets, txs, month)
  const empty = !mb.overall && mb.categories.length === 0
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button aria-label="Copy budgets from previous month" onClick={async () => {
          const { copied, skipped } = await copyBudgetsFromPreviousMonth(month)
          setCopyMsg(copied + skipped === 0 ? `No budgets in ${monthLabel(shiftMonth(month, -1))} to copy.`
            : `Copied ${copied} budget${copied === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} already set for ${monthLabel(month)}` : ''}.`)
        }}><Copy size={15} />Copy last month</Button>
        <Button variant="primary" aria-label="Set budget" onClick={() => setEdit({})}><Plus size={16} />Set budget</Button>
      </div>
      {copyMsg && <p role="status" className="mb-2 text-right text-xs text-ink-dim">{copyMsg}</p>}
      {empty ? <Glass><EmptyState icon={Gauge} title={`No budget for ${monthLabel(month)}`} hint="Set an overall monthly spending budget, then optionally add category budgets. Only expenses count towards spending." /></Glass> : (
        <Glass className="divide-y divide-white/8 px-4">
          {mb.overall && <BudgetRow s={mb.overall} label="Overall spending" onEdit={() => setEdit({})} />}
          {mb.categories.map((s) => <BudgetRow key={s.budget.id} s={s} label={categoryLabel(s.budget.categoryId)} onEdit={() => setEdit({ categoryId: s.budget.categoryId })} />)}
        </Glass>
      )}
      <p className="mt-2 text-xs text-ink-faint">Budgets turn amber at {NEAR_LIMIT_PERCENT}% spent and red when exceeded.</p>
      {!mb.overall && mb.categories.length > 0 && <p className="text-xs text-ink-faint">Tip: set an overall budget to track total monthly spending.</p>}
      {edit && <BudgetEditor month={month} initialCategory={edit.categoryId} budgets={budgets} txs={txs} onClose={() => setEdit(null)} />}
    </>
  )
}

function BudgetEditor({ month, initialCategory, budgets, txs, onClose }: { month: string; initialCategory?: string; budgets: FinanceBudgetRecord[]; txs: FinanceTransactionRecord[]; onClose: () => void }) {
  const [categoryId, setCategoryId] = useState(initialCategory ?? '')
  const existing = budgets.find((b) => !b.deletedAt && b.month === month && (b.categoryId ?? '') === categoryId)
  const [amount, setAmount] = useState(() => { const e = budgets.find((b) => !b.deletedAt && b.month === month && (b.categoryId ?? '') === (initialCategory ?? '')); return e ? paiseToInput(e.amountPaise) : '' })
  const [error, setError] = useState<string>()
  const pick = (id: string) => { setCategoryId(id); const e = budgets.find((b) => !b.deletedAt && b.month === month && (b.categoryId ?? '') === id); setAmount(e ? paiseToInput(e.amountPaise) : ''); setError(undefined) }
  const save = async () => {
    const r = parseRupees(amount)
    if (!r.ok) return setError(r.error)
    try { await setBudget(month, categoryId || undefined, r.paise); onClose() } catch (e) { setError((e as Error).message) }
  }
  const spent = categoryId ? spentByCategory(txs, month)[categoryId] ?? 0 : Object.values(spentByCategory(txs, month)).reduce((n, v) => n + v, 0)
  return (
    <Sheet title={`Budget · ${monthLabel(month)}`} onClose={onClose}>
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Applies to"><select className={fieldCls} value={categoryId} onChange={(e) => pick(e.target.value)}>
          <option value="">Overall spending</option>{categoriesOf('expense').map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
        <Field label="Monthly budget (₹)"><input autoFocus inputMode="decimal" className={fieldCls} placeholder="0.00" value={amount} aria-invalid={!!error} onChange={(e) => { setAmount(e.target.value); setError(undefined) }} /></Field>
        <p className="text-xs text-ink-dim">Spent so far this month: {formatPaise(spent)}. {existing ? 'Saving updates the existing budget.' : ''}</p>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2 pt-2">
          {existing && <Button type="button" className="text-rose-300" onClick={async () => { await removeBudget(month, categoryId || undefined); onClose() }}><Trash2 size={16} />Remove</Button>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}

// ---------------- Savings goals ----------------
function Savings() {
  const contribs = useSavingsContributions()
  const goals = sortGoals(useSavingsGoals(), contribs)
  const [edit, setEdit] = useState<FinanceSavingsGoalRecord | 'new' | null>(null)
  const [add, setAdd] = useState<FinanceSavingsGoalRecord | null>(null)
  const today = dateKey()
  return (
    <>
      <div className="mb-3 flex justify-end"><Button variant="primary" aria-label="New savings goal" onClick={() => setEdit('new')}><Plus size={16} />New goal</Button></div>
      {goals.length === 0 ? <Glass><EmptyState icon={PiggyBank} title="No savings goals yet" hint="Create one with a target amount and add contributions as you save." /></Glass> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {goals.map((g) => {
            const p = goalProgress(g, contribs, today)
            return (
              <Glass key={g.id} className="min-w-0 p-4">
                <div className="mb-1 flex items-start justify-between gap-2">
                  <h2 className="flex min-w-0 items-start gap-2 text-base font-medium"><PiggyBank size={16} className="mt-1 shrink-0 text-accent" /><span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{g.name}</span></h2>
                  {p.complete && <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-xs text-emerald-200">Completed</span>}
                </div>
                <div className="mb-2 text-xs text-ink-dim">{formatPaise(p.saved, true)} of {formatPaise(g.targetPaise, true)} · {Math.round(p.ratio * 100)}%</div>
                <Progress value={p.ratio} />
                <div className="mt-2 text-xs text-ink-dim">
                  {p.complete ? 'Target reached.' : `${formatPaise(p.remaining, true)} to go`}
                  {g.targetDate && !p.complete && <span className={p.daysLeft! < 0 ? 'text-rose-300' : ''}> · {p.daysLeft! < 0 ? 'past target date' : `by ${fmtDate(g.targetDate, today)}`}</span>}
                </div>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" aria-label={p.complete ? `View contributions to ${g.name}` : `Add contribution to ${g.name}`} onClick={() => setAdd(g)}>{p.complete ? 'Contributions' : <><Plus size={15} />Contribute</>}</Button>
                  <Button size="sm" aria-label={`Edit goal ${g.name}`} onClick={() => setEdit(g)}>Edit</Button>
                </div>
              </Glass>
            )
          })}
        </div>
      )}
      {edit && <GoalEditor goal={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
      {add && <ContributionSheet goal={add} saved={goalProgress(add, contribs).saved} contribs={contributionsOf(contribs, add.id)} onClose={() => setAdd(null)} />}
    </>
  )
}

function GoalEditor({ goal, onClose }: { goal?: FinanceSavingsGoalRecord; onClose: () => void }) {
  const [name, setName] = useState(goal?.name ?? '')
  const [target, setTarget] = useState(goal ? paiseToInput(goal.targetPaise) : '')
  const [saved, setSaved] = useState(goal ? paiseToInput(openingOf(goal)) : '0')
  const [targetDate, setTargetDate] = useState(goal?.targetDate ?? '')
  const [error, setError] = useState<string>()
  const save = async () => {
    if (!name.trim()) return setError('Give the goal a name.')
    const t = parseRupees(target), s = parseRupees(saved || '0', { allowZero: true })
    if (!t.ok) return setError(`Target: ${t.error}`)
    if (!s.ok) return setError(`Already saved: ${s.error}`)
    const body = { name, targetPaise: t.paise, openingPaise: s.paise, targetDate: targetDate || undefined }
    try { if (goal) await editSavingsGoal(goal.id, body); else await addSavingsGoal(body); onClose() } catch (e) { setError((e as Error).message) }
  }
  return (
    <Sheet title={goal ? 'Edit savings goal' : 'New savings goal'} onClose={onClose}>
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Name"><input autoFocus className={fieldCls} value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setError(undefined) }} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Target (₹)"><input inputMode="decimal" className={fieldCls} value={target} onChange={(e) => { setTarget(e.target.value); setError(undefined) }} /></Field>
          <Field label="Already saved (₹)"><input inputMode="decimal" className={fieldCls} value={saved} onChange={(e) => { setSaved(e.target.value); setError(undefined) }} /></Field>
        </div>
        <Field label="Target date (optional)"><input type="date" className={fieldCls} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} /></Field>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2 pt-2">
          {goal && <Button type="button" className="text-rose-300" onClick={async () => { if (await askConfirm('Remove this savings goal?', { confirmLabel: 'Remove' })) { await removeSavingsGoal(goal.id); onClose(); notify('Savings goal removed') } }}><Trash2 size={16} />Remove</Button>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}

function ContributionSheet({ goal, saved, contribs, onClose }: { goal: FinanceSavingsGoalRecord; saved: number; contribs: FinanceSavingsContributionRecord[]; onClose: () => void }) {
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string>()
  const today = dateKey()
  const save = async () => {
    const r = parseRupees(amount)
    if (!r.ok) return setError(r.error)
    try { await contribute(goal.id, r.paise); setAmount('') } catch (e) { setError((e as Error).message) }
  }
  return (
    <Sheet title={`Contribute · ${goal.name}`} onClose={onClose}>
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <p className="text-xs text-ink-dim">Saved {formatPaise(saved)} of {formatPaise(goal.targetPaise)}{openingOf(goal) > 0 && ` (including ${formatPaise(openingOf(goal))} already saved)`}.</p>
        <Field label="Amount (₹)"><input autoFocus inputMode="decimal" className={fieldCls} placeholder="0.00" value={amount} onChange={(e) => { setAmount(e.target.value); setError(undefined) }} /></Field>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex pt-1"><Button type="submit" variant="primary" className="ml-auto">Add contribution</Button></div>
      </form>
      <h3 className="mt-4 mb-1 text-xs font-medium text-ink-dim">Contributions</h3>
      {contribs.length === 0 ? <p className="text-xs text-ink-faint">None yet.</p> : (
        <ul className="max-h-48 divide-y divide-white/8 overflow-y-auto">
          {contribs.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="flex-1">{fmtDate(c.date, today)}</span><span>{formatPaise(c.amountPaise)}</span>
              <button aria-label={`Delete contribution of ${formatPaise(c.amountPaise)} on ${c.date}`} className="grid size-11 place-items-center rounded-full bg-white/10 text-rose-300 md:size-8"
                onClick={async () => { if (await askConfirm('Delete this contribution?')) { await removeContribution(c.id); notify('Contribution deleted') } }}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
