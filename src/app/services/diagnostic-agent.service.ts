/**
 * DiagnosticAgentService
 *
 * Implements an AI Agent loop with Tool Use / Function Calling.
 * Supports both Gemini (native function calling API) and Ollama
 * (models that declare tool_call support, e.g. qwen3, llama3.1+).
 *
 * Security notes:
 * - All tool executions run through Tauri invoke() — no shell injection.
 * - Destructive tools (kill_process, run_sfc_scan) require explicit
 *   human confirmation before being dispatched (enforced in the component).
 * - Agent loop is capped at MAX_TURNS to prevent infinite iteration.
 */
import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { AIService } from './ai.service';

// ── Tauri result types ────────────────────────────────────────────────────────

export interface ProcessEntry {
  pid: number;
  name: string;
  cpu_pct: number;
  mem_mb: number;
  exe: string;
}

export interface EventLogEntry {
  time: string;
  source: string;
  event_id: number;
  message: string;
}

export interface CommandResult {
  exit_code: number;
  stdout: string;
  stderr: string;
}

export interface KillResult {
  pid: number;
  name: string;
  success: boolean;
  error: string | null;
}

// ── Agent state ───────────────────────────────────────────────────────────────

/** A log line shown in the UI while the agent is running. */
export interface AgentStep {
  type: 'thinking' | 'tool_call' | 'tool_result' | 'answer' | 'error';
  text: string;
}

/** A pending destructive action that requires human confirmation. */
export interface PendingAction {
  tool: 'kill_process' | 'run_sfc_scan';
  args: Record<string, unknown>;
  label: string;
  resolve: (confirmed: boolean) => void;
}

// ── Tool definitions ──────────────────────────────────────────────────────────

/** Canonical tool definition shared for both Gemini and Ollama schemas. */
interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

const TOOLS: ToolDef[] = [
  {
    name: 'get_system_health',
    description:
      'Get real-time CPU usage/temperature, RAM usage, disk space, and GPU stats (NVIDIA). Use this first for any "my PC is slow" question.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_top_processes',
    description:
      'List the top 20 running processes sorted by CPU usage. Use to identify which program is consuming the most resources.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_windows_event_errors',
    description:
      'Retrieve the last 50 Error and Critical entries from the Windows System and Application event logs (last 24 hours). Use to find driver crashes, service failures, or disk errors.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'run_sfc_scan',
    description:
      'Run "sfc /scannow" to scan for and report corrupted Windows system files. This takes several minutes and requires UAC elevation. Only suggest this when there is strong evidence of system file corruption.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'kill_process',
    description:
      'Terminate a running process by its PID. Use only when the user explicitly asks to kill a specific process, or when a process is clearly frozen/malicious. Requires human confirmation.',
    parameters: {
      type: 'object',
      properties: {
        pid: { type: 'number', description: 'The Process ID (PID) to kill.' },
        name: { type: 'string', description: 'Human-readable process name for the confirmation dialog.' },
      },
      required: ['pid', 'name'],
    },
  },
];

// ── Gemini function calling types ─────────────────────────────────────────────

interface GeminiFunctionCall {
  name: string;
  args: Record<string, unknown>;
}

interface GeminiPart {
  text?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: {
    name: string;
    response: { content: unknown };
  };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
}

// ── Ollama tool calling types ─────────────────────────────────────────────────

interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
}

// ─────────────────────────────────────────────────────────────────────────────

/** Safely coerce an unknown tool argument to a string. */
function argStr(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/** Safely coerce an unknown tool argument to a number. */
function argNum(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const n = Number(v); return Number.isNaN(n) ? 0 : n; }
  return 0;
}

const MAX_TURNS = 8;
const DIAGNOSTIC_SYSTEM_PROMPT = `You are a Windows PC diagnostic AI for LittleRule OS.
Your job is to investigate the user's system problem by calling the provided tools, then give a clear and actionable diagnosis.

RULES:
1. Always start by gathering data — call get_system_health and get_top_processes for any performance complaint.
2. Call get_windows_event_errors to look for driver/disk/service failures.
3. Only suggest run_sfc_scan if there is strong evidence of corrupted system files in the event logs.
4. Only suggest kill_process if a specific process is clearly the culprit.
5. After gathering data, give a concise diagnosis: what is wrong, why, and how to fix it.
6. Be specific — cite actual numbers (CPU%, process name, error event ID).
7. Respond in the SAME LANGUAGE as the user's question.`;

@Injectable({ providedIn: 'root' })
export class DiagnosticAgentService {
  /** Live step log for the UI progress display. */
  readonly steps = signal<AgentStep[]>([]);
  /** Whether the agent is currently running. */
  readonly running = signal(false);
  /** Final answer text once the agent completes. */
  readonly answer = signal<string>('');
  /** Set when a destructive tool needs human confirmation. */
  readonly pendingAction = signal<PendingAction | null>(null);

  constructor(private readonly ai: AIService) {}

  /** Reset state before a new run. */
  private reset(): void {
    this.steps.set([]);
    this.answer.set('');
    this.pendingAction.set(null);
  }

  private addStep(step: AgentStep): void {
    this.steps.update((s) => [...s, step]);
  }

  /**
   * Main entry point. Run the diagnostic agent for the given user question.
   * Automatically selects Gemini or Ollama based on the active provider.
   */
  async run(userQuestion: string): Promise<void> {
    this.reset();
    this.running.set(true);
    try {
      if (this.ai.activeProvider() === 'gemini') {
        await this.runGeminiAgent(userQuestion);
      } else {
        await this.runOllamaAgent(userQuestion);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.addStep({ type: 'error', text: `เกิดข้อผิดพลาด: ${message}` });
    } finally {
      this.running.set(false);
    }
  }

  // ── Tool dispatcher ───────────────────────────────────────────────────────

  /**
   * Execute a tool by name with validated arguments.
   * Destructive tools (kill_process, run_sfc_scan) first request human
   * confirmation via the pendingAction signal.
   */
  private async executeTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    this.addStep({ type: 'tool_call', text: this.toolCallLabel(name, args) });

    // Destructive tools require human confirmation
    if (name === 'kill_process' || name === 'run_sfc_scan') {
      const confirmed = await this.requestConfirmation(name, args);
      if (!confirmed) {
        return { cancelled: true, reason: 'User cancelled the action.' };
      }
    }

    let result: unknown;
    switch (name) {
      case 'get_system_health':
        result = await invoke('get_system_health');
        break;
      case 'get_top_processes':
        result = await invoke<ProcessEntry[]>('get_top_processes');
        break;
      case 'get_windows_event_errors':
        result = await invoke<EventLogEntry[]>('get_windows_event_errors');
        break;
      case 'run_sfc_scan':
        result = await invoke<CommandResult>('run_sfc_scan');
        break;
      case 'kill_process': {
        const pid = argNum(args['pid']);
        const processName = argStr(args['name']);
        result = await invoke<KillResult>('kill_process', { pid, name: processName });
        break;
      }
      default:
        result = { error: `Unknown tool: ${name}` };
    }

    this.addStep({
      type: 'tool_result',
      text: `${name}: ได้รับข้อมูลแล้ว`,
    });
    return result;
  }

  private toolCallLabel(name: string, args: Record<string, unknown>): string {
    const labels: Record<string, string> = {
      get_system_health: 'กำลังดึงข้อมูล CPU / RAM / GPU...',
      get_top_processes: 'กำลังดึงรายการ Process ที่กิน Resource สูง...',
      get_windows_event_errors: 'กำลังอ่าน Windows Event Log (Error/Critical)...',
      run_sfc_scan: 'กำลังรัน sfc /scannow (อาจใช้เวลาหลายนาที)...',
      kill_process: `กำลังปิด Process: ${argStr(args['name'])} (PID ${argStr(args['pid'])})`,

    };
    return labels[name] ?? `Calling ${name}...`;
  }

  /** Show a pending action and wait for the user to confirm/cancel. */
  private requestConfirmation(
    tool: 'kill_process' | 'run_sfc_scan',
    args: Record<string, unknown>,
  ): Promise<boolean> {
    const labels: Record<string, string> = {
      kill_process: `ยืนยันปิด Process "${argStr(args['name'])}" (PID ${argStr(args['pid'])})?`,

      run_sfc_scan: 'ยืนยันรัน sfc /scannow? (ต้องใช้สิทธิ์ Admin และใช้เวลาหลายนาที)',
    };
    return new Promise<boolean>((resolve) => {
      this.pendingAction.set({
        tool,
        args,
        label: labels[tool],
        resolve,
      });
    });
  }

  /** Call from the UI when the user confirms or cancels a pending action. */
  confirmAction(confirmed: boolean): void {
    const action = this.pendingAction();
    if (!action) return;
    this.pendingAction.set(null);
    action.resolve(confirmed);
  }

  // ── Gemini Agent Loop ─────────────────────────────────────────────────────

  private async runGeminiAgent(userQuestion: string): Promise<void> {
    const apiKey = this.ai.geminiApiKey();
    if (!apiKey) throw new Error('ยังไม่ได้ตั้งค่า Gemini API Key');

    const model = this.ai.activeModel();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    // Convert TOOLS to Gemini function declarations schema
    const functionDeclarations = TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));

    const history: GeminiContent[] = [
      { role: 'user', parts: [{ text: userQuestion }] },
    ];

    this.addStep({ type: 'thinking', text: 'AI กำลังวิเคราะห์คำถาม...' });

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const body = {
        system_instruction: { parts: [{ text: DIAGNOSTIC_SYSTEM_PROMPT }] },
        contents: history,
        tools: [{ function_declarations: functionDeclarations }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 8192 },
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini error ${res.status}: ${errText}`);
      }

      const data = (await res.json()) as GeminiResponse;
      const candidate = data.candidates?.[0];
      if (!candidate?.content?.parts) break;

      const parts = candidate.content.parts;
      const modelContent: GeminiContent = { role: 'model', parts };
      history.push(modelContent);

      // Collect all function calls in this turn
      const functionCalls = parts.filter((p): p is GeminiPart & { functionCall: GeminiFunctionCall } =>
        p.functionCall != null,
      );

      if (functionCalls.length === 0) {
        // No more tool calls — this is the final answer
        const textParts = parts.filter((p) => p.text).map((p) => p.text ?? '');
        const finalText = textParts.join('');
        this.answer.set(finalText);
        this.addStep({ type: 'answer', text: finalText });
        return;
      }

      // Execute all tools in this turn sequentially, build function response parts
      const responseParts: GeminiPart[] = [];
      for (const part of functionCalls) {
        const toolResult = await this.executeTool(part.functionCall.name, part.functionCall.args);
        responseParts.push({
          functionResponse: {
            name: part.functionCall.name,
            response: { content: toolResult },
          },
        });
      }

      history.push({ role: 'user', parts: responseParts });
    }

    this.addStep({ type: 'error', text: 'Agent หยุดก่อนได้คำตอบ (เกิน MAX_TURNS)' });
  }

  // ── Ollama Agent Loop ─────────────────────────────────────────────────────

  private async runOllamaAgent(userQuestion: string): Promise<void> {
    const ollamaUrl = 'http://localhost:11434/api/chat';
    const model = this.ai.activeModel();

    // Convert TOOLS to Ollama tools schema
    const ollamaTools = TOOLS.map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const messages: OllamaMessage[] = [
      { role: 'system', content: DIAGNOSTIC_SYSTEM_PROMPT },
      { role: 'user', content: userQuestion },
    ];

    this.addStep({ type: 'thinking', text: 'AI กำลังวิเคราะห์คำถาม...' });

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await fetch(ollamaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, tools: ollamaTools, stream: false }),
      });

      if (!res.ok) throw new Error(`Ollama error: ${res.status}`);

      const data = (await res.json()) as {
        message: OllamaMessage;
        done: boolean;
      };
      const assistantMsg = data.message;
      messages.push(assistantMsg);

      if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
        // Final text answer
        this.answer.set(assistantMsg.content);
        this.addStep({ type: 'answer', text: assistantMsg.content });
        return;
      }

      // Execute each tool call and push results
      for (const toolCall of assistantMsg.tool_calls) {
        const { name, arguments: toolArgs } = toolCall.function;
        const toolResult = await this.executeTool(name, toolArgs);
        messages.push({
          role: 'tool',
          content: JSON.stringify(toolResult),
        });
      }
    }

    this.addStep({ type: 'error', text: 'Agent หยุดก่อนได้คำตอบ (เกิน MAX_TURNS)' });
  }
}
