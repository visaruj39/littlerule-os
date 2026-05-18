import { Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { invoke } from '@tauri-apps/api/core';
import { AIService, OllamaMessage } from './ai.service';
import { WikiService } from './wiki.service';

// ── Types ──────────────────────────────────────────────────────────────────

export type SkillBucket =
  | 'frontend-react'
  | 'frontend-angular'
  | 'frontend-vue'
  | 'backend-node'
  | 'database-mongo'
  | 'database-sql'
  | 'devops'
  | 'ai-ml'
  | 'cross-cutting';

export interface SkillClassification {
  slug: string;
  title: string;
  buckets: SkillBucket[];
}

export interface SkillFile {
  relativePath: string;
  content: string;
}

export type ExportStatus =
  | 'idle'
  | 'classifying'
  | 'generating'
  | 'writing'
  | 'done'
  | 'error';

export interface ExportProgress {
  status: ExportStatus;
  message: string;
  filesWritten: number;
  totalFiles: number;
  reviewItems: string[];
  outputPath: string;
}

// ── Prompts ────────────────────────────────────────────────────────────────

const BUCKET_TRIGGERS: Record<SkillBucket, string[]> = {
  'frontend-react':    ['react', 'jsx', 'tsx', 'hooks', 'zustand', 'context api', 'next.js', 'nextjs'],
  'frontend-angular':  ['angular', 'rxjs', 'ngfor', 'ngif', 'injectable', 'component', 'tauri'],
  'frontend-vue':      ['vue', 'composition api', 'pinia', 'nuxt'],
  'backend-node':      ['node', 'express', 'nestjs', 'fastify', 'typescript backend'],
  'database-mongo':    ['mongodb', 'mongoose', 'nosql', 'atlas'],
  'database-sql':      ['postgresql', 'postgres', 'redis', 'sql', 'prisma', 'supabase'],
  'devops':            ['docker', 'kubernetes', 'github actions', 'ci/cd', 'jenkins', 'nginx'],
  'ai-ml':             ['ollama', 'llm', 'ai', 'prompt', 'deepseek', 'gemini', 'comfyui', 'rag', 'embedding'],
  'cross-cutting':     ['naming', 'logging', 'security', 'pattern', 'convention', 'architecture'],
};

const CLASSIFY_SYSTEM_PROMPT = `You are a Skill Architect. Classify each Wiki page into one or more tech-stack buckets.

Available buckets:
- frontend-react: React, JSX, hooks, Zustand, Next.js
- frontend-angular: Angular, RxJS, Tauri, signals
- frontend-vue: Vue, Composition API, Pinia
- backend-node: Node.js, Express, NestJS
- database-mongo: MongoDB, Mongoose
- database-sql: PostgreSQL, Redis, Prisma, Supabase
- devops: Docker, Kubernetes, GitHub Actions, CI/CD
- ai-ml: Ollama, LLM, AI, prompt engineering, RAG
- cross-cutting: naming, security, logging, architecture patterns

Rules:
- Only assign buckets where content is ≥30% relevant
- A page can map to multiple buckets
- If content is personal/biographical, use cross-cutting
- Stub pages (<50 words actual content) → use "_skip"
- Return ONLY valid JSON, no markdown fences

Return this exact JSON shape:
[{"slug":"page-slug","buckets":["bucket1","bucket2"]}]`;

const SKILL_GENERATE_PROMPT = (bucket: SkillBucket, pages: { title: string; content: string }[]) =>
  `You are a Skill Architect generating skill files for the "${bucket}" tech stack.

Source Wiki pages:
${pages.map((p) => `### ${p.title}\n${p.content.slice(0, 3000)}`).join('\n\n')}

Generate TWO files:

**FILE 1: SKILL.md** (Anthropic Claude / Claude Code format)
\`\`\`
---
name: ${bucket}
description: Use when working with ${BUCKET_TRIGGERS[bucket].slice(0, 4).join(', ')}. Do NOT use for unrelated stacks.
version: 1.0.0
last_updated: ${new Date().toISOString().slice(0, 10)}
source_wiki_pages: [${pages.map((p) => p.title).join(', ')}]
---

# ${bucket} Skill

## When to use
- (list specific triggers)

## When NOT to use
- (list exclusions)

## Required patterns
### Pattern Name
One-line rule.
\`\`\`lang
// ✅ Correct
code here
\`\`\`
\`\`\`lang
// ❌ Wrong
code here
\`\`\`

## Forbidden patterns
- Rule — Reason: short why

## Environment constraints
- (versions, paths, naming)

## Edge cases & gotchas
- (case: how to handle)
\`\`\`

**FILE 2: copilot-instructions.md** (GitHub Copilot format — no frontmatter, terse)
\`\`\`
# ${bucket}

## When to use
- (same as above but shorter)

## Patterns
- Rule: code-example-as-comment
\`\`\`

Return ONLY this JSON (no markdown fences around the JSON):
{"skill_md": "<full SKILL.md content>", "copilot_md": "<full copilot-instructions.md content>", "review_items": ["<item if any>"]}

RULES:
- No vague words: "clean", "good", "proper", "best practice"
- Every "do" must have a "don't" counterpart
- Rules max 2 sentences each
- No absolute paths
- Write ALL content in the same language as the wiki source`;

// ── Service ────────────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class SkillExportService {
  readonly progress = signal<ExportProgress>({
    status: 'idle',
    message: '',
    filesWritten: 0,
    totalFiles: 0,
    reviewItems: [],
    outputPath: '',
  });

  constructor(
    private readonly ai: AIService,
    private readonly wiki: WikiService,
  ) {}

  /** Full 2-round export pipeline. */
  async exportAll(): Promise<void> {
    this.setProgress({ status: 'classifying', message: 'กำลังจัดหมวดหมู่ Wiki pages...', filesWritten: 0, totalFiles: 0, reviewItems: [], outputPath: '' });

    try {
      // ── Round 1: classify ─────────────────────────────────────────────
      await this.wiki.listPages();
      const contentPages = this.wiki.contentPages();
      // Ensure content cache is populated
      await Promise.all(
        contentPages
          .filter((p) => !this.wiki._contentCache.has(p.slug))
          .map((p) => this.wiki.loadPage(p.slug)),
      );

      const pagesSummary = contentPages.map((p) => {
        const content = this.wiki._contentCache.get(p.slug) ?? '';
        const wordCount = content.split(/\s+/).filter(Boolean).length;
        return { slug: p.slug, title: p.title, tags: this.extractTags(content), wordCount };
      });

      const classifyMessages: OllamaMessage[] = [
        { role: 'system', content: CLASSIFY_SYSTEM_PROMPT },
        {
          role: 'user',
          content: pagesSummary
            .map((p) => `slug: ${p.slug} | title: ${p.title} | tags: ${p.tags.join(', ')} | words: ${p.wordCount}`)
            .join('\n'),
        },
      ];

      const classifyResp = await firstValueFrom(this.ai.chat(classifyMessages));
      this.ai.isLoading.set(false);

      const classifications = this.parseClassifications(classifyResp.message.content);

      // ── Round 2: generate per bucket ──────────────────────────────────
      const bucketMap = this.groupByBucket(classifications, contentPages.map((p) => p.slug));
      const buckets = Object.keys(bucketMap) as SkillBucket[];
      const reviewItems: string[] = [];
      const allFiles: SkillFile[] = [];

      // Identify review items (skipped pages)
      const skipped = classifications.filter((c) => c.buckets.includes('_skip' as SkillBucket));
      for (const s of skipped) {
        reviewItems.push(`SKIPPED (stub): ${s.slug}`);
      }

      // Estimate total files: 2 per bucket + readme + manifest + install
      const estimatedTotal = buckets.length * 2 + 3;
      this.setProgress({ status: 'generating', message: `กำลัง generate ${buckets.length} buckets...`, filesWritten: 0, totalFiles: estimatedTotal, reviewItems, outputPath: '' });

      for (const bucket of buckets) {
        const slugsInBucket = bucketMap[bucket] ?? [];
        const pages = slugsInBucket.map((slug) => ({
          title: contentPages.find((p) => p.slug === slug)?.title ?? slug,
          content: this.wiki._contentCache.get(slug) ?? '',
        }));

        this.setProgress({
          status: 'generating',
          message: `กำลังเขียน ${bucket}...`,
          filesWritten: allFiles.length,
          totalFiles: estimatedTotal,
          reviewItems,
          outputPath: '',
        });

        const bucketFiles = await this.generateBucketFiles(bucket, pages, reviewItems);
        allFiles.push(...bucketFiles);
      }

      // ── Generate manifest + meta files ───────────────────────────────
      allFiles.push(this.generateManifest(bucketMap, classifications));
      allFiles.push(this.generateReadme(buckets));
      allFiles.push(this.generateInstallGuide());
      if (reviewItems.length > 0) {
        allFiles.push(this.generateReviewFile(reviewItems));
      }

      // ── Write to disk via Tauri ───────────────────────────────────────
      this.setProgress({ status: 'writing', message: `กำลังเขียน ${allFiles.length} ไฟล์ลง disk...`, filesWritten: 0, totalFiles: allFiles.length, reviewItems, outputPath: '' });

      let written = 0;
      for (const file of allFiles) {
        await invoke('write_skill_file', { relativePath: file.relativePath, content: file.content });
        written++;
        this.setProgress({ status: 'writing', message: `เขียน: ${file.relativePath}`, filesWritten: written, totalFiles: allFiles.length, reviewItems, outputPath: '' });
      }

      const outputPath = await invoke<string>('get_skills_dir');

      this.setProgress({
        status: 'done',
        message: `สร้าง ${written} ไฟล์ ใน ${buckets.length} buckets`,
        filesWritten: written,
        totalFiles: written,
        reviewItems,
        outputPath,
      });
    } catch (e) {
      this.setProgress({
        ...this.progress(),
        status: 'error',
        message: String(e),
      });
      throw e;
    }
  }

  reset(): void {
    this.setProgress({ status: 'idle', message: '', filesWritten: 0, totalFiles: 0, reviewItems: [], outputPath: '' });
  }

  // ── Private helpers ────────────────────────────────────────────────────

  private setProgress(p: ExportProgress): void {
    this.progress.set(p);
  }

  private extractTags(content: string): string[] {
    const match = /^tags:\s*\[([^\]]*)\]/m.exec(content);
    if (!match) return [];
    return match[1].split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  }

  private parseClassifications(raw: string): { slug: string; buckets: string[] }[] {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/m, '')
      .replace(/\s*```\s*$/m, '');
    try {
      const parsed = JSON.parse(cleaned) as { slug: string; buckets: string[] }[];
      if (!Array.isArray(parsed)) throw new Error('not array');
      return parsed;
    } catch {
      // Fallback: use keyword-based classification
      return [];
    }
  }

  private groupByBucket(
    classifications: { slug: string; buckets: string[] }[],
    allSlugs: string[],
  ): Partial<Record<SkillBucket, string[]>> {
    const map: Partial<Record<SkillBucket, string[]>> = {};

    for (const c of classifications) {
      for (const bucket of c.buckets) {
        if (bucket === '_skip') continue;
        const b = bucket as SkillBucket;
        if (!map[b]) map[b] = [];
        map[b]!.push(c.slug);
      }
    }

    // Fallback: classify uncovered slugs by keyword matching tags
    const covered = new Set(classifications.map((c) => c.slug));
    for (const slug of allSlugs) {
      if (covered.has(slug)) continue;
      const content = (this.wiki._contentCache.get(slug) ?? '').toLowerCase();
      for (const [bucket, triggers] of Object.entries(BUCKET_TRIGGERS) as [SkillBucket, string[]][]) {
        if (triggers.some((t) => content.includes(t))) {
          if (!map[bucket]) map[bucket] = [];
          if (!map[bucket]!.includes(slug)) map[bucket]!.push(slug);
        }
      }
    }

    return map;
  }

  private async generateBucketFiles(
    bucket: SkillBucket,
    pages: { title: string; content: string }[],
    reviewItems: string[],
  ): Promise<SkillFile[]> {
    const messages: OllamaMessage[] = [
      { role: 'system', content: 'You are a Skill Architect. Return ONLY raw JSON, no markdown fences around the JSON.' },
      { role: 'user', content: SKILL_GENERATE_PROMPT(bucket, pages) },
    ];

    try {
      const resp = await firstValueFrom(this.ai.chat(messages));
      this.ai.isLoading.set(false);
      const raw = resp.message.content
        .trim()
        .replace(/^```(?:json)?\s*/m, '')
        .replace(/\s*```\s*$/m, '');
      const parsed = JSON.parse(raw) as { skill_md: string; copilot_md: string; review_items?: string[] };

      if (Array.isArray(parsed.review_items)) {
        reviewItems.push(...parsed.review_items.map((r) => `[${bucket}] ${r}`));
      }

      return [
        { relativePath: `${bucket}/SKILL.md`, content: parsed.skill_md },
        { relativePath: `${bucket}/copilot-instructions.md`, content: parsed.copilot_md },
      ];
    } catch {
      reviewItems.push(`ERROR generating ${bucket} — skipped`);
      return [];
    }
  }

  private generateManifest(
    bucketMap: Partial<Record<SkillBucket, string[]>>,
    classifications: { slug: string; buckets: string[] }[],
  ): SkillFile {
    const slugToTitle = new Map(
      this.wiki.contentPages().map((p) => [p.slug, p.title]),
    );
    const skills = (Object.entries(bucketMap) as [SkillBucket, string[]][]).map(([bucket, slugs]) => ({
      id: bucket,
      path: `${bucket}/`,
      formats: ['SKILL.md', 'copilot-instructions.md'],
      tech_stack: BUCKET_TRIGGERS[bucket].slice(0, 4),
      triggers: BUCKET_TRIGGERS[bucket],
      source_pages: slugs.map((s) => slugToTitle.get(s) ?? s),
    }));

    const manifest = {
      version: '1.0.0',
      generated_at: new Date().toISOString(),
      source: 'LittleRule OS Wiki',
      skills,
    };
    return { relativePath: '_manifest.json', content: JSON.stringify(manifest, null, 2) };
  }

  private generateReadme(buckets: SkillBucket[]): SkillFile {
    const lines = [
      '# LittleRule OS Skills',
      '',
      `Generated: ${new Date().toLocaleDateString('th-TH')}`,
      '',
      '## Buckets',
      ...buckets.map((b) => `- **${b}/** — ${BUCKET_TRIGGERS[b].slice(0, 3).join(', ')}`),
      '',
      '## Usage',
      '- **Claude / Claude Code**: drag the bucket folder → Claude picks up `SKILL.md` automatically',
      '- **GitHub Copilot**: copy `copilot-instructions.md` → `.github/copilot-instructions.md`',
      '- **Cursor**: rename `SKILL.md` → `.cursorrules` and place at project root',
      '- **Other AI**: paste content into system instructions / custom instructions',
      '',
      'See `INSTALL.md` for detailed per-tool setup.',
    ];
    return { relativePath: 'README.md', content: lines.join('\n') };
  }

  private generateInstallGuide(): SkillFile {
    const content = `# INSTALL — LittleRule OS Skills

## Claude (Anthropic Projects)
1. Open Claude.ai → select a Project
2. Click **Project instructions**
3. Paste the content of \`SKILL.md\` for the relevant bucket

## Claude Code (CLI)
1. Copy the bucket folder (e.g. \`frontend-angular/\`) into your project root
2. Claude Code auto-discovers \`SKILL.md\` files in the project

## GitHub Copilot
1. Copy \`copilot-instructions.md\` from the desired bucket
2. Paste into \`.github/copilot-instructions.md\` at your repo root
3. Copilot reads this file automatically on every request

## Cursor
1. Copy the content of \`SKILL.md\`
2. Save as \`.cursorrules\` at your project root

## Other AI tools
1. Open the tool's custom instructions / system prompt setting
2. Paste the content of \`SKILL.md\` (full) or \`copilot-instructions.md\` (shorter)
`;
    return { relativePath: 'INSTALL.md', content };
  }

  private generateReviewFile(items: string[]): SkillFile {
    const lines = [
      '# _review.md — Items Needing Human Review',
      '',
      `Generated: ${new Date().toISOString()}`,
      '',
      ...items.map((item) => `- [ ] ${item}`),
    ];
    return { relativePath: '_review.md', content: lines.join('\n') };
  }
}
