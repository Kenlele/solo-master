/**
 * Translation module contracts.
 *
 * This module is intentionally independent from React, pdf.js and Next.js:
 * a provider only receives plain text and yields translated text chunks.
 */

export interface TranslateRequest {
  /** Source text to translate (already pre-processed). */
  text: string;
  /** 1-based page number, only used to build the prompt. */
  pageNumber: number;
  /** true when the user typed free text instead of translating a PDF page. */
  isCustom: boolean;
  /** System prompt configured by the user. */
  systemPrompt: string;
  /** Aborting must stop any underlying work (e.g. kill a child process). */
  signal?: AbortSignal;
}

/** Streams translated text chunks. Throws on failure; never falls back silently. */
export type TranslateStream = AsyncGenerator<string, void, void>;

export interface TranslationProvider {
  id: string;
  translate(req: TranslateRequest): TranslateStream;
}
