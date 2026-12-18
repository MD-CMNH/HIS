// LINE webhook: set in LINE Developers as
//   https://<project-ref>.supabase.co/functions/v1/line-webhook
// Deployed with verify_jwt = false; LINE requests are authenticated by
// their X-Line-Signature instead.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { lineApi, verifySignature } from '../_shared/line.ts'
import { handleEvent, type LineEvent } from './handler.ts'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })

  const secret = Deno.env.get('LINE_CHANNEL_SECRET')
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  if (!secret || !token) return new Response('LINE is not configured', { status: 503 })

  const raw = await req.text()
  if (!(await verifySignature(raw, req.headers.get('x-line-signature'), secret))) {
    return new Response('bad signature', { status: 401 })
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const line = lineApi(token)
  const events = ((JSON.parse(raw) as { events?: LineEvent[] }).events) ?? []
  for (const ev of events) {
    try {
      await handleEvent(ev, db, line)
    } catch (e) {
      console.error('event failed', ev.type, e)
    }
  }
  // Always 200 once the signature is valid, otherwise LINE keeps redelivering
  return new Response('ok')
})
