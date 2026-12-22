import { db, type Priority, type ProjectMilestoneRecord, type ProjectRecord, type ProjectStatus } from './schema'
import { createRecord, deleteRecord, updateRecord, type Body } from './records'

// ---- Projects ----
export const addProject = (b: Partial<Body<ProjectRecord>> & { name: string }) =>
  createRecord<ProjectRecord>('projects', { status: 'planning', priority: 'medium' as Priority, ...b })
export const editProject = (id: string, patch: Partial<Body<ProjectRecord>>) => updateRecord<ProjectRecord>('projects', id, patch)

/** Archiving only flips status (remembering the previous one). Tasks and milestones are never touched. */
export async function archiveProject(id: string) {
  const p = await db.projects.get(id)
  if (!p || p.deletedAt || p.status === 'archived') return p
  return editProject(id, { status: 'archived', statusBeforeArchive: p.status })
}
export async function restoreProject(id: string) {
  const p = await db.projects.get(id)
  if (!p || p.deletedAt || p.status !== 'archived') return p
  return editProject(id, { status: p.statusBeforeArchive ?? 'active', statusBeforeArchive: undefined })
}
export const setProjectStatus = (id: string, status: Exclude<ProjectStatus, 'archived'>) => editProject(id, { status })

// ---- Milestones ----
export const addMilestone = (projectId: string, b: Partial<Body<ProjectMilestoneRecord>> & { title: string }) =>
  createRecord<ProjectMilestoneRecord>('project_milestones', { done: false, ...b, projectId })
export const editMilestone = (id: string, patch: Partial<Pick<Body<ProjectMilestoneRecord>, 'title' | 'description' | 'targetDate'>>) =>
  updateRecord<ProjectMilestoneRecord>('project_milestones', id, patch)
export const setMilestoneDone = (id: string, done: boolean) =>
  updateRecord<ProjectMilestoneRecord>('project_milestones', id, { done, completedAt: done ? Date.now() : undefined })
export const removeMilestone = (id: string) => deleteRecord('project_milestones', id)

// ---- Planner link ----
/** Assign (or clear with undefined) the project of an existing planner task. */
export const assignTaskProject = (taskId: string, projectId: string | undefined) =>
  updateRecord('tasks', taskId, { projectId })
