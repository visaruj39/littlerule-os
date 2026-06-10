import { Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AIService, OllamaMessage } from './ai.service';
import { WikiService, WikiMeta } from './wiki.service';

export interface WikiAgentResult {
  action: 'created' | 'updated';
  slug: string;
  title: string;
}

const EXTRACT_SYSTEM_PROMPT = `You are a knowledge-management AI for LittleRule OS.
Your job is to extract key concepts from the user's text and produce a well-structured Markdown wiki page.

CRITICAL FORMAT RULES:
1. Output ONLY valid Markdown. No explanations outside the markdown.
2. The VERY FIRST thing must be YAML frontmatter wrapped in exactly --- on its own line:
---
title: Page Title Here
tags: [tag1, tag2]
type: concept
provenance: sourced
---
3. Immediately after frontmatter, start with a single # heading matching the title.
4. NEVER wrap frontmatter in \`\`\`yaml code fences. ONLY use --- delimiters.
5. Mark facts with provenance tags inline:
   - [S] (Sourced) — directly from the input text
   - [I] (Inferred) — your analysis or extrapolation
   - [!] (Conflict) — contradicts existing knowledge
6. Use [[page-slug]] syntax to cross-link related concepts.
7. Keep content concise — summarize, don't copy verbatim.
8. TYPE FIELD (CRITICAL): Set the frontmatter "type" field correctly:
   - "person" — if the page is about a specific person, user, or individual (including the user themselves)
   - "concept" — ideas, technologies, topics
   - "project" — projects, tasks, initiatives
   - "reference" — links, resources, raw data
   If the text is about a person and includes personal info (name, job, hobbies), ALWAYS use type: person.
8. LANGUAGE RULE (CRITICAL): Write ALL content in the SAME LANGUAGE as the input text. If input is Thai, write EVERYTHING in Thai. If input is English, write in English. NEVER mix languages. NEVER use Chinese/中文 unless the input is Chinese. This applies to headings, bullet points, descriptions — everything.

MARKDOWN STRUCTURE (MANDATORY):
- Use ## for section headings. Use ### for sub-sections. NEVER use bold text as a heading substitute.
- Use bullet points (- item) for lists. Use numbered lists (1. item) for steps/sequences.
- Wrap code in fenced code blocks with language: \`\`\`typescript ... \`\`\`
- Wrap inline code/commands in single backticks: \`npm install\`
- Use > blockquotes for important notes.
- Separate sections with blank lines.
- NEVER write a wall of text. Always break into sections with headings and bullets.

EXAMPLE OUTPUT:
---
title: Angular Signals
tags: [Angular, State Management]
provenance: sourced
---
# Angular Signals

## Overview
- Angular Signals is a reactivity primitive introduced in Angular 17 [S]
- It provides synchronous, fine-grained change detection [S]

## How It Works
- Create a signal with \`signal()\` [S]
- Read with \`mySignal()\` and update with \`mySignal.set(value)\` [S]
- Computed signals derive values automatically [I]

## Comparison with RxJS
| Feature | Signals | RxJS |
|---------|---------|------|
| Sync/Async | Sync | Async |
| Complexity | Simple | Complex |

See also: [[rxjs]], [[angular-architecture]]`;

const MERGE_SYSTEM_PROMPT = `You are a knowledge-management AI for LittleRule OS.
You are given an EXISTING wiki page and NEW information. Your job is to merge them.

CRITICAL FORMAT RULES:
1. Output ONLY the full updated Markdown page. No explanations outside the markdown.
2. The VERY FIRST thing must be YAML frontmatter wrapped in exactly --- on its own line:
---
title: Page Title
tags: [tag1, tag2]
provenance: mixed
---
3. NEVER wrap frontmatter in \`\`\`yaml code fences. ONLY use --- delimiters.
4. Update tags to include topics from both old and new content. Set provenance to "mixed".
5. Integrate new information into the appropriate sections. Do NOT just append.
6. Mark new facts with [S] or [I]. If new info conflicts with existing, mark with [!] and keep both.
7. Preserve existing [[cross-links]] and add new ones if relevant.
8. Remove redundancy — keep the better version.
9. LANGUAGE RULE (CRITICAL): Write ALL content in the SAME LANGUAGE as the existing page. If the page is in Thai, write EVERYTHING in Thai. NEVER mix languages. NEVER use Chinese/中文 unless the page is in Chinese.

MARKDOWN STRUCTURE (MANDATORY):
- Use ## for section headings. Use ### for sub-sections. NEVER use bold text as a heading substitute.
- Use bullet points (- item) for lists. Use numbered lists (1. item) for steps/sequences.
- Wrap code in fenced code blocks with language: \`\`\`typescript ... \`\`\`
- Wrap inline code/commands in single backticks: \`npm install\`
- Separate sections with blank lines.
- NEVER write a wall of text. Always break into sections with headings and bullets.`;

const DECIDE_SYSTEM_PROMPT = `You are a knowledge-management AI. Given a text and a list of existing wiki page titles, decide whether to UPDATE an existing page or CREATE a new one.

Respond with ONLY a JSON object (no markdown fences, no explanation):
{"action": "update", "slug": "existing-page-slug"}
OR
{"action": "create", "slug": "suggested-slug", "title": "Suggested Title"}

Rules:
- UPDATE ONLY if the new text is about the EXACT SAME specific topic as an existing page. The page title must directly describe the same subject.
- CREATE a new page if:
  - The topic is new or different from all existing pages.
  - The text shares only a broad category (e.g. both are "Angular" related) but covers a DIFFERENT specific concept.
  - Example: "Angular Signals" is NOT the same topic as "Setup Angular + Tailwind + Tauri" — CREATE a new page.
  - Example: "Angular Signals best practices" IS the same topic as "Angular Signals" — UPDATE.
- When in doubt, prefer CREATE over UPDATE.
- The slug must be lowercase, hyphen-separated, no special characters.
- The title should be in the same language as the input text.`;

const INGEST_SYSTEM_PROMPT = `You are a wiki compiler for LittleRule OS. Given a source document, compile ALL key knowledge into a set of structured wiki pages.

Return a valid JSON array (no markdown fences, no explanation) where each element is:
{"slug": "kebab-case-slug", "title": "Page Title", "content": "full markdown page content"}

RULES:
1. Create 2–6 pages, each covering ONE specific entity, concept, or topic from the source.
2. Each page "content" MUST start with YAML frontmatter:
---
title: Page Title
tags: [tag1, tag2]
type: concept
provenance: sourced
---
3. TYPE FIELD (CRITICAL): Use the correct type:
   - "person" — page is about a specific individual (use this for any personal profile or user info)
   - "concept" — idea, technology, topic
   - "project" — project, task, initiative
   - "reference" — links, resources, raw data
4. Use [[slug]] wikilinks in page content to cross-link to other pages you are creating.
5. Mark provenance inline: [S] sourced · [I] inferred · [!] conflict.
6. Write ALL content in the SAME LANGUAGE as the source.
7. Keep each page concise (150–500 words).
8. Always include one "source summary" page with slug prefixed "source-".
9. Return ONLY raw JSON. No markdown code fences.`;

const LINT_SYSTEM_PROMPT = `You are a wiki health-checker for LittleRule OS. Analyze the provided wiki structure and return a health report.

Return ONLY a valid JSON object (no markdown fences):
{
  "orphanPages": [{"slug": "...", "title": "..."}],
  "missingLinks": [{"concept": "...", "mentionedIn": ["slug1"], "suggestion": "Create a page about X"}],
  "suggestions": ["Suggestion 1", "Suggestion 2"]
}

orphanPages: pages with no inbound links from any other page.
missingLinks: concepts mentioned across pages but lacking a dedicated page.
suggestions: next steps — sources to find, questions to explore, pages to create.`;

@Injectable({ providedIn: 'root' })
export class WikiAgentService {
  readonly processing = signal(false);
  readonly lastResult = signal<WikiAgentResult | null>(null);
  readonly agentError = signal('');

  constructor(
    private readonly ai: AIService,
    private readonly wiki: WikiService,
  ) {}

  /** Cancel the current wiki agent operation */
  cancel(): void {
    this.ai.abort();
    this.processing.set(false);
    this.agentError.set('ยกเลิกโดยผู้ใช้');
  }

  /**
   * Main entry point: extract knowledge from text and create/update a wiki page.
   */
  async extractAndMerge(text: string): Promise<WikiAgentResult> {
    this.processing.set(true);
    this.agentError.set('');
    this.lastResult.set(null);

    try {
      // Step 1: Get existing page list for context
      await this.wiki.listPages();
      const existingPages = this.wiki.pages();

      // Step 2: Ask AI to decide — create or update?
      const decision = await this.decideAction(text, existingPages);

      // Brief pause between API calls to avoid rate limiting
      await new Promise((r) => setTimeout(r, 1000));

      let result: WikiAgentResult;

      if (decision.action === 'update' && decision.slug) {
        // Validate: verify the target slug actually exists (AI sometimes hallucinates slugs)
        const targetPage = existingPages.find((p) => p.slug === decision.slug);
        if (!targetPage) {
          // AI said update but slug doesn't exist — find best match by title or content
          const fallback = this.findBestMatch(text, decision.title ?? '', existingPages);
          if (fallback) {
            result = await this.mergeIntoExisting(fallback.slug, text);
          } else {
            const slug = decision.slug || this.wiki.generateSlug(text.slice(0, 80));
            result = await this.createNewPage(slug, text);
          }
        } else if (this.isSimilarTopic(text, targetPage.title)) {
          result = await this.mergeIntoExisting(decision.slug, text);
        } else {
          // AI chose to merge but topics don't overlap enough — force create
          const slug = this.wiki.generateSlug(text.slice(0, 80));
          result = await this.createNewPage(slug, text);
        }
      } else {
        // AI says create — run through all duplicate-detection layers before creating
        const proposedSlug = decision.slug || this.wiki.generateSlug(decision.title ?? 'untitled');
        const proposedTitle = decision.title ?? proposedSlug;

        const duplicate = this.findBestMatch(text, proposedTitle, existingPages, proposedSlug);
        if (duplicate) {
          result = await this.mergeIntoExisting(duplicate.slug, text);
        } else {
          result = await this.createNewPage(proposedSlug, text);
        }
      }

      this.lastResult.set(result);
      return result;
    } catch (e) {
      const errorMessage = String(e);
      console.error('[WikiAgent] extractAndMerge failed:', e);
      this.agentError.set(errorMessage);
      throw new Error(errorMessage);
    } finally {
      this.processing.set(false);
    }
  }

  /**
   * Central duplicate-detection logic. Returns the best matching existing page or null.
   * Checks (in order of reliability):
   *   1. Exact slug match
   *   2. Normalized slug match (strip hyphens/spaces, lowercase)
   *   3. Slug prefix match (proposed slug is prefix of existing or vice versa, min 6 chars)
   *   4. Title exact / substring match
   *   5. Content word-overlap ≥ 40% against cached page content
   *   6. All-keyword match between input text and page title
   */
  private findBestMatch(
    text: string,
    proposedTitle: string,
    existingPages: WikiMeta[],
    proposedSlug?: string,
  ): WikiMeta | null {
    const normalize = (s: string) => s.toLowerCase().replaceAll(/[\s\-_]+/g, '');
    const pSlug = normalize(proposedSlug ?? '');
    const pTitle = proposedTitle.toLowerCase().trim();

    const slugOrTitleMatch = this.matchBySlugOrTitle(existingPages, proposedSlug, pSlug, pTitle);
    if (slugOrTitleMatch) return slugOrTitleMatch;

    const contentMatch = this.matchByContentOverlap(text, existingPages);
    if (contentMatch) return contentMatch;

    // 6. All-keyword match between input and page title
    return existingPages.find(
      (p) => this.isSimilarTopic(text, p.title) && this.isExactTopicMatch(text, p.title),
    ) ?? null;
  }

  /** Checks 1–4: slug-based and title-based duplicate detection. */
  private matchBySlugOrTitle(
    existingPages: WikiMeta[],
    proposedSlug: string | undefined,
    pSlug: string,
    pTitle: string,
  ): WikiMeta | null {
    for (const page of existingPages) {
      if (this.slugMatches(page, proposedSlug, pSlug)) return page;
      if (this.titleMatches(page, pTitle)) return page;
    }
    return null;
  }

  private slugMatches(page: WikiMeta, proposedSlug: string | undefined, pSlug: string): boolean {
    const normalize = (s: string) => s.toLowerCase().replaceAll(/[\s\-_]+/g, '');
    const eSlug = normalize(page.slug);
    const MIN_SLUG_LEN = 6;
    if (proposedSlug && page.slug === proposedSlug) return true;
    if (pSlug.length >= 4 && eSlug === pSlug) return true;
    if (pSlug.length >= MIN_SLUG_LEN && eSlug.length >= MIN_SLUG_LEN) {
      if (eSlug.startsWith(pSlug) || pSlug.startsWith(eSlug)) return true;
    }
    return false;
  }

  private titleMatches(page: WikiMeta, pTitle: string): boolean {
    const eTitle = page.title.toLowerCase().trim();
    if (eTitle === pTitle) return true;
    if (pTitle.length >= 4 && (eTitle.includes(pTitle) || pTitle.includes(eTitle))) return true;
    return false;
  }

  /** Check 5: Content word-overlap ≥ 40% with cached page. */
  private matchByContentOverlap(text: string, existingPages: WikiMeta[]): WikiMeta | null {
    const inputWords = new Set(text.toLowerCase().split(/\s+/).filter((w) => w.length > 3));
    for (const page of existingPages) {
      const cached = this.wiki._contentCache.get(page.slug) ?? '';
      if (!cached) continue;
      const pageWords = cached.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
      if (pageWords.length === 0) continue;
      let overlap = 0;
      for (const w of pageWords) {
        if (inputWords.has(w)) overlap++;
      }
      if (overlap / pageWords.length >= 0.4) return page;
    }
    return null;
  }

  /**
   * Check if the input text and page title share enough specific keywords
   * to be considered the same topic (not just same broad category).
   */
  private isSimilarTopic(text: string, pageTitle: string): boolean {
    const stopWords = new Set([
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'and', 'or', 'not', 'this', 'that', 'it', 'from', 'by', 'as',
      'how', 'what', 'why', 'when', 'which', 'setup', 'guide', 'tutorial',
      'การ', 'ใน', 'ของ', 'ที่', 'และ', 'จาก', 'ให้', 'ได้', 'กับ', 'อะไร',
      'คือ', 'เรื่อง', 'อธิบาย', 'ว่า', 'มี', 'ไม่', 'แบบ', 'เป็น', 'แล้ว', 'นะ',
      'จริงๆ', 'ด้วย', 'ยัง', 'สำหรับ',
    ]);

    const extractKeywords = (str: string): Set<string> => {
      const words = str.toLowerCase().split(/[\s\-_,.:;!?()[\]{}]+/);
      return new Set(words.filter((w) => w.length > 2 && !stopWords.has(w)));
    };

    const textKeywords = extractKeywords(text.slice(0, 500));
    const titleKeywords = extractKeywords(pageTitle);

    if (titleKeywords.size === 0) return false;

    // Count how many title keywords appear in the text
    let matchCount = 0;
    for (const keyword of titleKeywords) {
      if (textKeywords.has(keyword)) matchCount++;
    }

    // Require at least 50% of title keywords to match (lowered from 60%)
    // This handles cases like "Angular Signals" (2 keywords) where 1 match = 50%
    const matchRatio = matchCount / titleKeywords.size;
    return matchRatio >= 0.5;
  }

  /**
   * Stricter check: ALL title keywords must appear in the text.
   * Used as a second gate to prevent merging when topics only partially overlap.
   */
  private isExactTopicMatch(text: string, pageTitle: string): boolean {
    const stopWords = new Set([
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'and', 'or', 'not', 'this', 'that', 'it', 'from', 'by', 'as',
      'how', 'what', 'why', 'when', 'which', 'setup', 'guide', 'tutorial',
      'การ', 'ใน', 'ของ', 'ที่', 'และ', 'จาก', 'ให้', 'ได้', 'กับ', 'อะไร',
      'คือ', 'เรื่อง', 'อธิบาย', 'ว่า', 'มี', 'ไม่', 'แบบ', 'เป็น', 'แล้ว', 'นะ',
    ]);
    const words = (str: string) =>
      new Set(str.toLowerCase().split(/[\s\-_,.:;!?()[\]{}]+/).filter((w) => w.length > 2 && !stopWords.has(w)));

    const titleKeywords = words(pageTitle);
    const textKeywords = words(text.slice(0, 500));

    if (titleKeywords.size === 0) return false;
    for (const kw of titleKeywords) {
      if (!textKeywords.has(kw)) return false;
    }
    return true;
  }

  private detectLanguage(text: string): string {
    const sample = text.slice(0, 300);
    const thaiChars = (sample.match(/[\u0E00-\u0E7F]/g) ?? []).length;
    const jpChars   = (sample.match(/[\u3040-\u30FF\u4E00-\u9FFF]/g) ?? []).length;
    const latinChars = (sample.match(/[a-zA-Z]/g) ?? []).length;
    if (thaiChars > 5) return 'Thai (ภาษาไทย)';
    if (jpChars > 5)   return 'Japanese/Chinese';
    if (latinChars > 10) return 'English';
    return 'Thai (ภาษาไทย)'; // default for this app
  }

  private langInstruction(text: string): string {
    const lang = this.detectLanguage(text);
    return `\n\n⚠️ LANGUAGE OVERRIDE: The detected language of the input is **${lang}**. You MUST write ALL output — title, headings, bullet points, descriptions, everything — in ${lang}. Do NOT use Chinese (中文) unless the input language is Chinese. This overrides everything else.`;
  }

  private async decideAction(
    text: string,
    existingPages: WikiMeta[],
  ): Promise<{ action: string; slug?: string; title?: string }> {
    const pageList = existingPages.length > 0
      ? existingPages.map((p) => `- ${p.slug}: ${p.title}`).join('\n')
      : '(no existing pages)';

    const messages: OllamaMessage[] = [
      { role: 'system', content: DECIDE_SYSTEM_PROMPT + this.langInstruction(text) },
      {
        role: 'user',
        content: `Existing wiki pages:\n${pageList}\n\n---\nNew text to process:\n${text}`,
      },
    ];

    const response = await firstValueFrom(this.ai.chat(messages));
    this.ai.isLoading.set(false);

    const raw = response.message.content.trim();
    try {
      return JSON.parse(raw) as { action: string; slug?: string; title?: string };
    } catch {
      // Fallback: create a new page if AI response isn't valid JSON
      return { action: 'create', slug: this.wiki.generateSlug(text.slice(0, 50)), title: text.slice(0, 50) };
    }
  }

  private async createNewPage(slug: string, text: string): Promise<WikiAgentResult> {
    // Slugs can originate from AI output (decideAction / ingestSource), which is
    // influenced by untrusted source text — re-slugify to strip any path
    // traversal characters before it reaches the filesystem command.
    slug = this.wiki.generateSlug(slug);
    const messages: OllamaMessage[] = [
      { role: 'system', content: EXTRACT_SYSTEM_PROMPT + this.langInstruction(text) },
      { role: 'user', content: text },
    ];

    const response = await firstValueFrom(this.ai.chat(messages));
    this.ai.isLoading.set(false);

    const content = this.sanitizeWikiContent(response.message.content);
    const saved = await this.wiki.savePage(slug, content);

    return { action: 'created', slug: saved.slug, title: saved.title };
  }

  private async mergeIntoExisting(slug: string, newText: string): Promise<WikiAgentResult> {
    // Re-slugify: slug may come from AI output (defense-in-depth, idempotent on
    // already-valid slugs).
    slug = this.wiki.generateSlug(slug);
    // Load the existing page content
    await this.wiki.loadPage(slug);
    const existing = this.wiki.activePage();
    if (!existing) {
      // Page disappeared — fall back to create
      return this.createNewPage(slug, newText);
    }

    const messages: OllamaMessage[] = [
      { role: 'system', content: MERGE_SYSTEM_PROMPT + this.langInstruction(newText) },
      {
        role: 'user',
        content: `EXISTING WIKI PAGE:\n\`\`\`markdown\n${existing.content}\n\`\`\`\n\n---\nNEW INFORMATION TO MERGE:\n${newText}`,
      },
    ];

    const response = await firstValueFrom(this.ai.chat(messages));
    this.ai.isLoading.set(false);

    const mergedContent = this.sanitizeWikiContent(response.message.content);
    const saved = await this.wiki.savePage(slug, mergedContent);

    return { action: 'updated', slug: saved.slug, title: saved.title };
  }

  /**
   * Clean up AI output: fix common formatting issues with frontmatter.
   */
  private sanitizeWikiContent(raw: string): string {
    let content = raw.trim();

    // Fix: AI sometimes wraps frontmatter in ```yaml ... ``` instead of --- ... ---
    content = content.replaceAll(/^```(?:yaml|yml)?\s*\n/gm, '---\n');
    content = content.replaceAll(/\n```\s*\n(#\s)/gm, '\n---\n$1');

    // Fix: remove leading ``` if the whole content starts with a code fence
    if (content.startsWith('```')) {
      content = content.replace(/^```\w*\n/, '---\n');
    }

    // Ensure frontmatter starts with ---
    if (!content.startsWith('---')) {
      // Try to find title/tags/provenance pattern and wrap it
      const fmMatch = /^(title:.*\n(?:tags:.*\n)?(?:provenance:.*\n)?)/m.exec(content);
      if (fmMatch) {
        content = `---\n${fmMatch[1]}---\n${content.slice(fmMatch[0].length)}`;
      }
    }

    return content;
  }

  /**
   * Ingest a source document: compile into multiple wiki pages, update _index and _log.
   */
  async ingestSource(sourceText: string, sourceTitle?: string): Promise<WikiAgentResult[]> {
    this.processing.set(true);
    this.agentError.set('');
    const results: WikiAgentResult[] = [];
    try {
      await this.wiki.listPages();
      const existingPages = this.wiki.pages();
      const today = new Date().toISOString().slice(0, 10);
      const messages: OllamaMessage[] = [
        { role: 'system', content: INGEST_SYSTEM_PROMPT + this.langInstruction(sourceText) },
        {
          role: 'user',
          content: sourceTitle ? `Source title: "${sourceTitle}"\n\n${sourceText}` : sourceText,
        },
      ];

      const response = await firstValueFrom(this.ai.chat(messages));
      this.ai.isLoading.set(false);

      let pages: { slug: string; title: string; content: string }[];
      try {
        const raw = response.message.content
          .trim()
          .replace(/^```(?:json)?\s*/m, '')
          .replace(/\s*```\s*$/m, '');
        pages = JSON.parse(raw) as typeof pages;
        if (!Array.isArray(pages)) throw new Error('not array');
      } catch {
        // Fallback: single-page extraction
        const single = await this.extractAndMerge(sourceText);
        await this.wiki.updateIndex();
        const today2 = new Date().toISOString().slice(0, 10);
        await this.wiki.appendLog(`## [${today2}] ingest | ${sourceTitle ?? 'Source'}\n\n- 1 page: [[${single.slug}]] (${single.action})`);
        return [single];
      }

      const savedPages = await Promise.allSettled(
        pages.map(async (page) => {
          const content = this.sanitizeWikiContent(page.content);
          const duplicate = this.findBestMatch(content, page.title, existingPages, page.slug);
          if (duplicate) {
            return this.mergeIntoExisting(duplicate.slug, content);
          } else {
            // page.slug is AI-generated — sanitize before it hits the filesystem.
            const safeSlug = this.wiki.generateSlug(page.slug || page.title);
            const saved = await this.wiki.savePage(safeSlug, content, true);
            return { action: 'created' as const, slug: saved.slug, title: saved.title };
          }
        }),
      );
      for (const r of savedPages) {
        if (r.status === 'fulfilled') results.push(r.value);
      }

      await this.wiki.updateIndex();
      const pageList = results.map((r) => `[[${r.slug}]] (${r.action})`).join(', ');
      await this.wiki.appendLog(`## [${today}] ingest | ${sourceTitle ?? 'Source'}\n\n- ${results.length} page(s): ${pageList}`);
      this.lastResult.set(results[0] ?? null);
      return results;
    } catch (e) {
      this.agentError.set(String(e));
      throw e;
    } finally {
      this.processing.set(false);
    }
  }

  /**
   * Lint the wiki: find orphan pages, missing concepts, and suggest improvements.
   */
  async lintWiki(): Promise<{
    orphanPages: { slug: string; title: string }[];
    missingLinks: { concept: string; mentionedIn: string[]; suggestion: string }[];
    suggestions: string[];
  }> {
    const pages = this.wiki.contentPages();
    if (pages.length === 0) {
      return { orphanPages: [], missingLinks: [], suggestions: ['Wiki is empty. Start ingesting sources!'] };
    }

    // Build inbound-link map
    const inboundLinks = new Map<string, string[]>();
    for (const page of pages) {
      const content = this.wiki._contentCache.get(page.slug) ?? '';
      for (const target of this.wiki.extractLinks(content)) {
        if (!inboundLinks.has(target)) inboundLinks.set(target, []);
        inboundLinks.get(target)!.push(page.slug);
      }
    }

    const orphanSlugs = pages
      .filter((p) => !inboundLinks.has(p.slug))
      .map((p) => ({ slug: p.slug, title: p.title }));

    const pageIndex = pages.map((p) => `- ${p.slug}: ${p.title}`).join('\n');
    const snippets = pages
      .slice(0, 15)
      .map((p) => {
        const body = (this.wiki._contentCache.get(p.slug) ?? '').replace(/^---[\s\S]*?---\s*/m, '').slice(0, 250);
        return `## ${p.slug} (${p.title})\n${body}`;
      })
      .join('\n\n');

    const orphanLines = orphanSlugs.map((p) => `- ${p.slug}: ${p.title}`).join('\n') || 'none';
    const messages: OllamaMessage[] = [
      { role: 'system', content: LINT_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          `Wiki: ${pages.length} pages.`,
          `\nPage list:\n${pageIndex}`,
          `\nPotential orphans (no inbound links):\n${orphanLines}`,
          `\nContent snippets:\n${snippets}`,
        ].join(''),
      },
    ];

    const response = await firstValueFrom(this.ai.chat(messages));
    this.ai.isLoading.set(false);

    try {
      const raw = response.message.content
        .trim()
        .replace(/^```(?:json)?\s*/m, '')
        .replace(/\s*```\s*$/m, '');
      return JSON.parse(raw) as { orphanPages: { slug: string; title: string }[]; missingLinks: { concept: string; mentionedIn: string[]; suggestion: string }[]; suggestions: string[] };
    } catch {
      return {
        orphanPages: orphanSlugs,
        missingLinks: [],
        suggestions: ['Could not parse AI lint response.'],
      };
    }
  }
}
