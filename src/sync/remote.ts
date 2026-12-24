import type { SupabaseClient } from '@supabase/supabase-js'
import { AccountChangedError, AuthError, NetworkError, RemoteError, classifyError, looksLikeFetchFailure } from './errors'

export { AuthError, NetworkError, RemoteError }

/** Server row shape (public.records). */
export interface RemoteRow {
  table_name: string; id: string; data: Record<string, unknown>
  client_updated_at: number; deleted_at: number | null; rev: number; change_seq: number
}
export interface PushInput {
  table: string; id: string; data: Record<string, unknown>; updatedAt: number; deletedAt?: number; baseRev?: number
}
export type PushResult = { status: 'ok' | 'won' | 'lost'; row: RemoteRow }

/** Transport boundary: the engine only talks to this, so it can be tested without a network. */
export interface Remote {
  push(input: PushInput, deviceId: string): Promise<PushResult>
  pull(afterSeq: number, limit: number): Promise<RemoteRow[]>
}

/** Every request is pinned to `userId`: its token is checked and attached here, so a session change can never redirect it to another account. */
export function supabaseRemote(sb: SupabaseClient, userId: string): Remote {
  const bearer = async () => {
    const { data: { session }, error } = await sb.auth.getSession()
    if (session) {
      if (session.user.id !== userId) throw new AccountChangedError()
      return `Bearer ${session.access_token}`
    }
    const e = error && toError(error, error.status) // e.g. offline while the expired token needed a refresh
    throw e && ['network', 'server'].includes(classifyError(e)) ? e : new AuthError(error?.message ?? 'Not signed in')
  }
  return {
    async push(i, deviceId) {
      const { data, error, status } = await sb.rpc('push_record', {
        p_table: i.table, p_id: i.id, p_data: i.data, p_updated_at: i.updatedAt,
        p_deleted_at: i.deletedAt ?? null, p_base_rev: i.baseRev ?? null, p_device: deviceId,
      }).setHeader('Authorization', await bearer())
      if (error) throw toError(error, status)
      return data as PushResult
    },
    async pull(afterSeq, limit) {
      const { data, error, status } = await sb.from('records').select('table_name,id,data,client_updated_at,deleted_at,rev,change_seq')
        .gt('change_seq', afterSeq).order('change_seq', { ascending: true }).limit(limit).setHeader('Authorization', await bearer())
      if (error) throw toError(error, status)
      return (data ?? []) as RemoteRow[]
    },
  }
}

/** Maps a supabase-js `{error}` to a typed error. `status` is the HTTP status of the response (0 = no response). */
function toError(e: { message: string; code?: string }, status = 0): Error {
  const code = e.code ?? ''
  if (code === '28000' || code === 'PGRST301' || status === 401) return new AuthError(e.message)
  if (status === 0 && !code && looksLikeFetchFailure(e.message)) return new NetworkError(e.message)
  return new RemoteError(e.message, code, status)
}
