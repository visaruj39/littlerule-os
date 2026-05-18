/**
 * TTSService â€” Text-to-Speech with two engines:
 *   1. "webspeech" â€” Web Speech API (offline, OS voices)
 *   2. "edge"      â€” Microsoft Edge TTS neural voices via Tauri Rust backend
 *                    (requires internet; voices: Premwadee, Achara, Niwat, Ariaâ€¦)
 *
 * Settings are persisted in localStorage.
 */
import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

const TTS_ENABLED_KEY     = 'lr-tts-enabled';
const TTS_ENGINE_KEY      = 'lr-tts-engine';
const TTS_VOICE_KEY       = 'lr-tts-voice';       // web speech voice name
const TTS_EDGE_VOICE_KEY  = 'lr-tts-edge-voice';  // edge voice name
const TTS_RATE_KEY        = 'lr-tts-rate';
const TTS_PITCH_KEY       = 'lr-tts-pitch';
const TTS_VOLUME_KEY      = 'lr-tts-volume';

/** Priority list for Web Speech API auto-pick (case-insensitive). */
const PREFERRED_VOICE_HINTS = [
  'premwadee', 'achara', 'pattara', 'nanami', 'zira', 'aria', 'haruka', 'female', 'woman',
];

export type TTSEngine = 'webspeech' | 'edge';

/** Hardcoded list of Edge TTS voices (Thai first, then popular English female). */
export const EDGE_VOICES = [
  { name: 'th-TH-PremwadeeNeural', label: 'Premwadee â€” à¹„à¸—à¸¢ à¸«à¸à¸´à¸‡ (à¹à¸™à¸°à¸™à¸³)', lang: 'th-TH' },
  { name: 'th-TH-AcharaNeural',    label: 'Achara â€” à¹„à¸—à¸¢ à¸«à¸à¸´à¸‡',             lang: 'th-TH' },
  { name: 'th-TH-NiwatNeural',     label: 'Niwat â€” à¹„à¸—à¸¢ à¸Šà¸²à¸¢',              lang: 'th-TH' },
  { name: 'en-US-AriaNeural',      label: 'Aria â€” English Female (Neural)', lang: 'en-US' },
  { name: 'en-US-JennyNeural',     label: 'Jenny â€” English Female',         lang: 'en-US' },
  { name: 'en-US-MichelleNeural',  label: 'Michelle â€” English Female',      lang: 'en-US' },
  { name: 'ja-JP-NanamiNeural',    label: 'Nanami â€” à¸à¸µà¹ˆà¸›à¸¸à¹ˆà¸™ à¸«à¸à¸´à¸‡',         lang: 'ja-JP' },
];

@Injectable({ providedIn: 'root' })
export class TTSService {
  private readonly synth: SpeechSynthesis = globalThis.speechSynthesis;
  private voiceList: SpeechSynthesisVoice[] = [];
  private currentEdgeAudio: HTMLAudioElement | null = null;

  readonly enabled = signal<boolean>(
    (localStorage.getItem(TTS_ENABLED_KEY) ?? 'false') === 'true',
  );

  readonly engine = signal<TTSEngine>(
    (localStorage.getItem(TTS_ENGINE_KEY) as TTSEngine) || 'edge',
  );

  /** Selected Web Speech API voice name ('' = auto). */
  readonly selectedVoiceName = signal<string>(localStorage.getItem(TTS_VOICE_KEY) ?? '');

  /** Selected Edge TTS voice name. */
  readonly edgeVoice = signal<string>(
    localStorage.getItem(TTS_EDGE_VOICE_KEY) ?? 'th-TH-PremwadeeNeural',
  );

  readonly rate   = signal<number>(Number(localStorage.getItem(TTS_RATE_KEY)   ?? 1));
  readonly pitch  = signal<number>(Number(localStorage.getItem(TTS_PITCH_KEY)  ?? 1.1));
  readonly volume = signal<number>(Number(localStorage.getItem(TTS_VOLUME_KEY) ?? 0.9));

  /** All Web Speech API voices (reactive). */
  readonly voices = signal<SpeechSynthesisVoice[]>([]);

  /** True while Edge TTS audio is playing. */
  readonly isSpeaking = signal(false);

  /** Last Edge TTS error message (empty = no error). */
  readonly edgeError = signal<string>('');

  readonly supported = globalThis.window !== undefined && 'speechSynthesis' in globalThis;

  constructor() {
    if (!this.supported) return;
    this.loadVoices();
    this.synth.addEventListener('voiceschanged', () => this.loadVoices());
  }

  private loadVoices(): void {
    this.voiceList = this.synth.getVoices();
    this.voices.set(this.voiceList);
  }

  get speaking(): boolean {
    if (this.engine() === 'edge') return this.isSpeaking();
    return this.supported && this.synth.speaking;
  }

  /** Speak text using the active engine. No-op if disabled. */
  speak(text: string): void {
    if (!this.enabled()) return;
    const cleaned = this.stripMarkdown(text);
    if (!cleaned) return;
    this.stop();
    if (this.engine() === 'edge') {
      this.speakEdge(cleaned);
    } else {
      this.speakWebSpeech(cleaned);
    }
  }

  stop(): void {
    if (this.currentEdgeAudio) {
      this.currentEdgeAudio.pause();
      this.currentEdgeAudio.src = '';
      this.currentEdgeAudio = null;
      this.isSpeaking.set(false);
    }
    if (this.supported) this.synth.cancel();
  }

  // â”€â”€ Edge TTS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  private speakEdge(text: string): void {
    const voice = this.edgeVoice();
    this.isSpeaking.set(true);
    this.edgeError.set('');
    invoke<string>('synthesize_speech', { text, voice })
      .then((b64) => this.playBase64Audio(b64))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[Edge TTS]', msg);
        this.edgeError.set(`Edge TTS ล้มเหลว: ${msg}`);
        this.isSpeaking.set(false);
        // Fallback to Web Speech so user hears something
        this.speakWebSpeech(text);
      });
  }

  private playBase64Audio(base64: string): void {
    if (!base64) { this.isSpeaking.set(false); return; }
    const bytes = Uint8Array.from(atob(base64), (c) => c.codePointAt(0) ?? 0);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    const audio = new Audio(url);
    audio.volume = this.volume();
    this.currentEdgeAudio = audio;
    audio.addEventListener('ended', () => { URL.revokeObjectURL(url); this.isSpeaking.set(false); });
    audio.addEventListener('error', () => { URL.revokeObjectURL(url); this.isSpeaking.set(false); });
    void audio.play();
  }

  // â”€â”€ Web Speech API â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  private speakWebSpeech(text: string): void {
    const chunks = this.splitIntoChunks(text, 200);
    for (const chunk of chunks) {
      const utterance = new SpeechSynthesisUtterance(chunk);
      const voice = this.resolveWebVoice();
      if (voice) utterance.voice = voice;
      utterance.rate   = this.rate();
      utterance.pitch  = this.pitch();
      utterance.volume = this.volume();
      this.synth.speak(utterance);
    }
  }

  private resolveWebVoice(): SpeechSynthesisVoice | null {
    const stored = this.selectedVoiceName();
    if (stored) {
      const exact = this.voiceList.find((v) => v.name === stored);
      if (exact) return exact;
    }
    for (const hint of PREFERRED_VOICE_HINTS) {
      const match = this.voiceList.find((v) => v.name.toLowerCase().includes(hint));
      if (match) return match;
    }
    return this.voiceList[0] ?? null;
  }

  // â”€â”€ Persistence â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  setEnabled(value: boolean): void {
    this.enabled.set(value);
    localStorage.setItem(TTS_ENABLED_KEY, String(value));
    if (!value) this.stop();
  }

  setEngine(value: TTSEngine): void {
    this.engine.set(value);
    localStorage.setItem(TTS_ENGINE_KEY, value);
    this.stop();
  }

  setVoice(name: string): void {
    this.selectedVoiceName.set(name);
    localStorage.setItem(TTS_VOICE_KEY, name);
  }

  setEdgeVoice(name: string): void {
    this.edgeVoice.set(name);
    localStorage.setItem(TTS_EDGE_VOICE_KEY, name);
  }

  setRate(value: number): void {
    const v = Math.min(2, Math.max(0.5, value));
    this.rate.set(v);
    localStorage.setItem(TTS_RATE_KEY, String(v));
  }

  setPitch(value: number): void {
    const v = Math.min(2, Math.max(0.5, value));
    this.pitch.set(v);
    localStorage.setItem(TTS_PITCH_KEY, String(v));
  }

  setVolume(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    this.volume.set(v);
    localStorage.setItem(TTS_VOLUME_KEY, String(v));
  }

  // â”€â”€ Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  private stripMarkdown(text: string): string {
    return text
      .replaceAll(/```[\s\S]*?```/g, 'à¹‚à¸„à¹‰à¸”à¸•à¸±à¸§à¸­à¸¢à¹ˆà¸²à¸‡')
      .replaceAll(/`[^`]+`/g, 'à¹‚à¸„à¹‰à¸”')
      .replaceAll(/#{1,6}\s/g, '')
      .replaceAll(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
      .replaceAll(/_{1,2}([^_]+)_{1,2}/g, '$1')
      .replaceAll(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replaceAll(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replaceAll(/^\s*[-*+]\s/gm, '')
      .replaceAll(/^\s*\d+\.\s/gm, '')
      .replaceAll(/>\s/g, '')
      .replaceAll(/---+/g, '')
      .replaceAll(/\n{2,}/g, ' ')
      .trim();
  }

  private splitIntoChunks(text: string, maxLen: number): string[] {
    if (text.length <= maxLen) return [text];
    const chunks: string[] = [];
    const sentences = text.split(/(?<=[.!?\u3002])\s+/);
    let current = '';
    for (const sentence of sentences) {
      if ((current + ' ' + sentence).trim().length > maxLen) {
        if (current) chunks.push(current.trim());
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
  }
}