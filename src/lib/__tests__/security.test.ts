import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import {
  sanitizeFileId,
  isPathInsideDir,
  isPdfExtension,
  isPdfBuffer,
  validateLlmEndpoint,
} from '@/lib/security';

describe('security helpers', () => {
  afterEach(() => {
    delete process.env.ALLOW_REMOTE_OLLAMA;
    delete process.env.ALLOW_PRIVATE_LLM_ENDPOINTS;
  });

  describe('sanitizeFileId', () => {
    it('strips path traversal sequences and directory separators', () => {
      expect(sanitizeFileId('../../etc/passwd')).toBe('passwd');
      expect(sanitizeFileId('..\\..\\windows\\system32\\config')).toBe('config');
      expect(sanitizeFileId('doc..evil..pdf')).toBe('doc_evil_pdf');
    });

    it('falls back when input is empty or dots only', () => {
      expect(sanitizeFileId('...')).toMatch(/^doc-\d+$/);
      expect(sanitizeFileId('   ')).toMatch(/^doc-\d+$/);
    });
  });

  describe('isPathInsideDir', () => {
    const baseDir = path.resolve('/tmp/solo-master/storage/papers');

    it('accepts paths strictly inside baseDir', () => {
      expect(isPathInsideDir(path.join(baseDir, 'paper.pdf'), baseDir)).toBe(true);
      expect(isPathInsideDir(path.join(baseDir, 'sub', 'paper.pdf'), baseDir)).toBe(true);
    });

    it('rejects traversal, baseDir itself, and prefix-collision sibling directories', () => {
      expect(isPathInsideDir(baseDir, baseDir)).toBe(false);
      expect(isPathInsideDir(path.join(baseDir, '..', 'secret.pdf'), baseDir)).toBe(false);
      expect(isPathInsideDir(`${baseDir}_evil${path.sep}paper.pdf`, baseDir)).toBe(false);
    });
  });

  describe('isPdfExtension', () => {
    it('matches only .pdf case-insensitively', () => {
      expect(isPdfExtension('paper.pdf')).toBe(true);
      expect(isPdfExtension('PAPER.PDF')).toBe(true);
      expect(isPdfExtension('paper.pdf.txt')).toBe(false);
      expect(isPdfExtension('.env')).toBe(false);
    });
  });

  describe('isPdfBuffer', () => {
    it('validates PDF magic bytes', () => {
      expect(isPdfBuffer(Buffer.from('%PDF-1.7\n...'))).toBe(true);
      expect(isPdfBuffer(Buffer.from('  %PDF-1.4\n...'))).toBe(true);
      expect(isPdfBuffer(Buffer.from('not a pdf file'))).toBe(false);
      expect(isPdfBuffer(Buffer.alloc(0))).toBe(false);
    });
  });

  describe('validateLlmEndpoint', () => {
    it('allows loopback for ollama and blocks remote hosts by default', () => {
      expect(validateLlmEndpoint('http://127.0.0.1:11434/v1/chat/completions', 'ollama').valid).toBe(true);
      expect(validateLlmEndpoint('http://localhost:11434/v1/chat/completions', 'ollama').valid).toBe(true);
      expect(validateLlmEndpoint('http://192.168.1.50:11434/v1/chat/completions', 'ollama').valid).toBe(false);

      process.env.ALLOW_REMOTE_OLLAMA = 'true';
      expect(validateLlmEndpoint('http://192.168.1.50:11434/v1/chat/completions', 'ollama').valid).toBe(true);
    });

    it('enforces HTTPS and blocks SSRF targets for custom_llm', () => {
      expect(validateLlmEndpoint('https://api.openai.com/v1/chat/completions', 'custom_llm').valid).toBe(true);
      expect(validateLlmEndpoint('http://localhost:8000/v1/chat/completions', 'custom_llm').valid).toBe(true);

      // Non-HTTPS remote
      expect(validateLlmEndpoint('http://api.openai.com/v1/chat/completions', 'custom_llm').valid).toBe(false);
      // Cloud metadata & private networks
      expect(validateLlmEndpoint('https://169.254.169.254/latest/meta-data/', 'custom_llm').valid).toBe(false);
      expect(validateLlmEndpoint('https://10.0.0.1/v1/chat/completions', 'custom_llm').valid).toBe(false);
      expect(validateLlmEndpoint('https://192.168.1.10/v1/chat/completions', 'custom_llm').valid).toBe(false);
      expect(validateLlmEndpoint('https://metadata.google.internal/computeMetadata', 'custom_llm').valid).toBe(false);
      // Unsupported protocols & credentials in URL
      expect(validateLlmEndpoint('file:///etc/passwd', 'custom_llm').valid).toBe(false);
      expect(validateLlmEndpoint('https://user:pass@api.openai.com/v1', 'custom_llm').valid).toBe(false);

      // Explicit override for internal corporate gateways
      process.env.ALLOW_PRIVATE_LLM_ENDPOINTS = 'true';
      expect(validateLlmEndpoint('https://10.0.0.1/v1/chat/completions', 'custom_llm').valid).toBe(true);
    });
  });
});
