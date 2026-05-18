import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { OllamaMessage } from './ai.service';

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface ChatSession extends SessionMeta {
  messages: OllamaMessage[];
}

/** Flush to disk every N messages in the buffer (hotcache threshold). */
const FLUSH_THRESHOLD = 5;
/** Flush to disk every N milliseconds regardless of buffer size. */
const FLUSH_INTERVAL_MS = 30_000;

const MODEL_KEY = 'lr-active-model';

@Injectable({ providedIn: 'root' })
export class ChatSessionService {
  readonly sessions = signal<SessionMeta[]>([]);
  readonly activeSession = signal<ChatSession | null>(null);

  private flushBuffer: OllamaMessage[] = [];
  private readonly flushTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.flushTimer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    window.addEventListener('beforeunload', () => void this.flush());
    // Defer async init out of constructor to satisfy linter
    setTimeout(() => void this.init(), 0);
  }

  // ── Session lifecycle ────────────────────────────────────────────────────

  async newSession(): Promise<void> {
    await this.flush();
    const id = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
    this.activeSession.set({
      id,
      title: 'New Chat',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messageCount: 0,
      messages: [],
    });
    this.flushBuffer = [];
  }

  async loadSession(id: string): Promise<void> {
    await this.flush();
    try {
      const lines = await invoke<string[]>('load_session', { sessionId: id });
      const messages: OllamaMessage[] = lines
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as OllamaMessage);
      const meta = this.sessions().find((s) => s.id === id);
      if (!meta) return;
      this.activeSession.set({ ...meta, messages });
      this.flushBuffer = [];
    } catch (e) {
      console.error('Failed to load session', e);
    }
  }

  async deleteSession(id: string): Promise<void> {
    try {
      await invoke('delete_session', { sessionId: id });
      const updated = this.sessions().filter((s) => s.id !== id);
      this.sessions.set(updated);
      await this.saveIndex(updated);
      if (this.activeSession()?.id === id) {
        if (updated.length > 0) {
          await this.loadSession(updated[0].id);
        } else {
          this.activeSession.set(null);
          this.flushBuffer = [];
        }
      }
    } catch (e) {
      console.error('Failed to delete session', e);
    }
  }

  // ── Message management ───────────────────────────────────────────────────

  addMessage(msg: OllamaMessage): void {
    const session = this.activeSession();
    if (!session) return;

    const enriched: OllamaMessage = { ...msg, timestamp: Date.now() };
    const isFirst = session.messageCount === 0 && msg.role === 'user';

    const updated: ChatSession = {
      ...session,
      messages: [...session.messages, enriched],
      messageCount: session.messageCount + 1,
      updatedAt: Date.now(),
      title: isFirst ? msg.content.slice(0, 60) : session.title,
    };
    this.activeSession.set(updated);
    this.flushBuffer.push(enriched);

    // Update session index
    const metas = this.sessions();
    const exists = metas.some((s) => s.id === updated.id);
    const newMetas = exists
      ? metas.map((s) => (s.id === updated.id ? toMeta(updated) : s))
      : [toMeta(updated), ...metas];
    this.sessions.set([...newMetas].sort((a, b) => b.updatedAt - a.updatedAt));

    if (this.flushBuffer.length >= FLUSH_THRESHOLD) {
      void this.flush();
    }
  }

  // ── Persistence ──────────────────────────────────────────────────────────

  async flush(): Promise<void> {
    const session = this.activeSession();
    if (!session || this.flushBuffer.length === 0) return;
    const lines = this.flushBuffer.map((m) => JSON.stringify(m));
    this.flushBuffer = [];
    try {
      await invoke('append_session_lines', { sessionId: session.id, lines });
      await this.saveIndex(this.sessions());
    } catch (e) {
      console.error('Session flush failed', e);
    }
  }

  private async saveIndex(metas: SessionMeta[]): Promise<void> {
    try {
      await invoke('save_session_index', { data: JSON.stringify(metas) });
    } catch (e) {
      console.error('Failed to save session index', e);
    }
  }

  private async init(): Promise<void> {
    try {
      const raw = await invoke<string>('load_session_index');
      const metas: SessionMeta[] = JSON.parse(raw);
      const sorted = [...metas].sort((a, b) => b.updatedAt - a.updatedAt);
      this.sessions.set(sorted);
      if (sorted.length > 0) {
        await this.loadSession(sorted[0].id);
      }
    } catch {
      this.sessions.set([]);
    }
  }
}

function toMeta(s: ChatSession): SessionMeta {
  return {
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s.messageCount,
  };
}
