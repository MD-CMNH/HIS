// Installs the rich menus on the LINE OA. Admins only: called from the app
// (LINE page) with the signed-in user's JWT and the menu images as base64.
// The patient menu opens the LIFF calendar for "จองนัด" when a LIFF ID is set.
// Deployed with verify_jwt = true.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { installMenu, patientMenu, porterMenu } from './menu.ts'
import { PORTER_MENU_NAME } from '../_shared/line.ts'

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
    const { image, porterImage } = await req.json() as { image?: string; porterImage?: string }
    const decode = (b64: unknown) => typeof b64 === 'string' && b64.length <= 1_500_000 ? Uint8Array.from(atob(b64), c => c.charCodeAt(0)) : null
    const bytes = decode(image)
    if (!bytes) return json({ error: 'ไม่มีรูปเมนู หรือรูปใหญ่เกินไป' }, 400)
    const { data: liffId } = await sb.rpc('line_liff_setting')
    const richMenuId = await installMenu(token, bytes, fetch, patientMenu(liffId as string | null), true)

    // porter menu: only when missing, because deleting a menu drops the porters linked to it
    let porterMenuId: string | null = null
    const porter = decode(porterImage)
    if (porter) {
      const list = await (await fetch('https://api.line.me/v2/bot/richmenu/list', { headers: { Authorization: `Bearer ${token}` } })).json() as
        { richmenus?: { richMenuId: string; name: string }[] }
      porterMenuId = list.richmenus?.find(m => m.name === PORTER_MENU_NAME)?.richMenuId ?? null
      if (!porterMenuId) {
        const origin = req.headers.get('origin') ?? ''
        const appUrl = /^https:\/\/[\w.-]+$/.test(origin) ? origin + '/#/porter' : 'https://line.me'
        porterMenuId = await installMenu(token, porter, fetch, porterMenu(appUrl), false)
      }
    }
    return json({ ok: true, richMenuId, porterMenuId, calendar: !!liffId })
  } catch (e) {
    console.error(e)
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
