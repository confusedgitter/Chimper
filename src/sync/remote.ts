import type { SupabaseClient } from '@supabase/supabase-js'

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

export class AuthError extends Error {}

export function supabaseRemote(sb: SupabaseClient): Remote {
  return {
    async push(i, deviceId) {
      const { data, error } = await sb.rpc('push_record', {
        p_table: i.table, p_id: i.id, p_data: i.data, p_updated_at: i.updatedAt,
        p_deleted_at: i.deletedAt ?? null, p_base_rev: i.baseRev ?? null, p_device: deviceId,
      })
      if (error) throw toError(error)
      return data as PushResult
    },
    async pull(afterSeq, limit) {
      const { data, error } = await sb.from('records').select('table_name,id,data,client_updated_at,deleted_at,rev,change_seq')
        .gt('change_seq', afterSeq).order('change_seq', { ascending: true }).limit(limit)
      if (error) throw toError(error)
      return (data ?? []) as RemoteRow[]
    },
  }
}

function toError(e: { message: string; code?: string; status?: number }): Error {
  if (e.code === '28000' || e.code === 'PGRST301' || e.status === 401 || e.status === 403) return new AuthError(e.message)
  return new Error(e.message)
}
