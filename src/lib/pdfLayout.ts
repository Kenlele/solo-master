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

interface ParsedRow {
  y: number;
  height: number;
  cells: string[];
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function sortPositionedTopToBottom(items: PositionedItem[]): PositionedItem[] {
  return [...items].sort((a, b) => {
    const tol = Math.max(3, Math.min(a.height, b.height) * 0.45);
    if (Math.abs(a.y - b.y) <= tol) {
      return a.x - b.x;
    }
    return b.y - a.y;
  });
}

function clusterItemsIntoVisualRows(items: PositionedItem[]): ParsedRow[] {
  if (items.length === 0) return [];
  const sorted = sortPositionedTopToBottom(items);

  const rows: VisualRow[] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    const rowTol = lastRow ? Math.max(3, Math.min(lastRow.height, item.height) * 0.45) : 4;

    if (lastRow && Math.abs(lastRow.y - item.y) <= rowTol) {
      lastRow.items.push(item);
      lastRow.height = Math.max(lastRow.height, item.height);
    } else {
      rows.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }

  return rows.map((row) => {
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
}

function assembleSingleColumnItems(positioned: PositionedItem[]): string {
  const parsedRows = clusterItemsIntoVisualRows(positioned);
  if (parsedRows.length === 0) return '';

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

  return outputBlocks.join('\n\n').trim();
}

function isProseColumn(rows: ParsedRow[]): boolean {
  if (rows.length < 5) return false;
  const totalChars = rows.reduce((sum, row) => sum + row.cells.join(' ').length, 0);
  if (totalChars / rows.length < 25) return false;
  const singleCellCount = rows.filter((row) => row.cells.length === 1).length;
  return singleCellCount / rows.length >= 0.7;
}

/**
 * Detect standard two-column academic paper pages and assemble full-width bands
 * and column bands in visual reading order (full-width -> left -> right).
 */
function splitTwoColumnRegions(positioned: PositionedItem[]): string[] | null {
  if (positioned.length === 0) return null;

  const minX = Math.min(...positioned.map((p) => p.x));
  const maxX = Math.max(...positioned.map((p) => p.x + p.width));
  const pageWidth = maxX - minX;
  if (pageWidth < 340) return null;

  const zoneLeft = minX + pageWidth * 0.38;
  const zoneRight = minX + pageWidth * 0.62;
  const midX = (minX + maxX) / 2;

  type RegionRole = 'spanning' | 'left' | 'right';
  const tagged: Array<{ item: PositionedItem; role: RegionRole }> = [];
  const leftItems: PositionedItem[] = [];
  const rightItems: PositionedItem[] = [];

  for (const item of positioned) {
    const endX = item.x + item.width;
    const itemMid = item.x + item.width / 2;

    if (item.x < zoneLeft && endX > zoneRight) {
      tagged.push({ item, role: 'spanning' });
    } else if (endX <= zoneRight && itemMid < midX) {
      tagged.push({ item, role: 'left' });
      leftItems.push(item);
    } else if (item.x >= zoneLeft && itemMid >= midX) {
      tagged.push({ item, role: 'right' });
      rightItems.push(item);
    } else {
      return null;
    }
  }

  if (leftItems.length === 0 || rightItems.length === 0) return null;

  const maxLeftEndX = Math.max(...leftItems.map((i) => i.x + i.width));
  const minRightX = Math.min(...rightItems.map((i) => i.x));
  if (minRightX - maxLeftEndX < 10) return null;

  const leftRows = clusterItemsIntoVisualRows(leftItems);
  const rightRows = clusterItemsIntoVisualRows(rightItems);
  if (!isProseColumn(leftRows) || !isProseColumn(rightRows)) return null;

  // Sort all tagged items strictly top-to-bottom to segment vertical bands cleanly
  tagged.sort((a, b) => b.item.y - a.item.y);

  type Band =
    | { kind: 'spanning'; items: PositionedItem[] }
    | { kind: 'columns'; left: PositionedItem[]; right: PositionedItem[] };

  const bands: Band[] = [];
  for (const entry of tagged) {
    const lastBand = bands[bands.length - 1];
    if (entry.role === 'spanning') {
      if (lastBand && lastBand.kind === 'spanning') {
        lastBand.items.push(entry.item);
      } else {
        bands.push({ kind: 'spanning', items: [entry.item] });
      }
    } else {
      if (lastBand && lastBand.kind === 'columns') {
        if (entry.role === 'left') lastBand.left.push(entry.item);
        else lastBand.right.push(entry.item);
      } else {
        bands.push({
          kind: 'columns',
          left: entry.role === 'left' ? [entry.item] : [],
          right: entry.role === 'right' ? [entry.item] : [],
        });
      }
    }
  }

  const blocks: string[] = [];
  for (const band of bands) {
    if (band.kind === 'spanning') {
      const text = assembleSingleColumnItems(band.items);
      if (text) blocks.push(text);
    } else {
      if (band.left.length > 0) {
        const leftText = assembleSingleColumnItems(band.left);
        if (leftText) blocks.push(leftText);
      }
      if (band.right.length > 0) {
        const rightText = assembleSingleColumnItems(band.right);
        if (rightText) blocks.push(rightText);
      }
    }
  }

  return blocks.length > 0 ? blocks : null;
}

/**
 * Group raw PDF.js text items into visually ordered lines and Markdown tables.
 * Handles PDFs exported from Excel/Word where stream order is NOT top-to-bottom,
 * as well as standard two-column academic papers.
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

  const twoColumnBlocks = splitTwoColumnRegions(positioned);
  if (twoColumnBlocks) {
    return twoColumnBlocks.join('\n\n').replace(/[\r\n]{3,}/g, '\n\n').trim();
  }

  return assembleSingleColumnItems(positioned).replace(/[\r\n]{3,}/g, '\n\n').trim();
}
