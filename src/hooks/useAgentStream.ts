'use client';

import { useState, useCallback, useRef } from 'react';
import { useReaderStore } from '@/store/useReaderStore';
import { saveTranslationsToStorage } from '@/lib/pdfCache';

async function consumeTranslationSSE(
  response: Response,
  onChunk: (chunk: string) => void
): Promise<void> {
  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}: ${response.statusText}`;
    try {
      const errJson = await response.json();
      if (errJson?.error) errorDetail = errJson.error;
    } catch {
      // keep HTTP status fallback
    }
    throw new Error(errorDetail);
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
        if (trimmed === 'data: [DONE]') return;

        if (trimmed.startsWith('data: ')) {
          const jsonStr = trimmed.slice(6);
          try {
            const parsed = JSON.parse(jsonStr);
            const contentChunk = parsed.choices?.[0]?.delta?.content || '';
            if (contentChunk) {
              onChunk(contentChunk);
            }
          } catch {
            // ignore partial JSON frames
          }
        }
      }
    }
  }
}

export function useAgentStream() {
  const [isStreaming, setIsStreaming] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeTargetPageRef = useRef<number | null>(null);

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

      const { translationsCache, setTranslation, appendTranslationStream, translationSettings } =
        useReaderStore.getState();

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
      const controller = new AbortController();
      abortControllerRef.current = controller;
      activeTargetPageRef.current = pageNumber;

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
          signal: controller.signal,
        });

        await consumeTranslationSSE(response, (chunk) => {
          appendTranslationStream(pageNumber, chunk);
        });

        useReaderStore.getState().setTranslation(pageNumber, { status: 'completed' });
        const currentState = useReaderStore.getState();
        if (currentState.file?.id) {
          saveTranslationsToStorage(currentState.file.id, currentState.translationsCache);
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          if (activeTargetPageRef.current !== pageNumber) {
            useReaderStore.getState().setTranslation(pageNumber, { status: 'idle' });
          }
          return;
        }

        console.error('Translation error:', err);
        const message = err instanceof Error ? err.message : '翻譯服務連線失敗，請點擊重試。';
        useReaderStore.getState().setTranslation(pageNumber, {
          status: 'error',
          error: message,
        });
      } finally {
        if (abortControllerRef.current === controller) {
          setIsStreaming(false);
        }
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
      const controller = new AbortController();
      abortControllerRef.current = controller;
      activeTargetPageRef.current = 0;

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
          signal: controller.signal,
        });

        await consumeTranslationSSE(response, onChunk);
        onComplete();
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        console.error('Custom translation error:', err);
        const message = err instanceof Error ? err.message : '翻譯失敗，請點擊重試。';
        onError(message);
      } finally {
        if (abortControllerRef.current === controller) {
          setIsStreaming(false);
        }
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
