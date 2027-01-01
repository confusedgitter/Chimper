import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type SyncFields } from '../../db/schema'
import { useSettings } from '../../stores/settings'
import { day, duration, hours, sections, validate, type Entry, type Life } from './model'

export type Row = Entry & SyncFields
export type Flags = Record<string,boolean>
const empty:Row[]=[]
export function useLife(id:Life) {
  const [clock,setClock]=useState(()=>new Date())
  useEffect(()=>{
    const tick=()=>setClock(new Date())
    const handle=setInterval(tick,30000)
    document.addEventListener('visibilitychange',tick)
    return ()=>{clearInterval(handle);document.removeEventListener('visibilitychange',tick)}
  },[])
  const today=day(clock)
  const flags=useSettings(s=>s.settings.modules[id].features)
  const all=useLiveQuery(async()=> (await db.life_entries.where('module').equals(id).toArray())
    .filter(r=>!r.deletedAt&&!validate(r)).sort((a,b)=>b.date.localeCompare(a.date)||b.updatedAt-a.updatedAt),[id],empty)
  const rows=all.filter(r=>{
    const feature=sections(id)[r.kind]?.feature
    return r.module===id && (!feature||flags[feature])
  })
  const trips=rows.filter(r=>r.kind==='trip')
  const checks=rows.filter(r=>r.kind==='check'&&r.date===today)
  const status=(id:string)=>checks.find(r=>r.values.parent===id)
  const now=clock.toTimeString().slice(0,5)
  const summary=(key:string)=>{
    const by=(k:string)=>rows.filter(r=>r.kind===k&&r.date<=today)
    const count=(k:string)=>{
      const active=by(k)
      const due=active.filter(r=>flags.reminders&&r.values.time&&r.values.time<=now&&!status(r.id))
      return active.filter(r=>status(r.id)?.values.state==='Done').length+' of '+active.length+' done'+(due.length?' · '+due.length+' due':'')
    }
    const nights=by('night')
    const lastWeek=nights.filter(r=>Date.parse(today)-Date.parse(r.date)<7*86400000)
    const finished=rows.filter(r=>r.values.state==='Finished'&&r.date.slice(0,4)===today.slice(0,4))
    const goal=by('goals').find(r=>r.date.slice(0,4)===today.slice(0,4))
    const next=trips.filter(r=>r.values.until>=today).at(-1)
    switch(key) {
      case 'water': return by('water').filter(r=>r.date===today).reduce((n,r)=>n+Number(r.values.amount),0)+' ml today'
      case 'workout': return by('workouts')[0]?.values.title??'Log your first workout'
      case 'lastNight': return nights[0]?hours(duration(nights[0].values))+' · '+nights[0].date:'Log your sleep'
      case 'trend': return lastWeek.length?hours(Math.round(lastWeek.reduce((n,r)=>n+duration(r.values),0)/lastWeek.length))+' average · last 7 days':'No sleep logged this week'
      case 'stack': return count('stack')
      case 'routine': return count('routines')
      case 'mood': return by('mood')[0]?.values.title??'How are you feeling?'
      case 'prompt': return 'What would you like to remember about today?'
      case 'current': return rows.find(r=>r.values.state==='Reading')?.values.title??'Choose your next read'
      case 'goal': return finished.length+(goal?' of '+goal.values.amount:'')+' finished this year'
      case 'next': return next?next.values.title+' · '+next.date:'Plan your next trip'
      case 'packing': {
        const list=rows.filter(r=>r.kind==='packing'&&r.values.trip===next?.id)
        return next?list.filter(r=>r.values.state==='Packed').length+' of '+list.length+' packed':'No upcoming trip'
      }
    }
  }
  const hasChildren=(id:string)=>all.some(x=>x.values.trip===id)
  return {rows,hasChildren,trips,status,summary,today,now,flags}
}
