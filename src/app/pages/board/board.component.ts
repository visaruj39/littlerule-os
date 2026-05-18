import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskService, Task, TaskStatus } from '../../services/task.service';
import { AgentService, Agent } from '../../services/agent.service';

@Component({
  selector: 'lr-board',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="flex flex-col h-full p-4 gap-4">

      <!-- Header -->
      <div class="shrink-0">
        <h2 class="text-lg font-semibold text-slate-100">บอร์ดงาน</h2>
        <p class="text-xs text-slate-500">
          {{ tasks.tasks().length }} งานทั้งหมด · ลากการ์ดเพื่อย้ายสถานะ · คลิกเพื่อแก้ไข
        </p>
      </div>

      <!-- Columns -->
      <div class="flex-1 flex gap-4 overflow-x-auto min-h-0">
        @for (col of columns; track col.id) {
          <div
            class="flex flex-col w-72 shrink-0 bg-[#16181d] border border-[#2a2d36] rounded-xl"
            (dragover)="$event.preventDefault()"
            (drop)="onDrop(col.id)">

            <!-- Column header -->
            <div class="flex items-center justify-between px-3 py-2.5 border-b border-[#2a2d36] shrink-0">
              <span class="text-sm font-medium text-slate-200 flex items-center gap-2">
                <span class="w-2 h-2 rounded-full" [style.background]="col.color"></span>
                {{ col.label }}
              </span>
              <span class="text-xs text-slate-600">{{ tasks.byStatus(col.id).length }}</span>
            </div>

            <!-- Cards -->
            <div class="flex-1 overflow-y-auto p-2 space-y-2 min-h-0">
              @for (task of tasks.byStatus(col.id); track task.id) {
                <div
                  draggable="true"
                  (dragstart)="draggedId = task.id"
                  (dragend)="draggedId = null"
                  (click)="openEdit(task)"
                  class="bg-[#1e2028] border border-[#2a2d36] rounded-lg p-2.5 cursor-pointer
                         hover:border-indigo-500/40 transition-colors">
                  <p class="text-sm text-slate-200 leading-snug">{{ task.title }}</p>
                  @if (task.description) {
                    <p class="text-xs text-slate-600 mt-1 line-clamp-2">{{ task.description }}</p>
                  }
                  @if (agentOf(task); as agent) {
                    <div class="flex items-center gap-1.5 mt-2">
                      <span class="text-xs">{{ agent.emoji }}</span>
                      <span class="text-[10px] text-slate-500">{{ agent.name }}</span>
                    </div>
                  }
                </div>
              }
              @if (tasks.byStatus(col.id).length === 0) {
                <p class="text-[11px] text-slate-700 text-center py-6 select-none">ว่าง</p>
              }
            </div>

            <!-- Quick add -->
            <div class="p-2 border-t border-[#2a2d36] shrink-0">
              <input #addInput
                (keyup.enter)="addTask(col.id, addInput)"
                placeholder="+ เพิ่มงาน แล้วกด Enter"
                class="w-full bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-2.5 py-1.5 text-xs
                       text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500
                       transition-colors" />
            </div>
          </div>
        }
      </div>
    </div>

    <!-- Edit modal -->
    @if (editDraft) {
      <div class="fixed inset-0 bg-black/60 flex items-center justify-center z-50" (click)="closeEdit()">
        <div class="bg-[#1a1c22] border border-[#2a2d36] rounded-2xl p-5 w-full max-w-md mx-4
                    shadow-2xl flex flex-col gap-3"
             (click)="$event.stopPropagation()">
          <h3 class="text-sm font-semibold text-slate-200">แก้ไขงาน</h3>

          <input [(ngModel)]="editDraft.title" placeholder="ชื่องาน"
            class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors" />

          <textarea [(ngModel)]="editDraft.description" rows="4" placeholder="รายละเอียด (ไม่บังคับ)"
            class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors
                   resize-none leading-relaxed"></textarea>

          <div class="flex gap-2">
            <div class="flex flex-col gap-1 flex-1">
              <label class="text-[10px] text-slate-500">สถานะ</label>
              <select [(ngModel)]="editDraft.status"
                class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-2.5 py-1.5 text-xs
                       text-slate-200 outline-none focus:border-indigo-500 transition-colors">
                @for (c of columns; track c.id) {
                  <option [ngValue]="c.id">{{ c.label }}</option>
                }
              </select>
            </div>
            <div class="flex flex-col gap-1 flex-1">
              <label class="text-[10px] text-slate-500">มอบหมายให้</label>
              <select [(ngModel)]="editDraft.assigneeId"
                class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-2.5 py-1.5 text-xs
                       text-slate-200 outline-none focus:border-indigo-500 transition-colors">
                <option [ngValue]="null">— ไม่มอบหมาย —</option>
                @for (a of agents.agents(); track a.id) {
                  <option [ngValue]="a.id">{{ a.emoji }} {{ a.name }}</option>
                }
              </select>
            </div>
          </div>

          <div class="flex items-center justify-between pt-1">
            <button (click)="deleteTask()"
              class="text-xs text-slate-600 hover:text-red-400 transition-colors">
              ลบงาน
            </button>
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
export class BoardComponent {
  /** Id of the card currently being dragged (null when idle). */
  draggedId: string | null = null;
  /** A working copy of the task open in the edit modal (null when closed). */
  editDraft: Task | null = null;

  readonly columns: { id: TaskStatus; label: string; color: string }[] = [
    { id: 'todo',  label: 'ต้องทำ',    color: '#94a3b8' },
    { id: 'doing', label: 'กำลังทำ',   color: '#fbbf24' },
    { id: 'done',  label: 'เสร็จแล้ว', color: '#34d399' },
  ];

  constructor(public tasks: TaskService, public agents: AgentService) {}

  /** The agent a task is assigned to, if any. */
  agentOf(task: Task): Agent | undefined {
    return task.assigneeId ? this.agents.get(task.assigneeId) : undefined;
  }

  addTask(status: TaskStatus, input: HTMLInputElement): void {
    const title = input.value.trim();
    if (!title) return;
    this.tasks.add(title, status);
    input.value = '';
  }

  onDrop(status: TaskStatus): void {
    if (!this.draggedId) return;
    this.tasks.move(this.draggedId, status);
    this.draggedId = null;
  }

  openEdit(task: Task): void {
    this.editDraft = { ...task };
  }

  closeEdit(): void {
    this.editDraft = null;
  }

  saveEdit(): void {
    if (!this.editDraft) return;
    const d = this.editDraft;
    this.tasks.update(d.id, {
      title: d.title.trim() || 'งานใหม่',
      description: d.description,
      status: d.status,
      assigneeId: d.assigneeId,
    });
    this.editDraft = null;
  }

  deleteTask(): void {
    if (!this.editDraft) return;
    this.tasks.remove(this.editDraft.id);
    this.editDraft = null;
  }
}
