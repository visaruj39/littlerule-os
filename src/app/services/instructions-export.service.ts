import { Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { invoke } from '@tauri-apps/api/core';
import { AIService, OllamaMessage } from './ai.service';
import { WikiService } from './wiki.service';

// ── Types ──────────────────────────────────────────────────────────────────

export type InstructionBucket =
  | 'frontend-react'
  | 'frontend-angular'
  | 'frontend-vue'
  | 'backend-node'
  | 'backend-nestjs'
  | 'database-mongo'
  | 'database-postgres'
  | 'devops-docker'
  | 'ai-tooling'
  | 'cross-cutting-naming'
  | 'cross-cutting-security'
  | 'cross-cutting-logging'
  | 'cross-cutting-general';

export type ExportMode = 'fresh' | 'incremental';

export type InstrExportStatus =
  | 'idle'
  | 'reading-existing'
  | 'classifying'
  | 'generating'
  | 'writing'
  | 'done'
  | 'error';

export interface InstrExportProgress {
  status: InstrExportStatus;
  message: string;
  filesWritten: number;
  totalFiles: number;
  reviewItems: string[];
  outputPath: string;
  classificationReport: ClassificationRow[];
  mode: ExportMode;
}

export interface ClassificationRow {
  filename: string;
  ruleCount: number;
  sourcePages: string[];
}

interface ExportState {
  reviewItems: string[];
  classificationReport: ClassificationRow[];
  changelogEntries?: string[];
  outputDir: string;
  today: string;
  mode: ExportMode;
}

interface GeneratedFile {
  path: string;
  content: string;
}

// ── Constants ──────────────────────────────────────────────────────────────

const BUCKET_APPLY_TO: Record<InstructionBucket, string> = {
  'frontend-react':          '**/*.{tsx,jsx}',
  'frontend-angular':        '**/*.{component,service,module,directive,pipe,guard}.ts',
  'frontend-vue':            '**/*.vue',
  'backend-node':            '**/*.{ts,js}',
  'backend-nestjs':          '**/*.{controller,service,module,guard,interceptor,decorator}.ts',
  'database-mongo':          '**/{models,schemas}/**/*.ts',
  'database-postgres':       '**/{migrations,seeds,models}/**/*.{ts,sql}',
  'devops-docker':           '**/{Dockerfile,docker-compose*.yml,.github/workflows/*.yml}',
  'ai-tooling':              '**/*.{ts,js,py}',
  'cross-cutting-naming':    '**',
  'cross-cutting-security':  '**',
  'cross-cutting-logging':   '**',
  'cross-cutting-general':   '**',
};

const BUCKET_TRIGGERS: Record<InstructionBucket, string[]> = {
  'frontend-react':          ['react', 'jsx', 'tsx', 'next.js', 'nextjs', 'hooks', 'zustand', 'context api'],
  'frontend-angular':        ['angular', 'rxjs', 'ngfor', 'ngif', 'injectable', 'component decorator', 'tauri'],
  'frontend-vue':            ['vue', 'composition api', 'pinia', 'nuxt'],
  'backend-node':            ['node.js', 'express', 'fastify', 'koa'],
  'backend-nestjs':          ['nestjs', 'nest', 'controller', 'nestmodule'],
  'database-mongo':          ['mongodb', 'mongoose', 'nosql', 'atlas'],
  'database-postgres':       ['postgresql', 'postgres', 'prisma', 'supabase', 'sql', 'redis'],
  'devops-docker':           ['docker', 'kubernetes', 'github actions', 'ci/cd', 'nginx'],
  'ai-tooling':              ['ollama', 'llm', 'ai', 'prompt', 'deepseek', 'gemini', 'rag', 'embedding'],
  'cross-cutting-naming':    ['naming', 'convention', 'camelcase', 'pascalcase', 'variable name'],
  'cross-cutting-security':  ['security', 'auth', 'jwt', 'xss', 'csrf', 'injection', 'bcrypt'],
  'cross-cutting-logging':   ['logging', 'log', 'logger', 'console.log', 'debug', 'monitoring'],
  'cross-cutting-general':   ['pattern', 'architecture', 'solid', 'dry', 'clean code'],
};

// ── Prompts (Master Prompt v2.1) ──────────────────────────────────────────

const CLASSIFY_PROMPT = (pages: { slug: string; title: string; tags: string; words: number; updated: string }[]) => `
You are a VS Code Skill Architect. Classify each Wiki page into one or more instruction file buckets.

Available buckets:
- frontend-react, frontend-angular, frontend-vue
- backend-node, backend-nestjs
- database-mongo, database-postgres
- devops-docker
- ai-tooling
- cross-cutting-naming, cross-cutting-security, cross-cutting-logging, cross-cutting-general

Classification rules:
- Only assign if content is ≥30% relevant to that bucket
- Pages with <50 meaningful words → use "_skip"
- Personal/biographical content → "_skip"
- One slug CAN appear in multiple buckets if genuinely cross-bucket
- If no tech-stack tag is clear, analyze keywords and infer; last resort → cross-cutting-general
- applyTo decision: frontend-react="**/*.{tsx,jsx}" | frontend-angular="**/*.{component,service,module}.ts" | frontend-vue="**/*.vue" | backend-nestjs controller="**/*.controller.ts" | backend-nestjs service="**/*.service.ts" | database-mongo="**/{models,schemas}/**/*.ts" | cross-cutting-*="**"

Return ONLY raw JSON, no markdown fences, no extra text.

JSON shape:
[{"slug":"page-slug","buckets":["bucket1"],"reason":"one sentence why"}]

Wiki pages to classify:
${pages.map((p) => `slug:${p.slug} | title:${p.title} | tags:${p.tags} | words:${p.words} | updated:${p.updated}`).join('\n')}
`;

const GENERATE_PROMPT = (
  bucket: InstructionBucket,
  applyTo: string,
  pages: { title: string; content: string; slug: string; updated: string; hash: string }[],
  existingContent: string,
  today: string,
) => {
  const manualBlock = existingContent.includes('<!-- MANUAL:')
    ? existingContent.slice(existingContent.indexOf('<!-- MANUAL:'))
    : '';
  const existingAboveManual = existingContent && manualBlock
    ? existingContent.slice(0, existingContent.indexOf('<!-- MANUAL:'))
    : existingContent;

  return `You are a VS Code Copilot Instructions Generator implementing Master Prompt v2.1.
Generate a single .instructions.md file for the "${bucket}" bucket.

## Source Wiki pages
${pages.map((p) => `### ${p.title}\nslug: ${p.slug} | updated: ${p.updated} | hash: ${p.hash}\n${p.content.slice(0, 2500)}`).join('\n\n---\n\n')}

## Mode
${existingContent
  ? `INCREMENTAL — existing file provided. Compare rules, bump version:\n- Typo/wording fix → PATCH\n- New rule added → MINOR\n- Rule modified meaningfully → MINOR\n- Rule removed or applyTo changed → MAJOR\n\nEXISTING FILE (content above manual block):\n\`\`\`\n${existingAboveManual.slice(0, 2000)}\n\`\`\``
  : 'FIRST_TIME — generate everything from scratch. version: "1.0.0"'}

## Required output format
The file MUST follow this exact structure:

\`\`\`
---
applyTo: "${applyTo}"
description: "<one-line summary, max 100 chars>"
version: "<semver>"
generated_at: "${today}"
source_wiki:
${pages.map((p) => `  - id: "${p.slug}"\n    updated: "${p.updated}"\n    hash: "${p.hash}"`).join('\n')}
---

# <Title>

## When to apply
- <specific trigger>

## When NOT to apply
- <exclusion>

## Rules

### <Category>
- **<rule name>**: <one-line imperative instruction>

\`\`\`lang
// ✅ Correct
<code, max 10 lines>

// ❌ Wrong
<code, max 10 lines>
\`\`\`

## Constraints
- <library versions, forbidden patterns>

## Edge cases
- <case>: <handling>

<!-- MANUAL: User edits below this line will be preserved on regeneration -->
\`\`\`

## Rules to follow
- Every rule max 2 sentences
- Every ✅ Correct MUST have a matching ❌ Wrong
- No vague words: "good", "clean", "proper", "best practice"
- Code examples < 10 lines each
- Total file < 200 lines
- No absolute paths, no sensitive data, no internal URLs
- Use imperative voice: "Use X" not "It is recommended to use X"
- Keep Thai text for descriptions, English for code/keywords
- applyTo must be exactly "${applyTo}" — do NOT change it
- Strip decorative emojis from prose, keep only ✅ ❌ in code examples
- If a rule is too generic ("write clean code") → skip it, add to review_items
- Preserve EVERYTHING after <!-- MANUAL: --> verbatim: ${manualBlock ? `\n"""\n${manualBlock}\n"""` : '(no manual block in existing file)'}

Return ONLY this JSON (no wrapping markdown fences):
{
  "content": "<full .instructions.md file content including manual block if present>",
  "rule_count": <number>,
  "review_items": ["<items needing human review>"],
  "changelog_entry": "<one-line change summary, empty for fresh>",
  "version_bump": "<patch|minor|major|none>"
}`;
};

// ── Service ────────────────────────────────────────────────────────────────

const OUTPUT_PATH_KEY = 'lr-instructions-export-path';

@Injectable({ providedIn: 'root' })
export class InstructionsExportService {
  readonly progress = signal<InstrExportProgress>({
    status: 'idle',
    message: '',
    filesWritten: 0,
    totalFiles: 0,
    reviewItems: [],
    outputPath: '',
    classificationReport: [],
    mode: 'fresh',
  });

  /** User-configurable output path, defaults to ~/Documents/AI-Context */
  outputPath = localStorage.getItem(OUTPUT_PATH_KEY) ?? '';

  constructor(
    private readonly ai: AIService,
    private readonly wiki: WikiService,
  ) {}

  async resolveOutputPath(): Promise<string> {
    if (this.outputPath.trim()) return this.outputPath.trim();
    const dir = await invoke<string>('get_instructions_dir');
    return dir;
  }

  setOutputPath(path: string): void {
    this.outputPath = path;
    localStorage.setItem(OUTPUT_PATH_KEY, path);
  }

  async exportAll(mode: ExportMode = 'fresh'): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const outputDir = await this.resolveOutputPath();
    const state = { reviewItems: [] as string[], classificationReport: [] as ClassificationRow[], changelogEntries: [] as string[], outputDir, today, mode };

    this.setProgress({ status: 'classifying', message: 'กำลังจัดหมวดหมู่ Wiki pages...', filesWritten: 0, totalFiles: 0, reviewItems: state.reviewItems, outputPath: outputDir, classificationReport: state.classificationReport, mode });

    try {
      await this.wiki.listPages();
      const contentPages = this.wiki.contentPages();
      await this.warmCache(contentPages);

      const { bucketMap, buckets } = await this.runClassification(contentPages, state);
      const existingMap = await this.readExistingFiles(mode, buckets, outputDir, state);
      const allFiles = await this.generateBucketFiles(buckets, bucketMap, contentPages, existingMap, state);

      this.appendMetaFiles(allFiles, state, buckets);
      await this.writeFiles(allFiles, state);
    } catch (e) {
      this.setProgress({ ...this.progress(), status: 'error', message: String(e) });
      throw e;
    }
  }

  private async warmCache(contentPages: { slug: string; title: string }[]): Promise<void> {
    await Promise.all(
      contentPages
        .filter((p) => !this.wiki._contentCache.has(p.slug))
        .map((p) => this.wiki.loadPage(p.slug)),
    );
  }

  private async runClassification(
    contentPages: { slug: string; title: string }[],
    state: ExportState,
  ): Promise<{ bucketMap: Partial<Record<InstructionBucket, string[]>>; buckets: InstructionBucket[] }> {
    const pagesSummary = contentPages.map((p) => {
      const content = this.wiki._contentCache.get(p.slug) ?? '';
      const updated = this.extractFrontmatterField(content, 'updated') ?? state.today;
      return { slug: p.slug, title: p.title, tags: this.extractTags(content), words: content.split(/\s+/).filter(Boolean).length, updated };
    });

    const classifyResp = await firstValueFrom(
      this.ai.chat([
        { role: 'system', content: 'Return ONLY raw JSON, no markdown fences.' },
        { role: 'user', content: CLASSIFY_PROMPT(pagesSummary) },
      ] as OllamaMessage[]),
    );
    this.ai.isLoading.set(false);

    const classifications = this.parseJSON<{ slug: string; buckets: string[] }[]>(classifyResp.message.content, []);
    for (const s of classifications.filter((c) => c.buckets.includes('_skip'))) {
      state.reviewItems.push(`SKIPPED (stub/irrelevant): ${s.slug} — ${contentPages.find((p) => p.slug === s.slug)?.title ?? ''}`);
    }

    const bucketMap = this.groupByBucket(classifications, contentPages.map((p) => p.slug));
    return { bucketMap, buckets: Object.keys(bucketMap) as InstructionBucket[] };
  }

  private async readExistingFiles(
    mode: ExportMode,
    buckets: InstructionBucket[],
    outputDir: string,
    state: ExportState,
  ): Promise<Map<string, string>> {
    const existingMap = new Map<string, string>();
    if (mode !== 'incremental') return existingMap;

    this.setProgress({ status: 'reading-existing', message: 'อ่านไฟล์เก่า...', filesWritten: 0, totalFiles: buckets.length, reviewItems: state.reviewItems, outputPath: outputDir, classificationReport: state.classificationReport, mode });
    await Promise.all(
      buckets.map(async (bucket) => {
        try {
          const existing = await invoke<string>('read_instructions_file', { absolutePath: `${outputDir}/${bucket}.instructions.md` });
          if (existing) existingMap.set(bucket, existing);
        } catch { /* not found — fresh */ }
      }),
    );
    return existingMap;
  }

  private async generateBucketFiles(
    buckets: InstructionBucket[],
    bucketMap: Partial<Record<InstructionBucket, string[]>>,
    contentPages: { slug: string; title: string }[],
    existingMap: Map<string, string>,
    state: ExportState,
  ): Promise<GeneratedFile[]> {
    const allFiles: GeneratedFile[] = [];
    const estimatedTotal = buckets.length + 2;
    this.setProgress({ status: 'generating', message: `กำลัง generate ${buckets.length} files...`, filesWritten: 0, totalFiles: estimatedTotal, reviewItems: state.reviewItems, outputPath: state.outputDir, classificationReport: state.classificationReport, mode: state.mode });

    for (const bucket of buckets) {
      await this.generateOneBucket(bucket, bucketMap, contentPages, existingMap, allFiles, estimatedTotal, state);
    }
    return allFiles;
  }

  private async generateOneBucket(
    bucket: InstructionBucket,
    bucketMap: Partial<Record<InstructionBucket, string[]>>,
    contentPages: { slug: string; title: string }[],
    existingMap: Map<string, string>,
    allFiles: GeneratedFile[],
    estimatedTotal: number,
    state: ExportState,
  ): Promise<void> {
    const slugs = bucketMap[bucket] ?? [];
    const pages = slugs.map((slug) => {
      const content = this.wiki._contentCache.get(slug) ?? '';
      return {
        slug,
        title: contentPages.find((p) => p.slug === slug)?.title ?? slug,
        content,
        updated: this.extractFrontmatterField(content, 'updated') ?? state.today,
        hash: this.shortHash(content),
      };
    });

    this.setProgress({ status: 'generating', message: `Generating ${bucket}.instructions.md...`, filesWritten: allFiles.length, totalFiles: estimatedTotal, reviewItems: state.reviewItems, outputPath: state.outputDir, classificationReport: state.classificationReport, mode: state.mode });

    try {
      const resp = await firstValueFrom(
        this.ai.chat([
          { role: 'system', content: 'Return ONLY raw JSON, no markdown fences around it.' },
          { role: 'user', content: GENERATE_PROMPT(bucket, BUCKET_APPLY_TO[bucket], pages, existingMap.get(bucket) ?? '', state.today) },
        ] as OllamaMessage[]),
      );
      this.ai.isLoading.set(false);

      const parsed = this.parseJSON<{ content: string; rule_count: number; review_items: string[]; changelog_entry: string; version_bump: string }>(
        resp.message.content, { content: '', rule_count: 0, review_items: [], changelog_entry: '', version_bump: 'none' },
      );

      if (!parsed.content) { state.reviewItems.push(`ERROR generating ${bucket} — empty content`); return; }

      // Detect version for CHANGELOG
      const newVer = this.extractFrontmatterField(parsed.content, 'version') ?? '1.0.0';
      const oldVer = existingMap.has(bucket) ? (this.extractFrontmatterField(existingMap.get(bucket) ?? '', 'version') ?? '—') : null;

      allFiles.push({ path: `${state.outputDir}/${bucket}.instructions.md`, content: parsed.content });
      state.classificationReport.push({ filename: `${bucket}.instructions.md`, ruleCount: parsed.rule_count, sourcePages: slugs });
      if (Array.isArray(parsed.review_items)) state.reviewItems.push(...parsed.review_items.map((r) => `[${bucket}] ${r}`));

      if (parsed.changelog_entry) {
        const marker = oldVer ? `[UPDATED: ${oldVer} → ${newVer}]` : `[NEW: ${newVer}]`;
        state.changelogEntries?.push(`### ${marker} ${bucket}.instructions.md\n${parsed.changelog_entry}`);
      }
    } catch (e) {
      state.reviewItems.push(`ERROR generating ${bucket}: ${String(e)}`);
    }
  }

  private appendMetaFiles(allFiles: GeneratedFile[], state: ExportState, buckets: InstructionBucket[]): void {
    if (state.reviewItems.length > 0) {
      allFiles.push({ path: `${state.outputDir}/_review.md`, content: this.generateReviewFile(state.reviewItems, state.today) });
    }
    allFiles.push({ path: `${state.outputDir}/install.md`, content: this.generateInstallFile(state.outputDir, buckets) });
    if (state.mode === 'incremental' && (state.changelogEntries?.length ?? 0) > 0) {
      allFiles.push({ path: `${state.outputDir}/CHANGELOG.md`, content: this.generateChangelog(state.changelogEntries ?? [], state.today) });
    }
  }

  private async writeFiles(allFiles: GeneratedFile[], state: ExportState): Promise<void> {
    this.setProgress({ status: 'writing', message: `เขียน ${allFiles.length} ไฟล์...`, filesWritten: 0, totalFiles: allFiles.length, reviewItems: state.reviewItems, outputPath: state.outputDir, classificationReport: state.classificationReport, mode: state.mode });
    let written = 0;
    for (const file of allFiles) {
      await invoke('write_instructions_file', { absolutePath: file.path, content: file.content });
      written++;
      this.setProgress({ status: 'writing', message: `เขียน: ${file.path.split('/').pop()}`, filesWritten: written, totalFiles: allFiles.length, reviewItems: state.reviewItems, outputPath: state.outputDir, classificationReport: state.classificationReport, mode: state.mode });
    }
    const totalRules = state.classificationReport.reduce((s, r) => s + r.ruleCount, 0);
    this.setProgress({ status: 'done', message: `${written} ไฟล์ · ${totalRules} rules`, filesWritten: written, totalFiles: written, reviewItems: state.reviewItems, outputPath: state.outputDir, classificationReport: state.classificationReport, mode: state.mode });
  }

  reset(): void {
    this.setProgress({ status: 'idle', message: '', filesWritten: 0, totalFiles: 0, reviewItems: [], outputPath: '', classificationReport: [], mode: 'fresh' });
  }

  // ── Private helpers ────────────────────────────────────────────────────

  private setProgress(p: InstrExportProgress): void {
    this.progress.set(p);
  }

  private extractTags(content: string): string {
    const match = /^tags:\s*\[([^\]]*)\]/m.exec(content);
    return match ? match[1].replaceAll(',', ' ').toLowerCase() : '';
  }

  private extractFrontmatterField(content: string, field: string): string | null {
    const pattern = new RegExp(String.raw`^${field}:\s*["']?([^\n"']+)["']?`, 'm');
    const match = pattern.exec(content);
    return match ? match[1].trim() : null;
  }

  /** First 12 chars of a naive hash (length + char codes sum, for change detection only) */
  private shortHash(content: string): string {
    let h = content.length;
    for (let i = 0; i < Math.min(content.length, 500); i++) h = Math.trunc((h << 5) - h + (content.codePointAt(i) ?? 0));
    return Math.abs(h).toString(16).padStart(12, '0').slice(0, 12);
  }

  private parseJSON<T>(raw: string, fallback: T): T {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/m, '').replace(/\s*```\s*$/m, '');
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      return fallback;
    }
  }

  private groupByBucket(
    classifications: { slug: string; buckets: string[] }[],
    allSlugs: string[],
  ): Partial<Record<InstructionBucket, string[]>> {
    const map: Partial<Record<InstructionBucket, string[]>> = {};
    this.applyAiClassification(map, classifications);
    this.applyKeywordFallback(map, classifications, allSlugs);
    return map;
  }

  private applyAiClassification(
    map: Partial<Record<InstructionBucket, string[]>>,
    classifications: { slug: string; buckets: string[] }[],
  ): void {
    for (const c of classifications) {
      for (const b of c.buckets) {
        if (b === '_skip') continue;
        const bucket = b as InstructionBucket;
        if (!BUCKET_APPLY_TO[bucket]) continue;
        const list = map[bucket] ?? [];
        list.push(c.slug);
        map[bucket] = list;
      }
    }
  }

  private applyKeywordFallback(
    map: Partial<Record<InstructionBucket, string[]>>,
    classifications: { slug: string; buckets: string[] }[],
    allSlugs: string[],
  ): void {
    const covered = new Set(classifications.map((c) => c.slug));
    for (const slug of allSlugs) {
      if (covered.has(slug)) continue;
      this.classifyByKeywords(map, slug);
    }
  }

  private classifyByKeywords(
    map: Partial<Record<InstructionBucket, string[]>>,
    slug: string,
  ): void {
    const content = (this.wiki._contentCache.get(slug) ?? '').toLowerCase();
    for (const [bucket, triggers] of Object.entries(BUCKET_TRIGGERS) as [InstructionBucket, string[]][]) {
      if (!triggers.some((t) => content.includes(t))) continue;
      const list = map[bucket] ?? [];
      if (!list.includes(slug)) list.push(slug);
      map[bucket] = list;
    }
  }

  private generateReviewFile(items: string[], today: string): string {
    return [
      '# _review.md — Items for Human Attention',
      '',
      `Generated: ${today}`,
      '',
      '> Review these items before using the instruction files.',
      '',
      ...items.map((i) => `- [ ] ${i}`),
    ].join('\n');
  }

  private generateInstallFile(outputDir: string, buckets: InstructionBucket[]): string {
    return `# Installation — LittleRule OS Instructions

Generated: ${new Date().toLocaleDateString('th-TH')}

## Drop files into

\`${outputDir}\`

## Enable in VS Code

Add to \`settings.json\`:

\`\`\`json
"chat.instructionsFilesLocations": ["${outputDir}"]
\`\`\`

Or via UI: **Settings → search "instructionsFilesLocations" → Add Item → paste the path above**

## Verify it works

1. Restart VS Code
2. Open GitHub Copilot Chat
3. Click **📎 → Instructions**
4. You should see these files listed:
${buckets.map((b) => `   - ${b}.instructions.md`).join('\n')}

## Per-tool support

| Tool | How to use |
|------|-----------|
| GitHub Copilot Chat | Auto-loaded via \`chat.instructionsFilesLocations\` |
| Claude (Projects) | Paste content of relevant file into Project Instructions |
| Cursor | Copy file content → \`.cursorrules\` at project root |
| Claude Code | Place bucket folder in project root |
`;
  }

  private generateChangelog(entries: string[], today: string): string {
    const newCount = entries.filter((e) => e.includes('[NEW:')).length;
    const updatedCount = entries.filter((e) => e.includes('[UPDATED:')).length;
    return [
      `# Skills Changelog — ${today}`,
      '',
      '## Summary',
      `- 🆕 New files: ${newCount}`,
      `- ✏️ Updated files: ${updatedCount}`,
      '',
      '## Details',
      '',
      ...entries,
    ].join('\n');
  }
}
