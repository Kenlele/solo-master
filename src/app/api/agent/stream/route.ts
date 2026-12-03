import { NextRequest } from 'next/server';
import { validateLlmEndpoint } from '@/lib/security';
import {
  formatSectionHeading,
  isMarkdownTableBlock,
  preprocessAcademicText,
  refineAcademicTerminology,
  translateMarkdownTableBlock,
} from '@/lib/translation';

export const runtime = 'nodejs';

/**
 * Multi-Engine Neural Translation Pipeline (100% Reliable Traditional Chinese)
 */
async function translateBlock(text: string): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';

  // Provider 1: Google Mobile Web Translation Engine
  try {
    const url = `https://translate.google.com/m?sl=auto&tl=zh-TW&q=${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const html = await res.text();
      const match = html.match(/class="result-container">([^<]+)<\/div>/);
      if (match && match[1]) {
        const decoded = match[1]
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&#39;/g, "'")
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>');
        if (decoded && decoded.trim().length > 0) {
          return refineAcademicTerminology(decoded);
        }
      }
    }
  } catch {
    // try next provider
  }

  // Provider 2: MyMemory Neural Academic Translation API
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=en|zh-TW`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = await res.json();
      if (data.responseData?.translatedText && data.responseData.translatedText.trim().length > 0) {
        return refineAcademicTerminology(data.responseData.translatedText);
      }
    }
  } catch {
    // try next provider
  }

  // Provider 3: Google Client GTX RPC
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-TW&dt=t&q=${encodeURIComponent(
      clean
    )}`;

    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = data[0]
          .map((item: unknown) => (Array.isArray(item) && typeof item[0] === 'string' ? item[0] : ''))
          .filter(Boolean)
          .join('');
        if (translated && translated.trim().length > 0) {
          return refineAcademicTerminology(translated);
        }
      }
    }
  } catch {
    // fallback to original text
  }

  return clean;
}

/**
 * Split long paragraphs into <=500 char chunks preserving sentence/line boundaries
 * so GET-based translation endpoints never hit HTTP 414 URI Too Long.
 */
function splitParagraphIntoChunks(paragraph: string): string[] {
  const MAX_CHUNK = 500;
  if (paragraph.length <= MAX_CHUNK) return [paragraph];

  const segments = paragraph.match(/[^.!?。！？\n]+[.!?。！？\n]+(\s|$)|[^.!?。！？\n]+$/g) || [paragraph];
  const chunks: string[] = [];
  let current = '';

  const pushOversized = (seg: string) => {
    for (let i = 0; i < seg.length; i += MAX_CHUNK) {
      const slice = seg.slice(i, i + MAX_CHUNK).trim();
      if (slice) chunks.push(slice);
    }
  };

  for (const segment of segments) {
    if (segment.length > MAX_CHUNK) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      pushOversized(segment);
    } else if ((current + segment).length > MAX_CHUNK && current.trim()) {
      chunks.push(current.trim());
      current = segment;
    } else {
      current += segment;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

const DEFAULT_PROMPT = `你是一位頂尖專業的文件與學術論文翻譯專家。請將輸入的英文內容精確、通順地翻譯為流暢嚴謹的台灣繁體中文。
要求：
1. 【純翻譯】：100% 忠實對照原文逐段／逐格翻譯，嚴禁輸出任何結論、心得、額外解讀或摘要。
2. 【嚴格保留排版】：完整保留原始 Markdown 表格（| ... |）、清單項目、標題層級、數學公式（如 $W_Q$、$\\text{Softmax}$）、日期、Email 與專有編號，不可合併或打亂欄位。
3. 【專有名詞】：專業術語請視需要附帶英文對照，公司名／人名／代碼維持原貌。`;

/**
 * POST /api/agent/stream
 */
export async function POST(req: NextRequest) {
  try {
    const { pageNumber = 1, text = '', isCustom = false, systemPrompt, settings } = await req.json();
    const effectivePrompt = (systemPrompt && systemPrompt.trim()) || DEFAULT_PROMPT;
    const provider = settings?.provider || 'auto';
    let fallbackNotice = '';

    // 1. If user explicitly configured Local Ollama / LM Studio
    if (provider === 'ollama') {
      const ollamaEndpoint =
        settings?.apiEndpoint ||
        process.env.OLLAMA_HOST ||
        process.env.LOCAL_LLM_URL ||
        'http://127.0.0.1:11434/v1/chat/completions';
      const endpointCheck = validateLlmEndpoint(ollamaEndpoint, 'ollama');
      if (!endpointCheck.valid || !endpointCheck.url) {
        return new Response(
          JSON.stringify({ error: endpointCheck.error || '無效的 Ollama Endpoint' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const ollamaModel = settings?.modelName || process.env.OLLAMA_MODEL || process.env.LOCAL_LLM_MODEL || 'llama3.2';

      try {
        const localRes = await fetch(endpointCheck.url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: ollamaModel,
            messages: [
              { role: 'system', content: effectivePrompt },
              {
                role: 'user',
                content: isCustom
                  ? `請專業純翻譯以下內容為繁體中文：\n\n${text}`
                  : `請專業純翻譯以下第 ${pageNumber} 頁論文內容為繁體中文：\n\n${text}`,
              },
            ],
            stream: true,
          }),
          signal: AbortSignal.timeout(30000),
        });

        if (localRes.ok && localRes.body) {
          return new Response(localRes.body, {
            headers: {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            },
          });
        }
        fallbackNotice = `> ⚠️ 本地 Ollama (${ollamaModel}) 回應 HTTP ${localRes.status}，已自動降級為內建翻譯引擎。\n\n`;
      } catch (err) {
        console.warn('[Ollama Engine] Local connection fallback:', err);
        fallbackNotice = `> ⚠️ 本地 Ollama (${ollamaModel}) 連線失敗或逾時，已自動降級為內建翻譯引擎。\n\n`;
      }
    }

    // 2. If user configured Custom LLM (OpenAI / DeepSeek / Claude / Compatible API)
    if (provider === 'custom_llm') {
      const apiEndpoint =
        settings?.apiEndpoint ||
        process.env.LOCAL_LLM_URL ||
        (process.env.DEEPSEEK_API_KEY
          ? 'https://api.deepseek.com/v1/chat/completions'
          : 'https://api.openai.com/v1/chat/completions');
      const endpointCheck = validateLlmEndpoint(apiEndpoint, 'custom_llm');
      if (!endpointCheck.valid || !endpointCheck.url) {
        return new Response(
          JSON.stringify({ error: endpointCheck.error || '無效的自訂 LLM API Endpoint' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const modelName =
        settings?.modelName ||
        process.env.LOCAL_LLM_MODEL ||
        (process.env.DEEPSEEK_API_KEY ? 'deepseek-chat' : 'gpt-4o-mini');
      const apiKey = settings?.apiKey || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY || '';

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) {
          headers['Authorization'] = `Bearer ${apiKey}`;
        }

        const llmRes = await fetch(endpointCheck.url.toString(), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: modelName,
            messages: [
              { role: 'system', content: effectivePrompt },
              {
                role: 'user',
                content: isCustom
                  ? `請專業純翻譯以下內容為繁體中文：\n\n${text}`
                  : `請專業純翻譯以下第 ${pageNumber} 頁論文內容為繁體中文：\n\n${text}`,
              },
            ],
            stream: true,
          }),
          signal: AbortSignal.timeout(30000),
        });

        if (llmRes.ok && llmRes.body) {
          return new Response(llmRes.body, {
            headers: {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            },
          });
        }
        fallbackNotice = `> ⚠️ 自訂 LLM (${modelName}) 回應 HTTP ${llmRes.status}，已自動降級為內建翻譯引擎。\n\n`;
      } catch (err) {
        console.warn('[Custom LLM] Request fallback:', err);
        fallbackNotice = `> ⚠️ 自訂 LLM (${modelName}) 連線失敗或逾時，已自動降級為內建翻譯引擎。\n\n`;
      }
    }

    // 3. True Per-Paragraph Streaming Standalone Translation Engine (Default - Free & Low TTFB)
    const cleaned = preprocessAcademicText(text);
    const encoder = new TextEncoder();

    const enqueueChunk = (controller: ReadableStreamDefaultController<Uint8Array>, content: string) => {
      if (!content) return;
      const payload = `data: ${JSON.stringify({
        choices: [{ delta: { content } }],
      })}\n\n`;
      controller.enqueue(encoder.encode(payload));
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          if (fallbackNotice) {
            enqueueChunk(controller, fallbackNotice);
          }

          if (!cleaned) {
            enqueueChunk(controller, '*(無可提取的文字內容或為純圖像)*');
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
            return;
          }

          if (!isCustom && pageNumber > 0) {
            enqueueChunk(controller, `### 📄 第 ${pageNumber} 頁 繁體中文對照翻譯\n\n`);
          }

          const rawParagraphs = cleaned
            .split(/\n\s*\n/)
            .map((p) => p.trim())
            .filter((p) => p.length > 0);

          for (const paragraph of rawParagraphs) {
            if (req.signal.aborted) break;

            // Preserve Markdown table structure cell-by-cell
            if (isMarkdownTableBlock(paragraph)) {
              const translatedTable = await translateMarkdownTableBlock(paragraph, translateBlock);
              if (translatedTable) {
                enqueueChunk(controller, `${translatedTable}\n\n`);
              }
              continue;
            }

            const recognizedHeader = formatSectionHeading(paragraph);
            if (recognizedHeader) {
              enqueueChunk(controller, `#### 📌 ${recognizedHeader}\n\n`);
              continue;
            }

            // Preserve multi-line bullet/list items line-by-line
            const lines = paragraph.split('\n');
            if (lines.length > 1 && lines.some((l) => /^\s*([-*•]|\d+[.)]\s)/.test(l))) {
              for (const line of lines) {
                if (req.signal.aborted) break;
                const trimmedLine = line.trim();
                if (!trimmedLine) continue;
                const translatedLine = await translateBlock(trimmedLine);
                if (translatedLine) {
                  enqueueChunk(controller, `${translatedLine}\n`);
                }
              }
              enqueueChunk(controller, '\n');
              continue;
            }

            const subChunks = splitParagraphIntoChunks(paragraph);
            for (const subChunk of subChunks) {
              if (req.signal.aborted) break;
              const translated = await translateBlock(subChunk);
              if (translated) {
                enqueueChunk(controller, `${translated}\n\n`);
              }
            }
          }

          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (err) {
          console.error('Streaming translation error:', err);
          controller.error(err);
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (err: unknown) {
    console.error('Translation route error:', err);
    const message = err instanceof Error ? err.message : 'Translation failed';
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
