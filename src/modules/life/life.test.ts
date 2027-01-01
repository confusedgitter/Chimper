import 'fake-indexeddb/auto'
import { expect,it } from 'vitest'
import { db } from '../../db/schema'
import { createRecord, updateRecord, deleteRecord } from '../../db/records'
import { parseBackup } from '../../db/backupSchema'
import { applyRestore } from '../../sync/restore'
import { bindUser, exportLocal, syncNow, switchAccount, SYNCED_TABLES } from '../../sync/engine'
import { validate, duration, consistency, type Entry } from './model'
import type { Row } from './useLife'

const date='2027-01-01'
const samples:Entry[]=[
  {module:'fitness',kind:'water',date,values:{amount:'250'}},
  {module:'sleep',kind:'night',date,values:{start:'23:00',end:'07:00',awake:'20'}},
  {module:'supplements',kind:'stack',date,values:{title:'Morning'}},
  {module:'journal',kind:'gratitude',date,values:{body:'Coffee'}},
  {module:'reading',kind:'books',date,values:{title:'Book',state:'Reading',page:'10',total:'200'}},
  {module:'travel',kind:'trip',date,values:{title:'Hills',until:'2027-01-02'}},
]
it('validates each new record type before writing',()=>{
  for(const row of samples){
    expect(validate(row)).toBe('')
    expect(validate({...row,date:'2027-02-30'})).toBeTruthy()
    expect(validate({...row,values:{}})).toBeTruthy()
  }
  expect(validate({...samples[4],values:{...samples[4].values,page:'201'}})).toBeTruthy()
  expect(validate({...samples[5],values:{...samples[5].values,until:'2026-12-31'}})).toBeTruthy()
})
it('accounts for midnight and awake time',()=>{
  expect(duration(samples[1].values)).toBe(460)
  expect(consistency([samples[1],samples[1]])).toContain('100%')
})
it('exports, coalesces, pushes and soft deletes life entries',async()=>{
  await db.delete();await db.open();await bindUser('test')
  const rows=await Promise.all(samples.map(s=>createRecord<Row>('life_entries',s)))
  await updateRecord<Row>('life_entries',rows[0].id,{values:{amount:'500'}})
  expect((await exportLocal()).tables.life_entries).toHaveLength(6)
  expect(await db.syncQueue.count()).toBe(6)
  const result=await syncNow({pull:async()=>[],push:async i=>({status:'ok',row:{table_name:i.table,id:i.id,data:i.data,client_updated_at:i.updatedAt,deleted_at:null,rev:1,change_seq:1}})},'test')
  expect(result.pushed).toBe(6)
  await deleteRecord('life_entries',rows[0].id)
  expect((await db.life_entries.get(rows[0].id))?.deletedAt).toBeTruthy()
  expect(await db.syncQueue.count()).toBe(1)
})

it('restores all six modules and clears records on account switch', async()=>{
  await db.delete()
  await db.open()
  await bindUser('test')
  for(const s of samples) await createRecord<Row>('life_entries',s)
  const file=JSON.stringify(await exportLocal())
  const parsed=await parseBackup(file,{knownTables:SYNCED_TABLES,dbVersion:db.verno})
  expect(parsed.tables.life_entries).toHaveLength(6)
  await db.life_entries.clear()
  await db.syncQueue.clear()
  await applyRestore(parsed)
  expect(await db.life_entries.count()).toBe(6)
  expect(await db.syncQueue.count()).toBe(6)
  const snapshot=await switchAccount('another')
  expect(snapshot?.tables.life_entries).toHaveLength(6)
  expect(await db.life_entries.count()).toBe(0)
})
