'use client';

import { useState, useCallback, useRef } from 'react';
import { useReaderStore } from '@/store/useReaderStore';

export function useAgentStream() {
  const [isStreaming, setIsStreaming] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  /**
   * Translate specific page text via Local Agent Stream
   */
  const translatePage = useCallback(
    async (pageNumber: number, text: string, force: boolean = false) => {
      if (!text || text.trim().length === 0) {
        useReaderStore.getState().setTranslation(pageNumber, {
          status: 'completed',
          originalText: '',
          translatedMarkdown: '*(此頁面無可提取的文字內容或為純圖像)*',
        });
        return;
      }

      const { translationsCache, setTranslation, appendTranslationStream, translationSettings } = useReaderStore.getState();

      // Check cache unless forced: verify cache exists and is completed
      const cached = translationsCache[pageNumber];
      const hasChinese = cached?.translatedMarkdown && /[\u4e00-\u9fa5]/.test(cached.translatedMarkdown);

      if (!force && cached && cached.status === 'completed' && hasChinese) {
        return;
      }

      // Abort previous stream if active
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      setIsStreaming(true);
      setTranslation(pageNumber, {
        pageNumber,
        originalText: text,
        translatedMarkdown: '',
        status: 'translating',
        error: undefined,
      });

      try {
        const response = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageNumber,
            text,
            systemPrompt: translationSettings?.systemPrompt,
            settings: translationSettings,
          }),
          signal: abortControllerRef.current.signal,
        });

        if (!response.ok) {
          // Surface the server's explanation (e.g. "agy 尚未登入") instead of a bare status.
          const detail = await response.json().then((j) => (typeof j?.error === 'string' ? j.error : null)).catch(() => null);
          throw new Error(detail ?? `HTTP ${response.status}: ${response.statusText}`);
        }

        if (!response.body) {
          throw new Error('No response body from agent');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let done = false;
        let buffer = '';
        let streamError: string | null = null;

        while (!done) {
          const { value, done: readerDone } = await reader.read();
          done = readerDone;

          if (value) {
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith(':')) continue;
              if (trimmed === 'data: [DONE]') break;

              if (trimmed.startsWith('data: ')) {
                const jsonStr = trimmed.slice(6);
                try {
                  const parsed = JSON.parse(jsonStr);
                  if (parsed.error) streamError = String(parsed.error);
                  const contentChunk = parsed.choices?.[0]?.delta?.content || '';
                  if (contentChunk) {
                    appendTranslationStream(pageNumber, contentChunk);
                  }
                } catch {
                  // ignore chunk parse errors
                }
              }
            }
          }
        }

        if (streamError) throw new Error(streamError);

        useReaderStore.getState().setTranslation(pageNumber, { status: 'completed' });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;

        console.error('Translation error:', err);
        const message = err instanceof Error ? err.message : '翻譯服務連線失敗，請點擊重試。';
        useReaderStore.getState().setTranslation(pageNumber, {
          status: 'error',
          error: message,
        });
      } finally {
        setIsStreaming(false);
      }
    },
    []
  );

  /**
   * Translate custom user input text directly
   */
  const translateCustomText = useCallback(
    async (
      text: string,
      onChunk: (chunk: string) => void,
      onStart: () => void,
      onComplete: () => void,
      onError: (err: string) => void
    ) => {
      if (!text || text.trim().length === 0) return;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      setIsStreaming(true);
      onStart();

      const { translationSettings } = useReaderStore.getState();

      try {
        const response = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pageNumber: 0,
            text,
            isCustom: true,
            systemPrompt: translationSettings?.systemPrompt,
            settings: translationSettings,
          }),
          signal: abortControllerRef.current.signal,
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        if (!response.body) {
          throw new Error('No response body from agent');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let done = false;
        let buffer = '';

        while (!done) {
          const { value, done: readerDone } = await reader.read();
          done = readerDone;

          if (value) {
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith(':')) continue;
              if (trimmed === 'data: [DONE]') break;

              if (trimmed.startsWith('data: ')) {
                const jsonStr = trimmed.slice(6);
                try {
                  const parsed = JSON.parse(jsonStr);
                  const contentChunk = parsed.choices?.[0]?.delta?.content || '';
                  if (contentChunk) {
                    onChunk(contentChunk);
                  }
                } catch {
                  // ignore
                }
              }
            }
          }
        }

        onComplete();
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        console.error('Custom translation error:', err);
        const message = err instanceof Error ? err.message : '翻譯失敗，請點擊重試。';
        onError(message);
      } finally {
        setIsStreaming(false);
      }
    },
    []
  );

  return {
    isStreaming,
    translatePage,
    translateCustomText,
  };
}
