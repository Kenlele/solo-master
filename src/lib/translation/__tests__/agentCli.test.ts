import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ADAPTERS,
  AgentCliError,
  detectAgentClis,
  isAgentCliId,
  translateWithAgentCli,
  type AgentCliAdapter,
} from '../agentCli';
import { buildTranslationPrompt } from '../prompt';

let tmpDir: string;
let fakeBin: string;
let counterFile: string;

/** A fake agent CLI. Its behaviour is picked by the first argument. */
const FAKE_SOURCE = `#!/usr/bin/env node
const fs = require('fs');
const [mode, extra] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (mode === 'ok') {
    process.stdout.write('這是第一段翻譯，');
    await sleep(30);
    process.stdout.write('這是第二段翻譯。' + 'x'.repeat(70));
  } else if (mode === 'stdin') {
    let data = '';
    process.stdin.setEncoding('utf8');
    for await (const c of process.stdin) data += c;
    process.stdout.write('GOT:' + data + 'x'.repeat(70));
  } else if (mode === 'fail') {
    process.stderr.write('boom: something broke\\n');
    process.exit(3);
  } else if (mode === 'auth') {
    process.stdout.write('Not logged in · Please run /login');
  } else if (mode === 'empty') {
    // prints nothing
  } else if (mode === 'multibyte') {
    const buf = Buffer.from('翻譯' + 'x'.repeat(70), 'utf8');
    process.stdout.write(buf.subarray(0, 2)); // split inside the first character
    await sleep(30);
    process.stdout.write(buf.subarray(2));
  } else if (mode === 'hang') {
    await sleep(10000);
  } else if (mode === 'slow') {
    process.stdout.write('A'.repeat(80));
    await sleep(5000);
    process.stdout.write('B');
  } else if (mode === 'track') {
    fs.appendFileSync(extra, 'S ' + Date.now() + '\\n');
    await sleep(250);
    process.stdout.write('done' + 'x'.repeat(70));
    fs.appendFileSync(extra, 'E ' + Date.now() + '\\n');
  }
})();
`;

function adapterFor(mode: string, extra?: string): AgentCliAdapter {
  return {
    id: 'agy',
    label: 'Fake CLI',
    bin: 'fake',
    buildInvocation: () => ({
      args: extra ? [mode, extra] : [mode],
      stdin: mode === 'stdin' ? 'hello-from-stdin' : undefined,
    }),
  };
}

function run(mode: string, opts: { timeoutMs?: number; signal?: AbortSignal; extra?: string } = {}) {
  return translateWithAgentCli(
    { cli: 'agy', text: 'hello', pageNumber: 1, isCustom: false, systemPrompt: 'sys', signal: opts.signal },
    {
      adapters: { agy: adapterFor(mode, opts.extra) },
      resolve: () => fakeBin,
      timeoutMs: opts.timeoutMs,
    }
  );
}

async function collect(gen: AsyncGenerator<string, void, void>): Promise<string> {
  let out = '';
  for await (const chunk of gen) out += chunk;
  return out;
}

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solo-master-agent-'));
  fakeBin = path.join(tmpDir, 'fake');
  fs.writeFileSync(fakeBin, FAKE_SOURCE, { mode: 0o755 });
  counterFile = path.join(tmpDir, 'track.log');
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('translateWithAgentCli (real child processes)', () => {
  it('streams the CLI output', async () => {
    const out = await collect(run('ok'));
    expect(out).toContain('這是第一段翻譯，這是第二段翻譯。');
  });

  it('passes content through stdin', async () => {
    const out = await collect(run('stdin'));
    expect(out).toContain('GOT:hello-from-stdin');
  });

  it('does not corrupt multi-byte characters split across chunks', async () => {
    const out = await collect(run('multibyte'));
    expect(out.startsWith('翻譯')).toBe(true);
    expect(out).not.toContain('\uFFFD');
  });

  it('throws a descriptive error on non-zero exit', async () => {
    const err = await collect(run('fail')).catch((e) => e);
    expect(err).toBeInstanceOf(AgentCliError);
    expect(err.code).toBe('failed');
    expect(err.message).toContain('exit 3');
    expect(err.message).toContain('boom');
  });

  it('reports a login problem instead of showing it as a translation', async () => {
    const chunks: string[] = [];
    const err = await (async () => {
      try {
        for await (const c of run('auth')) chunks.push(c);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(AgentCliError);
    expect((err as AgentCliError).code).toBe('auth');
    expect(chunks).toHaveLength(0);
  });

  it('throws when the CLI prints nothing', async () => {
    const err = await collect(run('empty')).catch((e) => e);
    expect(err).toBeInstanceOf(AgentCliError);
    expect(err.code).toBe('empty');
  });

  it('kills the process and throws on timeout', async () => {
    const started = Date.now();
    const err = await collect(run('hang', { timeoutMs: 300 })).catch((e) => e);
    expect(err).toBeInstanceOf(AgentCliError);
    expect(err.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('stops quickly when the request is aborted', async () => {
    const controller = new AbortController();
    const started = Date.now();
    let out = '';
    for await (const chunk of run('slow', { signal: controller.signal })) {
      out += chunk;
      controller.abort();
    }
    expect(out).toContain('AAAA');
    expect(out).not.toContain('B');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('never runs more than 2 agents at once', async () => {
    fs.writeFileSync(counterFile, '');
    await Promise.all(
      [1, 2, 3, 4].map((i) => collect(run('track', { extra: counterFile })).then(() => i))
    );
    const events = fs
      .readFileSync(counterFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const [kind, ts] = line.split(' ');
        return { kind, ts: Number(ts) };
      })
      .sort((a, b) => a.ts - b.ts || (a.kind === 'E' ? -1 : 1));
    let live = 0;
    let peak = 0;
    for (const e of events) {
      live += e.kind === 'S' ? 1 : -1;
      peak = Math.max(peak, live);
    }
    expect(events).toHaveLength(8);
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe('translateWithAgentCli (guards)', () => {
  it('rejects unknown CLI ids (no arbitrary binaries)', async () => {
    const err = await collect(
      translateWithAgentCli({ cli: 'rm', text: 'x', pageNumber: 1, isCustom: false, systemPrompt: 's' })
    ).catch((e) => e);
    expect(err).toBeInstanceOf(AgentCliError);
    expect(err.code).toBe('unsupported');
  });

  it('rejects prototype keys such as "constructor"', async () => {
    const err = await collect(
      translateWithAgentCli({ cli: 'constructor', text: 'x', pageNumber: 1, isCustom: false, systemPrompt: 's' })
    ).catch((e) => e);
    expect(err.code).toBe('unsupported');
  });

  it('reports a missing binary', async () => {
    const err = await collect(
      translateWithAgentCli(
        { cli: 'agy', text: 'x', pageNumber: 1, isCustom: false, systemPrompt: 's' },
        { resolve: () => null }
      )
    ).catch((e) => e);
    expect(err.code).toBe('not_installed');
  });

  it('isAgentCliId only accepts whitelisted ids', () => {
    expect(isAgentCliId('agy')).toBe(true);
    expect(isAgentCliId('claude')).toBe(true);
    expect(isAgentCliId('bash')).toBe(false);
    expect(isAgentCliId('__proto__')).toBe(false);
    expect(isAgentCliId(undefined)).toBe(false);
  });

  it('detectAgentClis uses the injected resolver', () => {
    const found = detectAgentClis((bin) => (bin === 'agy' ? '/x/agy' : null));
    expect(found.find((c) => c.id === 'agy')?.available).toBe(true);
    expect(found.find((c) => c.id === 'claude')?.available).toBe(false);
  });
});

describe('real adapters build safe invocations', () => {
  const prompt = buildTranslationPrompt({ text: 'SECRET PAPER TEXT', pageNumber: 2, isCustom: false, systemPrompt: 'sys' });

  it('agy runs in plan mode inside the sandbox, with the prompt attached to --print', () => {
    const { args, stdin } = ADAPTERS.agy.buildInvocation(prompt, { timeoutMs: 180_000 });
    expect(args).toContain('--sandbox');
    expect(args.join(' ')).toContain('--mode plan');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args.some((a) => a.startsWith('--print=') && a.includes('SECRET PAPER TEXT'))).toBe(true);
    expect(stdin).toBeUndefined();
  });

  it('agy refuses prompts that would overflow argv', () => {
    const huge = buildTranslationPrompt({ text: 'x'.repeat(200_000), pageNumber: 1, isCustom: false, systemPrompt: 's' });
    expect(() => ADAPTERS.agy.buildInvocation(huge, { timeoutMs: 1000 })).toThrow(AgentCliError);
  });

  it('claude disables all tools and keeps paper text out of argv', () => {
    const { args, stdin } = ADAPTERS.claude.buildInvocation(prompt, { timeoutMs: 180_000 });
    const i = args.indexOf('--tools');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe('');
    expect(args).toContain('--no-session-persistence');
    expect(args.join(' ')).not.toContain('SECRET PAPER TEXT');
    expect(stdin).toContain('SECRET PAPER TEXT');
  });
});
