import path from 'path';

export const MAX_PDF_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

/**
 * Safely sanitize a file ID or filename segment to prevent path traversal.
 * Strips directory components, collapses consecutive dots, and allows only safe characters.
 */
export function sanitizeFileId(rawId: string): string {
  const normalized = rawId.trim().replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  const cleaned = base
    .replace(/[^a-zA-Z0-9_\-.]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return cleaned || `doc-${Date.now()}`;
}

/**
 * Verify that `targetPath` strictly resides inside `baseDir`.
 * Prevents both `../` traversal and prefix-collision bypasses (e.g., `/storage/papers_evil`).
 */
export function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Check if a file path has a `.pdf` extension (case-insensitive).
 */
export function isPdfExtension(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === '.pdf';
}

/**
 * Verify that a Buffer contains the PDF magic header (`%PDF-`) within the first 1024 bytes.
 */
export function isPdfBuffer(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 5) return false;
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024));
  return headerSlice.includes('%PDF-');
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isPrivateOrReservedIPv4(hostname: string): boolean {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;

  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return true;

  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-grade NAT 100.64.0.0/10
  return false;
}

function isPrivateOrReservedIPv6(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!bare.includes(':')) return false;
  if (bare === '::' || bare === '::1') return true;
  if (bare.startsWith('fe80:') || bare.startsWith('fc') || bare.startsWith('fd')) return true;
  if (bare.startsWith('::ffff:')) {
    const mappedV4 = bare.slice('::ffff:'.length);
    return isPrivateOrReservedIPv4(mappedV4);
  }
  return false;
}

export interface EndpointValidationResult {
  valid: boolean;
  url?: URL;
  error?: string;
}

/**
 * Validate an LLM API endpoint URL against SSRF risks.
 * - `ollama`: only loopback hosts unless `ALLOW_REMOTE_OLLAMA=true`
 * - `custom_llm`: requires `https:` (or `http:` for loopback only), blocks private/metadata IPs
 *   unless `ALLOW_PRIVATE_LLM_ENDPOINTS=true`
 */
export function validateLlmEndpoint(
  rawEndpoint: string,
  provider: 'ollama' | 'custom_llm'
): EndpointValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return { valid: false, error: '無效的 API Endpoint URL 格式' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: '僅允許使用 http 或 https 協定' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'API Endpoint URL 不可包含帳號或密碼憑證' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(hostname) || hostname.startsWith('127.');

  if (provider === 'ollama') {
    const allowRemote = process.env.ALLOW_REMOTE_OLLAMA === 'true';
    if (!isLoopback && !allowRemote) {
      return {
        valid: false,
        error: 'Ollama 端點預設僅允許連線至本機（localhost / 127.0.0.1），若需遠端連線請設定環境變數 ALLOW_REMOTE_OLLAMA=true',
      };
    }
    return { valid: true, url: parsed };
  }

  // custom_llm
  if (parsed.protocol !== 'https:' && !isLoopback) {
    return { valid: false, error: '自訂遠端 LLM API 必須使用 HTTPS 加密連線' };
  }

  const allowPrivate = process.env.ALLOW_PRIVATE_LLM_ENDPOINTS === 'true';
  if (!allowPrivate && !isLoopback) {
    if (
      isPrivateOrReservedIPv4(hostname) ||
      isPrivateOrReservedIPv6(hostname) ||
      hostname === 'metadata.google.internal' ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.local')
    ) {
      return {
        valid: false,
        error: '基於安全考量，禁止連線至內部私有網路或雲端 Metadata 位址（可透過 ALLOW_PRIVATE_LLM_ENDPOINTS=true 覆寫）',
      };
    }
  }

  return { valid: true, url: parsed };
}
