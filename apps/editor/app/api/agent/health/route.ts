import { describeLlm, pingLlm, readLlmConfig } from '@/lib/llm'

export const dynamic = 'force-dynamic'

/**
 * GET /api/agent/health        settings check only (no network call)
 * GET /api/agent/health?ping=1 also sends one tiny request to the model
 *
 * Never returns the API key. Behind the self-host login on non-local hosts.
 */
export async function GET(request: Request) {
  const config = readLlmConfig()
  const status = describeLlm(config)
  const wantsPing = new URL(request.url).searchParams.get('ping') === '1'
  const ping = wantsPing && status.ok ? await pingLlm(config) : undefined
  return Response.json(
    { ...status, ping },
    { status: 200, headers: { 'cache-control': 'no-store' } },
  )
}
