import fs from 'fs';
import os from 'os';
import path from 'path';

const AI_AGENT_MAP: Record<string, string> = {
  antigravity: 'Antigravity Agent',
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  cursor: 'Cursor Agent',
  windsurf: 'Windsurf Agent',
  copilot: 'GitHub Copilot',
  'github-copilot': 'GitHub Copilot',
  gemini: 'Gemini Agent',
  cline: 'Cline Agent',
  'roo-code': 'Roo Code',
  roo: 'Roo Code',
  aider: 'Aider',
  goose: 'Goose Agent',
};

/**
 * Cross-platform, non-blocking AI agent detector using environment variables
 * and workspace/home directory markers (never spawns blocking shell commands).
 */
export function detectAgentName(cliAgentArg?: string | null): string {
  if (cliAgentArg) return cliAgentArg;
  if (process.env.AGENT_NAME) return process.env.AGENT_NAME;

  if (process.env.AI_AGENT) {
    const raw = process.env.AI_AGENT.toLowerCase();
    return AI_AGENT_MAP[raw] || `${raw.charAt(0).toUpperCase() + raw.slice(1)} Agent`;
  }

  if (
    process.env.ANTIGRAVITY_AGENT ||
    process.env.ANTIGRAVITY_CONVERSATION_ID ||
    process.env.ANTIGRAVITY_LS_ADDRESS ||
    process.env.ANTIGRAVITY_AGENTAPI_EXE
  ) {
    return 'Antigravity Agent';
  }
  if (process.env.CLAUDE_CODE || process.env.CLAUDE_CODE_SSE_PORT || process.env.CLAUDE_ENTRYPOINT) {
    return 'Claude Code';
  }
  if (process.env.CURSOR_AGENT || process.env.CURSOR_TRACE_ID || process.env.CURSOR_VERSION) {
    return 'Cursor Agent';
  }
  if (process.env.WINDSURF || process.env.WINDSURF_AGENT || process.env.CASCADE) {
    return 'Windsurf Agent';
  }
  if (process.env.GEMINI_CLI || process.env.GEMINI_CLI_IDE_SERVER_PORT) {
    return 'Gemini Agent';
  }
  if (process.env.GITHUB_COPILOT || process.env.COPILOT_AGENT) {
    return 'GitHub Copilot';
  }
  if (process.env.CLINE || process.env.CLINE_RUN_ID) {
    return 'Cline Agent';
  }
  if (process.env.ROO_CODE || process.env.ROO_CODE_AGENT) {
    return 'Roo Code';
  }
  if (process.env.AIDER || process.env.AIDER_MODEL) {
    return 'Aider';
  }
  if (process.env.GOOSE_PROVIDER || process.env.GOOSE_MODEL) {
    return 'Goose Agent';
  }

  try {
    const home = os.homedir();
    const cwd = process.cwd();
    if (
      fs.existsSync(path.join(cwd, '.agent')) ||
      fs.existsSync(path.join(home, '.gemini', 'antigravity-cli')) ||
      fs.existsSync(path.join(home, '.local', 'bin', 'agy'))
    ) {
      return 'Antigravity Agent';
    }
    if (fs.existsSync(path.join(cwd, '.claude')) || fs.existsSync(path.join(home, '.claude'))) {
      return 'Claude Code';
    }
    if (fs.existsSync(path.join(cwd, '.cursor')) || fs.existsSync(path.join(home, '.cursor'))) {
      return 'Cursor Agent';
    }
    if (
      fs.existsSync(path.join(cwd, '.windsurf')) ||
      fs.existsSync(path.join(home, '.codeium', 'windsurf'))
    ) {
      return 'Windsurf Agent';
    }
  } catch {
    // ignore filesystem permission errors
  }

  return 'Antigravity Agent';
}
