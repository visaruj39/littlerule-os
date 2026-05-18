import { Component, signal, computed, OnInit, OnDestroy, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { sendNotification } from '@tauri-apps/plugin-notification';
import { SoundService } from '../../services/sound.service';
import { AppNotificationService } from '../../services/app-notification.service';
import { DiagnosticAgentService } from '../../services/diagnostic-agent.service';
import { FilesystemService, AttachedFile, DirEntry } from '../../services/filesystem.service';
import { Router } from '@angular/router';
import { open } from '@tauri-apps/plugin-dialog';

interface SystemInfo {
  os_family: string;
  os_name: string;
  arch: string;
}

interface DiskInfo {
  name: string;
  mount: string;
  total_gb: number;
  used_gb: number;
  free_gb: number;
  used_pct: number;
}

interface GpuInfo {
  name: string;
  usage_pct: number;
  temp_c: number;
  memory_total_gb: number;
  memory_used_gb: number;
  memory_used_pct: number;
}

interface SystemHealth {
  cpu_usage: number;
  cpu_brand: string;
  cpu_cores: number;
  cpu_temp_c?: number | null;
  memory_total_gb: number;
  memory_used_gb: number;
  memory_used_pct: number;
  disks: DiskInfo[];
  gpu?: GpuInfo | null;
}

@Component({
  selector: 'lr-system',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="flex flex-col gap-5 h-full overflow-auto p-5">

      <!-- Header -->
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-base font-semibold text-slate-100">System Monitor</h2>
          <p class="text-xs text-slate-500">อัปเดตทุก 10 วินาที</p>
        </div>
        <div class="flex items-center gap-3">
          <!-- AI Diagnose button -->
          <button (click)="openDiagnosePanel()"
            [disabled]="agent.running()"
            class="flex items-center gap-1.5 text-xs bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40
                   hover:border-indigo-500/70 text-indigo-300 hover:text-indigo-200 rounded-lg px-3 py-1.5 transition-all
                   disabled:opacity-40 disabled:cursor-not-allowed">
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
            </svg>
            {{ agent.running() ? 'กำลังวิเคราะห์...' : 'วิเคราะห์ตอนนี้' }}
          </button>
          <!-- File Manager button -->
          <button (click)="openFileManager()"
            class="flex items-center gap-1.5 text-xs bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30
                   hover:border-emerald-500/60 text-emerald-400 hover:text-emerald-300 rounded-lg px-3 py-1.5 transition-all">
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
            </svg>
            จัดการไฟล์
          </button>
          <!-- Test notification button -->
          <button (click)="testNotification()"
            [disabled]="testingNotif()"
            class="flex items-center gap-1.5 text-xs border border-[#2a2d36] hover:border-indigo-500
                   text-slate-400 hover:text-indigo-300 rounded-lg px-3 py-1.5 transition-colors
                   disabled:opacity-40 disabled:cursor-not-allowed">
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0
                   00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0
                   .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
            </svg>
            {{ testingNotif() ? 'กำลังส่ง...' : 'ทดสอบ Notification' }}
          </button>
          <div class="flex items-center gap-1.5">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
            <span class="text-xs text-slate-500">Live</span>
          </div>
        </div>
      </div>

      <!-- Secretary Alert Banner -->
      @if (alerts().length > 0) {
        <div class="flex flex-col gap-2">
          @for (alert of alerts(); track alert.id) {
            <div class="flex items-start gap-3 bg-amber-500/10 border border-amber-500/30
                        rounded-xl px-4 py-3 animate-slide-in">
              <span class="text-lg shrink-0">{{ alert.icon }}</span>
              <div class="flex-1 min-w-0">
                <p class="text-sm text-amber-300">{{ alert.message }}</p>
              </div>
            </div>
          }
        </div>
      }

      @if (loading() && !health()) {
        <div class="flex items-center gap-3 text-slate-500 text-sm">
          <svg class="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
          </svg>
          กำลังโหลด...
        </div>
      }

      @if (health()) {
        <!-- CPU -->
        <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center shrink-0">
                <svg class="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                  <rect x="4" y="4" width="16" height="16" rx="2" stroke-linecap="round"/>
                  <path d="M9 9h6v6H9z" stroke-linecap="round"/>
                  <path stroke-linecap="round" d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2"/>
                </svg>
              </div>
              <div>
                <p class="text-xs text-slate-500">CPU</p>
                <p class="text-xs text-slate-400">{{ health()!.cpu_brand }} · {{ health()!.cpu_cores }} cores</p>
              </div>
            </div>
            <div class="flex items-center gap-4">
              @if (health()!.cpu_temp_c) {
                <div class="flex flex-col items-end">
                  <span class="text-[10px] text-slate-600 uppercase tracking-wider">Temp</span>
                  <span class="text-sm font-semibold" [class]="cpuTempColor()">
                    {{ health()!.cpu_temp_c | number:'1.0-0' }}&deg;C
                  </span>
                </div>
              }
              <span class="text-2xl font-bold" [class]="cpuColor()">
                {{ health()!.cpu_usage | number:'1.0-0' }}%
              </span>
            </div>
          </div>
          <div class="h-2 bg-[#0d0d0f] rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-700"
                 [class]="cpuBarColor()"
                 [style.width.%]="health()!.cpu_usage">
            </div>
          </div>
        </div>

        <!-- Memory -->
        <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-lg bg-violet-500/10 flex items-center justify-center shrink-0">
                <svg class="w-4 h-4 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                  <path stroke-linecap="round" d="M3 7h18M3 12h18M3 17h18"/>
                  <rect x="2" y="5" width="20" height="14" rx="2"/>
                </svg>
              </div>
              <div>
                <p class="text-xs text-slate-500">Memory</p>
                <p class="text-xs text-slate-400">
                  {{ health()!.memory_used_gb | number:'1.1-1' }} /
                  {{ health()!.memory_total_gb | number:'1.1-1' }} GB
                </p>
              </div>
            </div>
            <span class="text-2xl font-bold" [class]="memColor()">
              {{ health()!.memory_used_pct | number:'1.0-0' }}%
            </span>
          </div>
          <div class="h-2 bg-[#0d0d0f] rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-700"
                 [class]="memBarColor()"
                 [style.width.%]="health()!.memory_used_pct">
            </div>
          </div>
        </div>

        <!-- GPU (NVIDIA only — hidden when not available) -->
        @if (health()!.gpu) {
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center shrink-0">
                  <svg class="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                    <rect x="2" y="6" width="20" height="12" rx="2"/>
                    <path stroke-linecap="round" d="M6 10h4M6 14h2M14 10h4M16 14h2"/>
                  </svg>
                </div>
                <div>
                  <p class="text-xs text-slate-500">GPU</p>
                  <p class="text-xs text-slate-400">{{ health()!.gpu!.name }}</p>
                </div>
              </div>
              <div class="flex items-center gap-4">
                <!-- Temperature -->
                <div class="flex flex-col items-end">
                  <span class="text-[10px] text-slate-600 uppercase tracking-wider">Temp</span>
                  <span class="text-sm font-semibold" [class]="gpuTempColor()">
                    {{ health()!.gpu!.temp_c }}°C
                  </span>
                </div>
                <!-- Usage -->
                <span class="text-2xl font-bold" [class]="gpuColor()">
                  {{ health()!.gpu!.usage_pct | number:'1.0-0' }}%
                </span>
              </div>
            </div>
            <!-- GPU usage bar -->
            <div class="h-2 bg-[#0d0d0f] rounded-full overflow-hidden">
              <div class="h-full rounded-full transition-all duration-700"
                   [class]="gpuBarColor()"
                   [style.width.%]="health()!.gpu!.usage_pct">
              </div>
            </div>
            <!-- VRAM -->
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-xs">
                <span class="text-slate-500">VRAM</span>
                <span class="text-slate-400">
                  {{ health()!.gpu!.memory_used_gb | number:'1.1-1' }} /
                  {{ health()!.gpu!.memory_total_gb | number:'1.1-1' }} GB
                  ({{ health()!.gpu!.memory_used_pct | number:'1.0-0' }}%)
                </span>
              </div>
              <div class="h-1.5 bg-[#0d0d0f] rounded-full overflow-hidden">
                <div class="h-full rounded-full transition-all duration-700"
                     [class]="gpuVramBarColor()"
                     [style.width.%]="health()!.gpu!.memory_used_pct">
                </div>
              </div>
            </div>
          </div>
        }

        <!-- Disks -->
        @if (health()!.disks.length > 0) {
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 flex flex-col gap-3">
            <div class="flex items-center gap-2 mb-1">
              <div class="w-8 h-8 rounded-lg bg-cyan-500/10 flex items-center justify-center shrink-0">
                <svg class="w-4 h-4 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                  <ellipse cx="12" cy="8" rx="8" ry="3"/>
                  <path stroke-linecap="round" d="M4 8v8c0 1.657 3.582 3 8 3s8-1.343 8-3V8"/>
                </svg>
              </div>
              <p class="text-xs text-slate-500">Storage</p>
            </div>
            @for (disk of health()!.disks; track disk.mount) {
              <div class="flex flex-col gap-1.5">
                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-400 font-mono">{{ disk.mount }}</span>
                  <span class="text-slate-500">
                    {{ disk.free_gb | number:'1.0-0' }} GB free / {{ disk.total_gb | number:'1.0-0' }} GB
                  </span>
                </div>
                <div class="h-1.5 bg-[#0d0d0f] rounded-full overflow-hidden">
                  <div class="h-full rounded-full transition-all duration-700"
                       [class]="diskBarColor(disk.used_pct)"
                       [style.width.%]="disk.used_pct">
                  </div>
                </div>
              </div>
            }
          </div>
        }

        <!-- OS info (collapsed) -->
        @if (osInfo()) {
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-4 grid grid-cols-3 gap-4">
            <div class="flex flex-col gap-0.5">
              <p class="text-[10px] text-slate-600 uppercase tracking-wider">OS</p>
              <p class="text-xs text-slate-300 capitalize">{{ osInfo()!.os_name }}</p>
            </div>
            <div class="flex flex-col gap-0.5">
              <p class="text-[10px] text-slate-600 uppercase tracking-wider">Family</p>
              <p class="text-xs text-slate-300 capitalize">{{ osInfo()!.os_family }}</p>
            </div>
            <div class="flex flex-col gap-0.5">
              <p class="text-[10px] text-slate-600 uppercase tracking-wider">Arch</p>
              <p class="text-xs text-slate-300">{{ osInfo()!.arch }}</p>
            </div>
          </div>
        }
      }

      @if (error()) {
        <div class="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-red-400 text-sm">
          {{ error() }}
        </div>
      }
    </div>

    <!-- ── AI Diagnose Panel (slide-over) ──────────────────────────────── -->
    @if (showDiagnosePanel()) {
      <div class="fixed inset-0 z-40 flex">
        <!-- Backdrop -->
        <div class="absolute inset-0 bg-black/60 backdrop-blur-sm" (click)="closeDiagnosePanel()"></div>

        <!-- Panel -->
        <div class="relative ml-auto w-full max-w-xl h-full bg-[#16181d] border-l border-[#2a2d36]
                    flex flex-col shadow-2xl animate-slide-in">

          <!-- Panel header -->
          <div class="flex items-center justify-between px-5 py-4 border-b border-[#2a2d36] shrink-0">
            <div class="flex items-center gap-2">
              <svg class="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
              </svg>
              <span class="text-sm font-semibold text-slate-100">AI วิเคราะห์ระบบ</span>
            </div>
            <button (click)="closeDiagnosePanel()" class="text-slate-500 hover:text-slate-300 transition-colors">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>

          <!-- Question input -->
          @if (!agent.running() && agent.steps().length === 0) {
            <div class="px-5 py-4 border-b border-[#2a2d36] shrink-0 flex flex-col gap-3">
              <p class="text-xs text-slate-500">เลือกหัวข้อที่ต้องการวิเคราะห์</p>

              <!-- Quick action chips -->
              <div class="grid grid-cols-2 gap-2">
                @for (q of quickQuestions; track q.label) {
                  <button (click)="startDiagnoseWith(q.prompt)"
                    class="flex items-center gap-2 bg-[#1e2028] hover:bg-indigo-600/15 border border-[#2a2d36]
                           hover:border-indigo-500/40 text-left rounded-xl px-3 py-2.5 transition-all group">
                    <span class="text-base shrink-0">{{ q.icon }}</span>
                    <span class="text-xs text-slate-400 group-hover:text-indigo-300 leading-snug transition-colors">{{ q.label }}</span>
                  </button>
                }
              </div>

              <div class="flex items-center gap-2 text-[10px] text-slate-600">
                <div class="flex-1 h-px bg-[#2a2d36]"></div>
                <span>หรือพิมพ์เอง</span>
                <div class="flex-1 h-px bg-[#2a2d36]"></div>
              </div>

              <div class="flex gap-2">
                <input
                  [(ngModel)]="diagnoseQuestion"
                  (keydown.enter)="startDiagnose()"
                  placeholder="เช่น ทำไมคอมช้าจัง?"
                  class="flex-1 bg-[#1e2028] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm
                         text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500/50
                         transition-colors" />
                <button (click)="startDiagnose()"
                  [disabled]="!diagnoseQuestion.trim()"
                  class="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed
                         text-white text-sm rounded-lg px-4 py-2 transition-colors font-medium shrink-0">
                  ส่ง
                </button>
              </div>
            </div>
          }

          <!-- Progress steps -->
          <div class="flex-1 overflow-y-auto px-5 py-4 space-y-2" #stepsContainer>

            @if (agent.running() || agent.steps().length > 0) {
              @for (step of agent.steps(); track $index) {
                <div [class]="stepClass(step.type)">
                  <span class="text-base shrink-0">{{ stepIcon(step.type) }}</span>
                  <p class="text-sm leading-relaxed" [class]="stepTextClass(step.type)">
                    {{ step.type === 'answer' ? '' : step.text }}
                  </p>
                  @if (step.type === 'answer') {
                    <div class="text-sm leading-relaxed text-slate-200 whitespace-pre-wrap w-full">{{ step.text }}</div>
                  }
                </div>
              }

              @if (agent.running()) {
                <div class="flex items-center gap-3 text-slate-500 text-xs pt-1">
                  <svg class="animate-spin w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  AI กำลังทำงาน...
                </div>
              }
            }
          </div>

          <!-- Redo / Close button row -->
          @if (!agent.running() && agent.steps().length > 0) {
            <div class="px-5 py-3 border-t border-[#2a2d36] flex gap-2 shrink-0">
              <button (click)="resetDiagnose()"
                class="flex-1 text-xs border border-[#2a2d36] hover:border-indigo-500/50 text-slate-400
                       hover:text-indigo-300 rounded-lg py-2 transition-colors">
                วิเคราะห์ใหม่
              </button>
              <button (click)="closeDiagnosePanel()"
                class="flex-1 text-xs bg-[#1e2028] hover:bg-[#2a2d36] text-slate-300 rounded-lg py-2 transition-colors">
                ปิด
              </button>
            </div>
          }
        </div>
      </div>
    }

    <!-- ── File Manager Panel ────────────────────────────────────────── -->
    @if (showFileManager()) {
      <div class="fixed inset-0 z-40 flex">
        <div class="absolute inset-0 bg-black/60 backdrop-blur-sm" (click)="closeFileManager()"></div>
        <div class="relative ml-auto w-full max-w-2xl h-full bg-[#16181d] border-l border-[#2a2d36]
                    flex flex-col shadow-2xl animate-slide-in">

          <!-- Header -->
          <div class="flex items-center justify-between px-5 py-4 border-b border-[#2a2d36] shrink-0">
            <div class="flex items-center gap-2">
              <svg class="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
              </svg>
              <span class="text-sm font-semibold text-slate-100">File Manager</span>
              @if (fmCurrentPath()) {
                <span class="text-xs text-slate-600 font-mono truncate max-w-xs">{{ fmCurrentPath() }}</span>
              }
            </div>
            <div class="flex items-center gap-2">
              <!-- Pick folder button -->
              <button (click)="fmPickFolder()"
                class="text-xs border border-[#2a2d36] hover:border-emerald-500/40 text-slate-500
                       hover:text-emerald-400 rounded-lg px-3 py-1.5 transition-colors flex items-center gap-1.5">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M5 19a2 2 0 01-2-2V7a2 2 0 012-2h4l2 2h4a2 2 0 012 2v1M5 19h14a2 2 0 002-2v-5a2 2 0 00-2-2H9a2 2 0 00-2 2v5a2 2 0 01-2 2z"/>
                </svg>
                เลือกโฟลเดอร์
              </button>
              <button (click)="closeFileManager()" class="text-slate-500 hover:text-slate-300 transition-colors">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- Body: file list + preview -->
          <div class="flex flex-1 overflow-hidden">

            <!-- File list -->
            <div class="w-56 shrink-0 border-r border-[#2a2d36] flex flex-col overflow-hidden">
              <!-- Breadcrumb / back -->
              @if (fmHistory().length > 0) {
                <button (click)="fmGoBack()"
                  class="flex items-center gap-1.5 px-3 py-2 text-xs text-slate-500 hover:text-slate-300
                         hover:bg-white/5 transition-colors border-b border-[#2a2d36]">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/>
                  </svg>
                  ย้อนกลับ
                </button>
              }

              <!-- New file / dir buttons -->
              <div class="flex gap-1 px-2 py-1.5 border-b border-[#2a2d36]">
                <button (click)="fmNewFile()" title="สร้างไฟล์ใหม่"
                  class="flex-1 text-[10px] text-slate-500 hover:text-emerald-400 border border-[#2a2d36]
                         hover:border-emerald-500/40 rounded px-2 py-1 transition-colors">+ ไฟล์</button>
                <button (click)="fmNewFolder()" title="สร้างโฟลเดอร์ใหม่"
                  class="flex-1 text-[10px] text-slate-500 hover:text-emerald-400 border border-[#2a2d36]
                         hover:border-emerald-500/40 rounded px-2 py-1 transition-colors">+ โฟลเดอร์</button>
              </div>

              <div class="flex-1 overflow-y-auto">
                @if (fmLoading()) {
                  <div class="flex items-center justify-center py-8 text-slate-600 text-xs">กำลังโหลด...</div>
                }
                @if (!fmLoading() && fmEntries().length === 0 && fmCurrentPath()) {
                  <div class="text-center py-8 text-slate-600 text-xs">โฟลเดอร์ว่าง</div>
                }
                @if (!fmCurrentPath() && !fmLoading()) {
                  <div class="flex flex-col items-center justify-center h-full gap-2 px-4 text-center">
                    <svg class="w-8 h-8 text-slate-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                    </svg>
                    <p class="text-xs text-slate-600">กด "เลือกโฟลเดอร์"<br>เพื่อเริ่มต้น</p>
                  </div>
                }
                @for (entry of fmEntries(); track entry.path) {
                  <div
                    (click)="fmSelect(entry)"
                    [class]="fmSelectedPath() === entry.path
                      ? 'group flex items-center gap-2 px-3 py-1.5 cursor-pointer bg-emerald-500/10 border-l-2 border-emerald-500'
                      : 'group flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-white/5 transition-colors border-l-2 border-transparent'">
                    @if (entry.isDirectory) {
                      <svg class="w-3.5 h-3.5 text-amber-400 shrink-0" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                      </svg>
                    } @else {
                      <svg class="w-3.5 h-3.5 text-slate-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round"
                          d="M9 12h6m-6 4h6M9 8h3m3 0h.01M5 5h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2z"/>
                      </svg>
                    }
                    <span class="text-xs text-slate-300 truncate flex-1">{{ entry.name }}</span>
                    <!-- Delete button -->
                    @if (!entry.isDirectory) {
                      <button (click)="fmDelete(entry, $event)"
                        class="opacity-0 group-hover:opacity-100 text-slate-600 hover:text-red-400 transition-all shrink-0">
                        <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                        </svg>
                      </button>
                    }
                  </div>
                }
              </div>
            </div>

            <!-- Preview / Editor pane -->
            <div class="flex-1 flex flex-col overflow-hidden">
              @if (fmPreviewFile()) {
                <!-- Toolbar -->
                <div class="flex items-center justify-between px-4 py-2 border-b border-[#2a2d36] shrink-0">
                  <span class="text-xs text-slate-400 font-mono">{{ fmPreviewFile()!.name }}</span>
                  <div class="flex items-center gap-2">
                    @if (fmEditing()) {
                      <button (click)="fmSave()"
                        class="text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-3 py-1 transition-colors">
                        บันทึก
                      </button>
                      <button (click)="fmEditing.set(false)"
                        class="text-xs text-slate-500 hover:text-slate-300 border border-[#2a2d36] rounded-lg px-3 py-1 transition-colors">
                        ยกเลิก
                      </button>
                    } @else {
                      <button (click)="fmEditing.set(true)"
                        class="text-xs text-slate-500 hover:text-slate-300 border border-[#2a2d36] hover:border-slate-500 rounded-lg px-3 py-1 transition-colors flex items-center gap-1">
                        <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                        </svg>
                        แก้ไข
                      </button>
                      <button (click)="fmSendToChat()"
                        class="text-xs bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40
                               hover:border-indigo-500/70 text-indigo-300 hover:text-indigo-200
                               rounded-lg px-3 py-1 transition-all flex items-center gap-1">
                        <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>
                        </svg>
                        ส่งให้ AI
                      </button>
                    }
                  </div>
                </div>
                <!-- Content -->
                @if (fmEditing()) {
                  <textarea
                    [value]="fmEditContent()"
                    (input)="fmEditContent.set($any($event.target).value)"
                    class="flex-1 w-full bg-[#0d0d0f] text-slate-300 text-xs font-mono p-4
                           outline-none resize-none leading-relaxed">
                  </textarea>
                } @else {
                  <pre class="flex-1 overflow-auto p-4 text-xs font-mono text-slate-400 leading-relaxed whitespace-pre-wrap break-words">{{ fmPreviewFile()!.content }}</pre>
                }
              } @else {
                <div class="flex flex-col items-center justify-center h-full gap-2 text-slate-700">
                  <svg class="w-10 h-10 opacity-30" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.2">
                    <path stroke-linecap="round" stroke-linejoin="round"
                      d="M9 12h6m-6 4h6M9 8h3M5 5h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2z"/>
                  </svg>
                  <p class="text-xs">เลือกไฟล์เพื่อดูเนื้อหา</p>
                </div>
              }
            </div>
          </div>
        </div>
      </div>
    }

    <!-- ── Confirmation Dialog ────────────────────────────────────────── -->
    @if (agent.pendingAction()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center">
        <div class="absolute inset-0 bg-black/70 backdrop-blur-sm"></div>
        <div class="relative bg-[#1e2028] border border-[#3a3d46] rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl">
          <div class="flex items-start gap-3 mb-4">
            <div class="w-10 h-10 rounded-full bg-amber-500/15 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
              </svg>
            </div>
            <div>
              <p class="text-sm font-semibold text-slate-100 mb-1">ยืนยันการดำเนินการ</p>
              <p class="text-sm text-slate-400">{{ agent.pendingAction()!.label }}</p>
            </div>
          </div>
          <div class="flex gap-2">
            <button (click)="agent.confirmAction(false)"
              class="flex-1 text-sm border border-[#3a3d46] hover:border-slate-500 text-slate-400
                     hover:text-slate-300 rounded-lg py-2.5 transition-colors">
              ยกเลิก
            </button>
            <button (click)="agent.confirmAction(true)"
              class="flex-1 text-sm bg-amber-500 hover:bg-amber-400 text-black font-semibold
                     rounded-lg py-2.5 transition-colors">
              ยืนยัน
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class SystemComponent implements OnInit, OnDestroy {
  readonly health = signal<SystemHealth | null>(null);
  readonly osInfo = signal<SystemInfo | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly alerts = signal<{ id: string; icon: string; message: string }[]>([]);
  readonly testingNotif = signal(false);

  // ── AI Diagnose panel ──────────────────────────────────────────────────────
  readonly showDiagnosePanel = signal(false);
  diagnoseQuestion = '';

  readonly quickQuestions = [
    { icon: '🔍', label: 'ภาพรวมสุขภาพเครื่อง', prompt: 'วิเคราะห์สุขภาพโดยรวมของเครื่อง CPU RAM GPU และ Storage' },
    { icon: '🐌', label: 'ทำไมเครื่องช้า?', prompt: 'ทำไมเครื่องช้า หาสาเหตุและแนะนำวิธีแก้ไข' },
    { icon: '🔥', label: 'ความร้อนสูงผิดปกติ', prompt: 'วิเคราะห์ปัญหาความร้อน CPU และ GPU สูงเกินไปไหม' },
    { icon: '💾', label: 'RAM ใช้เยอะเกินไป', prompt: 'ทำไม RAM ถูกใช้งานเยอะ มีโปรแกรมอะไรกินหน่วยความจำ' },
    { icon: '🖥️', label: 'GPU ทำงานหนักไหม', prompt: 'วิเคราะห์การใช้งาน GPU และ VRAM ปกติไหม' },
    { icon: '💿', label: 'พื้นที่ดิสก์เหลือน้อย', prompt: 'ตรวจสอบพื้นที่ดิสก์ ไดรฟ์ไหนใกล้เต็ม แนะนำวิธีจัดการ' },
    { icon: '⚡', label: 'ประสิทธิภาพ Gaming', prompt: 'เครื่องพร้อมสำหรับเล่นเกมไหม CPU GPU RAM เพียงพอไหม' },
    { icon: '🛡️', label: 'ตรวจสอบความผิดปกติ', prompt: 'มีอะไรผิดปกติในระบบไหม process หรือการใช้งานที่น่าสงสัย' },
  ];

  readonly agent = inject(DiagnosticAgentService);

  private readonly sound = inject(SoundService);
  private readonly appNotif = inject(AppNotificationService);
  private readonly router = inject(Router);
  private readonly fsService = inject(FilesystemService);

  // ── File Manager state ─────────────────────────────────────────────────────
  readonly showFileManager = signal(false);
  readonly fmCurrentPath = signal('');
  readonly fmHistory = signal<string[]>([]);
  readonly fmEntries = signal<DirEntry[]>([]);
  readonly fmLoading = signal(false);
  readonly fmSelectedPath = signal('');
  readonly fmPreviewFile = signal<AttachedFile | null>(null);
  readonly fmEditing = signal(false);
  readonly fmEditContent = signal('');
  private readonly pollInterval: ReturnType<typeof setInterval> | null = null;
  private unlisten: UnlistenFn | null = null;

  // ── Computed colors ────────────────────────────────────────────────────────

  readonly cpuTempColor = computed(() => {
    const t = this.health()?.cpu_temp_c ?? 0;
    if (t >= 90) return 'text-red-400';
    if (t >= 75) return 'text-amber-400';
    return 'text-emerald-400';
  });

  readonly gpuColor = computed(() => {
    const v = this.health()?.gpu?.usage_pct ?? 0;
    if (v >= 95) return 'text-red-400';
    if (v >= 75) return 'text-amber-400';
    return 'text-emerald-400';
  });

  readonly gpuBarColor = computed(() => {
    const v = this.health()?.gpu?.usage_pct ?? 0;
    if (v >= 95) return 'bg-red-500';
    if (v >= 75) return 'bg-amber-500';
    return 'bg-emerald-500';
  });

  readonly gpuTempColor = computed(() => {
    const t = this.health()?.gpu?.temp_c ?? 0;
    if (t >= 85) return 'text-red-400';
    if (t >= 70) return 'text-amber-400';
    return 'text-emerald-400';
  });

  readonly gpuVramBarColor = computed(() => {
    const v = this.health()?.gpu?.memory_used_pct ?? 0;
    if (v >= 90) return 'bg-red-500';
    if (v >= 75) return 'bg-amber-500';
    return 'bg-emerald-500';
  });

  readonly cpuColor = computed(() => {
    const v = this.health()?.cpu_usage ?? 0;
    if (v >= 90) return 'text-red-400';
    if (v >= 70) return 'text-amber-400';
    return 'text-emerald-400';
  });

  readonly cpuBarColor = computed(() => {
    const v = this.health()?.cpu_usage ?? 0;
    if (v >= 90) return 'bg-red-500';
    if (v >= 70) return 'bg-amber-500';
    return 'bg-indigo-500';
  });

  readonly memColor = computed(() => {
    const v = this.health()?.memory_used_pct ?? 0;
    if (v >= 85) return 'text-red-400';
    if (v >= 70) return 'text-amber-400';
    return 'text-violet-400';
  });

  readonly memBarColor = computed(() => {
    const v = this.health()?.memory_used_pct ?? 0;
    if (v >= 85) return 'bg-red-500';
    if (v >= 70) return 'bg-amber-500';
    return 'bg-violet-500';
  });

  diskBarColor(pct: number): string {
    if (pct >= 90) return 'bg-red-500';
    if (pct >= 75) return 'bg-amber-500';
    return 'bg-cyan-500';
  }

  // ── Init ───────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    void this.initAsync();
  }

  private async initAsync(): Promise<void> {
    // Load immediately so page doesn't wait for first background tick (10s)
    void this.loadHealth();
    void this.loadOsInfo();
    // Subscribe to the shared background monitor event → stays in sync with title bar
    this.unlisten = await listen<{ health: SystemHealth; has_alert: boolean }>(
      'system://health',
      (event) => {
        this.health.set(event.payload.health);
        this.evaluateAlerts(event.payload.health);
        this.loading.set(false);
      },
    );
  }

  ngOnDestroy(): void {
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.unlisten?.();
  }

  // ── Data fetching ──────────────────────────────────────────────────────────

  private async loadOsInfo(): Promise<void> {
    try {
      const result = await invoke<SystemInfo>('get_system_info');
      this.osInfo.set(result);
    } catch { /* ignore */ }
  }

  private async loadHealth(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const h = await invoke<SystemHealth>('get_system_health');
      this.health.set(h);
      this.evaluateAlerts(h);
    } catch (e) {
      this.error.set('ไม่สามารถดึงข้อมูลระบบได้: ' + String(e));
    } finally {
      this.loading.set(false);
    }
  }

  async testNotification(): Promise<void> {
    this.testingNotif.set(true);
    try {
      // Play sound always (regardless of focus)
      this.sound.play();
      // Send OS notification + flash taskbar (uses JS plugin → shows app name)
      sendNotification({
        title: '🔔 LittleRule OS — ทดสอบ Notification',
        body: 'ระบบ Notification ทำงานปกติครับ นายสามารถรับแจ้งเตือนได้แล้ว',
      });
    } finally {
      this.testingNotif.set(false);
    }
  }

  // ── AI Diagnose panel methods ──────────────────────────────────────────────

  // ── File Manager methods ───────────────────────────────────────────────────

  openFileManager(): void {
    this.showFileManager.set(true);
  }

  closeFileManager(): void {
    this.showFileManager.set(false);
    this.fmEditing.set(false);
  }

  async fmPickFolder(): Promise<void> {
    const selected = await open({ directory: true, multiple: false });
    if (!selected || typeof selected !== 'string') return;
    this.fmHistory.set([]);
    await this.fmNavigate(selected);
  }

  private async fmNavigate(path: string): Promise<void> {
    this.fmLoading.set(true);
    this.fmSelectedPath.set('');
    this.fmPreviewFile.set(null);
    this.fmEditing.set(false);
    try {
      const entries = await this.fsService.listDir(path);
      this.fmCurrentPath.set(path);
      this.fmEntries.set(entries);
    } catch {
      // permission denied or invalid path — stay where we are
    } finally {
      this.fmLoading.set(false);
    }
  }

  async fmSelect(entry: DirEntry): Promise<void> {
    this.fmSelectedPath.set(entry.path);
    if (entry.isDirectory) {
      this.fmHistory.update((h) => [...h, this.fmCurrentPath()]);
      await this.fmNavigate(entry.path);
      return;
    }
    if (!this.fsService.isTextFile(entry.name)) {
      this.fmPreviewFile.set({ path: entry.path, name: entry.name, content: '(ไฟล์ binary — ไม่สามารถแสดงตัวอย่างได้)' });
      return;
    }
    try {
      const file = await this.fsService.readFileByPath(entry.path);
      this.fmPreviewFile.set(file);
      this.fmEditContent.set(file.content);
    } catch {
      this.fmPreviewFile.set({ path: entry.path, name: entry.name, content: '(อ่านไฟล์ไม่ได้)' });
    }
  }

  async fmGoBack(): Promise<void> {
    const history = this.fmHistory();
    if (history.length === 0) return;
    const prev = history.at(-1)!
    this.fmHistory.update((h) => h.slice(0, -1));
    await this.fmNavigate(prev);
  }

  async fmSave(): Promise<void> {
    const file = this.fmPreviewFile();
    if (!file) return;
    await this.fsService.writeFile(file.path, this.fmEditContent());
    this.fmPreviewFile.set({ ...file, content: this.fmEditContent() });
    this.fmEditing.set(false);
  }

  async fmDelete(entry: DirEntry, event: Event): Promise<void> {
    event.stopPropagation();
    await this.fsService.deleteEntry(entry.path, entry.isDirectory);
    this.fmEntries.update((e) => e.filter((x) => x.path !== entry.path));
    if (this.fmSelectedPath() === entry.path) {
      this.fmSelectedPath.set('');
      this.fmPreviewFile.set(null);
    }
  }

  async fmNewFile(): Promise<void> {
    const name = prompt('ชื่อไฟล์ใหม่:');
    if (!name?.trim()) return;
    const path = `${this.fmCurrentPath()}\\${name.trim()}`;
    await this.fsService.createFile(path);
    await this.fmNavigate(this.fmCurrentPath());
  }

  async fmNewFolder(): Promise<void> {
    const name = prompt('ชื่อโฟลเดอร์ใหม่:');
    if (!name?.trim()) return;
    const path = `${this.fmCurrentPath()}\\${name.trim()}`;
    await this.fsService.createDir(path);
    await this.fmNavigate(this.fmCurrentPath());
  }

  fmSendToChat(): void {
    const file = this.fmPreviewFile();
    if (!file) return;
    this.fsService.addPendingFile(file);
    void this.router.navigate(['/chat']);
  }

  openDiagnosePanel(): void {
    this.showDiagnosePanel.set(true);
  }

  closeDiagnosePanel(): void {
    if (this.agent.running()) return;
    this.showDiagnosePanel.set(false);
  }

  resetDiagnose(): void {
    this.diagnoseQuestion = '';
    this.agent.steps.set([]);
    this.agent.answer.set('');
    this.agent.pendingAction.set(null);
  }

  startDiagnose(): void {
    const question = this.diagnoseQuestion.trim() || 'วิเคราะห์สถานะระบบโดยรวม';
    void this.agent.run(question);
  }

  startDiagnoseWith(prompt: string): void {
    this.diagnoseQuestion = prompt;
    void this.agent.run(prompt);
  }

  startQuickDiagnose(): void {
    this.diagnoseQuestion = '';
    void this.agent.run('ช่วยวิเคราะห์สถานะระบบโดยรวมให้หน่อยครับ — CPU, RAM, GPU, Disk, และ Event Log มีปัญหาอะไรไหม?');
  }

  stepIcon(type: string): string {
    const icons: Record<string, string> = {
      thinking: '🤔',
      tool_call: '🔧',
      tool_result: '✅',
      answer: '🧠',
      error: '❌',
    };
    return icons[type] ?? '•';
  }

  stepClass(type: string): string {
    const base = 'flex items-start gap-2 rounded-lg px-3 py-2 ';
    if (type === 'answer') return base + 'bg-indigo-500/10 border border-indigo-500/20 flex-col';
    if (type === 'error') return base + 'bg-red-500/10 border border-red-500/20';
    if (type === 'tool_call') return base + 'bg-amber-500/5 border border-amber-500/10';
    if (type === 'tool_result') return base + 'bg-emerald-500/5 border border-emerald-500/10';
    return base + 'bg-[#1e2028]';
  }

  stepTextClass(type: string): string {
    if (type === 'error') return 'text-red-400';
    if (type === 'tool_call') return 'text-amber-300';
    if (type === 'tool_result') return 'text-emerald-400';
    if (type === 'answer') return 'hidden';
    return 'text-slate-400';
  }

  private evaluateAlerts(h: SystemHealth): void {
    const newAlerts: { id: string; icon: string; message: string }[] = [];

    if (h.cpu_usage >= 90) {
      newAlerts.push({
        id: 'cpu',
        icon: '🔥',
        message: `CPU ทำงานหนักมาก (${h.cpu_usage.toFixed(0)}%) — มีโปรแกรมค้างอยู่ไหมครับ?`,
      });
    }

    if (h.cpu_temp_c && h.cpu_temp_c >= 90) {
      newAlerts.push({
        id: 'cpu-temp',
        icon: '🌡️',
        message: `CPU ร้อนมาก (${h.cpu_temp_c.toFixed(0)}°C) — เช็คพัดลมระบายความร้อนด้วยนะครับ`,
      });
    }

    if (h.memory_used_pct >= 85) {
      const free = (h.memory_total_gb - h.memory_used_gb).toFixed(1);
      newAlerts.push({
        id: 'mem',
        icon: '⚠️',
        message: `RAM ใกล้เต็มแล้วครับ (เหลือ ${free} GB) — อาจทำให้เครื่องช้าลง`,
      });
    }

    for (const disk of h.disks) {
      if (disk.free_gb < 10) {
        newAlerts.push({
          id: `disk-${disk.mount}`,
          icon: '💾',
          message: `Drive ${disk.mount} เหลือแค่ ${disk.free_gb.toFixed(1)} GB แล้วครับ`,
        });
      }
    }

    if (h.gpu) {
      if (h.gpu.temp_c >= 85) {
        newAlerts.push({
          id: 'gpu-temp',
          icon: '🌡️',
          message: `GPU ร้อนมาก (${h.gpu.temp_c}°C) — เช็คพัดลมด้วยนะครับ`,
        });
      }
      if (h.gpu.usage_pct >= 95) {
        newAlerts.push({
          id: 'gpu-usage',
          icon: '⚡',
          message: `GPU ทำงานหนักมาก (${h.gpu.usage_pct.toFixed(0)}%) ครับ`,
        });
      }
    }

    this.alerts.set(newAlerts);
  }
}
