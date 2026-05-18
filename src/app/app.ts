import { Component, signal, OnInit } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { AIService } from './services/ai.service';
import { SoundService } from './services/sound.service';

interface GpuInfo {
  name: string;
  usage_pct: number;
  temp_c: number;
}

interface SystemHealth {
  cpu_usage: number;
  cpu_temp_c?: number | null;
  memory_used_pct: number;
  gpu?: GpuInfo | null;
}

interface HealthEvent {
  health: SystemHealth;
  has_alert: boolean;
}

@Component({
  selector: 'lr-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, DecimalPipe],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  protected title = 'LittleRule OS';

  readonly healthSummary = signal<SystemHealth | null>(null);
  readonly hasAlert = signal(false);

  private unlisten: UnlistenFn | null = null;

  constructor(protected readonly ai: AIService, private readonly sound: SoundService) {}

  async ngOnInit(): Promise<void> {
    let prevHasAlert = false;
    this.unlisten = await listen<HealthEvent>('system://health', (event) => {
      this.healthSummary.set(event.payload.health);
      this.hasAlert.set(event.payload.has_alert);
      // Play sound only when alert state transitions false → true
      if (event.payload.has_alert && !prevHasAlert) {
        this.sound.play();
      }
      prevHasAlert = event.payload.has_alert;
    });
  }

  ngOnDestroy(): void {
    this.unlisten?.();
  }
}
