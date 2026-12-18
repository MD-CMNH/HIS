// Installs the patient rich menu on the LINE OA. Admins only: called from the app
// (LINE page) with the signed-in user's JWT and the menu image as base64.
// Deployed with verify_jwt = true.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { installMenu } from './menu.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  if (!token) return json({ error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN' }, 503)

  // who is calling: must be an active admin
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: u } = await sb.auth.getUser()
  if (!u.user) return json({ error: 'ต้องเข้าสู่ระบบ' }, 401)
  const { data: me } = await sb.from('staff').select('role, active').eq('user_id', u.user.id).maybeSingle()
  if (me?.role !== 'admin' || me.active === false) return json({ error: 'เฉพาะผู้ดูแลระบบ' }, 403)

  try {
    const { image } = await req.json() as { image?: string }
    if (typeof image !== 'string' || image.length > 1_500_000) return json({ error: 'ไม่มีรูปเมนู หรือรูปใหญ่เกินไป' }, 400)
    const bytes = Uint8Array.from(atob(image), c => c.charCodeAt(0))
    return json({ ok: true, richMenuId: await installMenu(token, bytes) })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
