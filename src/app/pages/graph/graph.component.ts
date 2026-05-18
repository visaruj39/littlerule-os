import {
  Component,
  OnInit,
  OnDestroy,
  AfterViewInit,
  ElementRef,
  ViewChild,
  inject,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { Router } from '@angular/router';
import ForceGraph from 'force-graph';
import type { ForceGraphGeneric, NodeObject } from 'force-graph';
import { WikiService } from '../../services/wiki.service';
import { invoke } from '@tauri-apps/api/core';

// ── Types ──────────────────────────────────────────────────────────────────

interface KnowledgeNode extends NodeObject {
  label: string;
  degree: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────

function nodeRadius(degree: number): number {
  return 6 + Math.sqrt(degree) * 3.5;
}

function nodeFill(degree: number): string {
  if (degree === 0) return '#334155';   // slate-700
  if (degree <= 2) return '#4f46e5';   // indigo-600
  if (degree <= 5) return '#7c3aed';   // violet-600
  return '#06b6d4';                    // cyan-500 (hub)
}

function nodeGlow(degree: number): string {
  return nodeFill(degree) + '38';     // 22% alpha
}

@Component({
  selector: 'app-graph',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col h-full bg-[#0d0d0f]">

      <!-- Header ────────────────────────────────────────────────────── -->
      <div class="flex items-center justify-between px-4 py-2 border-b border-[#1e2330] shrink-0 z-10">
        <div class="flex items-center gap-2">
          <svg class="w-4 h-4 text-cyan-400" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="4"  r="2.5"/>
            <circle cx="4"  cy="20" r="2.5"/>
            <circle cx="20" cy="20" r="2.5"/>
            <path d="M12 6.5 L4.8 18M12 6.5 L19.2 18"
                  stroke="currentColor" stroke-width="1.5" fill="none"/>
          </svg>
          <span class="text-sm font-medium text-slate-200">Knowledge Graph</span>
          <span class="text-[11px] text-slate-600">
            {{ nodeCount() }} pages &middot; {{ edgeCount() }} links
          </span>
        </div>

        <!-- Legend -->
        <div class="hidden sm:flex items-center gap-3 text-[10px] text-slate-500 mr-4">
          <span class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-[#334155] inline-block"></span>Isolated
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-indigo-600 inline-block"></span>Connected
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full bg-cyan-500 inline-block"></span>Hub
          </span>
        </div>

        <div class="flex items-center gap-2">
          <button (click)="resetView()"
            class="text-xs text-slate-500 hover:text-slate-200 border border-[#1e2330]
                   hover:border-slate-600 rounded px-2.5 py-1 transition-colors">
            Reset view
          </button>
          <button (click)="reload()"
            class="text-xs text-slate-500 hover:text-slate-200 border border-[#1e2330]
                   hover:border-slate-600 rounded px-2.5 py-1 transition-colors">
            Refresh
          </button>
        </div>
      </div>

      <!-- Canvas ─────────────────────────────────────────────────────── -->
      <div class="relative flex-1 overflow-hidden">

        @if (loading()) {
          <div class="absolute inset-0 flex items-center justify-center text-slate-600 text-sm">
            กำลังโหลด...
          </div>
        }

        @if (!loading() && nodeCount() === 0) {
          <div class="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-700">
            <svg class="w-12 h-12 opacity-40" fill="none" viewBox="0 0 24 24"
                 stroke="currentColor" stroke-width="1.2">
              <path stroke-linecap="round" stroke-linejoin="round"
                d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0
                   011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0
                   0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"/>
            </svg>
            <span class="text-sm">ยังไม่มี wiki pages</span>
          </div>
        }

        <div #graphContainer class="w-full h-full"></div>

        <!-- Hover label pill -->
        @if (hoveredLabel()) {
          <div class="absolute bottom-5 left-1/2 -translate-x-1/2 pointer-events-none
                      bg-[#1a1d27]/95 border border-[#2a2d3e] rounded-full
                      px-4 py-1 text-xs text-slate-300 shadow-lg">
            {{ hoveredLabel() }}
          </div>
        }
      </div>
    </div>
  `,
})
export class GraphComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('graphContainer') containerRef!: ElementRef<HTMLDivElement>;

  private readonly wiki = inject(WikiService);
  private readonly router = inject(Router);

  private fg: ForceGraphGeneric<ForceGraph> | null = null;
  private resizeObserver: ResizeObserver | null = null;

  readonly loading = signal(true);
  readonly nodeCount = signal(0);
  readonly edgeCount = signal(0);
  readonly hoveredLabel = signal('');

  // ── Lifecycle ────────────────────────────────────────────────────────

  async ngOnInit(): Promise<void> {
    if (this.wiki.pages().length === 0) {
      await this.wiki.listPages();
    }
    await this.preloadContent();
  }

  ngAfterViewInit(): void {
    this.initGraph();
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.fg?._destructor();
  }

  // ── Helpers ──────────────────────────────────────────────────────────

  private async preloadContent(): Promise<void> {
    await Promise.all(
      this.wiki.pages().map(async (p) => {
        if (!this.wiki._contentCache.has(p.slug)) {
          try {
            const content = await invoke<string>('read_wiki_page', { slug: p.slug });
            this.wiki._contentCache.set(p.slug, content);
          } catch {
            // unreadable page — skip
          }
        }
      }),
    );
  }

  private buildData(): { nodes: KnowledgeNode[]; links: { source: string; target: string }[] } {
    const { nodes: rawNodes, edges } = this.wiki.buildGraph();

    const degreeMap = new Map<string, number>();
    for (const e of edges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    }

    const nodes: KnowledgeNode[] = rawNodes.map((n) => ({
      id: n.id,
      label: n.label,
      degree: degreeMap.get(n.id) ?? 0,
    }));

    return { nodes, links: edges };
  }

  private initGraph(): void {
    const { nodes, links } = this.buildData();
    this.nodeCount.set(nodes.length);
    this.edgeCount.set(links.length);
    this.loading.set(false);

    if (nodes.length === 0) return;

    const el = this.containerRef.nativeElement;

    this.fg = new ForceGraph(el)
      // Data
      .graphData({ nodes, links })
      .nodeId('id')

      // Physics — larger nodes repel more
      .nodeVal((n: NodeObject) => {
        const r = nodeRadius((n as KnowledgeNode).degree);
        return r * r;
      })

      // Custom canvas drawing ──────────────────────────────────────────
      .nodeCanvasObjectMode(() => 'replace')
      .nodeCanvasObject((n: NodeObject, ctx: CanvasRenderingContext2D, globalScale: number) => {
        const kn = n as KnowledgeNode;
        const x = kn.x ?? 0;
        const y = kn.y ?? 0;
        const r = nodeRadius(kn.degree);
        const fill = nodeFill(kn.degree);

        // Glow halo
        ctx.beginPath();
        ctx.arc(x, y, r + 3, 0, 2 * Math.PI);
        ctx.fillStyle = nodeGlow(kn.degree);
        ctx.fill();

        // Main circle
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fillStyle = fill;
        ctx.fill();

        // Inner highlight (radial gradient for depth)
        const grad = ctx.createRadialGradient(
          x - r * 0.3, y - r * 0.3, 0,
          x, y, r,
        );
        grad.addColorStop(0, 'rgba(255,255,255,0.20)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fillStyle = grad;
        ctx.fill();

        // Label (hidden when zoomed too far out)
        if (globalScale >= 0.35) {
          const fontSize = Math.max(11 / globalScale, 2.5);
          ctx.font = `${fontSize}px Inter, ui-sans-serif, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = kn.degree > 0 ? '#94a3b8' : '#475569';
          ctx.fillText(kn.label, x, y + r + 3 / globalScale);
        }
      })

      // Edges ──────────────────────────────────────────────────────────
      .linkColor(() => '#1e2a3a')
      .linkWidth(1.5)
      .linkCurvature(0.25)
      .linkDirectionalParticles(2)
      .linkDirectionalParticleWidth(1.5)
      .linkDirectionalParticleColor(() => '#6366f1')

      // Canvas background
      .backgroundColor('#0d0d0f')

      // Interactions
      .onNodeClick((node: NodeObject) => {
        void this.router.navigate(['/wiki'], { queryParams: { slug: node.id } });
      })
      .onNodeHover((node: NodeObject | null) => {
        this.hoveredLabel.set(node ? (node as KnowledgeNode).label : '');
        el.style.cursor = node ? 'pointer' : 'default';
      })

      .width(el.clientWidth)
      .height(el.clientHeight)
      .d3AlphaDecay(0.015)
      .d3VelocityDecay(0.25);

    // Tune existing D3 forces after construction
    (this.fg.d3Force('charge') as any)?.strength(-350);
    (this.fg.d3Force('link') as any)?.distance(130).strength(0.4);

    // Responsive resize
    this.resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && this.fg) {
        this.fg.width(rect.width).height(rect.height);
      }
    });
    this.resizeObserver.observe(el);

    // Auto zoom-to-fit after D3 physics settles
    setTimeout(() => this.fg?.zoomToFit(600, 60), 800);
  }

  resetView(): void {
    this.fg?.zoomToFit(400, 60);
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.fg?._destructor();
    this.fg = null;
    this.containerRef.nativeElement.innerHTML = '';

    await this.wiki.listPages();
    await this.preloadContent();
    this.initGraph();
  }
}
