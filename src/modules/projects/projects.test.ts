import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type TaskRecord } from '../../db/schema'
import { addTask, editTask, removeTask } from '../../db/productivityRepo'
import { addMilestone, addProject, archiveProject, assignTaskProject, editMilestone, editProject, removeMilestone, restoreProject, setMilestoneDone } from '../../db/projectsRepo'
import { SYNCED_TABLES } from '../../sync/engine'
import { daySummary, matchesProject, topLevel } from '../planner/logic'
import { filterProjects, isMilestoneOverdue, milestoneStats, nextMilestones, projectProgress, projectTaskStats } from './logic'

beforeEach(async () => { await db.delete(); await db.open() })

describe('projects', () => {
  it('registers tables for sync', () => {
    expect(SYNCED_TABLES).toContain('projects'); expect(SYNCED_TABLES).toContain('project_milestones')
  })
  it('creates and edits a project (dirty, queued once)', async () => {
    const p = await addProject({ name: 'Website', targetDate: '2027-01-31', priority: 'high' })
    expect(p.status).toBe('planning')
    await editProject(p.id, { name: 'Website v2', status: 'active', description: 'Relaunch' })
    const got = (await db.projects.get(p.id))!
    expect(got).toMatchObject({ name: 'Website v2', status: 'active', description: 'Relaunch', priority: 'high', dirty: 1 })
    expect(await db.syncQueue.where('[table+recordId]').equals(['projects', p.id]).count()).toBe(1)
  })
  it('archives and restores without touching tasks or milestones', async () => {
    const p = await addProject({ name: 'P', status: 'on_hold' })
    const m = await addMilestone(p.id, { title: 'M1' })
    const t = (await addTask({ title: 'T', projectId: p.id }))!
    await archiveProject(p.id)
    expect((await db.projects.get(p.id))!.status).toBe('archived')
    expect((await db.project_milestones.get(m.id))!.deletedAt).toBeUndefined()
    expect((await db.tasks.get(t.id))!.projectId).toBe(p.id)
    expect(filterProjects(await db.projects.toArray(), 'active')).toHaveLength(0)
    expect(filterProjects(await db.projects.toArray(), 'closed')).toHaveLength(1)
    await restoreProject(p.id)
    const r = (await db.projects.get(p.id))!
    expect(r.status).toBe('on_hold'); expect(r.statusBeforeArchive).toBeUndefined()
    expect(filterProjects(await db.projects.toArray(), 'active')).toHaveLength(1)
  })
})

describe('milestones', () => {
  it('creates, completes (timestamp), reopens, edits and soft-deletes', async () => {
    const p = await addProject({ name: 'P' })
    const m = await addMilestone(p.id, { title: 'Design', targetDate: '2026-12-30' })
    expect(m).toMatchObject({ done: false, projectId: p.id })
    await setMilestoneDone(m.id, true)
    const done = (await db.project_milestones.get(m.id))!
    expect(done.done).toBe(true); expect(done.completedAt).toBeGreaterThan(0)
    await setMilestoneDone(m.id, false)
    expect((await db.project_milestones.get(m.id))!.completedAt).toBeUndefined()
    await editMilestone(m.id, { title: 'Design v2', description: 'x' })
    expect((await db.project_milestones.get(m.id))!.title).toBe('Design v2')
    await removeMilestone(m.id)
    expect((await db.project_milestones.get(m.id))!.deletedAt).toBeTruthy()
  })
  it('computes progress and overdue', async () => {
    const p = await addProject({ name: 'P' })
    const a = await addMilestone(p.id, { title: 'a', targetDate: '2026-12-01' })
    await addMilestone(p.id, { title: 'b', targetDate: '2027-01-01' })
    const c = await addMilestone(p.id, { title: 'c' })
    await addMilestone(p.id, { title: 'gone' }).then((g) => removeMilestone(g.id))
    await setMilestoneDone(c.id, true)
    const all = await db.project_milestones.toArray()
    const s = milestoneStats(all, '2026-12-22')
    expect(s).toMatchObject({ done: 1, total: 3, overdue: 1 })
    expect(s.ratio).toBeCloseTo(1 / 3)
    expect(isMilestoneOverdue(a, '2026-12-22')).toBe(true)
    expect(isMilestoneOverdue({ ...a, done: true }, '2026-12-22')).toBe(false)
    expect(projectProgress(s, { done: 0, total: 0 })).toBeCloseTo(1 / 3)
    expect(projectProgress(milestoneStats([], '2026-12-22'), { done: 1, total: 4 })).toBe(0.25)
  })
  it('lists next milestones of open projects only, soonest first', async () => {
    const open = await addProject({ name: 'Open', status: 'active' })
    const closed = await addProject({ name: 'Done', status: 'completed' })
    await addMilestone(open.id, { title: 'late', targetDate: '2027-02-01' })
    await addMilestone(open.id, { title: 'soon', targetDate: '2026-12-23' })
    await addMilestone(closed.id, { title: 'hidden', targetDate: '2026-12-01' })
    const next = nextMilestones(await db.projects.toArray(), await db.project_milestones.toArray())
    expect(next.map((n) => n.milestone.title)).toEqual(['soon', 'late'])
  })
})

describe('task <-> project link', () => {
  it('assigns, changes and removes the project without disturbing task fields', async () => {
    const p1 = await addProject({ name: 'A' }), p2 = await addProject({ name: 'B' })
    const parent = (await addTask({ title: 'Rec', dueDate: '2026-12-20', recurrence: 'daily', priority: 'high', doneDates: ['2026-12-21'] }))!
    const sub = (await addTask({ title: 'sub', parentId: parent.id }))!
    await assignTaskProject(parent.id, p1.id)
    expect((await db.tasks.get(parent.id))).toMatchObject({ projectId: p1.id, recurrence: 'daily', priority: 'high', doneDates: ['2026-12-21'] })
    await editTask(parent.id, { projectId: p2.id })
    expect((await db.tasks.get(parent.id))!.projectId).toBe(p2.id)
    await assignTaskProject(parent.id, undefined)
    expect((await db.tasks.get(parent.id))!.projectId).toBeUndefined()
    expect((await db.tasks.get(sub.id))!.parentId).toBe(parent.id)
    await removeTask(parent.id) // task deletion unaffected
    expect((await db.tasks.get(parent.id))!.deletedAt).toBeTruthy()
  })
  it('filters planner tasks by project / none / all and counts linked tasks', async () => {
    const p = await addProject({ name: 'A' })
    const t1 = (await addTask({ title: 'in', projectId: p.id, status: 'completed' }))!
    await addTask({ title: 'in2', projectId: p.id })
    await addTask({ title: 'rec', projectId: p.id, recurrence: 'daily', dueDate: '2026-12-22' })
    await addTask({ title: 'out' })
    const all = await db.tasks.toArray()
    const top = topLevel(all)
    expect(top.filter((t) => matchesProject(t, p.id)).map((t) => t.title).sort()).toEqual(['in', 'in2', 'rec'])
    expect(top.filter((t) => matchesProject(t, 'none')).map((t) => t.title)).toEqual(['out'])
    expect(top.filter((t) => matchesProject(t, 'all'))).toHaveLength(4)
    expect(projectTaskStats(all, p.id)).toEqual({ done: 1, total: 2 }) // recurring excluded
    expect(t1.projectId).toBe(p.id)
  })
  it('day summary reflects the filtered collection', async () => {
    const p = await addProject({ name: 'A' })
    await addTask({ title: 'a1', projectId: p.id, dueDate: '2026-12-22', status: 'completed' })
    await addTask({ title: 'a2', projectId: p.id, dueDate: '2026-12-22' })
    await addTask({ title: 'b1', dueDate: '2026-12-22' })
    const all = await db.tasks.toArray()
    expect(daySummary(all, '2026-12-22')).toEqual({ total: 3, done: 1 })
    expect(daySummary(topLevel(all).filter((t) => matchesProject(t, p.id)), '2026-12-22')).toEqual({ total: 2, done: 1 })
    expect(daySummary(topLevel(all).filter((t) => matchesProject(t, 'none')), '2026-12-22')).toEqual({ total: 1, done: 0 })
  })
})

describe('data preservation', () => {
  it('opening the v4 schema keeps v3 task data intact', async () => {
    await db.close()
    // Re-create a v3-era database by hand, then open it with the current (v4) schema.
    await db.delete()
    const Dexie = (await import('dexie')).default
    const old = new Dexie('chimper')
    old.version(1).stores({ settings: 'id, updatedAt, dirty', syncQueue: '++seq, [table+recordId], createdAt', meta: 'key' })
    old.version(2).stores({ conflicts: '++id, [table+recordId], at' })
    old.version(3).stores({ tasks: 'id, dueDate, status, parentId, updatedAt, dirty', habits: 'id, updatedAt, dirty', habit_entries: 'id, habitId, date, updatedAt, dirty', goals: 'id, status, updatedAt, dirty', focus_sessions: 'id, date, taskId, updatedAt, dirty' })
    await old.open()
    const legacy: TaskRecord = { id: 'old', createdAt: 1, updatedAt: 1, version: 1, dirty: 0, title: 'Legacy', priority: 'low', status: 'pending', context: 'study', dueDate: '2026-12-01' }
    await old.table('tasks').put(legacy)
    old.close()
    await db.open()
    expect(await db.tasks.get('old')).toEqual(legacy)
    expect(await db.projects.count()).toBe(0)
    expect(await db.tasks.where('projectId').equals('x').count()).toBe(0)
  })
})
