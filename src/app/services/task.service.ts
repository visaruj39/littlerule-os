import { Injectable, signal } from '@angular/core';

export type TaskStatus = 'todo' | 'doing' | 'done';

/** A unit of work on the Kanban board. */
export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  assigneeId: string | null;  // Agent id, or null when unassigned
  createdAt: number;
  updatedAt: number;
  order: number;              // sort key within a column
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
        if (Array.isArray(parsed)) return parsed;
      } catch {
        /* corrupt data — start empty */
      }
    }
    return [];
  }

  private persist(list: Task[]): void {
    localStorage.setItem(TASKS_KEY, JSON.stringify(list));
    this.tasks.set(list);
  }

  /** Tasks in one column, ordered by their sort key. */
  byStatus(status: TaskStatus): Task[] {
    return this.tasks()
      .filter((t) => t.status === status)
      .sort((a, b) => a.order - b.order);
  }

  add(title: string, status: TaskStatus = 'todo'): Task {
    const now = Date.now();
    const task: Task = {
      id: `task-${now.toString(36)}`,
      title: title.trim() || 'งานใหม่',
      description: '',
      status,
      assigneeId: null,
      createdAt: now,
      updatedAt: now,
      order: now,
    };
    this.persist([...this.tasks(), task]);
    return task;
  }

  /** Merge a partial update into a task; id and updatedAt are managed here. */
  update(id: string, patch: Partial<Task>): void {
    this.persist(
      this.tasks().map((t) =>
        t.id === id ? { ...t, ...patch, id: t.id, updatedAt: Date.now() } : t,
      ),
    );
  }

  /** Move a task to another column (places it at the bottom). */
  move(id: string, status: TaskStatus): void {
    const task = this.tasks().find((t) => t.id === id);
    if (!task || task.status === status) return;
    this.update(id, { status, order: Date.now() });
  }

  remove(id: string): void {
    this.persist(this.tasks().filter((t) => t.id !== id));
  }
}
