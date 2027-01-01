export type Values = Record<string,string>
export type Entry = { module: string; kind: string; date: string; values: Values }
export type FieldSpec = {
  key: string; label: string; type: string; feature?: string; optional?: boolean
  choices?: string[]; min?: number; max?: number; step?: number
}
type Section = { label: string; fields: FieldSpec[]; feature?: string }
const field = (key:string,label:string,type='text',feature?:string,optional=false): FieldSpec => ({ key,label,type,feature,optional })
const title = (label:string) => field('title',label)
const choice = (key:string,label:string,choices:string[],feature?:string): FieldSpec => ({ key,label,type:'select',choices,feature })
const number = (key:string,label:string,max:number,min=1,step=1,feature?:string,optional=false): FieldSpec =>
  ({ key,label,type:'number',max,min,step,feature,optional })
const notes = field('notes','Notes','textarea',undefined,true)
const section = (label:string, fields:FieldSpec[], feature?:string):Section => ({ label, fields, feature })
const time = field('time','Daily reminder (in app)','time','reminders',true)
const pages = [number('page','Current page',100000,0,1,'pages',true),number('total','Total pages',100000,1,1,'pages',true)]
const rating = number('rating','Rating out of 5',5,1,1,'ratings',true)
const state = choice('state','Status',['To read','Reading','Finished'])
const cost = number('amount','Amount (₹)',100000000,0,0.01)
export const forms = {
  fitness: {
    workouts: section('Workout',[title('Activity'),number('amount','Minutes',1440),notes],'workouts'),
    water: section('Water',[number('amount','Water (ml)',20000)],'water'),
    steps: section('Steps',[number('amount','Steps to add',200000)],'steps'),
    weight: section('Weight',[number('amount','Weight (kg)',1000,0.1,0.1)],'weight'),
    measurements: section('Measurement',[title('Body area'),number('amount','Length (cm)',1000,0.1,0.1)],'measurements'),
  },
  sleep: {
    night: section('Sleep',[field('start','Fell asleep','time'),field('end','Woke up','time'),number('awake','Minutes awake',1439,0,1,undefined,true),notes]),
    targets: section('Target',[number('amount','Target hours',24,0.25,0.25)],'targets'),
  },
  supplements: {
    stack: section('Supplement',[title('Name'),field('dose','Dose as recorded','text','dosage',true),time,notes]),
    routines: section('Routine',[title('Activity'),choice('period','When',['Morning','Evening']),time,notes],'routines'),
  },
  journal: {
    entries: section('Entry',[title('Title'),field('body','What happened?','textarea')],'entries'),
    mood: section('Mood',[choice('title','How do you feel?',['Great','Good','Okay','Low','Rough']),notes],'mood'),
    gratitude: section('Gratitude',[field('body','Something you appreciated','textarea')],'gratitude'),
    weeklyReview: section('Weekly review',[field('body','What went well?','textarea'),field('next','What will you try next week?','textarea',undefined,true)],'weeklyReview'),
  },
  reading: {
    books: section('Book',[title('Book title'),field('author','Author','text',undefined,true),state,...pages,rating,notes],'books'),
    articles: section('Article',[title('Article title'),field('url','Source URL','url',undefined,true),state,rating,notes],'articles'),
    goals: section('Yearly goal',[number('amount','Items to finish',10000)],'goals'),
  },
  travel: {
    trip: section('Trip',[title('Destination'),field('until','Return date','date'),number('limit','Budget (₹)',100000000,0,0.01,'budget',true),notes]),
    itinerary: section('Itinerary',[field('trip','Trip','trip'),title('Activity'),field('time','Time','time'),notes],'itinerary'),
    packing: section('Packing',[field('trip','Trip','trip'),title('Item'),choice('state','Status',['To pack','Packed'])],'packing'),
    budget: section('Expense',[field('trip','Trip','trip'),title('Expense'),cost],'budget'),
  },
} satisfies Record<string,Record<string,Section>>
export type Life = keyof typeof forms
export const sections = (id:Life):Record<string,Section> => forms[id]
export function day(d=new Date()) {
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
export function minutes(t:string) {
  const [h,m]=t.split(':').map(Number)
  return h*60+m
}
export function duration(v:Values) {
  return (minutes(v.end)-minutes(v.start)+1440)%1440 - Number(v.awake||0)
}
export const hours = (m:number) => Math.floor(m/60)+'h '+Math.round(m%60)+'m'
const validDay=(d:string)=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d
export function validate(r:Entry):string {
  if(!validDay(r.date)) return 'Choose a valid date.'
  const v=r.values
  if(!v || typeof v!=='object'||Array.isArray(v)||Object.values(v).some(x=>typeof x!=='string'||x.length>30000)) return 'Invalid entry.'
  if(r.module==='supplements' && r.kind==='check') return v.parent && ['Done','Skipped'].includes(v.state)?'':'Invalid check-in.'
  const spec=Object.entries(forms).find(([id])=>id===r.module)?.[1]
  const form=Object.entries(spec??{}).find(([k])=>k===r.kind)?.[1] as Section|undefined
  if(!form) return 'Unknown entry.'
  for(const f of form.fields){
    const x=v[f.key]?.trim()
    if(!x){if(f.optional) continue; return 'Enter '+f.label.toLowerCase()+'.'}
    if(f.choices&&!f.choices.includes(x)) return 'Invalid selection.'
    if(f.type==='date'&&!validDay(x)) return 'Invalid date.'
    if(f.type==='time'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) return 'Invalid time.'
    if(f.type==='url'&&!/^https?:\/\/\S+$/i.test(x)) return 'Use an http or https link.'
    if(f.type==='number'){
      const n=Number(x), units=n/(f.step??1)
      if(!Number.isFinite(n)||n<f.min!||n>f.max!||Math.abs(units-Math.round(units))>0.00001) return 'Check '+f.label.toLowerCase()+'.'
    }
  }
  if(r.kind==='night'&&duration(v)<=0) return 'Check sleep times and minutes awake.'
  if(r.kind==='trip'&&v.until<r.date) return 'Return must be on or after departure.'
  if(r.kind==='books'&&v.total&&Number(v.page)>Number(v.total)) return 'Current page exceeds the total.'
  return ''
}
export function consistency(rows:Entry[]) {
  const times=rows.filter(r=>r.kind==='night').slice(0,7).map(r=>minutes(r.values.start))
  if(times.length<2) return 'Log two nights to compare bedtimes'
  const offsets=times.map(t=>(t-times[0]+2160)%1440-720)
  const avg=offsets.reduce((a,b)=>a+b,0)/times.length
  const deviation=offsets.reduce((a,b)=>a+Math.abs(b-avg),0)/times.length
  return Math.max(0,Math.round(100-deviation/1.8))+'% bedtime consistency'
}
