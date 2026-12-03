import { describe, it, expect } from 'vitest';
import { extractStructuredTextFromPdfItems } from '@/lib/pdfLayout';

describe('extractStructuredTextFromPdfItems', () => {
  it('sorts out-of-order PDF items top-to-bottom and left-to-right', () => {
    // Simulate Excel-to-PDF export where bottom row appears first in PDF stream
    const items = [
      { str: 'Case Record', transform: [1, 0, 0, 10, 40, 100], width: 60, height: 10 },
      { str: 'CUSTOMER SOP', transform: [1, 0, 0, 14, 200, 750], width: 100, height: 14 },
      { str: '2026/8/12', transform: [1, 0, 0, 10, 450, 720], width: 50, height: 10 },
      { str: 'Update', transform: [1, 0, 0, 10, 350, 720], width: 35, height: 10 },
    ];

    const output = extractStructuredTextFromPdfItems(items);
    const sopIdx = output.indexOf('CUSTOMER SOP');
    const updateIdx = output.indexOf('Update');
    const dateIdx = output.indexOf('2026/8/12');
    const caseIdx = output.indexOf('Case Record');

    expect(sopIdx).toBeGreaterThanOrEqual(0);
    expect(sopIdx).toBeLessThan(updateIdx);
    expect(updateIdx).toBeLessThan(dateIdx);
    expect(dateIdx).toBeLessThan(caseIdx);
  });

  it('formats multi-column rows as a Markdown table', () => {
    const items = [
      { str: 'Company name', transform: [1, 0, 0, 10, 40, 680], width: 70, height: 10 },
      { str: 'GLOBAL FROZEN FOOD CO.,LTD.', transform: [1, 0, 0, 10, 180, 680], width: 160, height: 10 },
      { str: 'Company address', transform: [1, 0, 0, 10, 40, 660], width: 80, height: 10 },
      { str: '8/199 THAILAND', transform: [1, 0, 0, 10, 180, 660], width: 90, height: 10 },
    ];

    const output = extractStructuredTextFromPdfItems(items);
    expect(output).toContain('| Company name | GLOBAL FROZEN FOOD CO.,LTD. |');
    expect(output).toContain('| --- | --- |');
    expect(output).toContain('| Company address | 8/199 THAILAND |');
  });

  it('keeps normal prose lines as plain paragraphs without false table pipes', () => {
    const items = [
      { str: 'Attention', transform: [1, 0, 0, 11, 50, 700], width: 45, height: 11 },
      { str: 'is all you need.', transform: [1, 0, 0, 11, 99, 700], width: 70, height: 11 },
      { str: 'We propose a new architecture.', transform: [1, 0, 0, 11, 50, 686], width: 140, height: 11 },
    ];

    const output = extractStructuredTextFromPdfItems(items);
    expect(output).not.toContain('|');
    expect(output).toContain('Attention is all you need.');
    expect(output).toContain('We propose a new architecture.');
  });
});
