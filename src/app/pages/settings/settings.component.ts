import { Component, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AIService, AIProvider, OllamaModel } from '../../services/ai.service';
import { SoundService } from '../../services/sound.service';
import { TTSService, DeliveryMode } from '../../services/tts.service';

@Component({
  selector: 'lr-settings',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="flex flex-col gap-6 max-w-lg h-full overflow-auto p-6">
      <div>
        <h2 class="text-lg font-semibold text-slate-100">Settings</h2>
        <p class="text-xs text-slate-500">ตั้งค่า LittleRule OS</p>
      </div>

      <!-- AI Provider Selector -->
      <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
        <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">AI Provider</h3>
        <div class="flex gap-2">
          <button (click)="switchProvider('gemini')"
            [class]="ai.activeProvider() === 'gemini'
              ? 'flex-1 flex items-center gap-2 justify-center bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-3 text-sm font-medium text-indigo-300 transition-all'
              : 'flex-1 flex items-center gap-2 justify-center bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-3 text-sm font-medium text-slate-400 hover:border-slate-500 transition-all'">
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L1 12l11 10 11-10L12 2zm0 3.27L20.36 12 12 18.73 3.64 12 12 5.27z"/>
            </svg>
            Gemini
          </button>
          <button (click)="switchProvider('deepseek')"
            [class]="ai.activeProvider() === 'deepseek'
              ? 'flex-1 flex items-center gap-2 justify-center bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-3 text-sm font-medium text-indigo-300 transition-all'
              : 'flex-1 flex items-center gap-2 justify-center bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-3 text-sm font-medium text-slate-400 hover:border-slate-500 transition-all'">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z"/>
            </svg>
            DeepSeek
          </button>
          <button (click)="switchProvider('ollama')"
            [class]="ai.activeProvider() === 'ollama'
              ? 'flex-1 flex items-center gap-2 justify-center bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-3 text-sm font-medium text-indigo-300 transition-all'
              : 'flex-1 flex items-center gap-2 justify-center bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-3 text-sm font-medium text-slate-400 hover:border-slate-500 transition-all'">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2"/>
            </svg>
            Ollama (Local)
          </button>
        </div>
      </div>

      <!-- Gemini settings -->
      @if (ai.activeProvider() === 'gemini') {
        <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
          <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">Gemini API Key</h3>
          <div class="flex gap-2">
            <input
              [type]="showApiKey() ? 'text' : 'password'"
              [ngModel]="ai.geminiApiKey()"
              (ngModelChange)="ai.setGeminiApiKey($event)"
              placeholder="AIzaSy..."
              class="flex-1 bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors font-mono"
            />
            <button (click)="showApiKey.set(!showApiKey())"
              class="text-slate-500 hover:text-slate-300 px-2 transition-colors" title="แสดง/ซ่อน">
              @if (showApiKey()) {
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/>
                </svg>
              } @else {
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                  <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                </svg>
              }
            </button>
          </div>
          @if (!ai.geminiApiKey()) {
            <p class="text-xs text-amber-400/80">
              ⚠ ยังไม่ได้ใส่ API Key — สร้างได้ที่
              <a href="https://aistudio.google.com/apikey" target="_blank" class="underline hover:text-amber-300">Google AI Studio</a>
            </p>
          }

          <!-- Gemini model selector -->
          <div class="border-t border-[#2a2d36] pt-3">
            <label class="text-xs text-slate-500 mb-2 block">Model</label>
            <div class="flex flex-col gap-2">
              @for (m of geminiModels; track m.id) {
                <button
                  (click)="selectModel(m.id)"
                  [class]="ai.activeModel() === m.id
                    ? 'flex items-center justify-between bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-2.5 text-left transition-all'
                    : 'flex items-center justify-between bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-2.5 text-left hover:border-slate-500 transition-all'">
                  <div class="flex items-center gap-3">
                    <div [class]="ai.activeModel() === m.id
                      ? 'w-2 h-2 rounded-full bg-indigo-400 shrink-0'
                      : 'w-2 h-2 rounded-full bg-slate-600 shrink-0'"></div>
                    <div>
                      <p [class]="ai.activeModel() === m.id ? 'text-sm font-medium text-indigo-300' : 'text-sm font-medium text-slate-200'">{{ m.id }}</p>
                      <p class="text-xs text-slate-500">{{ m.desc }}</p>
                    </div>
                  </div>
                  @if (ai.activeModel() === m.id) {
                    <svg class="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                    </svg>
                  }
                </button>
              }
            </div>
          </div>
        </div>
      }

      <!-- DeepSeek settings -->
      @if (ai.activeProvider() === 'deepseek') {
        <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
          <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">DeepSeek API Key</h3>
          <div class="flex gap-2">
            <input
              [type]="showDeepSeekKey() ? 'text' : 'password'"
              [ngModel]="ai.deepseekApiKey()"
              (ngModelChange)="ai.setDeepSeekApiKey($event)"
              placeholder="sk-..."
              class="flex-1 bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-indigo-500 transition-colors font-mono"
            />
            <button (click)="showDeepSeekKey.set(!showDeepSeekKey())"
              class="text-slate-500 hover:text-slate-300 px-2 transition-colors" title="แสดง/ซ่อน">
              @if (showDeepSeekKey()) {
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/>
                </svg>
              } @else {
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                  <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                </svg>
              }
            </button>
          </div>
          @if (!ai.deepseekApiKey()) {
            <p class="text-xs text-amber-400/80">
              ⚠ ยังไม่ได้ใส่ API Key — สร้างได้ที่
              <a href="https://platform.deepseek.com/api_keys" target="_blank" class="underline hover:text-amber-300">DeepSeek Platform</a>
            </p>
          }

          <!-- DeepSeek model selector -->
          <div class="border-t border-[#2a2d36] pt-3">
            <label class="text-xs text-slate-500 mb-2 block">Model</label>
            <div class="flex flex-col gap-2">
              @for (m of deepseekModels; track m.id) {
                <button
                  (click)="selectModel(m.id)"
                  [class]="ai.activeModel() === m.id
                    ? 'flex items-center justify-between bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-2.5 text-left transition-all'
                    : 'flex items-center justify-between bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-2.5 text-left hover:border-slate-500 transition-all'">
                  <div class="flex items-center gap-3">
                    <div [class]="ai.activeModel() === m.id
                      ? 'w-2 h-2 rounded-full bg-indigo-400 shrink-0'
                      : 'w-2 h-2 rounded-full bg-slate-600 shrink-0'"></div>
                    <div>
                      <p [class]="ai.activeModel() === m.id ? 'text-sm font-medium text-indigo-300' : 'text-sm font-medium text-slate-200'">{{ m.id }}</p>
                      <p class="text-xs text-slate-500">{{ m.desc }}</p>
                    </div>
                  </div>
                  @if (ai.activeModel() === m.id) {
                    <svg class="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                    </svg>
                  }
                </button>
              }
            </div>
          </div>
        </div>
      }

      <!-- Ollama Model Selector -->
      @if (ai.activeProvider() === 'ollama') {
        <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">Ollama Models</h3>
            <button (click)="fetchModels()"
              class="text-xs text-slate-500 hover:text-indigo-400 transition-colors flex items-center gap-1">
              <svg class="w-3.5 h-3.5" [class.animate-spin]="loading()" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
              </svg>
              รีเฟรช
            </button>
          </div>

          @if (loading()) {
            <div class="flex items-center gap-2 text-slate-500 text-sm">
              <svg class="animate-spin w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              กำลังโหลด models จาก Ollama...
            </div>
          }

          @if (error()) {
            <div class="bg-red-500/10 border border-red-500/20 rounded-lg p-3 text-red-400 text-xs">
              {{ error() }}<br>
              <span class="text-slate-500">ตรวจสอบว่า Ollama กำลังรันอยู่ที่ localhost:11434</span>
            </div>
          }

          @if (!loading() && models().length > 0) {
            <div class="flex flex-col gap-2">
              @for (model of models(); track model.name) {
                <div
                  [class]="ai.activeModel() === model.name
                    ? 'group flex items-center justify-between bg-indigo-600/20 border border-indigo-500/50 rounded-lg px-4 py-3 transition-all'
                    : 'group flex items-center justify-between bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-4 py-3 hover:border-slate-500 transition-all'">
                  <button class="flex items-center gap-3 flex-1 text-left" (click)="selectModel(model.name)">
                    <div [class]="ai.activeModel() === model.name
                      ? 'w-2 h-2 rounded-full bg-indigo-400 shrink-0'
                      : 'w-2 h-2 rounded-full bg-slate-600 shrink-0'">
                    </div>
                    <div>
                      <p [class]="ai.activeModel() === model.name
                        ? 'text-sm font-medium text-indigo-300'
                        : 'text-sm font-medium text-slate-200'">
                        {{ model.name }}
                      </p>
                      <p class="text-xs text-slate-500">{{ formatSize(model.size) }}</p>
                    </div>
                  </button>
                  <div class="flex items-center gap-2 shrink-0">
                    @if (ai.activeModel() === model.name) {
                      <svg class="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                      </svg>
                    }
                    @if (pendingDeleteModel() === model.name) {
                      <span class="text-xs text-red-400 font-medium">ยืนยัน?</span>
                      <button (click)="confirmDelete(model.name)" (click)="$event.stopPropagation()"
                        class="text-xs bg-red-600 hover:bg-red-500 text-white px-2 py-0.5 rounded transition-colors">
                        ลบ
                      </button>
                      <button (click)="pendingDeleteModel.set('')" (click)="$event.stopPropagation()"
                        class="text-xs text-slate-500 hover:text-slate-300 px-1 transition-colors">
                        ยกเลิก
                      </button>
                    } @else {
                      <button
                        (click)="pendingDeleteModel.set(model.name); $event.stopPropagation()"
                        class="opacity-0 group-hover:opacity-100 text-slate-600 hover:text-red-400 transition-all p-1 rounded"
                        title="ลบ model">
                        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                        </svg>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          }

          @if (!loading() && models().length === 0 && !error()) {
            <p class="text-sm text-slate-500">ไม่พบ model — ลอง pull model ก่อน เช่น <code class="text-indigo-400">ollama pull llama3</code></p>
          }
        </div>
      }

      <!-- Active model indicator -->
      <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <span class="text-xs text-slate-500">Provider</span>
          <span class="text-xs font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded uppercase">
            {{ ai.activeProvider() }}
          </span>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-xs text-slate-500">Model ที่ใช้อยู่</span>
          <span class="text-xs font-mono text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded">
            {{ ai.activeModel() }}
          </span>
        </div>
      </div>

      <!-- Notification Sound -->
      <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
        <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">Notification Sound</h3>

        <!-- Enable toggle -->
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm text-slate-300">เสียงแจ้งเตือน</p>
            <p class="text-xs text-slate-600">เล่นเสียงเมื่อ AI ตอบ หรือ Save Wiki สำเร็จ</p>
          </div>
          <button (click)="sound.setEnabled(!sound.enabled())"
            class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors"
            [class]="sound.enabled() ? 'bg-indigo-600' : 'bg-[#2a2d36]'">
            <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
                  [class]="sound.enabled() ? 'translate-x-6' : 'translate-x-1'">
            </span>
          </button>
        </div>

        <!-- Volume slider -->
        @if (sound.enabled()) {
          <div class="flex flex-col gap-2">
            <div class="flex items-center justify-between text-xs text-slate-500">
              <span>ระดับเสียง</span>
              <span class="font-mono text-slate-400">{{ sound.volume() }}%</span>
            </div>
            <div class="flex items-center gap-3">
              <!-- Mute icon -->
              <svg class="w-4 h-4 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24"
                   stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663
                     12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
              </svg>
              <input type="range" min="0" max="100" step="5"
                [ngModel]="sound.volume()"
                (ngModelChange)="sound.setVolume($event)"
                class="flex-1 h-1.5 rounded-full appearance-none cursor-pointer accent-indigo-500
                       bg-[#0d0d0f]" />
              <!-- Full volume icon -->
              <svg class="w-4 h-4 text-slate-500 shrink-0" fill="none" viewBox="0 0 24 24"
                   stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round"
                  d="M15.536 8.464a5 5 0 010 7.072M12 6v12m-3.536-9.536a5 5 0 000 7.072
                     M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663
                     12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
              </svg>
            </div>
            <!-- Test button -->
            <button (click)="testSound()"
              class="self-start text-xs text-slate-500 hover:text-slate-300 border border-[#2a2d36]
                     hover:border-slate-600 rounded-lg px-3 py-1.5 transition-colors flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/>
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
              ทดสอบเสียง
            </button>
          </div>
        }
      </div>

      <!-- Voice (TTS) — Inworld TTS-2 -->
      <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-4">
        <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">เสียงพูด (Inworld TTS-2)</h3>

        <!-- Enable toggle -->
        <div class="flex items-center justify-between">
          <div>
            <p class="text-sm text-slate-300">ให้นิดหน่อยพูดออกเสียง</p>
            <p class="text-xs text-slate-600">AI จะอ่านคำตอบออกเสียงด้วย Inworld Realtime TTS-2</p>
          </div>
          <button (click)="tts.setEnabled(!tts.enabled())"
            class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors"
            [class]="tts.enabled() ? 'bg-pink-600' : 'bg-[#2a2d36]'">
            <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
                  [class]="tts.enabled() ? 'translate-x-6' : 'translate-x-1'">
            </span>
          </button>
        </div>

        @if (tts.enabled()) {
          <!-- Inworld API key -->
          <div class="flex flex-col gap-1.5">
            <label class="text-xs text-slate-500">Inworld API Key</label>
            <div class="flex gap-2">
              <input
                [type]="showInworldKey() ? 'text' : 'password'"
                [ngModel]="tts.apiKey()"
                (ngModelChange)="tts.setApiKey($event)"
                placeholder="Base64 key จาก Inworld Portal"
                class="flex-1 bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                       placeholder-slate-600 outline-none focus:border-pink-500/50 transition-colors font-mono" />
              <button (click)="showInworldKey.set(!showInworldKey())"
                class="text-slate-500 hover:text-slate-300 px-2 transition-colors" title="แสดง/ซ่อน">
                @if (showInworldKey()) {
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/>
                  </svg>
                } @else {
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                    <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                  </svg>
                }
              </button>
            </div>
            @if (!tts.apiKey()) {
              <p class="text-xs text-amber-400/80">
                ⚠ ยังไม่ได้ใส่ API Key — สร้างได้ที่
                <a href="https://platform.inworld.ai" target="_blank" class="underline hover:text-amber-300">Inworld Portal</a>
              </p>
            }
          </div>

          <!-- Voice ID -->
          <div class="flex flex-col gap-1.5">
            <label class="text-xs text-slate-500">เสียง (Voice ID)</label>
            <input
              [ngModel]="tts.voiceId()"
              (ngModelChange)="tts.setVoiceId($event)"
              placeholder="เช่น Sarah"
              class="bg-[#0d0d0f] border border-[#2a2d36] rounded-lg px-3 py-2 text-sm text-slate-200
                     placeholder-slate-600 outline-none focus:border-pink-500/50 transition-colors" />
            <p class="text-[10px] text-slate-600">TTS-2 พูดได้ทุกภาษารวมถึงไทย — ดูรายชื่อเสียงทั้งหมดที่ Inworld Portal</p>
          </div>

          <!-- Delivery mode -->
          <div class="flex flex-col gap-1.5">
            <label class="text-xs text-slate-500">โหมดการพูด</label>
            <div class="flex gap-2">
              @for (mode of deliveryModes; track mode.id) {
                <button (click)="tts.setDeliveryMode(mode.id)"
                  [class]="tts.deliveryMode() === mode.id
                    ? 'flex-1 text-xs rounded-lg px-3 py-2 bg-pink-600/20 border border-pink-500/50 text-pink-300 font-medium transition-all'
                    : 'flex-1 text-xs rounded-lg px-3 py-2 bg-[#0d0d0f] border border-[#2a2d36] text-slate-400 hover:border-slate-500 transition-all'">
                  {{ mode.label }}
                </button>
              }
            </div>
          </div>

          <!-- Rate -->
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between text-xs text-slate-500">
              <span>ความเร็วในการพูด</span>
              <span class="font-mono text-slate-400">{{ tts.rate() | number:'1.1-1' }}x</span>
            </div>
            <input type="range" min="0.5" max="1.5" step="0.1"
              [ngModel]="tts.rate()"
              (ngModelChange)="tts.setRate($event)"
              class="h-1.5 rounded-full appearance-none cursor-pointer accent-pink-500 bg-[#0d0d0f]" />
          </div>

          <!-- Error banner -->
          @if (tts.error()) {
            <div class="flex items-start gap-2 rounded-lg bg-red-950/40 border border-red-500/30 px-3 py-2 text-xs text-red-300">
              <svg class="w-3.5 h-3.5 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
              </svg>
              <span>{{ tts.error() }}</span>
            </div>
          }

          <!-- Test button -->
          <button (click)="testVoice()"
            [disabled]="tts.isSpeaking()"
            class="self-start text-xs text-slate-500 hover:text-pink-300 border border-[#2a2d36]
                   hover:border-pink-500/40 rounded-lg px-3 py-1.5 transition-colors flex items-center gap-1.5
                   disabled:opacity-40 disabled:cursor-not-allowed">
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M15.536 8.464a5 5 0 010 7.072M18.364 5.636a9 9 0 010 12.728M12 18.5v-13M8.5 15.5l-2 2M8.5 8.5l-2-2"/>
            </svg>
            {{ tts.isSpeaking() ? 'กำลังพูด...' : 'ทดสอบเสียง' }}
          </button>
        }
      </div>

      <!-- About -->
      <div class="bg-[#1e2028] border border-[#2a2d36] rounded-xl p-5 flex flex-col gap-3">
        <h3 class="text-sm font-semibold text-slate-300 uppercase tracking-wider">About</h3>
        <div class="flex flex-col gap-2 text-sm">
          <div class="flex justify-between">
            <span class="text-slate-500">App</span>
            <span class="text-slate-300">LittleRule OS</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500">Version</span>
            <span class="text-slate-300">0.1.0</span>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class SettingsComponent implements OnInit {
  models = signal<OllamaModel[]>([]);
  loading = signal(false);
  error = signal('');
  showApiKey = signal(false);
  showDeepSeekKey = signal(false);
  showInworldKey = signal(false);

  constructor(public ai: AIService, public sound: SoundService, public tts: TTSService) {}

  readonly deliveryModes: { id: DeliveryMode; label: string }[] = [
    { id: 'STABLE', label: 'นิ่ง' },
    { id: 'BALANCED', label: 'สมดุล' },
    { id: 'CREATIVE', label: 'มีอารมณ์' },
  ];

  readonly geminiModels = [
    { id: 'gemini-2.5-flash', desc: 'เร็วที่สุด แนะนำ' },
    { id: 'gemini-2.5-pro', desc: 'ฉลาดที่สุด' },
  ];

  readonly deepseekModels = [
    { id: 'deepseek-v4-pro', desc: 'DeepSeek-V4-Pro — 1.6T params, ฉลาดที่สุด' },
    { id: 'deepseek-v4-flash', desc: 'DeepSeek-V4-Flash — 284B params, เร็ว คุ้มราคา' },
    { id: 'deepseek-chat', desc: 'DeepSeek-V3 — รุ่นเก่า fallback' },
    { id: 'deepseek-reasoner', desc: 'DeepSeek-R1 — คิดลึก ซับซ้อน' },
  ];

  ngOnInit() {
    if (this.ai.activeProvider() === 'ollama') {
      this.fetchModels();
    }
  }

  testSound(): void {
    this.sound.play();
  }

  testVoice(): void {
    this.tts.speak('สวัสดีค่ะ ดิฉันนิดหน่อย เลขาส่วนตัวของคุณค่ะ มีอะไรให้ช่วยไหมคะ');
  }

  switchProvider(provider: AIProvider) {
    this.ai.setProvider(provider);
    if (provider === 'ollama') {
      this.fetchModels();
      // Set a sensible default Ollama model if currently on a cloud model
      if (this.ai.activeModel().startsWith('gemini') || this.ai.activeModel().startsWith('deepseek')) {
        this.ai.setModel('llama3');
      }
    } else if (provider === 'deepseek') {
      if (!this.ai.activeModel().startsWith('deepseek')) {
        this.ai.setModel('deepseek-v4-flash');
      }
    } else if (!this.ai.activeModel().startsWith('gemini')) {
      // Set default Gemini model if currently on an Ollama or DeepSeek model
      this.ai.setModel('gemini-2.5-flash');
    }
  }

  readonly pendingDeleteModel = signal('');

  fetchModels() {
    this.loading.set(true);
    this.error.set('');
    this.ai.listModels().subscribe({
      next: (res) => {
        this.models.set(res.models ?? []);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('เชื่อมต่อ Ollama ไม่ได้');
        this.loading.set(false);
      },
    });
  }

  selectModel(name: string) {
    this.ai.setModel(name);
  }

  confirmDelete(name: string): void {
    this.pendingDeleteModel.set('');
    this.ai.deleteModel(name).subscribe({
      next: () => {
        // If deleted model was active, clear selection
        if (this.ai.activeModel() === name) {
          this.ai.setModel('');
        }
        this.fetchModels();
      },
      error: () => {
        this.error.set(`ลบ model ไม่สำเร็จ — Ollama ยังทำงานอยู่ไหม?`);
      },
    });
  }

  formatSize(bytes: number): string {
    if (bytes >= 1_000_000_000) return (bytes / 1_000_000_000).toFixed(1) + ' GB';
    if (bytes >= 1_000_000) return (bytes / 1_000_000).toFixed(0) + ' MB';
    return (bytes / 1_000).toFixed(0) + ' KB';
  }
}
