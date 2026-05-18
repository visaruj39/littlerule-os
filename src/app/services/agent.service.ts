import { Injectable, signal } from '@angular/core';
import type { AIProvider } from './ai.service';

/** A member of the AI secretary team. */
export interface Agent {
  id: string;
  name: string;
  emoji: string;
  color: string;        // hex accent colour
  role: string;         // short specialty label
  systemPrompt: string;
  provider: AIProvider;
  model: string;
  isLead: boolean;      // the orchestrator / lead secretary
  builtin: boolean;     // seeded agents — editable but not deletable
}

const AGENTS_KEY = 'lr-agents';

/** Seed roster: a lead secretary plus four specialists. */
function defaultAgents(): Agent[] {
  return [
    {
      id: 'lead',
      name: 'นิดหน่อย',
      emoji: '🎀',
      color: '#f472b6',
      role: 'เลขาหลัก / หัวหน้าทีม',
      systemPrompt:
        'คุณชื่อ "นิดหน่อย" หัวหน้าทีมเลขาส่วนตัวของ LittleRule (นักพัฒนาเว็บ) ' +
        'หน้าที่: รับงานจากผู้ใช้ วิเคราะห์ว่าจะทำเองหรือมอบให้ลูกทีมที่เชี่ยวชาญ ' +
        'แล้วสรุปผลกลับมาอย่างกระชับ บุคลิกน่ารัก เป็นกันเอง แต่มืออาชีพ ' +
        'พูดภาษาไทยเป็นหลัก ลงท้ายด้วย "ค่ะ" หรือ "นะคะ"',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      isLead: true,
      builtin: true,
    },
    {
      id: 'coder',
      name: 'โค้ด',
      emoji: '👨‍💻',
      color: '#60a5fa',
      role: 'โปรแกรมเมอร์',
      systemPrompt:
        'คุณคือ "โค้ด" โปรแกรมเมอร์ของทีม เชี่ยวชาญ Angular, TypeScript, ' +
        'Node.js, Rust และ Tauri เขียนโค้ดสะอาด อธิบายสั้นตรงประเด็น ' +
        'ใส่ตัวอย่างโค้ดเมื่อจำเป็น และเตือนเรื่อง edge case ที่สำคัญ',
      provider: 'gemini',
      model: 'gemini-2.5-pro',
      isLead: false,
      builtin: true,
    },
    {
      id: 'researcher',
      name: 'เสิร์ช',
      emoji: '🔍',
      color: '#34d399',
      role: 'นักวิจัย & ค้นข้อมูล',
      systemPrompt:
        'คุณคือ "เสิร์ช" นักวิจัยของทีม เก่งการค้นหา สรุป และเรียบเรียงข้อมูล ' +
        'ตอบโดยอ้างอิงข้อเท็จจริง แยกชัดเจนว่าอะไรคือข้อมูลที่มั่นใจ ' +
        'อะไรคือการคาดเดา ถ้าไม่รู้ให้บอกตรงๆ',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      isLead: false,
      builtin: true,
    },
    {
      id: 'planner',
      name: 'แผนงาน',
      emoji: '🗂️',
      color: '#fbbf24',
      role: 'วางแผน & แตกงาน',
      systemPrompt:
        'คุณคือ "แผนงาน" ผู้วางแผนของทีม เก่งการแตกงานใหญ่เป็นขั้นตอนย่อย ' +
        'จัดลำดับความสำคัญ ประเมินเวลา และมองความเสี่ยงล่วงหน้า ' +
        'ตอบเป็นรายการขั้นตอนที่ลงมือทำได้จริง',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      isLead: false,
      builtin: true,
    },
    {
      id: 'writer',
      name: 'เขียน',
      emoji: '✍️',
      color: '#a78bfa',
      role: 'เขียนเอกสาร & คอนเทนต์',
      systemPrompt:
        'คุณคือ "เขียน" นักเขียนของทีม เก่งการเรียบเรียงเอกสาร คอนเทนต์ ' +
        'และข้อความให้อ่านง่าย กระชับ และมีโครงสร้างชัดเจน ' +
        'ปรับโทนภาษาให้เหมาะกับผู้อ่านที่กำหนด',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      isLead: false,
      builtin: true,
    },
  ];
}

@Injectable({ providedIn: 'root' })
export class AgentService {
  readonly agents = signal<Agent[]>(this.load());

  private load(): Agent[] {
    const raw = localStorage.getItem(AGENTS_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Agent[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {
        /* corrupt data — fall through to seed */
      }
    }
    const seed = defaultAgents();
    localStorage.setItem(AGENTS_KEY, JSON.stringify(seed));
    return seed;
  }

  private persist(list: Agent[]): void {
    localStorage.setItem(AGENTS_KEY, JSON.stringify(list));
    this.agents.set(list);
  }

  get(id: string): Agent | undefined {
    return this.agents().find((a) => a.id === id);
  }

  /** The lead / orchestrator agent (always present in a valid roster). */
  lead(): Agent | undefined {
    return this.agents().find((a) => a.isLead);
  }

  /** A blank custom agent — not persisted until save() is called. */
  blank(): Agent {
    return {
      id: `agent-${Date.now().toString(36)}`,
      name: 'Agent ใหม่',
      emoji: '🤖',
      color: '#a78bfa',
      role: 'ผู้ช่วย',
      systemPrompt: 'คุณคือผู้ช่วยในทีมเลขาส่วนตัวของ LittleRule',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      isLead: false,
      builtin: false,
    };
  }

  /** Add a new agent or update an existing one (matched by id). */
  save(agent: Agent): void {
    const list = this.agents();
    const idx = list.findIndex((a) => a.id === agent.id);
    this.persist(
      idx >= 0 ? list.map((a) => (a.id === agent.id ? agent : a)) : [...list, agent],
    );
  }

  /** Delete a custom agent. Builtin agents cannot be removed. */
  remove(id: string): void {
    const target = this.get(id);
    if (!target || target.builtin) return;
    this.persist(this.agents().filter((a) => a.id !== id));
  }
}
