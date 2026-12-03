/**
 * Pre-process academic raw text extracted from PDF:
 * removes line-wrap hyphens, fixes ligatures, normalizes headings and whitespace.
 */
export function preprocessAcademicText(rawText: string): string {
  if (!rawText) return '';

  return rawText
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
    // Join wrapped single-line breaks inside sentences
    .replace(/([^\n.:\!\?])\n([a-z0-9(\[\$])/gi, '$1 $2')
    .trim();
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
  if (/^4(\.|\s)+experiment/i.test(h) || /^experiment/i.test(h))
    return '4. 實驗設計與評估 (Experiments)';
  if (/^5(\.|\s)+result/i.test(h) || /^result/i.test(h))
    return '5. 實驗結果分析與對比 (Results)';
  if (/^6(\.|\s)+conclusion/i.test(h) || /^conclusion$/i.test(h))
    return '6. 結論與未來方向 (Conclusion)';
  if (/^references$/i.test(h)) return '📚 參考文獻 (References)';

  if (/^[0-9]+(\.[0-9]+)+\s+[A-Z]/.test(h) && h.length < 60) {
    return h;
  }

  return null;
}
