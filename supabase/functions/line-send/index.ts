// Sends queued LINE messages. Woken by the database (pg_net) right after
// messages are queued, and by a one-minute pg_cron sweep for retries.
// Deployed with verify_jwt = true. Calling it only drains the outbox, so
// it is harmless if someone else triggers it.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { lineApi } from '../_shared/line.ts'
import { drain, PATIENT_BOX, STAFF_BOX } from './sender.ts'

Deno.serve(async () => {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  if (!token) return Response.json({ skipped: 'LINE_CHANNEL_ACCESS_TOKEN not set; messages stay queued' }, { status: 503 })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  try {
    const api = lineApi(token), opts = { batch: 50, maxBatches: 5 }
    return Response.json({ patients: await drain(db, api, opts, PATIENT_BOX), staff: await drain(db, api, opts, STAFF_BOX) })
  } catch (e) {
    console.error(e)
    return Response.json({ error: String(e) }, { status: 500 })
  }
})
