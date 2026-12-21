// LIFF booking calendar API. Deployed with verify_jwt = false: callers are
// LINE users, authenticated by the LINE ID token in the body (see liff.ts).
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { handle, lineVerify } from './liff.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const verify = lineVerify()

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  try {
    const { status, body } = await handle(req, db, verify)
    return Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error(e)
    return Response.json({ error: 'ระบบขัดข้องชั่วคราว' }, { status: 500, headers: CORS })
  }
})
