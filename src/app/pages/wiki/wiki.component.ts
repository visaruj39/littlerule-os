import {
  Component,
  signal,
  computed,
  OnInit,
  ChangeDetectionStrategy,
  inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { MarkdownComponent } from 'ngx-markdown';
import { WikiService } from '../../services/wiki.service';
import { SkillExportService } from '../../services/skill-export.service';
import { InstructionsExportService, ExportMode } from '../../services/instructions-export.service';
import { invoke } from '@tauri-apps/api/core';

interface WikiFrontmatter {
  title?: string;
  tags?: string[];
  provenance?: string;
  type?: string;
  created?: string;
  updated?: string;
  sources?: string[];
  description?: string;
  author?: string;
  source?: string;
  summary?: string;
  [key: string]: unknown;
}

/** Fields that are rendered specially — not shown in the generic "extra" rows */
const KNOWN_FIELDS = new Set(['title', 'tags', 'provenance', 'type', 'created', 'updated', 'sources', 'description', 'author', 'source', 'summary']);

function parseFrontmatter(content: string): { meta: WikiFrontmatter; body: string } {
  const fmRegex = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;
  const match = fmRegex.exec(content);
  if (!match) {
    return { meta: {}, body: content };
  }
  const rawYaml = match[1];
  const body = match[2];
  const meta: WikiFrontmatter = {};

  for (const line of rawYaml.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    if (key === 'tags' || key === 'sources') {
      const bracketMatch = /^\[(.*)\]$/.exec(value);
      if (bracketMatch) {
        (meta as Record<string, unknown>)[key] = bracketMatch[1]
          .split(',').map((t) => t.trim()).filter(Boolean);
      }
    } else if (value) {
      (meta as Record<string, unknown>)[key] = value;
    }
  }
  return { meta, body };
}

@Component({
  selector: 'lr-wiki',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, MarkdownComponent],
  template: `
    <div class="flex h-full">

      <!-- ── Sidebar: page list ── -->
      <div class="w-60 flex flex-col border-r border-[#2a2d36] bg-[#16181d] shrink-0">

        <!-- Header + New page -->
        <div class="p-3 border-b border-[#2a2d36] flex flex-col gap-2">
          <button (click)="createPage()"
            class="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500
                   text-white text-sm font-medium rounded-lg px-3 py-2 transition-colors">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
            </svg>
            New Page
          </button>
          <!-- Search -->
          <div class="relative">
            <input
              [(ngModel)]="searchQuery"
              (ngModelChange)="onSearch($event)"
              placeholder="ค้นหา wiki..."
              class="w-full bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-1.5 text-xs text-slate-200
                     placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors"
            />
            @if (searchQuery) {
              <button (click)="clearSearch()"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-300">
                <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                </svg>
              </button>
            }
          </div>
        </div>

        <!-- Page list -->
        <div class="flex-1 overflow-y-auto py-1.5 space-y-0.5 px-1.5">
          @if (wiki.loading()) {
            <p class="text-xs text-slate-600 text-center py-8">กำลังโหลด...</p>
          }

          <!-- Search results -->
          @if (searchQuery && wiki.searchResults().length > 0) {
            <p class="text-[10px] text-slate-500 uppercase tracking-wider px-2 pt-2 pb-1">ผลการค้นหา</p>
            @for (hit of wiki.searchResults(); track hit.slug) {
              <div (click)="openPage(hit.slug)"
                [class]="wiki.activePage()?.slug === hit.slug
                  ? 'group flex flex-col px-2.5 py-2 rounded-lg cursor-pointer bg-white/10'
                  : 'group flex flex-col px-2.5 py-2 rounded-lg cursor-pointer hover:bg-white/5 transition-colors'">
                <p class="text-xs text-slate-300 truncate leading-snug">{{ hit.title }}</p>
                <p class="text-[10px] text-slate-500 mt-0.5 line-clamp-2 leading-relaxed"
                   [innerHTML]="highlightSnippet(hit.snippet)"></p>
              </div>
            }
          }

          <!-- All pages -->
          @if (!searchQuery) {
            @if (displayPages().length === 0 && !wiki.loading()) {
              <p class="text-xs text-slate-600 text-center py-8 px-3">ยังไม่มีหน้า Wiki<br>กด New Page เพื่อเริ่มต้น</p>
            }
            @for (page of displayPages(); track page.slug) {
              <div
                (click)="openPage(page.slug)"
                [class]="wiki.activePage()?.slug === page.slug
                  ? 'group flex items-start gap-2 px-2.5 py-2 rounded-lg cursor-pointer bg-white/10'
                  : 'group flex items-start gap-2 px-2.5 py-2 rounded-lg cursor-pointer hover:bg-white/5 transition-colors'">
                <div class="flex-1 min-w-0 pt-0.5">
                  <p class="text-xs text-slate-300 truncate leading-snug">{{ page.title }}</p>
                  <p class="text-[10px] text-slate-600 mt-0.5">{{ formatDate(page.updated_at) }}</p>
                </div>
                <button
                  (click)="confirmDelete(page.slug, $event)"
                  class="opacity-0 group-hover:opacity-100 mt-0.5 text-slate-600 hover:text-red-400 transition-all shrink-0">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                  </svg>
                </button>
              </div>
            }
          }
        </div>

        <!-- Page count + Export button -->
        <div class="px-3 py-2 border-t border-[#2a2d36] flex items-center justify-between">
          <span class="text-[10px] text-slate-600">{{ wiki.contentPages().length }} pages</span>
          <button (click)="showExportPanel.set(true)"
            [disabled]="instrExport.progress().status === 'classifying' || instrExport.progress().status === 'generating' || instrExport.progress().status === 'writing' || instrExport.progress().status === 'reading-existing'"
            class="flex items-center gap-1 text-[10px] text-indigo-400/70 hover:text-indigo-400
                   disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title="Export Wiki → VS Code Instructions">
            <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"/>
            </svg>
            Export
          </button>
        </div>

        <!-- System pages section -->
        @if (wiki.systemPages().length > 0) {
          <div class="px-2 pb-2 border-t border-[#2a2d36] pt-2">
            <p class="text-[9px] font-semibold uppercase tracking-wider text-slate-600 px-1 mb-1">ระบบ</p>
            @for (page of wiki.systemPages(); track page.slug) {
              <div (click)="openPage(page.slug)"
                [class]="wiki.activePage()?.slug === page.slug
                  ? 'flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer bg-white/10'
                  : 'flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-white/5 transition-colors'">
                <svg class="w-3 h-3 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  @if (page.slug === '_schema') {
                    <path stroke-linecap="round" stroke-linejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/>
                  } @else if (page.slug === '_index') {
                    <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16"/>
                  } @else {
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
                  }
                </svg>
                <span class="text-[11px] text-slate-500">{{ page.title }}</span>
              </div>
            }
          </div>
        }
      </div>

      <!-- ── Main content area ── -->
      <div class="flex flex-col flex-1 overflow-hidden">

        @if (wiki.activePage()) {
          <!-- Toolbar -->
          <div class="flex items-center justify-between px-4 py-2 border-b border-[#2a2d36] shrink-0">
            <div class="flex items-center gap-3 min-w-0">
              @if (renamingSlug()) {
                <!-- Inline rename input -->
                <input #renameInput
                  [(ngModel)]="renameValue"
                  (keydown.enter)="confirmRename()"
                  (keydown.escape)="cancelRename()"
                  class="text-sm font-medium text-slate-200 bg-[#0d0d0f] border border-indigo-500
                         rounded px-2 py-0.5 outline-none w-52"/>
                <button (click)="confirmRename()"
                  class="text-xs text-emerald-400 hover:text-emerald-300 transition-colors">ตกลง</button>
                <button (click)="cancelRename()"
                  class="text-xs text-slate-500 hover:text-slate-300 transition-colors">ยกเลิก</button>
                @if (renameError()) {
                  <span class="text-xs text-red-400">{{ renameError() }}</span>
                }
              } @else {
                <h2 class="text-sm font-medium text-slate-200 truncate">{{ wiki.activePage()!.title }}</h2>
                <span class="text-[10px] text-slate-600 font-mono">{{ wiki.activePage()!.slug }}.md</span>
                <button (click)="startRename()"
                  class="text-slate-600 hover:text-slate-400 transition-colors shrink-0"
                  title="เปลี่ยนชื่อไฟล์">
                  <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/>
                  </svg>
                </button>
              }
            </div>
            <div class="flex items-center gap-2">
              @if (editing()) {
                <!-- Save -->
                <button (click)="save()"
                  [disabled]="!dirty()"
                  class="text-xs bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 disabled:cursor-not-allowed
                         text-white px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                  </svg>
                  Save
                  @if (dirty()) {
                    <span class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>
                  }
                </button>
                <!-- Cancel / Preview -->
                <button (click)="cancelEdit()"
                  class="text-xs bg-[#1e2028] text-slate-400 hover:text-slate-200 border border-[#2a2d36]
                         px-3 py-1.5 rounded-lg transition-colors">
                  Preview
                </button>
              } @else {
                <!-- Edit -->
                <button (click)="startEdit()"
                  class="text-xs bg-[#1e2028] text-slate-400 hover:text-slate-200 border border-[#2a2d36]
                         px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                  </svg>
                  Edit
                </button>
                <!-- Open folder -->
                <button (click)="openWikiFolder()"
                  class="text-xs bg-[#1e2028] text-slate-400 hover:text-slate-200 border border-[#2a2d36]
                         px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1.5"
                  title="เปิดโฟลเดอร์ wiki">
                  <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                  </svg>
                </button>
              }
            </div>
          </div>

          <!-- Content -->
          <div class="flex-1 overflow-y-auto">
            @if (editing()) {
              <textarea
                [(ngModel)]="editContent"
                (ngModelChange)="onContentChange()"
                class="w-full h-full bg-[#0d0d0f] text-slate-200 text-sm leading-relaxed p-6
                       font-mono resize-none outline-none border-none"
                spellcheck="false"
              ></textarea>
            } @else {
              <!-- ── Obsidian-style content view ── -->
              <div class="flex flex-col flex-1 overflow-y-auto">
                <div class="max-w-3xl w-full mx-auto px-8 pt-8 pb-4">

                  <!-- Page title -->
                  <h1 class="text-2xl font-semibold text-slate-100 mb-6 leading-tight">
                    {{ wiki.activePage()!.title }}
                  </h1>

                  <!-- Properties panel -->
                  @if (hasProperties()) {
                    <div class="mb-6 border border-[#2a2d36] rounded-lg overflow-hidden">
                      <button (click)="propertiesOpen.set(!propertiesOpen())"
                        class="w-full flex items-center gap-2 px-3 py-2 bg-[#1a1c22] hover:bg-[#1e2028]
                               text-[11px] font-semibold uppercase tracking-wider text-slate-500
                               transition-colors select-none">
                        <svg class="w-3 h-3 transition-transform" [class.rotate-90]="propertiesOpen()"
                             fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
                        </svg>
                        Properties
                        <span class="ml-auto text-slate-600 normal-case font-normal tracking-normal">
                          {{ propertyCount() }} fields
                        </span>
                      </button>

                      @if (propertiesOpen()) {
                        <div class="divide-y divide-[#2a2d36]">

                          <!-- Type -->
                          @if (frontmatter().type) {
                            <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0">type</span>
                              <span class="text-xs text-slate-300">{{ frontmatter().type }}</span>
                            </div>
                          }

                          <!-- Provenance -->
                          @if (frontmatter().provenance) {
                            <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0">provenance</span>
                              <span [class]="frontmatter().provenance === 'sourced'
                                ? 'text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : frontmatter().provenance === 'inferred'
                                  ? 'text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30'
                                  : 'text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-400 border border-indigo-500/30'">
                                {{ frontmatter().provenance }}
                              </span>
                            </div>
                          }

                          <!-- Tags -->
                          @if (frontmatter().tags && frontmatter().tags!.length > 0) {
                            <div class="flex items-start gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0 mt-0.5">tags</span>
                              <div class="flex flex-wrap gap-1.5">
                                @for (tag of frontmatter().tags!; track tag) {
                                  <span class="text-[11px] px-2 py-0.5 rounded-md
                                               bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
                                    {{ tag }}
                                  </span>
                                }
                              </div>
                            </div>
                          }

                          <!-- Updated -->
                          <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                            <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                              <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                            </svg>
                            <span class="text-[11px] text-slate-500 w-20 shrink-0">updated</span>
                            <span class="text-xs text-slate-400">{{ formatDate(wiki.activePage()!.updatedAt) }}</span>
                          </div>

                          <!-- Sources -->
                          @if (frontmatter().sources && frontmatter().sources!.length > 0) {
                            <div class="flex items-start gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101"/>
                                <path stroke-linecap="round" stroke-linejoin="round" d="M14.828 14.828a4 4 0 015.656 0l4-4a4 4 0 01-5.656-5.656l-1.102 1.101"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0 mt-0.5">sources</span>
                              <div class="flex flex-wrap gap-1.5">
                                @for (src of frontmatter().sources!; track src) {
                                  <span class="text-[11px] px-2 py-0.5 rounded-md
                                               bg-slate-700/40 text-slate-400 border border-slate-600/30">
                                    {{ src }}
                                  </span>
                                }
                              </div>
                            </div>
                          }

                          <!-- Author -->
                          @if (frontmatter().author) {
                            <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0">author</span>
                              <span class="text-xs text-slate-300">{{ frontmatter().author }}</span>
                            </div>
                          }

                          <!-- Source (single URL) -->
                          @if (frontmatter().source) {
                            <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101"/>
                                <path stroke-linecap="round" stroke-linejoin="round" d="M14.828 14.828a4 4 0 015.656 0l4-4a4 4 0 01-5.656-5.656l-1.102 1.101"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0">source</span>
                              <a [href]="frontmatter().source" target="_blank" rel="noopener noreferrer"
                                 class="text-xs text-indigo-400 hover:text-indigo-300 hover:underline truncate max-w-xs transition-colors">
                                {{ frontmatter().source }}
                              </a>
                            </div>
                          }

                          <!-- Description -->
                          @if (frontmatter().description) {
                            <div class="flex items-start gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 10h16M4 14h10"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0 mt-0.5">description</span>
                              <p class="text-xs text-slate-300 leading-relaxed flex-1">{{ frontmatter().description }}</p>
                            </div>
                          }

                          <!-- Extra unknown fields -->
                          @for (field of extraFields(); track field.key) {
                            <div class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.02]">
                              <svg class="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h7"/>
                              </svg>
                              <span class="text-[11px] text-slate-500 w-20 shrink-0">{{ field.key }}</span>
                              <span class="text-xs text-slate-400">{{ field.value }}</span>
                            </div>
                          }
                        </div>
                      }
                    </div>
                  }

                  <!-- Markdown body -->
                  <div class="prose prose-invert prose-sm max-w-none
                              prose-headings:text-slate-100 prose-headings:font-semibold
                              prose-h1:text-xl prose-h2:text-base prose-h2:border-b prose-h2:border-[#2a2d36] prose-h2:pb-2
                              prose-p:text-slate-300 prose-p:leading-relaxed
                              prose-a:text-indigo-400 prose-code:text-emerald-400
                              prose-strong:text-slate-200 prose-blockquote:border-indigo-500
                              prose-li:text-slate-300 prose-li:marker:text-slate-600"
                       (click)="onMarkdownClick($event)">
                    <markdown [data]="markdownBody()"></markdown>
                  </div>
                </div>

                <!-- ── Summary card ── -->
                @if (pageSummary()) {
                  <div class="max-w-3xl w-full mx-auto px-8 pt-4 pb-2">
                    <div class="rounded-xl overflow-hidden border border-indigo-500/25 bg-gradient-to-b from-indigo-500/[0.07] to-transparent">
                      <div class="flex items-center gap-2.5 px-4 py-3 border-b border-indigo-500/15">
                        <svg class="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
                        </svg>
                        <span class="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">สรุปสำคัญ</span>
                      </div>
                      <div class="px-5 py-4 prose prose-invert prose-sm max-w-none
                                  prose-p:text-slate-300 prose-p:leading-relaxed
                                  prose-li:text-slate-300 prose-li:marker:text-indigo-400
                                  prose-strong:text-slate-200 prose-headings:text-slate-200">
                        <markdown [data]="pageSummary()"></markdown>
                      </div>
                    </div>
                  </div>
                }

                <!-- ── Bottom status bar ── -->
                <div class="mt-auto border-t border-[#2a2d36] px-8 py-2.5 max-w-3xl w-full mx-auto
                            flex items-center gap-4 text-[10px] text-slate-600 select-none">
                  @if (backlinks().length > 0) {
                    <button (click)="showBacklinks.set(!showBacklinks())"
                      class="flex items-center gap-1 hover:text-slate-400 transition-colors">
                      <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656"/>
                      </svg>
                      {{ backlinks().length }} backlink{{ backlinks().length !== 1 ? 's' : '' }}
                    </button>
                    <span class="text-slate-700">·</span>
                  }
                  @if (outgoingLinks().length > 0) {
                    <span class="flex items-center gap-1">
                      <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4"/>
                        <path stroke-linecap="round" stroke-linejoin="round" d="M14 4h6m0 0v6m0-6L10 14"/>
                      </svg>
                      {{ outgoingLinks().length }} link{{ outgoingLinks().length !== 1 ? 's' : '' }}
                    </span>
                    <span class="text-slate-700">·</span>
                  }
                  <span>{{ wordCount() }} words</span>
                  <span class="text-slate-700">·</span>
                  <span>{{ charCount() }} characters</span>
                </div>

                <!-- Backlinks popover -->
                @if (showBacklinks() && backlinks().length > 0) {
                  <div class="mx-8 mb-4 max-w-3xl w-full self-center">
                    <div class="border border-[#2a2d36] rounded-lg overflow-hidden">
                      <div class="px-3 py-2 bg-[#1a1c22] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Backlinks
                      </div>
                      <div class="divide-y divide-[#2a2d36]">
                        @for (p of backlinks(); track p.slug) {
                          <button (click)="openPage(p.slug)"
                            class="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/[0.03] transition-colors">
                            <svg class="w-3 h-3 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                              <path stroke-linecap="round" stroke-linejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/>
                            </svg>
                            <span class="text-xs text-indigo-400">{{ p.title }}</span>
                          </button>
                        }
                      </div>
                    </div>
                  </div>
                }

                <!-- Outgoing links section (compact) -->
                @if (outgoingLinks().length > 0) {
                  <div class="mx-8 mb-6 max-w-3xl w-full self-center">
                    <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-600 mb-2">ลิงก์จากหน้านี้</p>
                    <div class="flex flex-wrap gap-1.5">
                      @for (p of outgoingLinks(); track p.slug) {
                        <button (click)="openPage(p.slug)"
                          class="text-xs px-2.5 py-1 rounded-full bg-indigo-500/10 text-indigo-400
                                 border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors">
                          {{ p.title }}
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>
            }
          </div>
        } @else {
          <!-- Empty state -->
          <div class="flex flex-col items-center justify-center h-full text-slate-600 gap-3 select-none">
            <svg class="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/>
            </svg>
            <span class="text-sm">เลือกหน้า Wiki หรือสร้างหน้าใหม่</span>
          </div>
        }

        @if (wiki.error()) {
          <div class="mx-4 mb-4 bg-red-500/10 border border-red-500/20 rounded-lg p-3 text-red-400 text-xs">
            {{ wiki.error() }}
          </div>
        }
      </div>

      <!-- Delete confirmation overlay -->
      @if (pendingDeleteSlug()) {
        <div class="fixed inset-0 bg-black/60 flex items-center justify-center z-50" (click)="cancelDelete()">
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 max-w-sm mx-4 shadow-2xl" (click)="$event.stopPropagation()">
            <h3 class="text-sm font-semibold text-slate-200 mb-2">ยืนยันการลบ</h3>
            <p class="text-xs text-slate-400 mb-4">
              ต้องการลบหน้า <span class="text-red-400 font-medium">{{ pendingDeleteSlug() }}</span> หรือไม่?<br>
              <span class="text-slate-500">ไฟล์จะถูกลบออกจากเครื่องถาวร ไม่สามารถกู้คืนได้</span>
            </p>
            <div class="flex justify-end gap-2">
              <button (click)="cancelDelete()"
                class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                ยกเลิก
              </button>
              <button (click)="executeDelete()"
                class="text-xs bg-red-600 hover:bg-red-500 text-white px-4 py-1.5 rounded-lg transition-colors">
                ลบถาวร
              </button>
            </div>
          </div>
        </div>
      }

      <!-- ── VS Code Instructions Export overlay ── -->
      @if (showExportPanel()) {
        <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50"
             (click)="onExportBackdropClick()">
          <div class="bg-[#1e2028] border border-[#2a2d36] rounded-2xl p-6 max-w-lg w-full mx-4 shadow-2xl"
               (click)="$event.stopPropagation()">

            @if (instrExport.progress().status === 'idle') {
              <!-- Confirm -->
              <div class="flex items-start gap-3 mb-5">
                <div class="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30
                            flex items-center justify-center shrink-0">
                  <svg class="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"/>
                  </svg>
                </div>
                <div class="flex-1">
                  <h3 class="text-sm font-semibold text-slate-200">Export Wiki → VS Code Instructions</h3>
                  <p class="text-xs text-slate-400 mt-1 leading-relaxed">
                    AI แปลง Wiki {{ wiki.contentPages().length }} หน้า
                    เป็น <code class="text-indigo-300">.instructions.md</code> files
                    สำหรับ GitHub Copilot Chat (อ่านโดยอัตโนมัติผ่าน chat.instructionsFilesLocations)
                  </p>
                </div>
              </div>

              <!-- Output path -->
              <div class="mb-4">
                <label class="text-[11px] text-slate-500 font-medium uppercase tracking-wider">Output folder</label>
                <input [(ngModel)]="exportPathInput"
                  placeholder="เว้นว่าง = ~/Documents/AI-Context/"
                  class="mt-1.5 w-full bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-1.5 text-xs text-slate-200
                         font-mono placeholder-slate-700 outline-none focus:border-indigo-500 transition-colors"/>
              </div>

              <!-- Mode -->
              <div class="bg-[#16181d] rounded-lg px-4 py-3 mb-5 text-[11px] text-slate-500 space-y-2">
                <div class="flex items-center gap-2">
                  <span class="text-indigo-400">→</span>
                  Round 1: AI จัดหมวดหมู่ทุกหน้า ไปยัง tech-stack buckets
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-indigo-400">→</span>
                  Round 2: Generate <code>.instructions.md</code> พร้อม <code>applyTo</code> glob ต่อ bucket
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-indigo-400">→</span>
                  เขียน output ลง <code>~/Documents/AI-Context/</code>
                </div>
              </div>

              <div class="flex justify-end gap-2">
                <button (click)="showExportPanel.set(false)"
                  class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400
                         hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                  ยกเลิก
                </button>
                <button (click)="startExport('incremental')"
                  class="text-xs bg-[#1e2028] border border-indigo-500/40 text-indigo-400
                         hover:bg-indigo-500/15 px-4 py-1.5 rounded-lg transition-colors">
                  Update (ผสานไฟล์เดิม)
                </button>
                <button (click)="startExport('fresh')"
                  class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5
                         rounded-lg transition-colors flex items-center gap-1.5">
                  <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
                  </svg>
                  Export Fresh
                </button>
              </div>

            } @else if (instrExport.progress().status !== 'done' && instrExport.progress().status !== 'error') {
              <!-- Progress -->
              <div class="flex flex-col gap-4">
                <div class="flex items-center gap-3">
                  <svg class="animate-spin w-5 h-5 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  <p class="text-sm font-medium text-slate-200">{{ instrExport.progress().message }}</p>
                </div>
                @if (instrExport.progress().totalFiles > 0) {
                  <div>
                    <div class="flex justify-between text-[10px] text-slate-600 mb-1">
                      <span>{{ instrExport.progress().filesWritten }} / {{ instrExport.progress().totalFiles }} ไฟล์</span>
                      <span>{{ instrExport.progress().mode === 'incremental' ? 'Incremental' : 'Fresh' }}</span>
                    </div>
                    <div class="h-1.5 bg-[#2a2d36] rounded-full overflow-hidden">
                      <div class="h-full bg-indigo-500 rounded-full transition-all"
                           [style.width.%]="instrExport.progress().totalFiles > 0 ? (instrExport.progress().filesWritten / instrExport.progress().totalFiles) * 100 : 0"></div>
                    </div>
                  </div>
                }
                <!-- Classification report (shown while generating) -->
                @if (instrExport.progress().classificationReport.length > 0) {
                  <div class="bg-[#16181d] rounded-lg p-3 text-[10px] text-slate-500 max-h-28 overflow-y-auto">
                    <p class="text-indigo-300 font-medium mb-1.5">Classification report</p>
                    @for (row of instrExport.progress().classificationReport; track row.filename) {
                      <div class="flex items-center justify-between gap-2 py-0.5">
                        <span class="font-mono truncate text-slate-400">{{ row.filename }}</span>
                        <span class="text-slate-600 shrink-0">{{ row.ruleCount }} rules</span>
                      </div>
                    }
                  </div>
                }
              </div>

            } @else if (instrExport.progress().status === 'done') {
              <!-- Done -->
              <div class="flex flex-col gap-4">
                <div class="flex items-start gap-3">
                  <div class="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/30
                              flex items-center justify-center shrink-0 mt-0.5">
                    <svg class="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                    </svg>
                  </div>
                  <div>
                    <p class="text-sm font-medium text-slate-200">สร้าง Instructions เรียบร้อย!</p>
                    <p class="text-xs text-slate-400 mt-0.5">{{ instrExport.progress().message }}</p>
                    @if (instrExport.progress().outputPath) {
                      <p class="text-[10px] text-slate-600 mt-1 font-mono break-all">{{ instrExport.progress().outputPath }}</p>
                    }
                  </div>
                </div>

                <!-- Classification table -->
                @if (instrExport.progress().classificationReport.length > 0) {
                  <div class="bg-[#16181d] rounded-lg overflow-hidden">
                    <div class="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-indigo-300 border-b border-[#2a2d36]">
                      Generated files
                    </div>
                    <div class="max-h-36 overflow-y-auto divide-y divide-[#2a2d36]">
                      @for (row of instrExport.progress().classificationReport; track row.filename) {
                        <div class="flex items-center justify-between gap-3 px-3 py-1.5 text-[10px]">
                          <span class="font-mono text-slate-300 truncate">{{ row.filename }}</span>
                          <span class="text-slate-600 shrink-0">{{ row.ruleCount }} rules</span>
                        </div>
                      }
                    </div>
                  </div>
                }

                <!-- VS Code setup hint -->
                <div class="bg-indigo-500/[0.07] border border-indigo-500/20 rounded-lg px-3 py-2.5 text-[11px] text-slate-400">
                  <p class="text-indigo-300 font-medium mb-1">เปิดใช้ใน VS Code</p>
                  <p>Settings → search <code class="text-emerald-400">instructionsFilesLocations</code> → Add Item:</p>
                  <p class="font-mono text-emerald-400 mt-1 break-all">{{ instrExport.progress().outputPath }}</p>
                </div>

                @if (instrExport.progress().reviewItems.length > 0) {
                  <div class="bg-amber-500/[0.07] border border-amber-500/20 rounded-lg px-3 py-2 text-[10px] text-slate-500">
                    <p class="text-amber-400 font-medium mb-1">ต้องตรวจ ({{ instrExport.progress().reviewItems.length }} items → _review.md)</p>
                    @for (item of instrExport.progress().reviewItems.slice(0, 3); track $index) {
                      <p class="truncate">· {{ item }}</p>
                    }
                  </div>
                }

                <div class="flex justify-end gap-2">
                  <button (click)="openInstructionsFolder()"
                    class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400
                           hover:text-slate-200 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5">
                    <svg class="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                    </svg>
                    เปิดโฟลเดอร์
                  </button>
                  <button (click)="closeExportPanel()"
                    class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-1.5 rounded-lg transition-colors">
                    เรียบร้อย
                  </button>
                </div>
              </div>

            } @else if (instrExport.progress().status === 'error') {
              <!-- Error -->
              <div class="flex flex-col gap-4">
                <div class="flex items-center gap-2 text-red-400">
                  <svg class="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                  </svg>
                  <span class="text-sm font-medium">เกิดข้อผิดพลาด</span>
                </div>
                <p class="text-xs text-slate-500 break-words">{{ instrExport.progress().message }}</p>
                <div class="flex justify-end gap-2">
                  <button (click)="closeExportPanel()"
                    class="text-xs bg-[#0d0d0f] border border-[#2a2d36] text-slate-400
                           hover:text-slate-200 px-4 py-1.5 rounded-lg transition-colors">
                    ปิด
                  </button>
                  <button (click)="startExport('fresh')"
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
export class WikiComponent implements OnInit {
  searchQuery = '';
  editContent = '';

  readonly editing = signal(false);
  readonly dirty = signal(false);
  readonly pendingDeleteSlug = signal<string | null>(null);
  readonly renamingSlug = signal(false);
  readonly renameError = signal('');
  readonly propertiesOpen = signal(true);
  readonly showExportPanel = signal(false);
  exportPathInput = '';
  readonly showBacklinks = signal(false);
  renameValue = '';

  readonly displayPages = computed(() => this.wiki.contentPages());

  readonly parsedContent = computed(() => {
    const page = this.wiki.activePage();
    if (!page) return { meta: {}, body: '' };
    return parseFrontmatter(page.content);
  });

  readonly frontmatter = computed(() => this.parsedContent().meta);
  readonly markdownBody = computed(() => {
    const body = this.parsedContent().body;
    const pages = this.wiki.pages(); // all pages for link resolution
    const pageMap = new Map(pages.map((p) => [p.slug, p.title]));
    // Transform provenance markers into styled HTML spans
    // Transform [[slug]] wikilinks into clickable anchors
    return body
      .replaceAll('[S]', '<span class="lr-prov lr-prov-s" title="Sourced">S</span>')
      .replaceAll('[I]', '<span class="lr-prov lr-prov-i" title="Inferred">I</span>')
      .replaceAll('[!]', '<span class="lr-prov lr-prov-c" title="Conflict">!</span>')
      .replace(/\[\[([^\]]+)\]\]/g, (_, inner: string) => {
        const slug = this.wiki.generateSlug(inner);
        const title = pageMap.get(slug) ?? inner;
        const cls = pageMap.has(slug) ? 'wiki-link' : 'wiki-link wiki-link-missing';
        // Use href with safe hash prefix — avoids Angular sanitizer stripping data-* attributes
        return `<a class="${cls}" href="#wiki/${slug}">${title}</a>`;
      });
  });

  readonly wordCount = computed(() => {
    const body = this.parsedContent().body;
    return body.trim().split(/\s+/).filter(Boolean).length;
  });

  readonly charCount = computed(() => this.parsedContent().body.length);

  readonly hasProperties = computed(() => {
    const m = this.frontmatter();
    return !!(m.type || m.provenance || m.tags?.length || m.sources?.length ||
      m.author || m.source || m.description ||
      Object.keys(m).some((k) => !KNOWN_FIELDS.has(k) && k !== 'title'));
  });

  readonly propertyCount = computed(() => {
    const m = this.frontmatter();
    let count = 0;
    if (m.type) count++;
    if (m.provenance) count++;
    if (m.author) count++;
    if (m.source) count++;
    if (m.description) count++;
    if (m.tags?.length) count++;
    if (m.sources?.length) count++;
    count++; // updated always shown
    count += Object.keys(m).filter((k) => !KNOWN_FIELDS.has(k) && k !== 'title').length;
    return count;
  });

  readonly extraFields = computed(() => {
    const m = this.frontmatter();
    return Object.entries(m)
      .filter(([k]) => !KNOWN_FIELDS.has(k) && k !== 'title')
      .map(([key, value]) => ({ key, value: String(value) }));
  });

  /**
   * Auto-extracts a summary for the current page.
   * Priority: frontmatter.summary > dedicated summary section > 4+ bullet points
   */
  readonly pageSummary = computed((): string => {
    const m = this.frontmatter();
    if (m.summary) return m.summary;
    const body = this.parsedContent().body;
    // Look for a dedicated summary/สรุป section
    const sectionRegex = /##\s+(?:\u0e2a\u0e23\u0e38\u0e1b\S*|Summary|Key Takeaways)\s*\n([\s\S]*?)(?=\n##|\s*$)/i;
    const sectionMatch = sectionRegex.exec(body);
    if (sectionMatch?.[1]?.trim()) {
      return sectionMatch[1].trim();
    }
    // Extract first bullets if there are enough to form a meaningful TL;DR
    const bullets = body.match(/^[-*+]\s+.+$/gm) ?? [];
    if (bullets.length >= 4) {
      return bullets.slice(0, 6).join('\n');
    }
    return '';
  });

  readonly outgoingLinks = computed(() => {
    const content = this.wiki.activePage()?.content ?? '';
    const pageMap = new Map(this.wiki.pages().map((p) => [p.slug, p]));
    return [...new Set(this.wiki.extractLinks(content))]
      .map((slug) => pageMap.get(slug))
      .filter((p): p is import('../../services/wiki.service').WikiMeta => !!p);
  });

  readonly backlinks = computed(() => {
    const activeSlug = this.wiki.activePage()?.slug;
    if (!activeSlug) return [];
    return this.wiki.contentPages().filter((p) => {
      const content = this.wiki._contentCache.get(p.slug) ?? '';
      return this.wiki.extractLinks(content).includes(activeSlug);
    });
  });

  constructor(
    public readonly wiki: WikiService,
    public readonly skillExport: SkillExportService,
    public readonly instrExport: InstructionsExportService,
  ) {}

  private readonly route = inject(ActivatedRoute);

  ngOnInit(): void {
    void this.wiki.listPages().then(() => {
      void this.wiki.ensureSystemPages();
      const pageSlug =
        this.route.snapshot.queryParamMap.get('page') ??
        this.route.snapshot.queryParamMap.get('slug');
      if (pageSlug) {
        void this.openPage(pageSlug);
      }
    });
  }

  async openPage(slug: string): Promise<void> {
    if (this.dirty()) {
      await this.save();
    }
    await this.wiki.loadPage(slug);
    this.editContent = this.wiki.activePage()?.content ?? '';
    this.editing.set(false);
    this.dirty.set(false);
  }

  async createPage(): Promise<void> {
    const slug = 'new-page-' + Date.now();
    const content = '# New Page\n\nWrite your content here.\n';
    await this.wiki.savePage(slug, content);
    await this.wiki.loadPage(slug);
    this.editContent = content;
    this.editing.set(true);
    this.dirty.set(false);
  }

  async deletePage(slug: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.wiki.deletePage(slug);
  }

  confirmDelete(slug: string, event: Event): void {
    event.stopPropagation();
    this.pendingDeleteSlug.set(slug);
  }

  cancelDelete(): void {
    this.pendingDeleteSlug.set(null);
  }

  async executeDelete(): Promise<void> {
    const slug = this.pendingDeleteSlug();
    if (!slug) return;
    this.pendingDeleteSlug.set(null);
    await this.wiki.deletePage(slug);
  }

  toggleEdit(): void {
    if (this.editing() && this.dirty()) {
      void this.save();
    }
    this.editing.update((v) => !v);
    if (this.editing()) {
      this.editContent = this.wiki.activePage()?.content ?? '';
    }
  }

  startEdit(): void {
    this.editContent = this.wiki.activePage()?.content ?? '';
    this.editing.set(true);
    this.dirty.set(false);
  }

  cancelEdit(): void {
    this.editing.set(false);
    this.dirty.set(false);
  }

  onContentChange(): void {
    this.dirty.set(this.editContent !== this.wiki.activePage()?.content);
  }

  async save(): Promise<void> {
    const page = this.wiki.activePage();
    if (!page) return;
    await this.wiki.savePage(page.slug, this.editContent);
    this.dirty.set(false);
    this.editing.set(false);
  }

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  async onSearch(query: string): Promise<void> {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (!query.trim()) {
      this.wiki.searchResults.set([]);
      return;
    }
    this.searchTimer = setTimeout(() => {
      void this.wiki.search(query);
    }, 300);
  }

  clearSearch(): void {
    this.searchQuery = '';
    this.wiki.searchResults.set([]);
  }

  formatDate(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  highlightSnippet(snippet: string): string {
    if (!this.searchQuery.trim()) return snippet;
    const escaped = this.searchQuery.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    const regex = new RegExp(`(${escaped})`, 'gi');
    return snippet.replace(regex, '<mark class="bg-indigo-500/30 text-indigo-300 rounded px-0.5">$1</mark>');
  }

  onMarkdownClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    const link = target.closest('.wiki-link') as HTMLAnchorElement | null;
    if (link) {
      event.preventDefault();
      const href = link.getAttribute('href') ?? '';
      const slug = href.replace('#wiki/', '');
      if (!slug) return;

      const isMissing = link.classList.contains('wiki-link-missing');
      if (isMissing) {
        void this.createPageFromLink(slug, link.textContent ?? slug);
      } else {
        void this.openPage(slug);
      }
    }
  }

  async createPageFromLink(slug: string, displayTitle: string): Promise<void> {
    const title = displayTitle.trim() || slug;
    const content = `---\ntitle: ${title}\ntags: []\ntype: concept\nprovenance: inferred\n---\n# ${title}\n\n*หน้านี้ถูกสร้างจาก wiki-link อัตโนมัติ ยังไม่มีเนื้อหา*\n`;
    await this.wiki.savePage(slug, content, true);
    await this.wiki.loadPage(slug);
    this.editContent = this.wiki.activePage()?.content ?? '';
    this.editing.set(true);
    this.dirty.set(false);
  }

  openWikiFolder(): void {
    void invoke('open_wiki_folder');
  }

  startExport(mode: ExportMode = 'fresh'): void {
    if (this.exportPathInput.trim()) {
      this.instrExport.setOutputPath(this.exportPathInput.trim());
    }
    this.instrExport.exportAll(mode).catch(() => null);
  }

  closeExportPanel(): void {
    this.showExportPanel.set(false);
    this.instrExport.reset();
  }

  onExportBackdropClick(): void {
    const status = this.instrExport.progress().status;
    if (status === 'idle' || status === 'done' || status === 'error') {
      this.closeExportPanel();
    }
  }

  openInstructionsFolder(): void {
    void invoke('open_instructions_folder');
  }

  openSkillsFolder(): void {
    void invoke('open_skills_folder');
  }

  startRename(): void {
    this.renameValue = this.wiki.activePage()?.slug ?? '';
    this.renameError.set('');
    this.renamingSlug.set(true);
  }

  cancelRename(): void {
    this.renamingSlug.set(false);
    this.renameError.set('');
  }

  async confirmRename(): Promise<void> {
    const oldSlug = this.wiki.activePage()?.slug;
    const newSlug = this.wiki.generateSlug(this.renameValue);
    if (!oldSlug || !newSlug || oldSlug === newSlug) {
      this.cancelRename();
      return;
    }
    try {
      await invoke('rename_wiki_page', { oldSlug, newSlug });
      this.renamingSlug.set(false);
      this.renameError.set('');
      await this.wiki.listPages();
      await this.wiki.loadPage(newSlug);
    } catch (e) {
      this.renameError.set(String(e));
    }
  }
}
