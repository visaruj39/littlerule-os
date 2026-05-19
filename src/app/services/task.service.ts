import { Injectable, signal } from '@angular/core';
import { DEFAULT_PROJECT_ID } from './project.service';

export type TaskStatus = 'todo' | 'doing' | 'done';

/** A unit of work on the Kanban board. */
export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  projectId: string;
  assigneeId: string | null;
  createdAt: number;
  updatedAt: number;
  order: number;
}

const TASKS_KEY = 'lr-tasks';

@Injectable({ providedIn: 'root' })
export class TaskService {
  readonly tasks = signal<Task[]>(this.load());

  private load(): Task[] {
    const raw = localStorage.getItem(TASKS_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Task[];
        if (Array.isArray(parsed)) {
          // Migrate: add projectId for tasks created before projects were introduced
          return parsed.map((t) => ({ ...t, projectId: t.projectId ?? DEFAULT_PROJECT_ID }));
        }
      } catch { /* corrupt data — start empty */ }
    }
    return [];
  }

  private persist(list: Task[]): void {
    localStorage.setItem(TASKS_KEY, JSON.stringify(list));
    this.tasks.set(list);
  }

  /** Tasks in one column of one project, ordered by sort key. */
  byProjectAndStatus(projectId: string, status: TaskStatus): Task[] {
    return this.tasks()
      .filter((t) => t.projectId === projectId && t.status === status)
      .sort((a, b) => a.order - b.order);
  }

  /** Total count for a project (all statuses). */
  countByProject(projectId: string): number {
    return this.tasks().filter((t) => t.projectId === projectId).length;
  }

  add(title: string, status: TaskStatus = 'todo', projectId = DEFAULT_PROJECT_ID): Task {
    const now = Date.now();
    const task: Task = {
      id: `task-${now.toString(36)}`,
      title: title.trim() || 'งานใหม่',
      description: '',
      status,
      projectId,
      assigneeId: null,
      createdAt: now,
      updatedAt: now,
      order: now,
    };
    this.persist([...this.tasks(), task]);
    return task;
  }

  update(id: string, patch: Partial<Task>): void {
    this.persist(
      this.tasks().map((t) =>
        t.id === id ? { ...t, ...patch, id: t.id, updatedAt: Date.now() } : t,
      ),
    );
  }

  /** Move a task to another column, optionally to another project. */
  move(id: string, status: TaskStatus, projectId?: string): void {
    const task = this.tasks().find((t) => t.id === id);
    if (!task) return;
    if (task.status === status && (!projectId || task.projectId === projectId)) return;
    this.update(id, { status, order: Date.now(), ...(projectId ? { projectId } : {}) });
  }

  remove(id: string): void {
    this.persist(this.tasks().filter((t) => t.id !== id));
  }

  removeByProject(projectId: string): void {
    this.persist(this.tasks().filter((t) => t.projectId !== projectId));
  }
}
