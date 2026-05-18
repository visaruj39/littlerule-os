import { Injectable } from '@angular/core';

export interface ResearchResult {
  text: string;
  sourceUrl: string;
  sourceTitle: string;
  engine: 'wikipedia' | 'duckduckgo' | 'ai-fallback';
}

interface WikiApiSearchResponse {
  query: { search: { title: string }[] };
}

interface WikiApiExtractResponse {
  query: { pages: Record<string, { title?: string; extract?: string }> };
}

interface DdgApiResponse {
  Heading?: string;
  AbstractText?: string;
  AbstractURL?: string;
}

const TIMEOUT_MS = 12_000;

@Injectable({ providedIn: 'root' })
export class WebResearchService {
  /**
   * Research a topic by searching Wikipedia first, then DuckDuckGo as fallback.
   * Returns raw text + source metadata suitable for passing to WikiAgentService.ingestSource().
   */
  async research(topic: string): Promise<ResearchResult> {
    try {
      const wiki = await this.fetchWikipedia(topic);
      if (wiki) return wiki;
    } catch { /* fall through to next engine */ }

    try {
      const ddg = await this.fetchDuckDuckGo(topic);
      if (ddg) return ddg;
    } catch { /* fall through to fallback */ }

    return {
      text: `Topic: ${topic}\n\nProvide a comprehensive, well-structured explanation of "${topic}". Cover overview, key concepts, usage/applications, strengths, limitations, and related topics.`,
      sourceUrl: '',
      sourceTitle: topic,
      engine: 'ai-fallback',
    };
  }

  private async fetchWikipedia(topic: string): Promise<ResearchResult | null> {
    // Step 1: find the best-matching article title via search API
    const searchParams = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: topic,
      srlimit: '3',
      format: 'json',
      origin: '*',
    });
    const searchResp = await fetch(
      `https://en.wikipedia.org/w/api.php?${searchParams.toString()}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const searchData = await searchResp.json() as WikiApiSearchResponse;
    const hits = searchData.query?.search ?? [];
    if (!hits.length) return null;

    const bestTitle = hits[0].title;

    // Step 2: fetch full plain-text extract
    const extractParams = new URLSearchParams({
      action: 'query',
      prop: 'extracts',
      explaintext: 'true',
      exsectionformat: 'plain',
      titles: bestTitle,
      format: 'json',
      origin: '*',
      redirects: '1',
    });
    const extractResp = await fetch(
      `https://en.wikipedia.org/w/api.php?${extractParams.toString()}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const extractData = await extractResp.json() as WikiApiExtractResponse;
    const pages = Object.values(extractData.query?.pages ?? {});
    if (!pages.length) return null;

    const page = pages[0];
    const extract = page.extract?.trim() ?? '';
    if (extract.length < 100) return null;

    const canonicalTitle = page.title ?? bestTitle;
    const wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(canonicalTitle.replaceAll(' ', '_'))}`;

    return {
      text: extract.slice(0, 8_000), // cap to stay within AI context
      sourceUrl: wikiUrl,
      sourceTitle: canonicalTitle,
      engine: 'wikipedia',
    };
  }

  private async fetchDuckDuckGo(topic: string): Promise<ResearchResult | null> {
    const params = new URLSearchParams({
      q: topic,
      format: 'json',
      no_html: '1',
      skip_disambig: '1',
    });
    const resp = await fetch(
      `https://api.duckduckgo.com/?${params.toString()}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const data = await resp.json() as DdgApiResponse;
    if (!data.AbstractText || data.AbstractText.length < 50) return null;

    return {
      text: data.AbstractText,
      sourceUrl: data.AbstractURL ?? '',
      sourceTitle: data.Heading ?? topic,
      engine: 'duckduckgo',
    };
  }
}
