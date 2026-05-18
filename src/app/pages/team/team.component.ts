import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AgentService, Agent } from '../../services/agent.service';

@Component({
  selector: 'lr-team',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="flex flex-col h-full p-4 gap-4 overflow-y-auto">

      <!-- Header -->
      <div class="shrink-0 flex items-center justify-between">
        <div>
          <h2 class="text-lg font-semibold text-slate-100">ทีม Agent</h2>
          <p class="text-xs text-slate-500">เลขาส่วนตัวและลูกทีม — แต่ละคนเชี่ยวชาญต่างกัน</p>
        </div>
        <button (click)="addAgent()"
          class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg
                 transition-colors flex items-center gap-1.5 shrink-0">
          <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
          </svg>
          เพิ่ม Agent
        </button>
      </div>

      <!-- Agent grid -->
      <div class="grid grid-cols-2 gap-3">
        @for (agent of agents.agents(); track agent.id) {
          <div (click)="openEdit(agent)"
            class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 cursor-pointer
                   hover:border-indigo-500/40 transition-colors"
            [style.borderLeftColor]="agent.color"
            [style.borderLeftWidth.px]="3">
            <div class="flex items-center gap-3">
              <span class="text-2xl shrink-0">{{ agent.emoji }}</span>
              <div class="min-w-0">
                <p class="text-sm font-medium text-slate-200 flex items-center gap-1.5">
                  <span class="truncate">{{ agent.name }}</span>
                  @if (agent.isLead) {
                    <span class="text-[9px] bg-pink-500/15 text-pink-300 border border-pink-500/30
                                 rounded-full px-1.5 py-0.5 shrink-0">หัวหน้า</span>
                  }
                </p>
                <p class="text-xs text-slate-500 truncate">{{ agent.role }}</p>
              </div>
            </div>
            <p class="text-[11px] text-slate-600 mt-2 line-clamp-2 leading-relaxed">
              {{ agent.systemPrompt }}
            </p>
            <p class="text-[10px] text-slate-700 mt-2 font-mono">
              {{ agent.provider }} · {{ agent.model }}
            </p>
          </div>
        }
      </div>
    </div>

    <!-- Edit modal -->
    @if (editDraft) {
      <div class="fixed inset-0 bg-black/60 flex items-center justify-center z-50" (click)="closeEdit()">
        <div class="bg-[#1a1c22] border border-[#2a2d36] rounded-2xl p-5 w-full max-w-lg mx-4
                    shadow-2xl flex flex-col gap-3 max-h-[90vh] overflow-y-auto"
             (click)="$event.stopPropagation()">
          <h3 class="text-sm font-semibold text-slate-200">
            {{ editIsNew ? 'เพิ่ม Agent ใหม่' : 'แก้ไข Agent' }}
          </h3>

          <!-- Emoji + name -->
          <div class="flex gap-2">
            <input [(ngModel)]="editDraft.emoji" maxlength="4"
              class="w-14 text-center text-xl bg-[#0d0d0f] border border-[#2a2d36] rounded-lg py-2
                     outline-none focus:border-indigo-500 transition-colors" />
            <input [(ngModel)]="editDraft.name" placeholder="ชื่อ"
              class="flex-1 bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm
                     text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500
                     transition-colors" />
          </div>

          <input [(ngModel)]="editDraft.role" placeholder="ความเชี่ยวชาญ (เช่น โปรแกรมเมอร์)"
            class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors" />

          <div class="flex flex-col gap-1">
            <label class="text-[10px] text-slate-500">System prompt — บอกว่า agent นี้เป็นใคร เก่งอะไร</label>
            <textarea [(ngModel)]="editDraft.systemPrompt" rows="6"
              class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors
                     resize-none leading-relaxed"></textarea>
          </div>

          <!-- Provider + model -->
          <div class="flex gap-2">
            <div class="flex flex-col gap-1">
              <label class="text-[10px] text-slate-500">Provider</label>
              <select [(ngModel)]="editDraft.provider"
                class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-2.5 py-1.5 text-xs
                       text-slate-200 outline-none focus:border-indigo-500 transition-colors">
                <option value="gemini">Gemini</option>
                <option value="deepseek">DeepSeek</option>
                <option value="ollama">Ollama</option>
              </select>
            </div>
            <div class="flex flex-col gap-1 flex-1">
              <label class="text-[10px] text-slate-500">Model</label>
              <input [(ngModel)]="editDraft.model" placeholder="gemini-2.5-flash"
                class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-1.5 text-xs
                       text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500
                       transition-colors font-mono" />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-[10px] text-slate-500">สี</label>
              <input [(ngModel)]="editDraft.color" type="color"
                class="w-12 h-[30px] bg-[#0d0d0f] border border-[#2a2d36] rounded-lg
                       cursor-pointer p-0.5" />
            </div>
          </div>

          <div class="flex items-center justify-between pt-1">
            @if (editDraft.builtin) {
              <span class="text-[10px] text-slate-600">Agent หลัก — แก้ไขได้ แต่ลบไม่ได้</span>
            } @else {
              <button (click)="deleteAgent()"
                class="text-xs text-slate-600 hover:text-red-400 transition-colors">
                ลบ Agent
              </button>
            }
            <div class="flex gap-2">
              <button (click)="closeEdit()"
                class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200
                       px-4 py-1.5 rounded-lg transition-colors">
                ยกเลิก
              </button>
              <button (click)="saveEdit()"
                class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5 rounded-lg
                       transition-colors">
                บันทึก
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class TeamComponent {
  /** A working copy of the agent open in the edit modal (null when closed). */
  editDraft: Agent | null = null;
  /** True when the modal holds a freshly created (not yet saved) agent. */
  editIsNew = false;

  constructor(public agents: AgentService) {}

  openEdit(agent: Agent): void {
    this.editDraft = { ...agent };
    this.editIsNew = false;
  }

  addAgent(): void {
    this.editDraft = this.agents.blank();
    this.editIsNew = true;
  }

  closeEdit(): void {
    this.editDraft = null;
    this.editIsNew = false;
  }

  saveEdit(): void {
    if (!this.editDraft) return;
    this.agents.save({ ...this.editDraft, name: this.editDraft.name.trim() || 'Agent' });
    this.closeEdit();
  }

  deleteAgent(): void {
    if (!this.editDraft || this.editDraft.builtin) return;
    this.agents.remove(this.editDraft.id);
    this.closeEdit();
  }
}
