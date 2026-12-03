import { describe, it, expect, vi } from 'vitest';
import {
  preprocessAcademicText,
  refineAcademicTerminology,
  formatSectionHeading,
  isMarkdownTableBlock,
  isNonTranslatableCell,
  translateMarkdownTableBlock,
} from '@/lib/translation';

describe('translation helpers', () => {
  describe('preprocessAcademicText', () => {
    it('merges hyphenated line breaks and fixes ligatures', () => {
      const raw = 'trans-\nduction with ef\uFB01cient \uFB02ow';
      expect(preprocessAcademicText(raw)).toBe('transduction with efficient flow');
    });

    it('strips arXiv watermark lines and separates Abstract heading', () => {
      const raw = 'arXiv:1706.03762v7 [cs.CL] 2 Aug 2023\nAbstract\nWe propose a new architecture.';
      const result = preprocessAcademicText(raw);
      expect(result).not.toContain('arXiv:');
      expect(result).toContain('Abstract\n\nWe propose a new architecture.');
    });
  });

  describe('refineAcademicTerminology', () => {
    it('standardizes ML terminology with English terms without duplicating', () => {
      const input = '我們使用自我注意力與殘留連接，並進行消融研究。';
      const once = refineAcademicTerminology(input);
      expect(once).toContain('自注意力機制 (Self-Attention)');
      expect(once).toContain('殘差連接 (Residual Connection)');
      expect(once).toContain('消融實驗 (Ablation Study)');
      // Running again should not duplicate parenthetical annotations
      expect(refineAcademicTerminology(once)).toBe(once);
    });
  });

  describe('formatSectionHeading', () => {
    it('recognizes standard academic headings and numbered subsections', () => {
      expect(formatSectionHeading('Abstract')).toBe('📋 論文摘要 (Abstract)');
      expect(formatSectionHeading('1. Introduction')).toBe('1. 研究背景與引言 (Introduction)');
      expect(formatSectionHeading('3.2 Multi-Head Attention')).toBe('3.2 Multi-Head Attention');
    });

    it('rejects long sentences as headings', () => {
      const longSentence = 'Introduction to a very long paragraph that is definitely not a short section heading title.';
      expect(formatSectionHeading(longSentence)).toBeNull();
    });
  });

  describe('Markdown table translation preservation', () => {
    it('detects Markdown tables and preserves them in preprocessAcademicText', () => {
      const table = '| Date | Case Record |\n| --- | --- |\n| 2024/8/29 | No need for statement. |';
      expect(isMarkdownTableBlock(table)).toBe(true);
      expect(preprocessAcademicText(table)).toBe(table);
    });

    it('skips non-translatable cells and deduplicates repeated cell translations', async () => {
      expect(isNonTranslatableCell('2026/8/12')).toBe(true);
      expect(isNonTranslatableCell('qa@gff.co.th')).toBe(true);
      expect(isNonTranslatableCell('19')).toBe(true);
      expect(isNonTranslatableCell('TPJ container need it')).toBe(false);

      const table = [
        '| Document | Notice | Date |',
        '| --- | --- | --- |',
        '| Health Certificate | TPJ container need it | 2026/8/12 |',
        '| EUCC | TPJ container need it | qa@gff.co.th |',
      ].join('\n');

      const mockTranslate = vi.fn(async (text: string) => `ZH(${text})`);
      const result = await translateMarkdownTableBlock(table, mockTranslate);

      // 6 unique translatable cells ('TPJ container need it' appears twice but is only translated once)
      expect(mockTranslate).toHaveBeenCalledTimes(6);
      expect(result).toContain('| ZH(Document) | ZH(Notice) | ZH(Date) |');
      expect(result).toContain('| --- | --- | --- |');
      expect(result).toContain('| ZH(Health Certificate) | ZH(TPJ container need it) | 2026/8/12 |');
      expect(result).toContain('| ZH(EUCC) | ZH(TPJ container need it) | qa@gff.co.th |');
    });
  });
});
