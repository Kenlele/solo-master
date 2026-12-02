import { detectAgentClis } from '@/lib/translation/agentCli';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Lists which local agent CLIs are installed (never exposes filesystem paths). */
export async function GET() {
  return Response.json({ translators: detectAgentClis() });
}
