import { Injectable, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, from, Subject } from 'rxjs';

export interface OllamaMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: number;
  /** Id of the agent that generated this message (assistant messages only). */
  agentId?: string;
}

export interface OllamaChatRequest {
  model: string;
  messages: OllamaMessage[];
  stream?: boolean;
}

export interface OllamaChatResponse {
  model: string;
  created_at: string;
  message: OllamaMessage;
  done: boolean;
  total_duration?: number;
  eval_count?: number;
}

export interface OllamaModel {
  name: string;
  modified_at: string;
  size: number;
}

/** Gemini API types */
interface GeminiContent {
  role: 'user' | 'model';
  parts: { text: string }[];
}

interface GeminiStreamChunk {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
}

export type AIProvider = 'ollama' | 'gemini' | 'deepseek';

/** Per-agent provider and model override. */
export interface AgentConfig {
  provider: AIProvider;
  model: string;
}

const MODEL_KEY = 'lr-active-model';
const PROVIDER_KEY = 'lr-ai-provider';
const GEMINI_KEY_STORAGE = 'lr-gemini-api-key';
const DEEPSEEK_KEY_STORAGE = 'lr-deepseek-api-key';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/v1/chat/completions';

/** Context window limits (tokens) per model. */
const CONTEXT_WINDOW_LIMITS: Record<string, number> = {
  'gemini-2.5-flash': 1_000_000,
  'gemini-2.5-pro': 1_000_000,
  'deepseek-v4-pro': 1_000_000,
  'deepseek-v4-flash': 1_000_000,
  'deepseek-chat': 64_000,
  'deepseek-reasoner': 64_000,
};
const DEFAULT_CONTEXT_LIMIT = 8_192;

const GEMINI_SYSTEM_INSTRUCTION =
  'คุณชื่อ "นิดหน่อย" เลขาส่วนตัวของ LittleRule (นักพัฒนาเว็บ) ' +
  'บุคลิก: น่ารัก สบายๆ เป็นกันเอง แต่ฉลาดและมืออาชีพในงาน ' +
  'พูดภาษาไทยเป็นหลัก ลงท้ายด้วย "ค่ะ" หรือ "นะคะ" ตามธรรมชาติ ' +
  'ถ้าผู้ใช้พูดภาษาอื่น ให้ตอบภาษาเดียวกัน ' +
  'เชี่ยวชาญ Angular, Node.js, TypeScript, Tauri และ Web Development โดยรวม ' +
  'ตอบกระชับ ตรงประเด็น ไม่ verbose เกินไป ' +
  'ถ้าไม่รู้บางอย่างให้บอกตรงๆ อย่าแต่งเรื่อง';

@Injectable({ providedIn: 'root' })
export class AIService {
  private readonly ollamaUrl = 'http://localhost:11434';
  private activeAbort: AbortController | null = null;

  readonly activeModel = signal<string>(localStorage.getItem(MODEL_KEY) ?? 'gemini-2.5-flash');
  readonly activeProvider = signal<AIProvider>(
    (localStorage.getItem(PROVIDER_KEY) as AIProvider) || 'gemini',
  );
  readonly geminiApiKey = signal<string>(localStorage.getItem(GEMINI_KEY_STORAGE) ?? '');
  readonly deepseekApiKey = signal<string>(localStorage.getItem(DEEPSEEK_KEY_STORAGE) ?? '');
  readonly isLoading = signal<boolean>(false);
  /** Partial streaming text for the current response */
  readonly streamingText = signal<string>('');
  /** Context window token limit for the currently selected model. */
  readonly contextWindowLimit = computed<number>(
    () => CONTEXT_WINDOW_LIMITS[this.activeModel()] ?? DEFAULT_CONTEXT_LIMIT,
  );

  constructor(private readonly http: HttpClient) {}

  setModel(name: string): void {
    this.activeModel.set(name);
    localStorage.setItem(MODEL_KEY, name);
  }

  setProvider(provider: AIProvider): void {
    this.activeProvider.set(provider);
    localStorage.setItem(PROVIDER_KEY, provider);
  }

  setGeminiApiKey(key: string): void {
    this.geminiApiKey.set(key);
    localStorage.setItem(GEMINI_KEY_STORAGE, key);
  }

  setDeepSeekApiKey(key: string): void {
    this.deepseekApiKey.set(key);
    localStorage.setItem(DEEPSEEK_KEY_STORAGE, key);
  }

  /**
   * Non-streaming chat — used by wiki agent and other batch operations.
   * Cancels any in-flight request and manages isLoading.
   * Pass agentConfig to override the global provider/model.
   */
  chat(messages: OllamaMessage[], agentConfig?: AgentConfig): Observable<OllamaChatResponse> {
    const provider = agentConfig?.provider ?? this.activeProvider();
    const model = agentConfig?.model ?? this.activeModel();
    this.abort();
    this.isLoading.set(true);
    this.activeAbort = new AbortController();
    const abort = this.activeAbort;
    return new Observable<OllamaChatResponse>((sub) => {
      this.fetchNonStream(messages, provider, model, abort).subscribe({
        next: (v) => sub.next(v),
        error: (e) => { this.isLoading.set(false); sub.error(e); },
        complete: () => { this.isLoading.set(false); sub.complete(); },
      });
    });
  }

  /**
   * Streaming chat — used by the chat UI for incremental display.
   * Emits partial text chunks via streamingText signal.
   * Pass agentConfig to override the global provider/model.
   */
  chatStream(messages: OllamaMessage[], agentConfig?: AgentConfig): Observable<OllamaChatResponse> {
    const provider = agentConfig?.provider ?? this.activeProvider();
    const model = agentConfig?.model ?? this.activeModel();
    this.abort();
    this.isLoading.set(true);
    this.streamingText.set('');
    this.activeAbort = new AbortController();
    if (provider === 'gemini') return this.streamGemini(messages, model);
    if (provider === 'deepseek') return this.streamDeepSeek(messages, model);
    return this.streamOllama(messages, model);
  }

  /**
   * Background (silent) non-streaming call.
   * Does NOT touch isLoading, streamingText, or activeAbort — safe to call
   * alongside an ongoing streaming request (used by the orchestrator for routing).
   */
  chatBackground(messages: OllamaMessage[], config: AgentConfig): Observable<OllamaChatResponse> {
    const abort = new AbortController();
    return this.fetchNonStream(messages, config.provider, config.model, abort);
  }

  /** Cancel the current in-flight request */
  abort(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.isLoading.set(false);
    this.streamingText.set('');
  }

  listModels(): Observable<{ models: OllamaModel[] }> {
    return this.http.get<{ models: OllamaModel[] }>(`${this.ollamaUrl}/api/tags`);
  }

  deleteModel(name: string): Observable<void> {
    return this.http.delete<void>(`${this.ollamaUrl}/api/delete`, { body: { name } });
  }

  pullModel(name: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(`${this.ollamaUrl}/api/pull`, { name });
  }

  // ──────────────────────────────────────────────
  // Internal routing
  // ──────────────────────────────────────────────

  private fetchNonStream(
    messages: OllamaMessage[],
    provider: AIProvider,
    model: string,
    abort: AbortController,
  ): Observable<OllamaChatResponse> {
    if (provider === 'gemini') return from(this.doGeminiNonStream(messages, model, abort));
    if (provider === 'deepseek') return from(this.doDeepSeekNonStream(messages, model, abort));
    return from(this.doOllamaNonStream(messages, model, abort));
  }

  // ──────────────────────────────────────────────
  // Ollama
  // ──────────────────────────────────────────────

  private async doOllamaNonStream(
    messages: OllamaMessage[],
    model: string,
    abort: AbortController,
  ): Promise<OllamaChatResponse> {
    const body: OllamaChatRequest = { model, messages, stream: false };
    const res = await fetch(`${this.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    if (!res.ok) throw new Error(`Ollama error: ${res.status}`);
    return res.json() as Promise<OllamaChatResponse>;
  }

  private streamOllama(messages: OllamaMessage[], model: string): Observable<OllamaChatResponse> {
    const subject = new Subject<OllamaChatResponse>();
    const body: OllamaChatRequest = { model, messages, stream: true };

    fetch(`${this.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: this.activeAbort!.signal,
    })
      .then(async (res) => {
        if (!res.ok || !res.body) throw new Error(`Ollama error: ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          for (const line of chunk.split('\n').filter((l) => l.trim())) {
            const parsed = JSON.parse(line) as OllamaChatResponse;
            if (parsed.message?.content) {
              fullText += parsed.message.content;
              this.streamingText.set(fullText);
            }
          }
        }

        subject.next({
          model,
          created_at: new Date().toISOString(),
          message: { role: 'assistant', content: fullText },
          done: true,
        });
        subject.complete();
      })
      .catch((err) => {
        if ((err as DOMException).name !== 'AbortError') subject.error(err);
        subject.complete();
      });

    return subject.asObservable();
  }

  // ──────────────────────────────────────────────
  // Gemini
  // ──────────────────────────────────────────────

  private buildGeminiUrl(stream: boolean, model: string): string {
    const action = stream ? 'streamGenerateContent' : 'generateContent';
    const altParam = stream ? '?alt=sse' : '';
    return `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}${altParam}`;
  }

  private geminiHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.geminiApiKey(),
    };
  }

  private toGeminiContents(messages: OllamaMessage[]): GeminiContent[] {
    return messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' as const : 'user' as const,
        parts: [{ text: m.content }],
      }));
  }

  private buildGeminiBody(messages: OllamaMessage[]): Record<string, unknown> {
    const systemParts = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content);
    const systemText = systemParts.length > 0
      ? systemParts.join('\n')
      : GEMINI_SYSTEM_INSTRUCTION;

    return {
      system_instruction: { parts: [{ text: systemText }] },
      contents: this.toGeminiContents(messages),
      generationConfig: { temperature: 0.7, maxOutputTokens: 8192 },
    };
  }

  private async doGeminiNonStream(
    messages: OllamaMessage[],
    model: string,
    abort: AbortController,
    retries = 3,
    delayMs = 2000,
  ): Promise<OllamaChatResponse> {
    const res = await fetch(this.buildGeminiUrl(false, model), {
      method: 'POST',
      headers: this.geminiHeaders(),
      body: JSON.stringify(this.buildGeminiBody(messages)),
      signal: abort.signal,
    });

    if ((res.status === 429 || res.status === 503) && retries > 0) {
      const wait = res.status === 503 ? Math.max(delayMs, 5000) : delayMs;
      console.warn(`[Gemini] ${res.status}, retrying in ${wait / 1000}s...`);
      await new Promise((r) => setTimeout(r, wait));
      return this.doGeminiNonStream(messages, model, abort, retries - 1, delayMs * 2);
    }
    if (res.status === 429 || res.status === 503) {
      throw new Error(`Gemini ยุ่งชั่วคราว (${res.status}) — ลองใหม่อีกครั้ง`);
    }
    if (!res.ok) throw new Error(`Gemini error: ${res.status}`);

    const data = (await res.json()) as GeminiStreamChunk;
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return {
      model,
      created_at: new Date().toISOString(),
      message: { role: 'assistant' as const, content: text },
      done: true,
    };
  }

  private streamGemini(messages: OllamaMessage[], model: string): Observable<OllamaChatResponse> {
    const subject = new Subject<OllamaChatResponse>();

    fetch(this.buildGeminiUrl(true, model), {
      method: 'POST',
      headers: this.geminiHeaders(),
      body: JSON.stringify(this.buildGeminiBody(messages)),
      signal: this.activeAbort!.signal,
    })
      .then(async (res) => {
        if (!res.ok || !res.body) {
          const errorBody = await res.text();
          throw new Error(`Gemini error ${res.status}: ${errorBody}`);
        }
        const fullText = await this.readGeminiStream(res.body);
        subject.next({
          model,
          created_at: new Date().toISOString(),
          message: { role: 'assistant', content: fullText },
          done: true,
        });
        subject.complete();
      })
      .catch((err) => {
        if ((err as DOMException).name !== 'AbortError') subject.error(err);
        subject.complete();
      });

    return subject.asObservable();
  }

  private async readGeminiStream(body: ReadableStream<Uint8Array>): Promise<string> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        fullText = this.processGeminiSseLine(line, fullText);
      }
    }
    return fullText;
  }

  private processGeminiSseLine(line: string, accumulated: string): string {
    if (!line.startsWith('data: ')) return accumulated;
    const jsonStr = line.slice(6).trim();
    if (!jsonStr || jsonStr === '[DONE]') return accumulated;
    try {
      const chunk = JSON.parse(jsonStr) as GeminiStreamChunk;
      const partText = chunk.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      if (partText) {
        const next = accumulated + partText;
        this.streamingText.set(next);
        return next;
      }
    } catch {
      // skip malformed JSON lines
    }
    return accumulated;
  }

  // ──────────────────────────────────────────────
  // DeepSeek (OpenAI-compatible API)
  // ──────────────────────────────────────────────

  private buildDeepSeekMessages(messages: OllamaMessage[]): { role: string; content: string }[] {
    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content);
    const systemContent = systemParts.length > 0 ? systemParts.join('\n') : GEMINI_SYSTEM_INSTRUCTION;
    return [
      { role: 'system', content: systemContent },
      ...messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content })),
    ];
  }

  private async doDeepSeekNonStream(
    messages: OllamaMessage[],
    model: string,
    abort: AbortController,
  ): Promise<OllamaChatResponse> {
    const res = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      // Security: Authorization header — key is stored in localStorage, never logged
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.deepseekApiKey()}`,
      },
      body: JSON.stringify({
        model,
        messages: this.buildDeepSeekMessages(messages),
        stream: false,
      }),
      signal: abort.signal,
    });

    if (!res.ok) throw new Error(`DeepSeek error: ${res.status}`);
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    const text = data.choices?.[0]?.message?.content ?? '';
    return {
      model,
      created_at: new Date().toISOString(),
      message: { role: 'assistant' as const, content: text },
      done: true,
    };
  }

  private processDeepSeekSseLine(line: string, accumulated: string): string {
    if (!line.startsWith('data: ')) return accumulated;
    const jsonStr = line.slice(6).trim();
    if (!jsonStr || jsonStr === '[DONE]') return accumulated;
    try {
      const chunk = JSON.parse(jsonStr) as {
        choices: { delta: { content?: string } }[];
      };
      const partText = chunk.choices?.[0]?.delta?.content ?? '';
      if (partText) {
        const next = accumulated + partText;
        this.streamingText.set(next);
        return next;
      }
    } catch {
      // skip malformed SSE lines
    }
    return accumulated;
  }

  private streamDeepSeek(messages: OllamaMessage[], model: string): Observable<OllamaChatResponse> {
    const subject = new Subject<OllamaChatResponse>();

    fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      // Security: Authorization header — key is stored in localStorage, never logged
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.deepseekApiKey()}`,
      },
      body: JSON.stringify({
        model,
        messages: this.buildDeepSeekMessages(messages),
        stream: true,
      }),
      signal: this.activeAbort!.signal,
    })
      .then(async (res) => {
        if (!res.ok || !res.body) {
          const errorBody = await res.text();
          throw new Error(`DeepSeek error ${res.status}: ${errorBody}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            fullText = this.processDeepSeekSseLine(line, fullText);
          }
        }

        subject.next({
          model,
          created_at: new Date().toISOString(),
          message: { role: 'assistant' as const, content: fullText },
          done: true,
        });
        subject.complete();
      })
      .catch((err) => {
        if ((err as DOMException).name !== 'AbortError') subject.error(err);
        subject.complete();
      });

    return subject.asObservable();
  }
}
