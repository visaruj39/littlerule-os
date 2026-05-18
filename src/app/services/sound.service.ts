import { Injectable, signal } from '@angular/core';

const VOLUME_KEY = 'lr-notif-volume';
const SOUND_ENABLED_KEY = 'lr-notif-sound';

@Injectable({ providedIn: 'root' })
export class SoundService {
  private audio: HTMLAudioElement | null = null;

  /** 0–100, persisted in localStorage */
  readonly volume = signal<number>(
    Number(localStorage.getItem(VOLUME_KEY) ?? 80)
  );

  /** Whether sound is enabled at all */
  readonly enabled = signal<boolean>(
    (localStorage.getItem(SOUND_ENABLED_KEY) ?? 'true') === 'true'
  );

  setVolume(value: number): void {
    const clamped = Math.min(100, Math.max(0, Math.round(value)));
    this.volume.set(clamped);
    localStorage.setItem(VOLUME_KEY, String(clamped));
  }

  setEnabled(value: boolean): void {
    this.enabled.set(value);
    localStorage.setItem(SOUND_ENABLED_KEY, String(value));
  }

  /** Play a sound file from the public/sounds/ folder. */
  play(file: string = 'notification.mp3'): void {
    if (!this.enabled()) return;
    try {
      if (!this.audio) {
        this.audio = new Audio();
      }
      this.audio.src = `sounds/${file}`;
      this.audio.volume = this.volume() / 100;
      this.audio.currentTime = 0;
      void this.audio.play();
    } catch {
      // Audio may be blocked before user gesture — silently ignore
    }
  }
}
