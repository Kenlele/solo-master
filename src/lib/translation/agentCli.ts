import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { buildTranslationPrompt, type TranslationPrompt } from './prompt';
import type { TranslateRequest, TranslateStream } from './types';

/**
 * Translate by driving the user's own, already-installed agent CLI in
 * non-interactive (print) mode. No API key is handled by this app: the CLI
 * uses whatever login/quota the user already has.
 *
 * Safety:
 *  - Binaries are chosen from a fixed whitelist, never from client input.
 *  - Processes are spawned WITHOUT a shell (argv array), so paper text can't
 *    inject shell commands.
 *  - Paper text is untrusted: CLIs are started with tools disabled / in a
 *    read-only sandbox, and the prompt tells the model to treat it as data.
 */

export type AgentCliId = 'agy' | 'claude';

export type AgentCliErrorCode =
  | 'unsupported'
  | 'not_installed'
  | 'auth'
  | 'timeout'
  | 'failed'
  | 'empty'
  | 'too_long';

export class AgentCliError extends Error {
  constructor(
    public readonly code: AgentCliErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'AgentCliError';
  }
}

export interface Invocation {
  args: string[];
  /** Written to the child's stdin when defined. */
  stdin?: string;
}

export interface AgentCliAdapter {
  id: AgentCliId;
  label: string;
  bin: string;
  buildInvocation(prompt: TranslationPrompt, opts: { timeoutMs: number }): Invocation;
}

/** Linux/macOS argv is capped; refuse instead of failing in a confusing way. */
const MAX_ARGV_PROMPT_CHARS = 100_000;

export const ADAPTERS: Record<AgentCliId, AgentCliAdapter> = {
  agy: {
    id: 'agy',
    label: 'Antigravity CLI (agy)',
    bin: 'agy',
    buildInvocation({ system, user }, { timeoutMs }) {
      const prompt = `${system}\n\n${user}`;
      if (prompt.length > MAX_ARGV_PROMPT_CHARS) {
        throw new AgentCliError('too_long', '這一頁文字過長，agy 無法一次處理。');
      }
      // agy requires the prompt attached to --print (it is not read from stdin).
      // plan mode + sandbox keep the agent from editing files or running commands.
      return {
        args: [
          '--mode', 'plan',
          '--sandbox',
          '--output-format', 'text',
          '--print-timeout', `${Math.max(10, Math.floor(timeoutMs / 1000) - 5)}s`,
          `--print=${prompt}`,
        ],
      };
    },
  },
  claude: {
    id: 'claude',
    label: 'Claude Code (claude)',
    bin: 'claude',
    buildInvocation({ system, user }) {
      // `--tools ""` disables every tool; the paper text goes through stdin.
      return {
        args: [
          '-p',
          '--tools', '',
          '--no-session-persistence',
          '--output-format', 'text',
          '--system-prompt', system,
        ],
        stdin: user,
      };
    },
  },
};

export function isAgentCliId(value: unknown): value is AgentCliId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ADAPTERS, value);
}

/** Find an executable on PATH plus the usual user-level install dirs. */
export function resolveBinary(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = [
    ...(env.PATH ?? '').split(path.delimiter),
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);

  for (const dir of dirs) {
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // keep searching
    }
  }
  return null;
}

export interface DetectedAgentCli {
  id: AgentCliId;
  label: string;
  available: boolean;
}

export function detectAgentClis(resolve: (bin: string) => string | null = resolveBinary): DetectedAgentCli[] {
  return (Object.values(ADAPTERS) as AgentCliAdapter[]).map((a) => ({
    id: a.id,
    label: a.label,
    available: resolve(a.bin) !== null,
  }));
}

// --- tiny concurrency limiter: don't fork an agent per scroll event ---------
const MAX_CONCURRENT = 2;
let active = 0;
const waiters: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  // The slot is handed over directly by release(), so `active` stays unchanged.
  await new Promise<void>((resolve) => waiters.push(resolve));
}

function release(): void {
  const next = waiters.shift();
  if (next) next();
  else active--;
}

const AUTH_PATTERN = /not logged in|please run \/login|login required|unauthenticated/i;
/** Hold back the first characters so an auth notice is never shown as a translation. */
const AUTH_SNIFF_CHARS = 60;

export interface TranslateWithAgentCliOptions {
  adapters?: Record<string, AgentCliAdapter>;
  resolve?: (bin: string) => string | null;
  timeoutMs?: number;
}

export async function* translateWithAgentCli(
  req: TranslateRequest & { cli: string },
  options: TranslateWithAgentCliOptions = {}
): TranslateStream {
  const adapters: Record<string, AgentCliAdapter> = options.adapters ?? ADAPTERS;
  const adapter = Object.prototype.hasOwnProperty.call(adapters, req.cli) ? adapters[req.cli] : undefined;
  if (!adapter) {
    throw new AgentCliError('unsupported', `不支援的 Agent CLI：${req.cli}`);
  }

  const binPath = (options.resolve ?? resolveBinary)(adapter.bin);
  if (!binPath) {
    throw new AgentCliError('not_installed', `找不到 ${adapter.bin}，請先安裝並登入該 Agent CLI。`);
  }

  const timeoutMs = options.timeoutMs ?? 180_000;
  const invocation = adapter.buildInvocation(buildTranslationPrompt(req), { timeoutMs });

  await acquire();
  try {
    if (req.signal?.aborted) return;
    yield* runChild(binPath, adapter.label, invocation, timeoutMs, req.signal);
  } finally {
    release();
  }
}

async function* runChild(
  binPath: string,
  label: string,
  invocation: Invocation,
  timeoutMs: number,
  signal: AbortSignal | undefined
): TranslateStream {
  const child = spawn(binPath, invocation.args, {
    stdio: [invocation.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  const decoder = new StringDecoder('utf8');
  const queue: string[] = [];
  let notify: (() => void) | null = null;
  let finished = false;
  let spawnError: Error | null = null;
  let exitCode: number | null = null;
  let stderrTail = '';
  let timedOut = false;
  let aborted = false;

  const wake = () => {
    const n = notify;
    notify = null;
    n?.();
  };

  child.stdout!.on('data', (buf: Buffer) => {
    const text = decoder.write(buf);
    if (text) queue.push(text);
    wake();
  });
  child.stderr!.on('data', (buf: Buffer) => {
    stderrTail = (stderrTail + buf.toString('utf8')).slice(-2000);
  });
  child.on('error', (err) => {
    spawnError = err;
    finished = true;
    wake();
  });
  child.on('close', (code) => {
    const rest = decoder.end();
    if (rest) queue.push(rest);
    exitCode = code;
    finished = true;
    wake();
  });
  // Swallow EPIPE if the child exits before reading stdin.
  child.stdin?.on('error', () => {});

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGTERM');
  }, timeoutMs);
  const onAbort = () => {
    aborted = true;
    child.kill('SIGTERM');
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  if (invocation.stdin !== undefined) {
    child.stdin!.end(invocation.stdin);
  }

  try {
    let pending = '';
    let sniffed = false;
    let total = '';

    const flush = function* (): Generator<string> {
      if (!sniffed) {
        if (pending.length < AUTH_SNIFF_CHARS && !finished) return;
        if (AUTH_PATTERN.test(pending)) {
          throw new AgentCliError('auth', `${label} 尚未登入，請先在終端機登入後再試。`);
        }
        sniffed = true;
      }
      if (pending) {
        total += pending;
        yield pending;
        pending = '';
      }
    };

    while (true) {
      while (queue.length > 0) {
        pending += queue.shift()!;
        yield* flush();
      }
      if (finished) break;
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
    yield* flush();

    if (aborted) return;
    if (spawnError) {
      throw new AgentCliError('failed', `無法啟動 ${label}：${(spawnError as Error).message}`);
    }
    if (timedOut) {
      throw new AgentCliError('timeout', `${label} 在 ${Math.round(timeoutMs / 1000)} 秒內沒有完成翻譯。`);
    }
    if (exitCode !== 0) {
      if (AUTH_PATTERN.test(stderrTail)) {
        throw new AgentCliError('auth', `${label} 尚未登入，請先在終端機登入後再試。`);
      }
      const detail = stderrTail.trim().split('\n').slice(-3).join(' ').slice(0, 300);
      throw new AgentCliError('failed', `${label} 執行失敗（exit ${exitCode}）${detail ? `：${detail}` : ''}`);
    }
    if (total.trim() === '') {
      throw new AgentCliError('empty', `${label} 沒有回傳任何內容。`);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
    }
  }
}
