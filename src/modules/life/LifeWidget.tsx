import { Link } from 'react-router-dom'
import { useLife } from './useLife'
import type { Life } from './model'

export function LifeWidget({id,kind}:{id:Life;kind:string}){
  const {summary}=useLife(id)
  return <Link className="flex min-h-11 flex-1 items-center text-base font-bold [overflow-wrap:anywhere] hover:text-accent" to={'/m/'+id}>{summary(kind)}</Link>
}
