/**
 * Check whether a text block is a GFM Markdown table.
 */
export function isMarkdownTableBlock(block: string): boolean {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  return lines[0].startsWith('|') && /^\|[\s:|-]+\|$/.test(lines[1]);
}

/**
 * Determine if a table cell should be kept verbatim (empty, numbers, dates, emails, URLs, or no English letters).
 */
export function isNonTranslatableCell(cell: string): boolean {
  const trimmed = cell.trim();
  if (!trimmed) return true;
  // Pure numbers, dates, codes, punctuation
  if (/^[\d\s/\-.:,()%+#]+$/.test(trimmed)) return true;
  // Email addresses or URLs
  if (/^[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}$/.test(trimmed)) return true;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  // Already contains no English words of length >= 2
  if (!/[a-zA-Z]{2,}/.test(trimmed)) return true;
  return false;
}

/**
 * Translate a Markdown table block while strictly preserving rows, columns, and non-translatable cells.
 * Deduplicates repeated cell text and translates with bounded concurrency.
 */
export async function translateMarkdownTableBlock(
  block: string,
  translateFn: (text: string) => Promise<string>,
  concurrency: number = 5
): Promise<string> {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const parsedRows = lines.map((line, idx) => {
    if (idx === 1 && /^\|[\s:|-]+\|$/.test(line)) {
      return { isSeparator: true as const, raw: line, cells: [] as string[] };
    }
    const inner = line.replace(/^\|/, '').replace(/\|$/, '');
    // Split on unescaped pipes
    const cells = inner.split(/(?<!\\)\|/).map((c) => c.trim());
    return { isSeparator: false as const, raw: line, cells };
  });

  // Collect unique translatable cell texts
  const uniqueTexts = new Set<string>();
  for (const row of parsedRows) {
    if (row.isSeparator) continue;
    for (const cell of row.cells) {
      if (!isNonTranslatableCell(cell)) {
        uniqueTexts.add(cell);
      }
    }
  }

  const translationMap = new Map<string, string>();
  const queue = Array.from(uniqueTexts);

  // Bounded concurrency worker pool
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      const translated = await translateFn(next);
      translationMap.set(next, (translated || next).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim());
    }
  });

  await Promise.all(workers);

  return parsedRows
    .map((row) => {
      if (row.isSeparator) return row.raw;
      const translatedCells = row.cells.map((cell) => {
        if (isNonTranslatableCell(cell)) return cell;
        return translationMap.get(cell) ?? cell;
      });
      return `| ${translatedCells.join(' | ')} |`;
    })
    .join('\n');
}

/**
 * Pre-process raw text extracted from PDF while preserving Markdown tables and list lines.
 */
export function preprocessAcademicText(rawText: string): string {
  if (!rawText) return '';

  const baseCleaned = rawText
    // Fix hyphenated line-break words: "trans-\n duction" -> "transduction"
    .replace(/([a-zA-Z]+)-\s*\n\s*([a-zA-Z]+)/g, '$1$2')
    // Fix common PDF ligatures
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    // Remove isolated arXiv or journal watermark lines
    .replace(/^arXiv:\d+\.\d+v\d+\s+\[.*?\]\s+\d+\s+\w+\s+\d+$/gim, '')
    // Split combined "Abstract\n" or "Introduction\n" into separate paragraphs
    .replace(
      /^(Abstract|Introduction|Related Work|Background|Methodology|Experiments|Results|Conclusion)\s*\n/gim,
      '$1\n\n'
    )
    .trim();

  // Process block-by-block so Markdown tables and bullet lists are NEVER smashed together
  const blocks = baseCleaned.split(/\n\s*\n/);
  const processedBlocks = blocks.map((block) => {
    if (isMarkdownTableBlock(block)) {
      return block.trim();
    }

    const lines = block.split('\n');
    const isListLike = lines.some((l) => /^\s*([-*•]|\d+[.)]\s)/.test(l));
    if (isListLike) {
      return block.trim();
    }

    // For normal prose paragraphs, join wrapped single-line breaks inside sentences
    return block.replace(/([^\n.:\!\?])\n([a-z0-9(\[\$])/gi, '$1 $2').trim();
  });

  return processedBlocks.filter(Boolean).join('\n\n').trim();
}

/**
 * Apply academic glossary refinement to translated Traditional Chinese text.
 */
export function refineAcademicTerminology(chineseText: string): string {
  return chineseText
    .replace(/殘留連接/g, '殘差連接 (Residual Connection)')
    .replace(/殘差網絡/g, '殘差網路 (ResNet)')
    .replace(/層歸一化/g, '層正規化 (Layer Normalization)')
    .replace(/自我注意力/g, '自注意力機制 (Self-Attention)')
    .replace(/多頭部注意力/g, '多頭注意力機制 (Multi-Head Attention)')
    .replace(/縮放點積注意力/g, '縮放點積注意力 (Scaled Dot-Product Attention)')
    .replace(/位置編碼/g, '位置編碼 (Positional Encoding)')
    .replace(/前饋神經網絡/g, '前饋神經網路 (Feed-Forward Neural Network)')
    .replace(/前饋網絡/g, '前饋網路 (Feed-Forward Network)')
    .replace(/最先進技術/g, '當前最佳水準 (SOTA)')
    .replace(/最先進的水準/g, '當前最佳水準 (SOTA)')
    .replace(/消融研究/g, '消融實驗 (Ablation Study)')
    .replace(/消融實驗(?!\s*\(Ablation Study\))/g, '消融實驗 (Ablation Study)')
    .replace(/基準面/g, '基準測試 (Benchmark)')
    .replace(/反向傳播算法/g, '反向傳播 (Backpropagation)')
    .replace(/過度擬合/g, '過擬合 (Overfitting)')
    .replace(/欠擬合(?!\s*\(Underfitting\))/g, '欠擬合 (Underfitting)')
    .replace(/超參數設置/g, '超參數設定 (Hyperparameters)')
    .replace(/特徵提取(?!\s*\(Feature Extraction\))/g, '特徵提取 (Feature Extraction)')
    .replace(/嵌入向量(?!\s*\(Embeddings\))/g, '嵌入向量 (Embeddings)')
    .replace(/嵌入層(?!\s*\(Embedding Layer\))/g, '嵌入層 (Embedding Layer)')
    .replace(/梯度消失(?!\s*\(Vanishing Gradient\))/g, '梯度消失 (Vanishing Gradient)')
    .replace(/梯度爆炸(?!\s*\(Exploding Gradient\))/g, '梯度爆炸 (Exploding Gradient)')
    .replace(/學習率(?!\s*\(Learning Rate\))/g, '學習率 (Learning Rate)')
    .replace(/批次大小(?!\s*\(Batch Size\))/g, '批次大小 (Batch Size)')
    .replace(/微調(?!\s*\(Fine-Tuning\))/g, '微調 (Fine-Tuning)')
    .replace(/預訓練(?!\s*\(Pre-training\))/g, '預訓練 (Pre-training)')
    .replace(/推論(?!\s*\(Inference\))/g, '推論 (Inference)')
    .replace(/權重矩陣(?!\s*\(Weight Matrix\))/g, '權重矩陣 (Weight Matrix)')
    .replace(/激活函數(?!\s*\(Activation Function\))/g, '激活函數 (Activation Function)')
    .replace(/損失函數(?!\s*\(Loss Function\))/g, '損失函數 (Loss Function)')
    .replace(/正則化/g, '正規化 (Regularization)');
}

/**
 * Recognize and format standard academic paper section headings.
 */
export function formatSectionHeading(rawHeading: string): string | null {
  const h = rawHeading.trim();
  if (h.length > 70) return null;

  if (/^abstract$/i.test(h)) return '📋 論文摘要 (Abstract)';
  if (/^1(\.|\s)+introduction/i.test(h) || /^introduction$/i.test(h))
    return '1. 研究背景與引言 (Introduction)';
  if (/^2(\.|\s)+background/i.test(h) || /^background$/i.test(h))
    return '2. 理論背景 (Background)';
  if (/^2(\.|\s)+related work/i.test(h) || /^related work$/i.test(h))
    return '2. 相關文獻與研究現況 (Related Work)';
  if (/^3(\.|\s)+model architecture/i.test(h) || /^model architecture$/i.test(h))
    return '3. 模型架構與核心機制 (Model Architecture)';
  if (/^3(\.|\s)+method(ology)?/i.test(h) || /^method(ology)?$/i.test(h))
    return '3. 研究方法論 (Methodology)';
  if (/^4(\.|\s)+training/i.test(h) || /^training$/i.test(h))
    return '4. 模型訓練與超參數配置 (Training)';
  if (/^4(\.|\s)+experiment/i.test(h) || /^experiment$/i.test(h))
    return '4. 實驗設計與評估 (Experiments)';
  if (/^5(\.|\s)+result/i.test(h) || /^result$/i.test(h))
    return '5. 實驗結果分析與對比 (Results)';
  if (/^6(\.|\s)+conclusion/i.test(h) || /^conclusion$/i.test(h))
    return '6. 結論與未來方向 (Conclusion)';
  if (/^references$/i.test(h)) return '📚 參考文獻 (References)';

  if (/^[0-9]+(\.[0-9]+)+\s+[A-Z]/.test(h) && h.length < 60) {
    return h;
  }

  return null;
}
