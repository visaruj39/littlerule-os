import { Component, AfterViewChecked, ElementRef, ViewChild, OnDestroy, OnInit, signal, effect, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MarkdownComponent } from 'ngx-markdown';
import { AIService } from '../../services/ai.service';
import { ChatSessionService } from '../../services/chat-session.service';
import { WikiAgentService, WikiAgentResult } from '../../services/wiki-agent.service';
import { WikiService } from '../../services/wiki.service';
import { AppNotificationService } from '../../services/app-notification.service';
import { FilesystemService, AttachedFile } from '../../services/filesystem.service';
import { WebResearchService } from '../../services/web-research.service';
import { OrchestratorService } from '../../services/orchestrator.service';
import { AgentService, Agent } from '../../services/agent.service';

@Component({
  selector: 'lr-chat',
  standalone: true,
  imports: [CommonModule, FormsModule, MarkdownComponent],
  template: `
    <div class="flex h-full">

      <!-- ── Session sidebar ── -->
      <div class="w-52 flex flex-col border-r border-[#2a2d36] bg-[#16181d] shrink-0">

        <!-- New chat button -->
        <div class="p-3 border-b border-[#2a2d36] flex flex-col gap-2">
          <button (click)="newChat()"
            class="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500
                   text-white text-sm font-medium rounded-lg px-3 py-2 transition-colors">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
            </svg>
            New Chat
          </button>
          <!-- Ingest button -->
          <button (click)="showIngestPanel.set(true)"
            [disabled]="wikiAgent.processing()"
            class="w-full flex items-center justify-center gap-2 bg-[#1e2028] hover:bg-amber-500/15 border border-[#2a2d36]
                   hover:border-amber-500/40 text-amber-400/80 hover:text-amber-400 text-sm font-medium rounded-lg
                   px-3 py-2 transition-all disabled:opacity-40 disabled:cursor-not-allowed">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/>
            </svg>
            เพิ่มข้อมูล
          </button>
        </div>

        <!-- Session list -->
        <div class="flex-1 overflow-y-auto py-1.5 space-y-0.5 px-1.5">
          @if (sessions.sessions().length === 0) {
            <p class="text-xs text-slate-600 text-center py-8 px-3">ยังไม่มีประวัติการสนทนา</p>
          }
          @for (s of sessions.sessions(); track s.id) {
            <div
              (click)="switchSession(s.id)"
              [class]="sessions.activeSession()?.id === s.id
                ? 'group flex items-start gap-2 px-2.5 py-2 rounded-lg cursor-pointer bg-white/10'
                : 'group flex items-start gap-2 px-2.5 py-2 rounded-lg cursor-pointer hover:bg-white/5 transition-colors'">
              <div class="flex-1 min-w-0 pt-0.5">
                <p class="text-xs text-slate-300 truncate leading-snug">{{ s.title }}</p>
                <p class="text-[10px] text-slate-600 mt-0.5">{{ formatDate(s.updatedAt) }}</p>
              </div>
              <button
                (click)="confirmDeleteSession(s.id, $event)"
                class="opacity-0 group-hover:opacity-100 mt-0.5 text-slate-600 hover:text-red-400 transition-all shrink-0">
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            </div>
          }
        </div>
      </div>

      <!-- ── Chat area ── -->
      <div class="flex flex-col flex-1 overflow-hidden p-4">

        <!-- Header -->
        <div class="shrink-0 mb-3 border-b border-[#2a2d36] pb-3">
          <p class="text-sm font-medium text-slate-200 truncate">
            {{ sessions.activeSession()?.title || 'เลือกหรือสร้าง session ใหม่' }}
          </p>
          <p class="text-xs text-slate-500">
            <span [class]="ai.activeProvider() === 'gemini' ? 'text-emerald-400' : 'text-orange-400'"
              >{{ ai.activeProvider() === 'gemini' ? '◆' : '●' }}</span>
            {{ ai.activeModel() }}
            @if (sessions.activeSession()) {
              <span class="text-slate-600"> · {{ sessions.activeSession()!.messageCount }} messages</span>
            }
          </p>
        </div>

        <!-- Wiki citation bar -->
        @if (lastCitedPages().length > 0) {
          <div class="shrink-0 flex items-center gap-2 px-1 mb-2 flex-wrap">
            <span class="text-[10px] text-slate-600 flex items-center gap-1 shrink-0">
              <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
              Wiki:
            </span>
            @for (p of lastCitedPages(); track p.slug) {
              <button (click)="openWikiPageBySlug(p.slug)"
                class="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400
                       border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors">
                {{ p.title }}
              </button>
            }
          </div>
        }

        <!-- Messages -->
        <div #scrollContainer class="flex-1 overflow-y-auto space-y-4 pr-1 mb-3">
          @if (!sessions.activeSession() || sessions.activeSession()!.messages.length === 0) {
            <div class="flex flex-col items-center justify-center h-full text-slate-600 gap-3 select-none">
              <svg class="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"/>
              </svg>
              <span class="text-sm">กด New Chat แล้วเริ่มพิมพ์<br><span class="text-[11px] text-slate-700">พิมพ์ /lint เพื่อตรวจสุขภาพ Wiki</span></span>
            </div>
          }
          @for (msg of sessions.activeSession()?.messages ?? []; track $index) {
            <div [class]="msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'">
              <div class="flex flex-col gap-1 max-w-[72%]">
                @if (msg.role === 'user') {
                  <div class="bg-indigo-600 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                    {{ msg.content }}
                  </div>
                } @else {
                  @if (agentForMsg(msg.agentId)) {
                    <div class="flex items-center gap-1.5 pl-1 mb-0.5">
                      <span class="text-sm leading-none">{{ agentForMsg(msg.agentId)!.emoji }}</span>
                      <span class="text-[10px] text-slate-600">{{ agentForMsg(msg.agentId)!.name }}</span>
                    </div>
                  }
                  <div class="bg-[#1e2028] text-slate-200 rounded-2xl rounded-tl-sm px-4 py-2.5 text-sm leading-relaxed
                              prose prose-invert prose-sm max-w-none
                              prose-p:text-slate-200 prose-p:leading-relaxed prose-p:my-1
                              prose-headings:text-slate-100 prose-headings:font-semibold prose-headings:mt-3 prose-headings:mb-1
                              prose-li:text-slate-200 prose-li:marker:text-indigo-400 prose-li:my-0
                              prose-ul:my-1 prose-ol:my-1
                              prose-strong:text-slate-100
                              prose-code:text-emerald-400 prose-code:bg-black/30 prose-code:px-1 prose-code:rounded
                              prose-blockquote:border-indigo-500 prose-blockquote:text-slate-300"
                       (click)="onChatMessageClick($event)">
                    <markdown [data]="formatAssistantMessage(msg.content)"></markdown>
                  </div>
                }
                @if (msg.timestamp) {
                  <span [class]="msg.role === 'user'
                    ? 'text-[10px] text-slate-600 self-end pr-1'
                    : 'text-[10px] text-slate-600 pl-1'">
                    {{ formatTime(msg.timestamp) }}
                  </span>
                }
                @if (msg.role === 'assistant') {
                  <button
                    (click)="saveToWiki(msg.content)"
                    [disabled]="wikiAgent.processing()"
                    class="self-start flex items-center gap-1 text-[10px] text-slate-600 hover:text-indigo-400
                           disabled:opacity-40 transition-colors mt-0.5 pl-1">
                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                      <path stroke-linecap="round" stroke-linejoin="round"
                        d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                    </svg>
                    Save to Wiki
                  </button>
                }
              </div>
            </div>
          }
          @if (isRouting() || ai.isLoading()) {
            <div class="flex justify-start gap-2 items-end">
              @if (ai.streamingText()) {
                <div class="flex flex-col gap-1 max-w-[72%]">
                  @if (respondingAgent()) {
                    <div class="flex items-center gap-1.5 pl-1 mb-0.5">
                      <span class="text-sm leading-none">{{ respondingAgent()!.emoji }}</span>
                      <span class="text-[10px] text-slate-500">{{ respondingAgent()!.name }}</span>
                    </div>
                  }
                  <div class="bg-[#1e2028] text-slate-200 rounded-2xl rounded-tl-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                    {{ ai.streamingText() }}<span class="inline-block w-1.5 h-4 bg-indigo-400 animate-pulse ml-0.5 align-text-bottom rounded-sm"></span>
                  </div>
                  <button (click)="cancelChat()"
                    class="text-[10px] text-slate-600 hover:text-red-400 transition-colors pl-1">
                    หยุด
                  </button>
                </div>
              } @else {
                <div class="bg-[#1e2028] rounded-2xl rounded-tl-sm px-4 py-3 flex gap-2 items-center">
                  <span class="text-base leading-none">{{ respondingAgent()?.emoji ?? agentService.lead()?.emoji ?? '🎀' }}</span>
                  <span class="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style="animation-delay:0ms"></span>
                  <span class="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style="animation-delay:150ms"></span>
                  <span class="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" style="animation-delay:300ms"></span>
                </div>
                <button (click)="cancelChat()"
                  class="text-[10px] text-slate-600 hover:text-red-400 transition-colors mb-1">
                  หยุด
                </button>
              }
            </div>
          }
        </div>

        <!-- Input -->
        <div class="shrink-0">

          <!-- Wiki agent status toast -->
          @if (wikiAgent.processing()) {
            <div class="fixed top-14 right-4 bg-[#1e2028] border border-indigo-500/40 text-white text-sm
                        rounded-xl px-5 py-3 flex items-center gap-3 shadow-2xl z-50 min-w-[280px] animate-slide-in">
              <svg class="animate-spin w-5 h-5 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              <div class="flex-1">
                <p class="font-medium text-slate-200">กำลังบันทึกลง Wiki...</p>
                <p class="text-xs text-slate-500">AI กำลังวิเคราะห์และเขียนหน้า Wiki</p>
              </div>
              <button (click)="cancelWikiSave()"
                class="text-slate-500 hover:text-red-400 transition-colors shrink-0"
                title="ยกเลิก">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            </div>
          }
          @if (wikiToast()) {
            <div [class]="wikiToastType() === 'success'
              ? 'fixed top-14 right-4 bg-[#1e2028] border border-emerald-500/40 text-white text-sm rounded-xl px-5 py-3 shadow-2xl z-50 min-w-[280px] animate-slide-in'
              : 'fixed top-14 right-4 bg-[#1e2028] border border-red-500/40 text-white text-sm rounded-xl px-5 py-3 shadow-2xl z-50 min-w-[280px] animate-slide-in'">
              <div class="flex items-start gap-3">
                @if (wikiToastType() === 'success') {
                  <svg class="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                  </svg>
                } @else {
                  <svg class="w-5 h-5 text-red-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                  </svg>
                }
                <div class="flex-1">
                  <p class="font-medium text-slate-200">{{ wikiToast() }}</p>
                  @if (wikiToastType() === 'success' && lastSavedSlug()) {
                    <button (click)="openWikiPage()"
                      class="text-xs text-indigo-400 hover:text-indigo-300 mt-1 flex items-center gap-1 transition-colors">
                      <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/>
                      </svg>
                      เปิดดูใน Wiki
                    </button>
                  }
                </div>
                <button (click)="dismissToast()" class="text-slate-600 hover:text-slate-300 shrink-0">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                  </svg>
                </button>
              </div>
            </div>
          }
          <!-- Attached files chips -->
          @if (attachedFiles().length > 0) {
            <div class="flex flex-wrap gap-1.5 mb-2">
              @for (f of attachedFiles(); track f.path) {
                <span class="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg
                             bg-indigo-500/10 border border-indigo-500/20 text-indigo-300">
                  <svg class="w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round"
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0
                         01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                  </svg>
                  <span class="max-w-[140px] truncate">{{ f.name }}</span>
                  <button (click)="removeAttachment(f.path)"
                    class="text-indigo-400/60 hover:text-indigo-300 ml-0.5 transition-colors">
                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                    </svg>
                  </button>
                </span>
              }
            </div>
          }

          <!-- Input -->
          <div class="flex gap-2 items-end shrink-0">
          <textarea #inputEl
            [(ngModel)]="input"
            (keydown)="onKeydown($event)"
            (input)="autoResize(inputEl)"
            [disabled]="ai.isLoading() || isRouting()"
            placeholder="พิมพ์ข้อความ..."
            rows="1"
            class="flex-1 bg-[#1e2028] border border-[#2a2d36] rounded-xl px-4 py-2.5 text-sm text-slate-200
                   placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors disabled:opacity-50
                   resize-none leading-relaxed"
            style="overflow-y: hidden;"
          ></textarea>
          <!-- Attach file button -->
          <button (click)="attachFiles()"
            [disabled]="ai.isLoading() || isRouting()"
            title="แนบไฟล์"
            class="bg-[#1e2028] hover:bg-[#2a2d36] border border-[#2a2d36] hover:border-indigo-500/40
                   text-slate-500 hover:text-indigo-400 rounded-xl px-3 py-2.5 transition-colors shrink-0 self-end
                   disabled:opacity-40 disabled:cursor-not-allowed">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0
                   00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"/>
            </svg>
          </button>
          <button
            (click)="send()"
            [disabled]="!input.trim() || ai.isLoading() || isRouting()"
            class="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed
                   text-white rounded-xl px-4 py-2.5 text-sm font-medium transition-colors shrink-0 self-end">
            ส่ง
          </button>
          </div>

          <!-- Token Usage Gauge -->
          @if (sessions.activeSession()) {
            <div class="mt-2 flex flex-col gap-1">
              <div class="flex items-center justify-between text-[10px] text-slate-600">
                <span>~{{ contextTokenEstimate() | number }} tokens ใน context</span>
                <span [class]="contextWindowPct() > 85 ? 'text-red-400' : contextWindowPct() > 60 ? 'text-amber-400' : 'text-slate-600'">
                  {{ contextWindowPct() | number:'1.1-1' }}% of {{ ai.contextWindowLimit() | number }} limit
                </span>
              </div>
              <div class="h-1 w-full bg-[#1e2028] rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full transition-all duration-500"
                  [style.width.%]="contextWindowPct()"
                  [class]="contextWindowPct() > 85 ? 'bg-red-500' : contextWindowPct() > 60 ? 'bg-amber-400' : 'bg-indigo-500/60'">
                </div>
              </div>
            </div>
          }
        </div>
      </div>

      <!-- ── Ingest source modal ── -->
      @if (showIngestPanel()) {
        <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
             (click)="showIngestPanel.set(false)">
          <div class="bg-[#1a1c22] border border-[#2a2d36] rounded-2xl p-5 w-full max-w-lg mx-4 shadow-2xl flex flex-col gap-4"
               (click)="$event.stopPropagation()">

            <!-- Header -->
            <div class="flex items-center justify-between">
              <div>
                <h3 class="text-sm font-semibold text-slate-200">เพิ่มข้อมูลลง Wiki</h3>
                <p class="text-[11px] text-slate-500 mt-0.5">AI อ่าน วิเคราะห์ และสร้าง/อัพเดตหน้า Wiki อัตโนมัติ</p>
              </div>
              <button (click)="showIngestPanel.set(false)" class="text-slate-600 hover:text-slate-300 transition-colors">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            </div>

            <!-- Title input -->
            <input [(ngModel)]="ingestTitle" placeholder="ชื่อแหล่งข้อมูล (ไม่บังคับ)"
              class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-amber-500/50 transition-colors"/>

            <!-- Text area -->
            <textarea [(ngModel)]="ingestText"
              placeholder="วางเนื้อหาที่นี่ — บทความ, โน้ต, ข้อความจากเว็บ, ไฟล์ Markdown..."
              rows="8"
              class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-amber-500/50 transition-colors resize-none font-mono leading-relaxed"></textarea>

            <!-- Ingest result chips -->
            @if (ingestResults().length > 0) {
              <div class="flex flex-wrap gap-1.5">
                @for (r of ingestResults(); track r.slug) {
                  <span [class]="r.action === 'created'
                    ? 'flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                    : 'flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20'">
                    <svg class="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                      @if (r.action === 'created') {
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
                      } @else {
                        <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
                      }
                    </svg>
                    {{ r.title }}
                  </span>
                }
              </div>
            }

            @if (wikiAgent.agentError()) {
              <p class="text-xs text-red-400">{{ wikiAgent.agentError() }}</p>
            }

            <!-- Actions -->
            <div class="flex justify-end gap-2">
              <button (click)="showIngestPanel.set(false)"
                class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                ปิด
              </button>
              <button (click)="doIngest()"
                [disabled]="!ingestText.trim() || wikiAgent.processing()"
                class="text-xs bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed
                       text-white px-4 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                @if (wikiAgent.processing()) {
                  <svg class="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  กำลังวิเคราะห์...
                } @else {
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round"
                      d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/>
                  </svg>
                  เพิ่มลง Wiki
                }
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Delete session confirmation overlay -->
      @if (pendingDeleteId()) {
        <div class="fixed inset-0 bg-black/60 flex items-center justify-center z-50" (click)="cancelDeleteSession()">
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 max-w-sm mx-4 shadow-2xl" (click)="$event.stopPropagation()">
            <h3 class="text-sm font-semibold text-slate-200 mb-2">ยืนยันการลบ</h3>
            <p class="text-xs text-slate-400 mb-4">
              ต้องการลบประวัติการสนทนานี้หรือไม่?<br>
              <span class="text-slate-500">ข้อความทั้งหมดจะหายไป ไม่สามารถกู้คืนได้</span>
            </p>
            <div class="flex justify-end gap-2">
              <button (click)="cancelDeleteSession()"
                class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                ยกเลิก
              </button>
              <button (click)="executeDeleteSession()"
                class="text-xs bg-red-600 hover:bg-red-500 text-white px-4 py-1.5 rounded-lg transition-colors">
                ลบถาวร
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Research confirm overlay -->
      @if (researchConfirm()) {
        <div class="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
             (click)="researchStatus() === 'idle' && cancelResearch()">
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 max-w-sm w-full mx-4 shadow-2xl"
               (click)="$event.stopPropagation()">

            @if (researchStatus() === 'idle') {
              <!-- Confirm state -->
              <div class="flex items-start gap-3 mb-4">
                <div class="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-0.5">
                  <svg class="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
                  </svg>
                </div>
                <div>
                  <h3 class="text-sm font-semibold text-slate-200">Research ลง Wiki</h3>
                  <p class="text-xs text-slate-400 mt-1">
                    ค้นหาข้อมูลเกี่ยวกับ
                    <span class="text-indigo-300 font-medium">"{{ researchConfirm()!.displayName }}"</span>
                    จาก Wikipedia และให้ AI สรุปบันทึกลง Wiki
                  </p>
                </div>
              </div>
              <div class="flex items-center gap-1.5 text-[11px] text-slate-600 mb-4 px-1">
                <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                </svg>
                Wikipedia → DuckDuckGo → AI → Wiki
              </div>
              <div class="flex justify-end gap-2">
                <button (click)="cancelResearch()"
                  class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                  ยกเลิก
                </button>
                @if (researchConfirm()!.isExisting) {
                  <button (click)="navigateToWikiPage(researchConfirm()!.slug)"
                    class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                    เปิดหน้า
                  </button>
                }
                <button (click)="confirmResearch()"
                  class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                  <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
                  </svg>
                  Research
                </button>
              </div>
            } @else if (researchStatus() === 'searching' || researchStatus() === 'writing') {
              <!-- Progress state -->
              <div class="flex flex-col items-center gap-4 py-2">
                <svg class="animate-spin w-8 h-8 text-indigo-400" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                <div class="text-center">
                  <p class="text-sm font-medium text-slate-200">
                    {{ researchStatus() === 'searching' ? 'กำลังค้นหาจาก Web...' : 'AI กำลังเขียน Wiki...' }}
                  </p>
                  <p class="text-xs text-slate-500 mt-1">"{{ researchConfirm()!.displayName }}"</p>
                </div>
              </div>
            } @else if (researchStatus() === 'done') {
              <!-- Done state: auto-navigates, show slug as feedback -->
              <div class="flex flex-col items-center gap-3 py-2">
                <div class="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <svg class="w-5 h-5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                  </svg>
                </div>
                <div class="text-center">
                  <p class="text-sm font-medium text-slate-200">บันทึกลง Wiki แล้ว!</p>
                  <p class="text-xs text-slate-500 mt-1">{{ researchStatusMsg() }}</p>
                  <p class="text-[11px] text-indigo-400 mt-1">กำลังเปิดหน้า Wiki...</p>
                </div>
                <button (click)="navigateToWikiPage(researchSavedSlug())"
                  class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-1.5 rounded-lg transition-colors mt-1 flex items-center gap-1.5">
                  <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
                  </svg>
                  ไปที่หน้า Wiki
                </button>
              </div>
            } @else if (researchStatus() === 'error') {
              <!-- Error state -->
              <div class="flex flex-col gap-3">
                <div class="flex items-center gap-2 text-red-400">
                  <svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                  </svg>
                  <span class="text-sm font-medium">เกิดข้อผิดพลาด</span>
                </div>
                <p class="text-xs text-slate-500">{{ researchStatusMsg() }}</p>
                <div class="flex justify-end gap-2">
                  <button (click)="cancelResearch()"
                    class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                    ปิด
                  </button>
                  <button (click)="confirmResearch()"
                    class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5 rounded-lg transition-colors">
                    ลองใหม่
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class ChatComponent implements AfterViewChecked, OnDestroy, OnInit {
  @ViewChild('scrollContainer') private readonly scrollContainer!: ElementRef<HTMLDivElement>;

  input = '';
  ingestText = '';
  ingestTitle = '';
  private shouldScroll = false;
  readonly wikiToast = signal('');
  readonly wikiToastType = signal<'success' | 'error'>('success');
  readonly lastSavedSlug = signal('');
  readonly pendingDeleteId = signal<string | null>(null);
  readonly showIngestPanel = signal(false);
  readonly ingestResults = signal<WikiAgentResult[]>([]);

  readonly researchConfirm = signal<{ slug: string; displayName: string; isExisting: boolean } | null>(null);
  readonly researchStatus = signal<'idle' | 'searching' | 'writing' | 'done' | 'error'>('idle');
  readonly researchStatusMsg = signal('');
  readonly researchSavedSlug = signal('');
  readonly lastCitedPages = signal<import('../../services/wiki.service').WikiMeta[]>([]);
  readonly attachedFiles = signal<AttachedFile[]>([]);
  /** True while the orchestrator is routing (before streaming starts). */
  readonly isRouting = signal<boolean>(false);
  /** The agent currently generating the response (shown during routing + streaming). */
  readonly respondingAgent = signal<Agent | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  /** Estimate total tokens in the current session context (chars / 4). */
  readonly contextTokenEstimate = computed<number>(() => {
    const msgs = this.sessions.activeSession()?.messages ?? [];
    const totalChars = msgs.reduce((sum, m) => sum + m.content.length, 0);
    return Math.round(totalChars / 4);
  });

  /** Percentage of context window used (capped at 100). */
  readonly contextWindowPct = computed<number>(() => {
    const limit = this.ai.contextWindowLimit();
    if (limit === 0) return 0;
    return Math.min(100, (this.contextTokenEstimate() / limit) * 100);
  });

  constructor(
    public ai: AIService,
    public sessions: ChatSessionService,
    public wikiAgent: WikiAgentService,
    public agentService: AgentService,
    private readonly orchestrator: OrchestratorService,
    private readonly wiki: WikiService,
    private readonly router: Router,
    private readonly appNotif: AppNotificationService,
    private readonly fs: FilesystemService,
    private readonly webResearch: WebResearchService,
  ) {
    // Auto-scroll when streaming text updates
    effect(() => {
      if (this.ai.streamingText()) {
        this.scrollToBottom();
      }
    });
  }

  ngOnInit(): void {
    // Ensure wiki pages + content cache are loaded so RAG context is always available
    void this.wiki.listPages().then(() => {
      void this.wiki.ensureSystemPages();
    });
    // Pick up files queued from File Manager
    const pending = this.fs.pendingFiles();
    if (pending.length > 0) {
      this.attachedFiles.update((prev) => {
        const existingPaths = new Set(prev.map((f) => f.path));
        return [...prev, ...pending.filter((f) => !existingPaths.has(f.path))];
      });
      this.fs.clearPendingFiles();
    }
  }

  ngOnDestroy(): void {
    void this.sessions.flush();
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll) {
      this.scrollToBottom();
      this.shouldScroll = false;
    }
  }

  async newChat(): Promise<void> {
    await this.sessions.newSession();
  }

  async switchSession(id: string): Promise<void> {
    await this.sessions.loadSession(id);
    this.shouldScroll = true;
  }

  async deleteSession(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.sessions.deleteSession(id);
  }

  confirmDeleteSession(id: string, event: Event): void {
    event.stopPropagation();
    this.pendingDeleteId.set(id);
  }

  cancelDeleteSession(): void {
    this.pendingDeleteId.set(null);
  }

  async executeDeleteSession(): Promise<void> {
    const id = this.pendingDeleteId();
    if (!id) return;
    this.pendingDeleteId.set(null);
    await this.sessions.deleteSession(id);
  }

  /** Enter = send, Shift+Enter = newline */
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.send();
    }
  }

  /** Auto-grow textarea, switch scrollbar only when exceeding max-height */
  /**
   * Build a wiki context block to inject into the system prompt.
   * Finds pages whose title or cached content overlaps with the user's query,
   * then includes up to 3 most relevant pages (max ~800 chars each).
   */
  /** Build wiki context block: pinned schema + RAG-scored content pages. */
  private buildWikiContext(query: string): { context: string; sources: import('../../services/wiki.service').WikiMeta[] } {
    const schemaBody = this.wiki.schemaContent();
    const pages = this.wiki.contentPages();

    const q = query.toLowerCase();
    const qWords = new Set(q.split(/\s+/).filter((w) => w.length > 2));

    // Broad "tell me about wiki" intent — include ALL content pages
    const isBroadWikiQuery = /wiki|ความรู้|ข้อมูล|ทั้งหมด|สรุป|อธิบาย|บอก|ดึง|รู้อะไร|มีอะไร/.test(q)
      && qWords.size < 8;

    // Self-referential query
    const isSelfQueryThai = /(?:^(ฉัน|ผม|หนู|เรา|กู)(ชื่อ|คือ|เป็น|ทำงาน|อาชีพ|อายุ|อยู่|สนใจ|ชอบ))|(?:ชื่อ(ฉัน|ผม|หนู|ของฉัน))/.test(q);
    const isSelfQueryEn = /my name|who am i|about me/.test(q);
    const isSelfQuery = isSelfQueryThai || isSelfQueryEn;

    const scored = pages.map((page) => {
      const cached = (this.wiki._contentCache.get(page.slug) ?? '').toLowerCase();
      const titleLower = page.title.toLowerCase();
      let score = 0;
      for (const w of qWords) {
        if (titleLower.includes(w)) score += 3;
        if (cached.includes(w)) score += 1;
      }
      const isProfilePage = /tags:\s*\[[^\]]*(?:profile|user|context|person|personal|โปรไฟล์|ผู้ใช้|บริบท|บุคคล)/i.test(cached)
        || /^type:\s*(person|profile|user)/im.test(cached);
      if (isProfilePage) score += 5;
      if (isSelfQuery && isProfilePage) score += 20;
      return { page, score };
    });

    // Dynamic budget: use 35% of context window for wiki content (chars = tokens * 4)
    const contextWindowChars = this.ai.contextWindowLimit() * 4;
    const wikiCharBudget = Math.floor(contextWindowChars * 0.35);

    const maxPages = this.ai.contextWindowLimit() >= 100_000 ? pages.length : 6;

    // Broad query → include ALL pages (sorted by score, no filter)
    // Specific query → require score >= 3
    const specificMax = isSelfQuery ? Math.max(maxPages, 5) : maxPages;
    const relevant = isBroadWikiQuery
      ? [...scored].sort((a, b) => b.score - a.score).slice(0, maxPages)
      : scored
          .filter((s) => s.score >= 3)
          .sort((a, b) => b.score - a.score)
          .slice(0, specificMax);

    // Per-page char budget distributed evenly
    const perPageBudget = relevant.length > 0
      ? Math.floor(wikiCharBudget / relevant.length)
      : wikiCharBudget;

    const sources = relevant.map((s) => s.page);
    const sections: string[] = [];

    if (schemaBody) {
      sections.push(`--- WIKI SCHEMA ---\n${schemaBody}\n--- END SCHEMA ---`);
    }

    if (relevant.length > 0) {
      const pageBlocks = relevant.map(({ page }) => {
        const content = this.wiki._contentCache.get(page.slug) ?? '';
        const body = content.replace(/^---[\s\S]*?---\s*/m, '').trim().slice(0, perPageBudget);
        return `## ${page.title}\n${body}`;
      });
      sections.push([
        '--- USER KNOWLEDGE BASE (from personal wiki) ---',
        'Facts about the user. Use these to give personalized, accurate answers.',
        '',
        ...pageBlocks,
        '--- END OF KNOWLEDGE BASE ---',
      ].join('\n'));
    }

    return { context: sections.join('\n\n'), sources };
  }

  async attachFiles(): Promise<void> {
    const files = await this.fs.pickFiles();
    if (files.length === 0) return;
    this.attachedFiles.update((prev) => {
      const existingPaths = new Set(prev.map((f) => f.path));
      return [...prev, ...files.filter((f) => !existingPaths.has(f.path))];
    });
  }

  removeAttachment(path: string): void {
    this.attachedFiles.update((prev) => prev.filter((f) => f.path !== path));
  }

  autoResize(el: HTMLTextAreaElement): void {
    const MAX_HEIGHT = 200;
    el.style.height = 'auto';
    if (el.scrollHeight > MAX_HEIGHT) {
      el.style.height = `${MAX_HEIGHT}px`;
      el.style.overflowY = 'auto';
    } else {
      el.style.height = `${el.scrollHeight}px`;
      el.style.overflowY = 'hidden';
    }
  }

  send(): void {
    const text = this.input.trim();
    if (!text || this.ai.isLoading()) return;

    // Special commands
    if (text === '/lint') {
      this.input = '';
      void this.sessions.newSession().then(() => this.runLint());
      return;
    }

    if (this.sessions.activeSession()) {
      void this.doSend(text);
    } else {
      void this.sessions.newSession().then(() => this.doSend(text));
    }
  }

  private buildFileContext(): string {
    const files = this.attachedFiles();
    if (files.length === 0) return '';
    const blocks = files.map((f) => `### ไฟล์: ${f.name}\n\`\`\`\n${f.content}\n\`\`\``);
    return `\n\n--- ATTACHED FILES ---\n${blocks.join('\n\n')}\n--- END FILES ---`;
  }

  private async doSend(text: string): Promise<void> {
    const fileContext = this.buildFileContext();
    const displayText = text;
    const fullText = fileContext ? `${text}${fileContext}` : text;

    // Show message without raw file dump in the chat bubble
    this.sessions.addMessage({ role: 'user', content: displayText });
    this.attachedFiles.set([]);
    this.input = '';
    // Reset textarea height after clearing
    setTimeout(() => {
      const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder]');
      if (el) {
        el.style.height = 'auto';
        el.style.overflowY = 'hidden';
      }
    }, 0);
    this.shouldScroll = true;

    const messages = this.sessions.activeSession()?.messages ?? [];
    const { context: wikiContext, sources } = this.buildWikiContext(text);
    this.lastCitedPages.set(sources);

    // Append file content to the last user message for AI context only
    const aiMessages = messages.map((m, i) =>
      i === messages.length - 1 && m.role === 'user' && fileContext
        ? { ...m, content: fullText }
        : m,
    );

    const messagesWithContext = wikiContext
      ? [{ role: 'system' as const, content: wikiContext }, ...aiMessages]
      : aiMessages;

    // Route to the best agent (background call — does not block UI)
    this.isRouting.set(true);
    const routing = await this.orchestrator.route(text, messagesWithContext);
    this.respondingAgent.set(routing.agent);
    this.isRouting.set(false);

    this.ai.chatStream(routing.messages, { provider: routing.agent.provider, model: routing.agent.model }).subscribe({
      next: (res) => {
        this.sessions.addMessage({ ...res.message, agentId: routing.agent.id });
        this.ai.isLoading.set(false);
        this.ai.streamingText.set('');
        this.respondingAgent.set(null);
        this.shouldScroll = true;
        // Notify if window is not focused
        void this.appNotif.notify('💬 LittleRule OS', 'AI ตอบกลับแล้วครับ');
      },
      error: () => {
        const agent = routing.agent;
        const ERROR_MESSAGES: Record<string, string> = {
          gemini: '⚠️ ไม่สามารถเชื่อมต่อ Gemini ได้ ตรวจสอบ API Key ใน Settings',
          deepseek: '⚠️ ไม่สามารถเชื่อมต่อ DeepSeek ได้ ตรวจสอบ API Key ใน Settings',
          ollama: '⚠️ ไม่สามารถเชื่อมต่อ Ollama ได้ ตรวจสอบว่า Ollama กำลังรันอยู่',
        };
        const errorMsg = ERROR_MESSAGES[agent.provider] ?? '⚠️ เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง';
        this.sessions.addMessage({ role: 'assistant', content: errorMsg });
        this.ai.isLoading.set(false);
        this.ai.streamingText.set('');
        this.respondingAgent.set(null);
        this.shouldScroll = true;
      },
    });
  }

  /** Resolve an agent by id for message attribution display. */
  agentForMsg(agentId?: string): Agent | undefined {
    return agentId ? this.agentService.get(agentId) : undefined;
  }

  /** Ingest source text into wiki (multi-page). */
  async doIngest(): Promise<void> {
    const text = this.ingestText.trim();
    if (!text) return;
    this.ingestResults.set([]);
    try {
      const results = await this.wikiAgent.ingestSource(text, this.ingestTitle.trim() || undefined);
      this.ingestResults.set(results);
      // ปิด modal และ reset หลัง ingest สำเร็จ
      setTimeout(() => {
        this.showIngestPanel.set(false);
        this.ingestText = '';
        this.ingestTitle = '';
        this.ingestResults.set([]);
      }, 1200);
    } catch { /* error shown via wikiAgent.agentError() */ }
  }

  /** Run wiki lint check and show results in a new chat session. */
  async runLint(): Promise<void> {
    if (!this.sessions.activeSession()) {
      await this.sessions.newSession();
    }
    this.sessions.addMessage({ role: 'user', content: '/lint — ตรวจสุขภาพ Wiki' });
    this.shouldScroll = true;
    try {
      const results = await this.wikiAgent.lintWiki();
      let report = '## 🔍 Wiki Health Report\n\n';
      if (results.orphanPages.length > 0) {
        report += `### Orphan Pages (${results.orphanPages.length})\nหน้าเหล่านี้ไม่มีหน้าอื่นลิงก์มาถึง:\n`;
        report += results.orphanPages.map((p) => `- **${p.title}** (\`${p.slug}\`)`).join('\n') + '\n\n';
      }
      if (results.missingLinks.length > 0) {
        report += `### Missing Pages\nคอนเซ็ปต์ที่ถูกพูดถึงแต่ยังไม่มีหน้า:\n`;
        report += results.missingLinks.map((l) => `- **${l.concept}** — ${l.suggestion}`).join('\n') + '\n\n';
      }
      if (results.suggestions.length > 0) {
        report += `### Suggestions\n`;
        report += results.suggestions.map((s) => `- ${s}`).join('\n');
      }
      if (results.orphanPages.length === 0 && results.missingLinks.length === 0) {
        const suggestionLines = results.suggestions.map((s) => `- ${s}`).join('\n');
        const suggestionSection = results.suggestions.length > 0
          ? `### Suggestions\n${suggestionLines}`
          : 'No issues found.';
        report = `\u2705 **Wiki looks healthy!**\n\n${suggestionSection}`;
      }
      this.sessions.addMessage({ role: 'assistant', content: report });
    } catch (e) {
      this.sessions.addMessage({ role: 'assistant', content: `⚠️ Lint failed: ${String(e)}` });
    }
    this.shouldScroll = true;
  }

  openWikiPageBySlug(slug: string): void {
    void this.router.navigate(['/wiki'], { queryParams: { page: slug } });
  }

  formatTime(ts: number): string {
    return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }

  /** Transform [[wikilink]] syntax in AI replies into styled inline chips. */
  formatAssistantMessage(content: string): string {
    const pageMap = new Map(this.wiki.pages().map((p) => [p.slug, p.title]));
    return content.replace(/\[\[([^\]]+)\]\]/g, (_, inner: string) => {
      const slug = this.wiki.generateSlug(inner);
      const exists = pageMap.has(slug);
      const cls = exists ? 'chat-wiki-chip chat-wiki-chip-exists' : 'chat-wiki-chip chat-wiki-chip-missing';
      return `<a class="${cls}" href="#chat-wiki/${slug}">${inner}</a>`;
    });
  }

  /** Handle clicks on [[wikilink]] chips inside chat messages. */
  onChatMessageClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    const chip = target.closest('.chat-wiki-chip') as HTMLAnchorElement | null;
    if (!chip) return;
    event.preventDefault();

    const href = chip.getAttribute('href') ?? '';
    const slug = href.replace('#chat-wiki/', '');
    if (!slug) return;

    const isMissing = chip.classList.contains('chat-wiki-chip-missing');
    const displayName = chip.textContent?.trim() ?? slug;
    const isExisting = !isMissing;

    // Always show confirm: research & save (for missing) or research & update (for existing)
    this.researchStatus.set('idle');
    this.researchStatusMsg.set('');
    this.researchConfirm.set({ slug, displayName, isExisting });
  }

  navigateToWikiPage(slug: string): void {
    this.cancelResearch();
    void this.router.navigate(['/wiki'], { queryParams: { page: slug } });
  }

  cancelResearch(): void {
    this.researchConfirm.set(null);
    this.researchStatus.set('idle');
    this.researchStatusMsg.set('');
    this.researchSavedSlug.set('');
  }

  async confirmResearch(): Promise<void> {
    const confirm = this.researchConfirm();
    if (!confirm) return;

    try {
      this.researchStatus.set('searching');
      const result = await this.webResearch.research(confirm.displayName);

      this.researchStatus.set('writing');
      const sourceText = result.sourceUrl
        ? `${result.text}\n\nSource: ${result.sourceUrl}`
        : result.text;

      const saved = await this.wikiAgent.ingestSource(sourceText, result.sourceTitle || confirm.displayName);
      const count = saved.length;
      const engine = result.engine === 'ai-fallback' ? 'AI (ไม่พบข้อมูลจาก Web)' : result.engine;
      this.researchStatus.set('done');
      this.researchStatusMsg.set(`${count} หน้า · ที่มา: ${engine}`);
      const targetSlug = saved[0]?.slug ?? confirm.slug;
      this.researchSavedSlug.set(targetSlug);
      // auto-navigate after a brief moment so user can see the success state
      setTimeout(() => { this.navigateToWikiPage(targetSlug); }, 1200);
    } catch (e) {
      this.researchStatus.set('error');
      this.researchStatusMsg.set(String(e));
    }
  }

  formatDate(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  private scrollToBottom(): void {
    const el = this.scrollContainer?.nativeElement;
    if (el) el.scrollTop = el.scrollHeight;
  }

  async saveToWiki(content: string): Promise<void> {
    try {
      const result = await this.wikiAgent.extractAndMerge(content);
      const verb = result.action === 'created' ? 'สร้างหน้าใหม่' : 'อัปเดตหน้า';
      this.lastSavedSlug.set(result.slug);
      this.showToast(`${verb}: ${result.title}`, 'success');
    } catch (e) {
      this.lastSavedSlug.set('');
      const msg = String(e).replace(/^Error:\s*/, '');
      this.showToast(msg || 'ไม่สามารถบันทึกลง Wiki ได้', 'error');
    }
  }

  openWikiPage(): void {
    this.dismissToast();
    void this.router.navigate(['/wiki'], { queryParams: { page: this.lastSavedSlug() } });
  }

  dismissToast(): void {
    this.wikiToast.set('');
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  cancelChat(): void {
    this.ai.abort();
    this.isRouting.set(false);
    this.respondingAgent.set(null);
  }

  cancelWikiSave(): void {
    this.wikiAgent.cancel();
    this.showToast('ยกเลิกการบันทึก Wiki', 'error');
  }

  private showToast(message: string, type: 'success' | 'error'): void {
    this.wikiToast.set(message);
    this.wikiToastType.set(type);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.wikiToast.set(''), 5000);
  }
}

