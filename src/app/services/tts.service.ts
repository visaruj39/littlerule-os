/**
 * TTSService — Text-to-Speech via Inworld AI Realtime TTS-2.
 *
 * Calls the Inworld REST API (model `inworld-tts-2`) through the Tauri HTTP
 * plugin, so the request runs in the Rust process — no browser CORS, and the
 * API key never travels through a webview network request.
 *
 * Settings are persisted in localStorage.
 */
import { Injectable, signal } from '@angular/core';
import { fetch } from '@tauri-apps/plugin-http';

const ENABLED_KEY  = 'lr-tts-enabled';
const API_KEY      = 'lr-inworld-api-key';
const VOICE_KEY    = 'lr-tts-voice-id';
const RATE_KEY     = 'lr-tts-rate';
const DELIVERY_KEY = 'lr-tts-delivery';
const VOLUME_KEY   = 'lr-tts-volume';

const INWORLD_TTS_URL = 'https://api.inworld.ai/tts/v1/voice';
const INWORLD_MODEL   = 'inworld-tts-2';

/** Inworld rejects a single request whose text exceeds 2000 characters. */
const MAX_CHARS = 1800;

/** TTS-2 delivery modes — how expressive the speech is. */
export type DeliveryMode = 'STABLE' | 'BALANCED' | 'CREATIVE';

interface InworldResponse {
  audioContent?: string;
}

@Injectable({ providedIn: 'root' })
export class TTSService {
  private currentAudio: HTMLAudioElement | null = null;
  /** Bumped on every speak()/stop() so stale chunk loops abort themselves. */
  private playToken = 0;

  readonly enabled = signal<boolean>(
    (localStorage.getItem(ENABLED_KEY) ?? 'false') === 'true',
  );

  /** Inworld API key (the Base64 key string from the Inworld portal). */
  readonly apiKey = signal<string>(localStorage.getItem(API_KEY) ?? '');

  /** Selected Inworld voice id (e.g. "Sarah"). */
  readonly voiceId = signal<string>(localStorage.getItem(VOICE_KEY) ?? 'Sarah');

  /** Speaking rate, 0.5–1.5 (1.0 = normal). */
  readonly rate = signal<number>(Number(localStorage.getItem(RATE_KEY) ?? 1));

  readonly deliveryMode = signal<DeliveryMode>(
    (localStorage.getItem(DELIVERY_KEY) as DeliveryMode) || 'BALANCED',
  );

  /** Playback volume, 0–1. */
  readonly volume = signal<number>(Number(localStorage.getItem(VOLUME_KEY) ?? 0.9));

  /** True while audio is being fetched or played. */
  readonly isSpeaking = signal(false);

  /** Last error message (empty = no error). */
  readonly error = signal<string>('');

  /** Convenience getter used by the chat UI's template. */
  get speaking(): boolean {
    return this.isSpeaking();
  }

  // ── Persistence ────────────────────────────────────────────────────────

  setEnabled(value: boolean): void {
    this.enabled.set(value);
    localStorage.setItem(ENABLED_KEY, String(value));
    if (!value) this.stop();
  }

  setApiKey(value: string): void {
    const v = value.trim();
    this.apiKey.set(v);
    localStorage.setItem(API_KEY, v);
  }

  setVoiceId(value: string): void {
    const v = value.trim();
    this.voiceId.set(v);
    localStorage.setItem(VOICE_KEY, v);
  }

  setRate(value: number): void {
    const v = Math.min(1.5, Math.max(0.5, value));
    this.rate.set(v);
    localStorage.setItem(RATE_KEY, String(v));
  }

  setDeliveryMode(value: DeliveryMode): void {
    this.deliveryMode.set(value);
    localStorage.setItem(DELIVERY_KEY, value);
  }

  setVolume(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    this.volume.set(v);
    localStorage.setItem(VOLUME_KEY, String(v));
  }

  // ── Playback ───────────────────────────────────────────────────────────

  /** Speak text with Inworld TTS-2. No-op if disabled. */
  speak(text: string): void {
    if (!this.enabled()) return;
    const cleaned = this.stripMarkdown(text);
    if (!cleaned) return;

    this.stop();
    const key = this.apiKey().trim();
    if (!key) {
      this.error.set('ยังไม่ได้ใส่ Inworld API Key — ตั้งค่าใน Settings');
      return;
    }

    this.error.set('');
    const token = ++this.playToken;
    const chunks = this.splitIntoChunks(cleaned, MAX_CHARS);
    this.isSpeaking.set(true);
    void this.playChunks(chunks, token);
  }

  stop(): void {
    this.playToken++;
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }
    this.isSpeaking.set(false);
  }

  /** Fetch + play each chunk in order; bails out if the token goes stale. */
  private async playChunks(chunks: string[], token: number): Promise<void> {
    try {
      for (const chunk of chunks) {
        if (token !== this.playToken) return; // superseded by a newer speak()/stop()
        const audioBytes = await this.synthesize(chunk);
        if (token !== this.playToken) return;
        await this.playBytes(audioBytes);
      }
    } catch (err: unknown) {
      if (token === this.playToken) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[Inworld TTS]', msg);
        this.error.set(`Inworld TTS ล้มเหลว: ${msg}`);
      }
    } finally {
      if (token === this.playToken) this.isSpeaking.set(false);
    }
  }

  /** Call the Inworld API for one chunk; returns decoded MP3 bytes. */
  private async synthesize(text: string): Promise<Uint8Array> {
    const res = await fetch(INWORLD_TTS_URL, {
      method: 'POST',
      headers: {
        // The Inworld portal key is already Base64-encoded — pass it verbatim.
        'Authorization': `Basic ${this.apiKey().trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        voiceId: this.voiceId() || 'Sarah',
        modelId: INWORLD_MODEL,
        deliveryMode: this.deliveryMode(),
        audioConfig: {
          audioEncoding: 'MP3',
          speakingRate: this.rate(),
        },
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${detail ? ` — ${detail.slice(0, 200)}` : ''}`);
    }

    const data = (await res.json()) as InworldResponse;
    const b64 = data.audioContent ?? '';
    if (!b64) throw new Error('การตอบกลับไม่มีข้อมูลเสียง');
    return Uint8Array.from(atob(b64), (c) => c.codePointAt(0) ?? 0);
  }

  /** Play MP3 bytes; resolves when playback ends. */
  private playBytes(bytes: Uint8Array): Promise<void> {
    return new Promise<void>((resolve) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
      const audio = new Audio(url);
      audio.volume = this.volume();
      this.currentAudio = audio;

      const cleanup = (): void => {
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.addEventListener('ended', cleanup, { once: true });
      audio.addEventListener('error', cleanup, { once: true });
      void audio.play().catch(cleanup);
    });
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  /** Strip markdown so the spoken text sounds natural. */
  private stripMarkdown(text: string): string {
    return text
      .replaceAll(/```[\s\S]*?```/g, ' โค้ดตัวอย่าง ')
      .replaceAll(/`[^`]+`/g, ' โค้ด ')
      .replaceAll(/#{1,6}\s/g, '')
      .replaceAll(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
      .replaceAll(/_{1,2}([^_]+)_{1,2}/g, '$1')
      .replaceAll(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replaceAll(/^\s*[-*+]\s/gm, '')
      .replaceAll(/^\s*\d+\.\s/gm, '')
      .replaceAll(/>\s/g, '')
      .replaceAll(/-{3,}/g, '')
      .replaceAll(/\n{2,}/g, ' ')
      .trim();
  }

  /** Split text into chunks no longer than maxLen, preferring sentence breaks. */
  private splitIntoChunks(text: string, maxLen: number): string[] {
    if (text.length <= maxLen) return [text];
    const chunks: string[] = [];
    const sentences = text.split(/(?<=[.!?。])\s+/);
    let current = '';

    const flush = (): void => {
      if (current.trim()) chunks.push(current.trim());
      current = '';
    };

    for (const sentence of sentences) {
      if (sentence.length > maxLen) {
        // A single oversized sentence (e.g. unbroken Thai text) — hard-split it.
        flush();
        for (let i = 0; i < sentence.length; i += maxLen) {
          chunks.push(sentence.slice(i, i + maxLen));
        }
        continue;
      }
      if ((`${current} ${sentence}`).trim().length > maxLen) {
        flush();
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    flush();
    return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
  }
}
