import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button, Field, Glass, PageHeader, Progress, Sheet, fieldCls } from '../../design/ui'
import { createRecord, deleteRecord, putRecord, updateRecord } from '../../db/records'
import { MODULE_MAP } from '../registry'
import { consistency, duration, hours, sections, validate, type Life, type Values } from './model'
import { useLife, type Row, type Flags } from './useLife'

type Draft={ kind:string; row?:Row }
const table='life_entries'
const money=(n:number)=>'₹'+n.toLocaleString('en-IN',{maximumFractionDigits:2})
const labels:Record<Life,string>={fitness:'Log activity',sleep:'Log sleep',supplements:'Add to your day',journal:'Write something',reading:'Add to shelf',travel:'Plan a trip'}
const visible=(feature:string|undefined, flags:Flags)=>!feature||flags[feature]

function Editor({id,draft,close,flags,today,trips,trip}:{id:Life;draft:Draft;close:()=>void;flags:Flags;today:string;trips:Row[];trip:string}){
  const {row,kind}=draft
  const spec=sections(id)[kind]
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [state,setState]=useState(row?.values.state)
  const [chosenTrip,setChosenTrip]=useState(row?.values.trip??trip)
  const fields=spec.fields.filter(f=>visible(f.feature,flags))
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy)return
    const data=new FormData(event.currentTarget)
    const values:Values={...row?.values}
    for(const f of fields) values[f.key]=String(data.get(f.key)??'').trim()
    const date=String(data.get('date'))
    const entry={module:id,kind,date,values}
    const destination=trips.find(t=>t.id===chosenTrip)
    if(kind==='itinerary' && destination && (date<destination.date || date>destination.values.until)){
      setError('Choose a date within the trip.');return
    }
    const problem=validate(entry)
    if(problem){setError(problem);return}
    setBusy(true)
    try{
      if(row){
        if(!await updateRecord<Row>(table,row.id,entry)) throw new Error()
      }else await createRecord<Row>(table,entry)
      close()
    }catch{setBusy(false);setError('Could not save. Check the entry and try again.')}
  }
  const dateLabel=kind==='night'?'Wake date':kind==='trip'?'Departure':id==='supplements'?'Start date':state==='Finished'?'Finished on':'Date'
  return <Sheet title={(row?'Edit ':'New ')+spec.label.toLowerCase()} onClose={close}>
    <form onSubmit={save} className="grid min-w-0 gap-4">
      <Field label={dateLabel}><input name="date" type="date" className={fieldCls+' min-w-0'} defaultValue={row?.date??(kind==='itinerary'?trips.find(t=>t.id===chosenTrip)?.date:undefined)??today} required /></Field>
      {kind==='night'&&<p className="text-sm text-ink-dim">For overnight sleep, enter the previous evening’s bedtime.</p>}
      {fields.map(f=>{
        const common={name:f.key,required:!f.optional,defaultValue:row?.values[f.key]??(f.type==='trip'?trip:undefined),className:fieldCls+' min-w-0'}
        return <Field key={f.key} label={f.label+(f.optional?' (optional)':'')}>
          {f.type==='textarea'?<textarea {...common} rows={id==='journal'?7:3} maxLength={30000} className={common.className+' py-2'}/>:
            f.choices||f.type==='trip'?<select {...common} onChange={e=>{if(f.key==='state')setState(e.target.value); if(f.type==='trip')setChosenTrip(e.target.value)}}>
              {f.choices?f.choices.map(x=><option className="bg-zinc-900" key={x}>{x}</option>):<>
                <option className="bg-zinc-900" value="">Select trip</option>
                {trips.map(t=><option key={t.id} className="bg-zinc-900" value={t.id}>{t.values.title} · {t.date}</option>)}
              </>}
            </select>:<input {...common} type={f.type} min={f.min} max={f.max} step={f.step} maxLength={500}/>}
        </Field>
      })}
      {error&&<p role="alert">{error}</p>}
      <Button type="submit" variant="primary" disabled={busy}>{busy?'Saving…':'Save'}</Button>
    </form>
  </Sheet>
}

export function LifePage({id}:{id:Life}){
  const {rows,hasChildren,trips,status,summary,today,now,flags}=useLife(id)
  const [draft,setDraft]=useState<Draft>()
  const [filter,setFilter]=useState('')
  const [trip,setTrip]=useState('')
  const [search,setSearch]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const spec=sections(id)
  const options=Object.entries(spec).filter(([,s])=>visible(s.feature,flags))
  const activeTrips=trips.filter(t=>flags.history||t.values.until>=today)
  const selected=activeTrips.find(t=>t.id===trip)
  const active=rows.filter(r=>r.date<=today)
  const nights=active.filter(r=>r.kind==='night')
  const goal=active.find(r=>r.kind==='targets')
  const total=(kind:string)=>rows.filter(r=>r.kind===kind&&r.date===today).reduce((n,r)=>n+Number(r.values.amount),0)
  const cards:string[]=[]
  const attention=id==='supplements'&&flags.reminders?active.filter(r=>r.kind!=='check'&&r.values.time&&r.values.time<=now&&!status(r.id)):[]
  if(id==='fitness'){
    if(flags.water)cards.push(summary('water')!)
    if(flags.steps)cards.push(total('steps').toLocaleString()+' steps today')
    if(flags.workouts)cards.push(total('workouts')+' min active today')
  }
  if(id==='sleep'){
    cards.push(summary('lastNight')!)
    if(goal)cards.push('Target · '+hours(Number(goal.values.amount)*60))
    if(flags.consistency)cards.push(consistency(nights))
    if(flags.history)cards.push(summary('trend')!)
  }
  if(id==='reading'&&flags.goals)cards.push(summary('goal')!)
  if(id==='supplements'){
    cards.push('Supplements · '+summary('stack'))
    if(flags.routines)cards.push('Routines · '+summary('routine'))
  }
  const list=rows.filter(r=>{
    if(filter&&r.kind!==filter)return false
    if(r.kind==='check'&&(!flags.history||!rows.some(p=>p.id===r.values.parent)))return false
    if(id==='sleep'&&!flags.history&&r.kind==='night'&&r.id!==nights[0]?.id)return false
    if(id==='travel'&&(!activeTrips.some(t=>t.id===(r.values.trip||r.id))||(selected&&r.id!==selected.id&&r.values.trip!==selected.id)))return false
    return !search||Object.values(r.values).some(x=>x.toLowerCase().includes(search.toLowerCase()))
  })
  if(id==='travel')list.reverse()
  async function change(action:()=>Promise<unknown>){
    if(busy)return
    setBusy(true);setError('')
    try{await action()}catch{setError('Change failed. Please try again.')}finally{setBusy(false)}
  }
  function remove(r:Row){
    if(r.kind==='trip'&&hasChildren(r.id)){
      setError('Remove this trip’s itinerary, packing items and expenses first. Enable hidden features in Settings if needed.');return
    }
    if(window.confirm('Delete this record from your devices?'))void change(()=>deleteRecord(table,r.id))
  }
  function renderRow(r:Row){
    const v=r.values
    const check=r.kind==='check'
    const parent=check?rows.find(p=>p.id===v.parent):undefined
    const name=check?parent?.values.title:spec[r.kind].label
    const fields=(spec[r.kind]?.fields??[]).filter(f=>visible(f.feature,flags)&&v[f.key]&&f.key!=='title'&&f.key!=='trip')
    const linked=trips.find(t=>t.id===v.trip)
    const supplement=id==='supplements'&&!check
    const logged=supplement?status(r.id):undefined
    const due=supplement&&flags.reminders&&v.time&&v.time<=now&&!logged&&r.date<=today
    const spent=r.kind==='trip'?rows.filter(x=>x.kind==='budget'&&x.values.trip===r.id).reduce((n,x)=>n+Math.round(Number(x.values.amount)*100),0)/100:0
    return <Glass key={r.id} className="min-w-0 space-y-3 p-4 [overflow-wrap:anywhere] md:p-5">
      <div className="flex flex-wrap justify-between gap-2 text-sm text-ink-dim">
        <span>{name}{linked?' · '+linked.values.title:''}</span><time>{r.date}</time>
      </div>
      <h2 className="text-xl">{check?v.state:r.kind==='night'?hours(duration(v)):v.title}</h2>
      {fields.map(f=><div key={f.key} className="whitespace-pre-wrap text-sm">
        <span className="text-ink-dim">{f.label} · </span>{v[f.key]}
      </div>)}
      {r.kind==='books'&&flags.pages&&v.total&&<Progress value={Number(v.page||0)/Number(v.total)}/>}
      {r.kind==='trip'&&flags.budget&&<p>{money(spent)} spent{v.limit?' · '+money(Number(v.limit)-spent)+' left':''}</p>}
      {supplement&&r.date<=today&&<>
        <p className="text-accent">{logged?'Today · '+logged.values.state:due?'Due now':'Pending today'}</p>
        <div className="flex flex-wrap gap-2">
          {['Done','Skipped'].map(state=><Button key={state} disabled={busy||logged?.values.state===state} onClick={()=>void change(()=>putRecord<Row>(table,'daily:'+r.id+':'+today,{module:id,kind:'check',date:today,values:{parent:r.id,state}}))}>{state==='Done'&&r.kind==='stack'?'Taken':state}</Button>)}
          {logged&&<Button disabled={busy} onClick={()=>void change(()=>deleteRecord(table,logged.id))}>Undo</Button>}
        </div>
      </>}
      <div className="flex flex-wrap gap-2">
        {r.kind==='packing'&&<Button onClick={()=>void change(()=>updateRecord<Row>(table,r.id,{values:{...v,state:v.state==='Packed'?'To pack':'Packed'}}))}>{v.state==='Packed'?'Unpack':'Pack'}</Button>}
        {!check&&<Button size="sm" onClick={()=>setDraft({kind:r.kind,row:r})}>Edit</Button>}
        <Button size="sm" disabled={busy} onClick={()=>remove(r)}>Delete</Button>
      </div>
    </Glass>
  }
  return <>
    <PageHeader title={MODULE_MAP[id].name} subtitle={MODULE_MAP[id].tagline}/>
    <Glass className="mb-5 space-y-4 p-4 md:p-5">
      {cards.length>0&&<div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-bold text-accent">{cards.map(x=><span key={x}>{x}</span>)}</div>}
      {attention.length>0&&<p role="status" className="[overflow-wrap:anywhere]">Due now · {attention.map(r=>r.values.title).join(', ')}</p>}
      <h2>{labels[id]}</h2>
      <div className="flex flex-wrap gap-2">
        {options.map(([k,s],i)=><Button key={k} variant={i===0?'primary':'ghost'} disabled={id==='travel'&&k!=='trip'&&!activeTrips.length} onClick={()=>{setSearch('');setFilter('');if(k==='trip')setTrip('');setDraft({kind:k})}}>+ {s.label}</Button>)}
        {!options.length&&<Link to="/settings" className="underline">Enable a feature in Settings</Link>}
      </div>
      {id==='supplements'&&flags.reminders&&<p className="text-sm text-ink-dim">Reminders appear here while Chimper is open. No system notifications.</p>}
      {id==='travel'&&!flags.history&&<p className="text-sm text-ink-dim">Enable Travel history in Settings to see past trips.</p>}
      {id==='sleep'&&flags.consistency&&<p className="text-xs text-ink-dim">Consistency compares your last seven bedtimes. Each 18 minutes of average variation costs 10 points.</p>}
      {['fitness','journal','sleep','supplements'].includes(id)&&<p className="text-xs text-ink-dim">Entries are included in backups and sync to your account when signed in.</p>}
    </Glass>
    <div className="mb-4 flex flex-wrap gap-2">
      <input type="search" aria-label="Search records" className={fieldCls+' min-w-0 flex-1 basis-48'} placeholder="Search entries" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Filter entries" className={fieldCls+' sm:max-w-52'} value={filter} onChange={e=>setFilter(e.target.value)}>
        <option className="bg-zinc-900" value="">All entries</option>
        {options.map(([k,s])=><option className="bg-zinc-900" key={k} value={k}>{s.label}</option>)}
        {id==='supplements'&&flags.history&&<option className="bg-zinc-900" value="check">History</option>}
      </select>
      {id==='travel'&&<select aria-label="Filter trips" className={fieldCls+' sm:max-w-52'} value={selected?.id??''} onChange={e=>setTrip(e.target.value)}><option className="bg-zinc-900" value="">All trips</option>{activeTrips.map(t=><option className="bg-zinc-900" key={t.id} value={t.id}>{t.values.title}</option>)}</select>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-2">{list.map(renderRow)}</div>
    {!list.length&&<p className="py-8 text-center text-ink-dim">{search||filter?'No matching entries.':'No entries to show yet.'}</p>}
    {draft&&<Editor id={id} draft={draft} flags={flags} trips={activeTrips} trip={selected?.id??''} today={today} close={()=>setDraft(undefined)}/>}
  </>
}
