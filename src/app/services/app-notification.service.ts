import { Injectable } from '@angular/core';
import { sendNotification } from '@tauri-apps/plugin-notification';
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window';
import { SoundService } from './sound.service';

@Injectable({ providedIn: 'root' })
export class AppNotificationService {
  private windowFocused = true;

  constructor(private readonly sound: SoundService) {
    // Track window focus state
    window.addEventListener('focus', () => {
      this.windowFocused = true;
      // Stop taskbar flashing when user comes back
      void getCurrentWindow().requestUserAttention(null);
    });
    window.addEventListener('blur', () => {
      this.windowFocused = false;
    });
  }

  /**
   * Show OS notification + play sound + flash taskbar
   * only when the window is not focused.
   */
  async notify(title: string, body: string, sound = true): Promise<void> {
    if (this.windowFocused) return;

    if (sound) {
      this.sound.play();
    }

    try {
      await sendNotification({ title, body });
    } catch {
      // Notification may be denied — silently ignore
    }

    try {
      await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
    } catch {
      // Not all platforms support attention requests
    }
  }

  /** For use inside the app (always play sound, no OS notification needed). */
  playSound(): void {
    this.sound.play();
  }

  get isFocused(): boolean {
    return this.windowFocused;
  }
}
