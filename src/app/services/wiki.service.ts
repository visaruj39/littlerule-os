import { Injectable, signal, computed, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { AppNotificationService } from './app-notification.service';

export const SYSTEM_SLUGS = new Set(['_schema', '_index', '_log']);

const DEFAULT_SCHEMA_CONTENT = `---
title: Wiki Schema
type: system
---
# LittleRule OS Wiki Schema

## Overview
This wiki is a personal knowledge base maintained collaboratively: AI writes and organizes pages, you direct exploration and curate sources. Manual editing is always available.

## Page Types
- **concept** — An idea, technology, or domain topic
- **person** — A person, entity, or user profile
- **project** — A project, task, or initiative
- **reference** — Links, resources, raw reference material

## Frontmatter Convention
Every page starts with YAML frontmatter:
\`\`\`yaml
---
title: Page Title
tags: [tag1, tag2]
type: concept
provenance: sourced | inferred | mixed
---
\`\`\`

## Provenance Markers (inline)
- [S] — Fact directly from a source
- [I] — AI inference or synthesis
- [!] — Conflicts with existing knowledge

## Cross-linking
Use \`[[page-slug]]\` syntax to link related pages. Cross-links are the connective tissue of the wiki.

## Ingest Workflow
When a source is ingested:
1. Extract key entities and concepts
2. Create or update one page per entity/concept
3. Add \`[[cross-links]]\` between related pages
4. Update \`_index\` catalog
5. Append entry to \`_log\`

## Log Entry Format
\`## [YYYY-MM-DD] operation | Description\`
- Pages: [[slug]] (created/updated)
`;

interface WikiChangeEvent {
  slug: string;
  kind: 'created' | 'modified' | 'deleted';
}

export interface WikiMeta {
  slug: string;
  title: string;
  size: number;
  updated_at: number;
}

export interface WikiSearchHit {
  slug: string;
  title: string;
  snippet: string;
}

export interface WikiPage {
  slug: string;
  title: string;
  content: string;
  updatedAt: number;
}

@Injectable({ providedIn: 'root' })
export class WikiService {
  readonly pages = signal<WikiMeta[]>([]);
  readonly activePage = signal<WikiPage | null>(null);
  readonly searchResults = signal<WikiSearchHit[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly schemaContent = signal('');

  /** All pages except system pages (_schema, _index, _log). */
  readonly contentPages = computed(() => this.pages().filter((p) => !SYSTEM_SLUGS.has(p.slug)));
  /** Only the three system pages when present. */
  readonly systemPages = computed(() => this.pages().filter((p) => SYSTEM_SLUGS.has(p.slug)));

  private unlistenWatcher: UnlistenFn | null = null;
  private _systemPagesEnsured = false;
  private readonly appNotif = inject(AppNotificationService);

  constructor() {
    this.startWatcher();
  }

  private startWatcher(): void {
    listen<WikiChangeEvent>('wiki://changed', (event) => {
      const { slug, kind } = event.payload;

      if (kind === 'deleted') {
        // Remove from list
        this.pages.update((prev) => prev.filter((p) => p.slug !== slug));
        if (this.activePage()?.slug === slug) {
          this.activePage.set(null);
        }
        return;
      }

      // For created/modified: refresh list + reload active page if open
      void this.listPages().then(() => {
        if (this.activePage()?.slug === slug) {
          void this.loadPage(slug);
        }
      });
    }).then((unlisten) => {
      this.unlistenWatcher = unlisten;
    });
  }

  async listPages(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const metas = await invoke<WikiMeta[]>('list_wiki_pages');
      this.pages.set(metas);
      // Preload content cache in background so RAG context is always available
      void this.preloadCache(metas.map((m) => m.slug));
    } catch (e) {
      this.error.set(String(e));
    } finally {
      this.loading.set(false);
    }
  }

  /** Load page content into cache without changing activePage. */
  private async preloadCache(slugs: string[]): Promise<void> {
    for (const slug of slugs) {
      if (this._contentCache.has(slug)) continue;
      try {
        const content = await invoke<string>('read_wiki_page', { slug });
        this._contentCache.set(slug, content);
      } catch { /* ignore individual failures */ }
    }
  }

  async loadPage(slug: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const content = await invoke<string>('read_wiki_page', { slug });
      this._contentCache.set(slug, content);
      const meta = this.pages().find((p) => p.slug === slug);
      this.activePage.set({
        slug,
        title: meta?.title ?? slug,
        content,
        updatedAt: meta?.updated_at ?? Date.now(),
      });
    } catch (e) {
      this.error.set(String(e));
    } finally {
      this.loading.set(false);
    }
  }

  async savePage(slug: string, content: string, silent = false): Promise<WikiMeta> {
    this.error.set('');
    try {
      const saved = await invoke<WikiMeta>('write_wiki_page', { slug, content });
      // Update active page
      this.activePage.set({
        slug: saved.slug,
        title: saved.title,
        content,
        updatedAt: saved.updated_at,
      });
      // Refresh the page list
      await this.listPages();
      // Notify if window is out of focus
      if (!silent) {
        void this.appNotif.notify('📚 LittleRule OS', `บันทึก "${saved.title}" เรียบร้อยแล้วครับ`);
      }
      return saved;
    } catch (e) {
      this.error.set(String(e));
      throw e;
    }
  }

  /** Create _schema, _index, _log if they don't exist yet, then load schema into signal. */
  async ensureSystemPages(): Promise<void> {
    if (this._systemPagesEnsured) return;
    this._systemPagesEnsured = true;
    const slugSet = new Set(this.pages().map((p) => p.slug));
    const tasks: Promise<unknown>[] = [];
    if (!slugSet.has('_schema')) {
      tasks.push(this.savePage('_schema', DEFAULT_SCHEMA_CONTENT, true).catch(() => null));
    }
    if (!slugSet.has('_index')) {
      tasks.push(this.savePage('_index', '---\ntitle: Wiki Index\ntype: system\n---\n# Wiki Index\n\n*Auto-maintained catalog of all wiki pages. Updated on every ingest.*\n', true).catch(() => null));
    }
    if (!slugSet.has('_log')) {
      tasks.push(this.savePage('_log', '---\ntitle: Wiki Log\ntype: system\n---\n# Wiki Log\n\n*Append-only operation log.*\n', true).catch(() => null));
    }
    if (tasks.length > 0) await Promise.allSettled(tasks);
    await this.loadSchemaContent();
  }

  async loadSchemaContent(): Promise<void> {
    try {
      const content = await invoke<string>('read_wiki_page', { slug: '_schema' });
      this._contentCache.set('_schema', content);
      const body = content.replace(/^---[\s\S]*?---\s*/m, '').trim();
      this.schemaContent.set(body);
    } catch { /* silent */ }
  }

  /** Regenerate _index.md from all content pages. */
  async updateIndex(): Promise<void> {
    const pages = this.contentPages();
    const today = new Date().toISOString().slice(0, 10);
    let content = `---\ntitle: Wiki Index\ntype: system\nupdated: ${today}\n---\n# Wiki Index\n\n*${pages.length} page(s) · last updated ${today}*\n\n`;
    const groups = new Map<string, WikiMeta[]>();
    for (const page of pages) {
      const cached = this._contentCache.get(page.slug) ?? '';
      const typeMatch = /^type:\s*(.+)$/m.exec(cached);
      const type = (typeMatch?.[1].trim() ?? 'general').toLowerCase();
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type)!.push(page);
    }
    for (const [type, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      content += `## ${type.charAt(0).toUpperCase() + type.slice(1)}\n\n`;
      for (const p of list.sort((a, b) => a.title.localeCompare(b.title))) {
        content += `- [[${p.slug}]] — ${p.title}\n`;
      }
      content += '\n';
    }
    await this.savePage('_index', content, true).catch(() => null);
  }

  /** Append a timestamped entry to _log.md. */
  async appendLog(entry: string): Promise<void> {
    try {
      const existing = await invoke<string>('read_wiki_page', { slug: '_log' });
      await this.savePage('_log', existing.trimEnd() + '\n\n' + entry, true);
    } catch {
      await this.savePage('_log', `---\ntitle: Wiki Log\ntype: system\n---\n# Wiki Log\n\n${entry}`, true).catch(() => null);
    }
  }

  async deletePage(slug: string): Promise<void> {
    this.error.set('');
    try {
      await invoke('delete_wiki_page', { slug });
      if (this.activePage()?.slug === slug) {
        this.activePage.set(null);
      }
      await this.listPages();
    } catch (e) {
      this.error.set(String(e));
    }
  }

  async search(query: string): Promise<void> {
    if (!query.trim()) {
      this.searchResults.set([]);
      return;
    }
    this.error.set('');
    try {
      const hits = await invoke<WikiSearchHit[]>('search_wiki', { query });
      this.searchResults.set(hits);
    } catch (e) {
      this.error.set(String(e));
    }
  }

  /** Extract [[slug]] wikilinks from markdown content. */
  extractLinks(content: string): string[] {
    const slugs: string[] = [];
    const regex = /\[\[([^\]]+)\]\]/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      slugs.push(this.generateSlug(match[1]));
    }
    return slugs;
  }

  /** Build graph data (nodes + edges) from all loaded pages. */
  buildGraph(): { nodes: { id: string; label: string }[]; edges: { source: string; target: string }[] } {
    const pages = this.pages();
    const nodes = pages.map((p) => ({ id: p.slug, label: p.title }));
    const slugSet = new Set(pages.map((p) => p.slug));
    const edges: { source: string; target: string }[] = [];

    // We need content for each page — use cache from activePage or reload
    // For graph, we read content from the wikilink parser using stored raw content
    for (const page of pages) {
      const content = this._contentCache.get(page.slug) ?? '';
      for (const target of this.extractLinks(content)) {
        if (target !== page.slug && slugSet.has(target)) {
          edges.push({ source: page.slug, target });
        }
      }
    }
    return { nodes, edges };
  }

  /** Cache of raw page content, populated on loadPage(). */
  readonly _contentCache = new Map<string, string>();

  generateSlug(title: string): string {
    return title
      .toLowerCase()
      .trim()
      .replaceAll(/[^\w\s-]/g, '')
      .replaceAll(/[\s_]+/g, '-')
      .replaceAll(/-+/g, '-')
      .replaceAll(/^-|-$/g, '');
  }
}
