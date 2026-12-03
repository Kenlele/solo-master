import { describe, it, expect, beforeEach } from 'vitest';
import { useReaderStore } from '@/store/useReaderStore';
import type { DrawStroke, PDFFileInfo } from '@/types/reader';

const sampleFile: PDFFileInfo = {
  id: 'doc-attention-2017',
  name: 'Attention_Is_All_You_Need.pdf',
  size: 2_048_000,
  totalPages: 15,
};

const makeStroke = (id: string): DrawStroke => ({
  id,
  tool: 'highlighter',
  color: 'rgba(250, 204, 21, 0.4)',
  size: 22,
  points: [
    { x: 0.1, y: 0.2 },
    { x: 0.5, y: 0.2 },
  ],
});

describe('useReaderStore', () => {
  beforeEach(() => {
    useReaderStore.setState({
      file: null,
      currentPage: 1,
      totalPages: 0,
      scale: 1.15,
      rotation: 0,
      splitRatio: 50,
      annotations: {},
      history: [],
      extractedPages: {},
      translationsCache: {},
    });
  });

  it('clamps scale between 0.5 and 3.0', () => {
    const { setScale } = useReaderStore.getState();
    setScale(0.1);
    expect(useReaderStore.getState().scale).toBe(0.5);

    setScale(5.0);
    expect(useReaderStore.getState().scale).toBe(3.0);

    setScale((prev) => prev - 0.5);
    expect(useReaderStore.getState().scale).toBe(2.5);
  });

  it('normalizes rotation within 0-359 degrees', () => {
    const { setRotation } = useReaderStore.getState();
    setRotation(270);
    expect(useReaderStore.getState().rotation).toBe(270);

    setRotation((prev) => prev + 90);
    expect(useReaderStore.getState().rotation).toBe(0);

    setRotation(-90);
    expect(useReaderStore.getState().rotation).toBe(270);
  });

  it('clamps splitRatio between 20 and 80', () => {
    const { setSplitRatio } = useReaderStore.getState();
    setSplitRatio(5);
    expect(useReaderStore.getState().splitRatio).toBe(20);

    setSplitRatio(95);
    expect(useReaderStore.getState().splitRatio).toBe(80);
  });

  it('clamps currentPage to valid range and syncs reading history', () => {
    const { setFile, setCurrentPage } = useReaderStore.getState();
    setFile(sampleFile);

    setCurrentPage(999);
    expect(useReaderStore.getState().currentPage).toBe(15);
    expect(useReaderStore.getState().history[0]?.lastReadPage).toBe(15);

    setCurrentPage(0);
    expect(useReaderStore.getState().currentPage).toBe(1);
  });

  it('supports adding, undoing, removing, and clearing page strokes', () => {
    const { setFile, addStroke, undoStroke, removeStroke, clearPageStrokes } =
      useReaderStore.getState();

    setFile(sampleFile);
    addStroke(1, makeStroke('s1'));
    addStroke(1, makeStroke('s2'));
    addStroke(1, makeStroke('s3'));

    expect(useReaderStore.getState().annotations[sampleFile.id][1]).toHaveLength(3);

    undoStroke(1);
    expect(useReaderStore.getState().annotations[sampleFile.id][1].map((s) => s.id)).toEqual([
      's1',
      's2',
    ]);

    removeStroke(1, 's1');
    expect(useReaderStore.getState().annotations[sampleFile.id][1].map((s) => s.id)).toEqual([
      's2',
    ]);

    clearPageStrokes(1);
    expect(useReaderStore.getState().annotations[sampleFile.id][1]).toEqual([]);
  });

  it('never persists apiKey in storage partialize output', () => {
    const { setTranslationSettings } = useReaderStore.getState();
    setTranslationSettings({
      provider: 'custom_llm',
      apiKey: 'sk-secret-test-key',
      apiEndpoint: 'https://api.openai.com/v1/chat/completions',
      modelName: 'gpt-4o-mini',
    });

    const partialize = useReaderStore.persist.getOptions().partialize;
    const persisted = partialize?.(useReaderStore.getState()) as {
      translationSettings?: { apiKey?: string; provider?: string; modelName?: string };
    };
    expect(persisted?.translationSettings?.apiKey).toBe('');
    expect(persisted?.translationSettings?.provider).toBe('custom_llm');
    expect(persisted?.translationSettings?.modelName).toBe('gpt-4o-mini');
  });

  it('cleans up orphan annotations when removing a history item', () => {
    const { setFile, addStroke, removeHistoryItem } = useReaderStore.getState();
    setFile(sampleFile);
    addStroke(1, makeStroke('s1'));
    expect(useReaderStore.getState().annotations[sampleFile.id]?.[1]).toHaveLength(1);

    removeHistoryItem(sampleFile.id);
    expect(useReaderStore.getState().history).toHaveLength(0);
    expect(useReaderStore.getState().annotations[sampleFile.id]).toBeUndefined();
  });
});
