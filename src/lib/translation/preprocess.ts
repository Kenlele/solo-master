/**
 * Pre-process academic raw text extracted from a PDF.
 * Removes line-wrap hyphens, fixes ligatures, normalizes whitespace.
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
    // Split combined "Abstract\n" or "Introduction\n" into separate lines
    .replace(/^(Abstract|Introduction|Related Work|Background|Methodology|Experiments|Results|Conclusion)\s*\n/gim, '$1\n\n')
    // Join wrapped single-line breaks inside sentences
    .replace(/([^\n\.\:\!\?])\n([a-z0-9\(\[\$])/gi, '$1 $2')
    .trim();
}
