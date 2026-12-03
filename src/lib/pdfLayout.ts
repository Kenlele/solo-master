export interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface VisualRow {
  y: number;
  height: number;
  items: PositionedItem[];
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

/**
 * Group raw PDF.js text items into visually ordered lines and Markdown tables.
 * Handles PDFs exported from Excel/Word where stream order is NOT top-to-bottom.
 */
export function extractStructuredTextFromPdfItems(items: PdfTextItemLike[]): string {
  if (!items || items.length === 0) return '';

  const positioned: PositionedItem[] = [];
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const trimmed = item.str.trim();
    if (!trimmed) continue;

    const transform = item.transform;
    const x = transform && typeof transform[4] === 'number' ? transform[4] : 0;
    const y = transform && typeof transform[5] === 'number' ? transform[5] : 0;
    const height =
      typeof item.height === 'number' && item.height > 0
        ? item.height
        : transform && typeof transform[3] === 'number'
          ? Math.abs(transform[3])
          : 10;
    const width =
      typeof item.width === 'number' && item.width >= 0
        ? item.width
        : trimmed.length * (height * 0.5);

    positioned.push({ str: item.str, x, y, width, height });
  }

  if (positioned.length === 0) return '';

  // 1. Sort top-to-bottom (higher Y first in PDF coordinate space), then left-to-right
  positioned.sort((a, b) => {
    const tol = Math.max(3, Math.min(a.height, b.height) * 0.45);
    if (Math.abs(a.y - b.y) <= tol) {
      return a.x - b.x;
    }
    return b.y - a.y;
  });

  // 2. Cluster into visual rows
  const rows: VisualRow[] = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    const rowTol = lastRow ? Math.max(3, Math.min(lastRow.height, item.height) * 0.45) : 4;

    if (lastRow && Math.abs(lastRow.y - item.y) <= rowTol) {
      lastRow.items.push(item);
      lastRow.height = Math.max(lastRow.height, item.height);
    } else {
      rows.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  // Ensure each row is strictly sorted left-to-right
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }

  // 3. Split each row into cells whenever there is a significant horizontal column gap
  const parsedRows = rows.map((row) => {
    const cells: string[] = [];
    let currentCell = '';
    let prevEndX: number | null = null;

    for (const item of row.items) {
      const text = item.str.trim();
      if (!text) continue;

      if (prevEndX !== null) {
        const gap = item.x - prevEndX;
        const colGapThreshold = Math.max(18, row.height * 1.8);
        if (gap > colGapThreshold) {
          cells.push(currentCell.trim());
          currentCell = text;
        } else {
          const needsSpace =
            currentCell.length > 0 &&
            gap > Math.max(1.5, row.height * 0.12) &&
            !currentCell.endsWith(' ') &&
            !/[\u4e00-\u9fa5]$/.test(currentCell);
          currentCell += (needsSpace ? ' ' : '') + text;
        }
      } else {
        currentCell = text;
      }

      prevEndX = Math.max(prevEndX ?? 0, item.x + item.width);
    }

    if (currentCell.trim()) {
      cells.push(currentCell.trim());
    }

    return {
      y: row.y,
      height: row.height,
      cells,
    };
  });

  // 4. Assemble into Markdown blocks (detecting multi-column table runs vs normal paragraphs)
  const outputBlocks: string[] = [];
  let i = 0;

  while (i < parsedRows.length) {
    const row = parsedRows[i];

    // Check if this starts a table block (2+ consecutive multi-column rows, or single key-value row with >=2 cells)
    if (row.cells.length >= 2) {
      const tableRows: string[][] = [row.cells];
      let j = i + 1;
      while (j < parsedRows.length) {
        const prev = parsedRows[j - 1];
        const next = parsedRows[j];
        const vGap = prev.y - next.y;
        const maxRowGap = Math.max(28, prev.height * 3.2);

        if (next.cells.length >= 2 && vGap <= maxRowGap) {
          tableRows.push(next.cells);
          j++;
        } else {
          break;
        }
      }

      if (tableRows.length >= 2 || row.cells.length >= 2) {
        const colCount = Math.max(...tableRows.map((r) => r.length));
        const normalized = tableRows.map((r) => {
          const padded = [...r];
          while (padded.length < colCount) padded.push('');
          return padded.map(escapeTableCell);
        });

        const header = `| ${normalized[0].join(' | ')} |`;
        const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
        const body = normalized
          .slice(1)
          .map((r) => `| ${r.join(' | ')} |`)
          .join('\n');

        outputBlocks.push(body ? `${header}\n${sep}\n${body}` : `${header}\n${sep}`);
        i = j;
        continue;
      }
    }

    // Normal text line: group into paragraph until a large vertical gap or table row
    const paraLines: string[] = [row.cells.join(' ')];
    let j = i + 1;
    while (j < parsedRows.length) {
      const prev = parsedRows[j - 1];
      const next = parsedRows[j];
      if (next.cells.length >= 2) break;

      const vGap = prev.y - next.y;
      const paraGapThreshold = Math.max(16, prev.height * 1.65);
      if (vGap > paraGapThreshold) break;

      paraLines.push(next.cells.join(' '));
      j++;
    }

    outputBlocks.push(paraLines.join('\n'));
    i = j;
  }

  return outputBlocks.join('\n\n').replace(/[\r\n]{3,}/g, '\n\n').trim();
}
