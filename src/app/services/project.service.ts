import { Injectable, signal } from '@angular/core';

export interface Project {
  id: string;
  name: string;
  emoji: string;
  color: string;
  assigneeId: string | null;
  createdAt: number;
  order: number;
}

export const DEFAULT_PROJECT_ID = 'default';

const PROJECTS_KEY = 'lr-projects';

const PRESET_COLORS = ['#818cf8', '#f472b6', '#34d399', '#fbbf24', '#60a5fa', '#fb923c', '#a78bfa'];

function seed(): Project[] {
  return [{
    id: DEFAULT_PROJECT_ID,
    name: 'งานทั่วไป',
    emoji: '📋',
    color: '#818cf8',
    assigneeId: null,
    createdAt: Date.now(),
    order: 0,
  }];
}

@Injectable({ providedIn: 'root' })
export class ProjectService {
  readonly projects = signal<Project[]>(this.load());
  readonly presetColors = PRESET_COLORS;

  private load(): Project[] {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Project[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch { /* fall through */ }
    }
    const initial = seed();
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(initial));
    return initial;
  }

  private persist(list: Project[]): void {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(list));
    this.projects.set(list);
  }

  get(id: string): Project | undefined {
    return this.projects().find((p) => p.id === id);
  }

  add(name: string, assigneeId: string | null = null, emoji = '📁', color = PRESET_COLORS[0]): Project {
    const p: Project = {
      id: `proj-${Date.now().toString(36)}`,
      name: name.trim() || 'โปรเจกต์ใหม่',
      emoji,
      color,
      assigneeId,
      createdAt: Date.now(),
      order: this.projects().length,
    };
    this.persist([...this.projects(), p]);
    return p;
  }

  update(id: string, patch: Partial<Omit<Project, 'id' | 'createdAt'>>): void {
    this.persist(this.projects().map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  remove(id: string): void {
    if (id === DEFAULT_PROJECT_ID) return;
    this.persist(this.projects().filter((p) => p.id !== id));
  }
}
