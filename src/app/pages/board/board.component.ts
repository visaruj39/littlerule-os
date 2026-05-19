import {
  Component, ViewChildren, QueryList, ElementRef,
  OnDestroy, signal, NgZone,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskService, Task, TaskStatus } from '../../services/task.service';
import { AgentService, Agent } from '../../services/agent.service';
import { ProjectService, Project } from '../../services/project.service';

const EMOJIS = ['📋','📁','🚀','💡','🛠️','📊','🎯','⚡','🔥','🧩','🎨','📝'];

@Component({
  selector: 'lr-board',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <!-- Ghost card -->
    @if (draggingTask() && ghostPos()) {
      <div class="fixed z-50 pointer-events-none"
           [style.left.px]="ghostPos()!.x"
           [style.top.px]="ghostPos()!.y"
           [style.width.px]="ghostWidth()">
        <div class="bg-[#2a2d36] border border-white/20 rounded-xl p-3 shadow-2xl">
          <p class="text-sm text-slate-100 font-medium leading-snug">{{ draggingTask()!.title }}</p>
          @if (draggingTask()!.description) {
            <p class="text-xs text-slate-500 mt-1 line-clamp-2">{{ draggingTask()!.description }}</p>
          }
          @if (agentById(draggingTask()!.assigneeId); as a) {
            <span class="inline-flex items-center gap-1 mt-2 px-1.5 py-0.5 rounded text-[10px] bg-white/5 text-slate-400">
              {{ a.emoji }} {{ a.name }}
            </span>
          }
        </div>
      </div>
    }

    <div class="flex flex-col h-full select-none overflow-hidden">

      <!-- Top bar -->
      <div class="shrink-0 flex items-center justify-between px-5 pt-4 pb-3">
        <div>
          <h2 class="text-xl font-semibold text-slate-100 tracking-tight">บอร์ดงาน</h2>
          <p class="text-xs text-slate-600 mt-0.5">{{ projects.projects().length }} โปรเจกต์ · {{ tasks.tasks().length }} งานทั้งหมด</p>
        </div>
        <button (click)="openNewProject()"
          class="flex items-center gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-500
                 text-white px-3 py-1.5 rounded-lg transition-colors shrink-0">
          <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
          </svg>
          โปรเจกต์ใหม่
        </button>
      </div>

      <!-- Projects -->
      <div class="flex-1 overflow-y-auto px-5 pb-5 space-y-3">
        @for (project of projects.projects(); track project.id) {
          <div class="border rounded-2xl overflow-hidden"
               [style.border-color]="project.color + '44'">

            <!-- Project header -->
            <div class="flex items-center gap-3 px-4 py-2.5"
                 [style.background]="project.color + '18'">
              <span class="text-base leading-none shrink-0">{{ project.emoji }}</span>
              <span class="text-sm font-semibold text-slate-200 min-w-0 truncate">{{ project.name }}</span>
              @if (agentById(project.assigneeId); as agent) {
                <span class="flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
                  <span>{{ agent.emoji }}</span>{{ agent.name }}
                </span>
              } @else {
                <span class="text-[11px] text-slate-700 shrink-0">ไม่มีผู้รับผิดชอบ</span>
              }
              <span class="text-[11px] text-slate-700 shrink-0">
                {{ tasks.countByProject(project.id) }} งาน
              </span>
              <div class="ml-auto flex items-center gap-1 shrink-0">
                <button (click)="openEditProject(project)"
                  class="text-[11px] text-slate-600 hover:text-slate-300 px-2 py-0.5 rounded
                         hover:bg-white/5 transition-colors">
                  แก้ไข
                </button>
                @if (project.id !== 'default') {
                  <button (click)="confirmDeleteProject(project)"
                    class="text-[11px] text-slate-700 hover:text-red-400 px-2 py-0.5 rounded
                           hover:bg-white/5 transition-colors">
                    ลบ
                  </button>
                }
              </div>
            </div>

            <!-- Column labels -->
            <div class="flex gap-0 border-b border-white/[0.05]" [style.background]="project.color + '08'">
              @for (col of columns; track col.id) {
                <div class="flex-1 min-w-[180px] flex items-center gap-1.5 px-3 py-1.5
                             border-r border-white/[0.04] last:border-r-0">
                  <span class="w-1.5 h-1.5 rounded-full shrink-0" [style.background]="col.color"></span>
                  <span class="text-[11px] font-medium text-slate-500">{{ col.label }}</span>
                </div>
              }
            </div>

            <!-- Columns row -->
            <div class="flex gap-0 bg-[#0f1013]">
              @for (col of columns; track col.id) {
                <div #colEl
                  class="flex-1 min-w-[180px] flex flex-col border-r border-white/[0.04] last:border-r-0"
                  [class.bg-indigo-500\/\[0\.04\]]="dragTargetProjectId() === project.id && dragTargetStatus() === col.id && draggedId()">

                  <!-- Cards -->
                  <div class="flex-1 p-2 space-y-2 min-h-[80px]">
                    @for (task of tasks.byProjectAndStatus(project.id, col.id); track task.id) {
                      <div
                        (mousedown)="startDrag($event, task)"
                        class="bg-[#1c1e24] border border-white/[0.06] rounded-xl p-3 transition-opacity duration-100"
                        [class.opacity-25]="draggedId() === task.id"
                        [class.cursor-grab]="!draggedId()"
                        [class.cursor-grabbing]="draggedId() === task.id"
                        [class.hover\:border-white\/\[0\.12\]]="!draggedId()">
                        <p class="text-sm text-slate-200 leading-snug font-medium">{{ task.title }}</p>
                        @if (task.description) {
                          <p class="text-xs text-slate-500 mt-1.5 line-clamp-2 leading-relaxed">
                            {{ task.description }}
                          </p>
                        }
                        @if (agentById(task.assigneeId); as agent) {
                          <div class="mt-2">
                            <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]
                                         bg-white/5 text-slate-400 border border-white/[0.06]">
                              {{ agent.emoji }} {{ agent.name }}
                            </span>
                          </div>
                        }
                      </div>
                    }
                    <!-- Drop placeholder -->
                    @if (dragTargetProjectId() === project.id && dragTargetStatus() === col.id && draggedId()) {
                      <div class="border-2 border-dashed border-indigo-500/40 rounded-xl bg-indigo-500/[0.04]"
                           [style.height.px]="placeholderHeight()">
                      </div>
                    }
                  </div>

                  <!-- Add button -->
                  <div class="px-2 pb-2">
                    @if (addingTo()?.projectId === project.id && addingTo()?.status === col.id) {
                      <div class="bg-[#1c1e24] border border-indigo-500/50 rounded-xl overflow-hidden">
                        <input data-add-input
                          [(ngModel)]="addInputValue"
                          (keyup.enter)="commitAdd()"
                          (keyup.escape)="cancelAdd()"
                          placeholder="ชื่องาน..."
                          class="w-full bg-transparent px-3 py-2 text-sm text-slate-200
                                 placeholder-slate-600 outline-none" />
                        <div class="flex gap-1.5 px-3 pb-2">
                          <button (click)="commitAdd()"
                            class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white
                                   px-3 py-1 rounded-lg transition-colors">เพิ่ม</button>
                          <button (click)="cancelAdd()"
                            class="text-xs text-slate-500 hover:text-slate-300 px-2 py-1 transition-colors">
                            ยกเลิก</button>
                        </div>
                      </div>
                    } @else {
                      <button (click)="startAdd(project.id, col.id)"
                        class="flex items-center gap-1.5 w-full px-2 py-1.5 rounded-lg text-xs
                               text-slate-700 hover:text-slate-400 hover:bg-white/[0.04] transition-colors">
                        <svg class="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24"
                             stroke="currentColor" stroke-width="2.5">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
                        </svg>
                        เพิ่มงาน
                      </button>
                    }
                  </div>

                </div>
              }
            </div>

          </div>
        }
      </div>
    </div>

    <!-- ── Project modal ── -->
    @if (projectDraft) {
      <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
           (click)="closeProjectModal()">
        <div class="bg-[#1c1e24] border border-white/10 rounded-2xl p-5 w-full max-w-sm mx-4
                    shadow-2xl flex flex-col gap-4"
             (click)="$event.stopPropagation()">
          <h3 class="text-sm font-semibold text-slate-200">
            {{ projectDraft.id ? 'แก้ไขโปรเจกต์' : 'โปรเจกต์ใหม่' }}
          </h3>

          <!-- Emoji + Name row -->
          <div class="flex gap-2">
            <button (click)="cycleEmoji()"
              class="text-xl w-10 h-10 bg-[#13141a] border border-white/10 rounded-xl
                     hover:border-white/20 transition-colors shrink-0 flex items-center justify-center">
              {{ projectDraft.emoji }}
            </button>
            <input [(ngModel)]="projectDraft.name" placeholder="ชื่อโปรเจกต์"
              class="flex-1 bg-[#13141a] border border-white/10 rounded-xl px-3 py-2 text-sm
                     text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500/60
                     transition-colors" />
          </div>

          <!-- Color -->
          <div class="flex gap-2 flex-wrap">
            @for (c of projects.presetColors; track c) {
              <button (click)="projectDraft!.color = c"
                class="w-6 h-6 rounded-full transition-transform"
                [style.background]="c"
                [class.scale-125]="projectDraft.color === c"
                [class.ring-2]="projectDraft.color === c"
                [class.ring-white]="projectDraft.color === c"
                [class.ring-offset-2]="projectDraft.color === c"
                [class.ring-offset-\[#1c1e24\]]="projectDraft.color === c">
              </button>
            }
          </div>

          <!-- Assignee -->
          <div class="flex flex-col gap-1.5">
            <label class="text-[10px] text-slate-500 uppercase tracking-wide">มอบหมายให้</label>
            <select [(ngModel)]="projectDraft.assigneeId"
              class="bg-[#13141a] border border-white/10 rounded-xl px-3 py-2 text-sm
                     text-slate-200 outline-none focus:border-indigo-500/60 transition-colors">
              <option [ngValue]="null">— ไม่มอบหมาย —</option>
              @for (a of agents.agents(); track a.id) {
                <option [ngValue]="a.id">{{ a.emoji }} {{ a.name }}</option>
              }
            </select>
          </div>

          <div class="flex justify-end gap-2 pt-1">
            <button (click)="closeProjectModal()"
              class="text-xs border border-white/10 text-slate-400 hover:text-slate-200
                     px-4 py-1.5 rounded-lg transition-colors">ยกเลิก</button>
            <button (click)="saveProjectDraft()"
              class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white
                     px-4 py-1.5 rounded-lg transition-colors">บันทึก</button>
          </div>
        </div>
      </div>
    }

    <!-- ── Delete project confirm ── -->
    @if (pendingDeleteProject()) {
      <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
           (click)="pendingDeleteProject.set(null)">
        <div class="bg-[#1c1e24] border border-white/10 rounded-2xl p-5 max-w-sm mx-4 shadow-2xl"
             (click)="$event.stopPropagation()">
          <p class="text-sm font-semibold text-slate-200 mb-1">ลบโปรเจกต์</p>
          <p class="text-xs text-slate-500 mb-4">
            ลบ "{{ pendingDeleteProject()!.name }}" และงานทั้งหมด {{ tasks.countByProject(pendingDeleteProject()!.id) }} รายการ?
          </p>
          <div class="flex justify-end gap-2">
            <button (click)="pendingDeleteProject.set(null)"
              class="text-xs border border-white/10 text-slate-400 hover:text-slate-200
                     px-4 py-1.5 rounded-lg transition-colors">ยกเลิก</button>
            <button (click)="executeDeleteProject()"
              class="text-xs bg-red-600 hover:bg-red-500 text-white px-4 py-1.5 rounded-lg
                     transition-colors">ลบถาวร</button>
          </div>
        </div>
      </div>
    }

    <!-- ── Task edit modal ── -->
    @if (editDraft) {
      <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
           (click)="closeEdit()">
        <div class="bg-[#1c1e24] border border-white/10 rounded-2xl p-5 w-full max-w-md mx-4
                    shadow-2xl flex flex-col gap-3"
             (click)="$event.stopPropagation()">
          <h3 class="text-sm font-semibold text-slate-200">แก้ไขงาน</h3>

          <input [(ngModel)]="editDraft.title" placeholder="ชื่องาน"
            class="bg-[#13141a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500/60 transition-colors" />

          <textarea [(ngModel)]="editDraft.description" rows="3" placeholder="รายละเอียด (ไม่บังคับ)"
            class="bg-[#13141a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500/60 transition-colors
                   resize-none leading-relaxed"></textarea>

          <div class="grid grid-cols-3 gap-2">
            <div class="flex flex-col gap-1.5">
              <label class="text-[10px] text-slate-500 uppercase tracking-wide">โปรเจกต์</label>
              <select [(ngModel)]="editDraft.projectId"
                class="bg-[#13141a] border border-white/10 rounded-xl px-2.5 py-2 text-xs
                       text-slate-200 outline-none focus:border-indigo-500/60 transition-colors">
                @for (p of projects.projects(); track p.id) {
                  <option [ngValue]="p.id">{{ p.emoji }} {{ p.name }}</option>
                }
              </select>
            </div>
            <div class="flex flex-col gap-1.5">
              <label class="text-[10px] text-slate-500 uppercase tracking-wide">สถานะ</label>
              <select [(ngModel)]="editDraft.status"
                class="bg-[#13141a] border border-white/10 rounded-xl px-2.5 py-2 text-xs
                       text-slate-200 outline-none focus:border-indigo-500/60 transition-colors">
                @for (c of columns; track c.id) {
                  <option [ngValue]="c.id">{{ c.label }}</option>
                }
              </select>
            </div>
            <div class="flex flex-col gap-1.5">
              <label class="text-[10px] text-slate-500 uppercase tracking-wide">มอบหมายให้</label>
              <select [(ngModel)]="editDraft.assigneeId"
                class="bg-[#13141a] border border-white/10 rounded-xl px-2.5 py-2 text-xs
                       text-slate-200 outline-none focus:border-indigo-500/60 transition-colors">
                <option [ngValue]="null">—</option>
                @for (a of agents.agents(); track a.id) {
                  <option [ngValue]="a.id">{{ a.emoji }} {{ a.name }}</option>
                }
              </select>
            </div>
          </div>

          <div class="flex items-center justify-between pt-1">
            <button (click)="deleteTask()"
              class="text-xs text-slate-600 hover:text-red-400 transition-colors">ลบงาน</button>
            <div class="flex gap-2">
              <button (click)="closeEdit()"
                class="text-xs border border-white/10 text-slate-400 hover:text-slate-200
                       px-4 py-1.5 rounded-lg transition-colors">ยกเลิก</button>
              <button (click)="saveEdit()"
                class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white
                       px-4 py-1.5 rounded-lg transition-colors">บันทึก</button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class BoardComponent implements OnDestroy {
  @ViewChildren('colEl') colEls!: QueryList<ElementRef<HTMLDivElement>>;

  // ── Drag state ──────────────────────────────────────────────────────────────
  readonly draggedId          = signal<string | null>(null);
  readonly draggingTask       = signal<Task | null>(null);
  readonly dragTargetStatus   = signal<TaskStatus | null>(null);
  readonly dragTargetProjectId = signal<string | null>(null);
  readonly ghostPos           = signal<{ x: number; y: number } | null>(null);
  readonly ghostWidth         = signal<number>(220);
  readonly placeholderHeight  = signal<number>(60);

  // ── Quick add ───────────────────────────────────────────────────────────────
  readonly addingTo = signal<{ projectId: string; status: TaskStatus } | null>(null);
  addInputValue = '';

  // ── Modals ──────────────────────────────────────────────────────────────────
  editDraft: Task | null = null;
  projectDraft: (Partial<Project> & { id?: string }) | null = null;
  readonly pendingDeleteProject = signal<Project | null>(null);

  private emojiIdx = 0;

  readonly columns: { id: TaskStatus; label: string; color: string }[] = [
    { id: 'todo',  label: 'ต้องทำ',    color: '#94a3b8' },
    { id: 'doing', label: 'กำลังทำ',   color: '#818cf8' },
    { id: 'done',  label: 'เสร็จแล้ว', color: '#34d399' },
  ];

  private activeTask: Task | null = null;
  private dragStartPos: { x: number; y: number } | null = null;
  private dragOffset = { x: 16, y: 16 };
  private hasDragged = false;
  private moveListener: ((e: MouseEvent) => void) | null = null;
  private upListener:   (() => void)                    | null = null;

  constructor(
    public tasks: TaskService,
    public agents: AgentService,
    public projects: ProjectService,
    private readonly zone: NgZone,
  ) {}

  ngOnDestroy(): void {
    this.cleanup();
    document.body.style.cursor = '';
  }

  agentById(id: string | null): Agent | undefined {
    return id ? this.agents.get(id) : undefined;
  }

  // ── Column mapping: projects × columns in DOM order ────────────────────────
  private get colMapping(): { projectId: string; status: TaskStatus }[] {
    return this.projects.projects().flatMap((p) =>
      this.columns.map((c) => ({ projectId: p.id, status: c.id })),
    );
  }

  // ── Quick add ───────────────────────────────────────────────────────────────

  startAdd(projectId: string, status: TaskStatus): void {
    this.addInputValue = '';
    this.addingTo.set({ projectId, status });
    setTimeout(() => document.querySelector<HTMLInputElement>('[data-add-input]')?.focus(), 0);
  }

  commitAdd(): void {
    const ctx = this.addingTo();
    if (ctx && this.addInputValue.trim()) {
      this.tasks.add(this.addInputValue.trim(), ctx.status, ctx.projectId);
    }
    this.addInputValue = '';
    this.addingTo.set(null);
  }

  cancelAdd(): void {
    this.addInputValue = '';
    this.addingTo.set(null);
  }

  // ── Project modal ───────────────────────────────────────────────────────────

  openNewProject(): void {
    this.projectDraft = {
      name: '',
      emoji: EMOJIS[0],
      color: this.projects.presetColors[0],
      assigneeId: null,
    };
    this.emojiIdx = 0;
  }

  openEditProject(p: Project): void {
    this.projectDraft = { ...p };
    this.emojiIdx = EMOJIS.indexOf(p.emoji);
  }

  cycleEmoji(): void {
    this.emojiIdx = (this.emojiIdx + 1) % EMOJIS.length;
    if (this.projectDraft) this.projectDraft.emoji = EMOJIS[this.emojiIdx];
  }

  saveProjectDraft(): void {
    if (!this.projectDraft) return;
    const d = this.projectDraft;
    if (d.id) {
      this.projects.update(d.id, {
        name: (d.name ?? '').trim() || 'โปรเจกต์',
        emoji: d.emoji ?? '📁',
        color: d.color ?? this.projects.presetColors[0],
        assigneeId: d.assigneeId ?? null,
      });
    } else {
      this.projects.add(d.name ?? '', d.assigneeId ?? null, d.emoji ?? '📁', d.color ?? this.projects.presetColors[0]);
    }
    this.projectDraft = null;
  }

  closeProjectModal(): void { this.projectDraft = null; }

  confirmDeleteProject(p: Project): void { this.pendingDeleteProject.set(p); }

  executeDeleteProject(): void {
    const p = this.pendingDeleteProject();
    if (!p) return;
    this.tasks.removeByProject(p.id);
    this.projects.remove(p.id);
    this.pendingDeleteProject.set(null);
  }

  // ── Task edit modal ─────────────────────────────────────────────────────────

  openEdit(task: Task): void { this.editDraft = { ...task }; }
  closeEdit(): void          { this.editDraft = null; }

  saveEdit(): void {
    if (!this.editDraft) return;
    const d = this.editDraft;
    this.tasks.update(d.id, {
      title:      d.title.trim() || 'งานใหม่',
      description: d.description,
      status:     d.status,
      projectId:  d.projectId,
      assigneeId: d.assigneeId,
    });
    this.editDraft = null;
  }

  deleteTask(): void {
    if (!this.editDraft) return;
    this.tasks.remove(this.editDraft.id);
    this.editDraft = null;
  }

  // ── Drag ──────────────────────────────────────────────────────────────────

  startDrag(event: MouseEvent, task: Task): void {
    if (event.button !== 0) return;
    event.preventDefault();

    const cardEl = event.currentTarget as HTMLElement;
    const rect = cardEl.getBoundingClientRect();
    this.ghostWidth.set(rect.width);
    this.placeholderHeight.set(rect.height);
    this.dragOffset = { x: event.clientX - rect.left, y: event.clientY - rect.top };

    this.activeTask = task;
    this.dragStartPos = { x: event.clientX, y: event.clientY };
    this.hasDragged = false;
    this.dragTargetStatus.set(task.status);
    this.dragTargetProjectId.set(task.projectId);

    this.moveListener = (e: MouseEvent) => this.zone.run(() => this.onMove(e));
    this.upListener   = ()              => this.zone.run(() => this.onUp());
    document.addEventListener('mousemove', this.moveListener);
    document.addEventListener('mouseup',   this.upListener);
  }

  private onMove(e: MouseEvent): void {
    if (!this.activeTask || !this.dragStartPos) return;

    if (!this.hasDragged) {
      const dx = e.clientX - this.dragStartPos.x;
      const dy = e.clientY - this.dragStartPos.y;
      if (dx * dx + dy * dy < 25) return;
      this.hasDragged = true;
      this.draggedId.set(this.activeTask.id);
      this.draggingTask.set(this.activeTask);
      document.body.style.cursor = 'grabbing';
    }

    this.ghostPos.set({ x: e.clientX - this.dragOffset.x, y: e.clientY - this.dragOffset.y });

    const mapping = this.colMapping;
    for (let i = 0; i < this.colEls.length; i++) {
      const rect = this.colEls.get(i)!.nativeElement.getBoundingClientRect();
      if (
        e.clientX >= rect.left && e.clientX <= rect.right &&
        e.clientY >= rect.top  && e.clientY <= rect.bottom
      ) {
        this.dragTargetStatus.set(mapping[i].status);
        this.dragTargetProjectId.set(mapping[i].projectId);
        return;
      }
    }
  }

  private onUp(): void {
    const task      = this.activeTask;
    const status    = this.dragTargetStatus();
    const projectId = this.dragTargetProjectId();

    if (this.hasDragged && task && status && projectId) {
      this.tasks.move(task.id, status, projectId);
    } else if (!this.hasDragged && task) {
      this.openEdit(task);
    }

    this.draggedId.set(null);
    this.draggingTask.set(null);
    this.ghostPos.set(null);
    this.dragTargetStatus.set(null);
    this.dragTargetProjectId.set(null);
    this.activeTask   = null;
    this.dragStartPos = null;
    this.hasDragged   = false;
    document.body.style.cursor = '';
    this.cleanup();
  }

  private cleanup(): void {
    if (this.moveListener) { document.removeEventListener('mousemove', this.moveListener); this.moveListener = null; }
    if (this.upListener)   { document.removeEventListener('mouseup',   this.upListener);   this.upListener   = null; }
  }
}
