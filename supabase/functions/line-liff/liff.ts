// The LIFF booking calendar's backend. The page sends the LINE ID token it got
// from liff.getIDToken(); LINE verifies it for our LIFF channel, and only the
// verified user id (sub) is passed to the database. Nothing from the page is
// trusted as an identity.
import type { Rpc } from '../_shared/line.ts'

export type Verify = (idToken: string, channelId: string) => Promise<string | null>

// https://developers.line.biz/en/reference/line-login/#verify-id-token
export function lineVerify(fetchFn: typeof fetch = fetch): Verify {
  return async (idToken, channelId) => {
    const r = await fetchFn('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    })
    if (!r.ok) return null
    const t = await r.json() as { sub?: string; aud?: string; exp?: number }
    if (t.aud !== channelId || !t.sub || !/^U[0-9a-f]{32}$/.test(t.sub) || (t.exp ?? 0) * 1000 < Date.now()) return null
    return t.sub
  }
}

const KEYS = ['a', 'p', 'x', 'd', 't', 'ok']

export async function handle(req: Request, db: Rpc, verify: Verify): Promise<{ status: number; body: unknown }> {
  const { data: liffId, error } = await db.rpc('line_liff_config', {})
  if (error) return { status: 500, body: { error: 'ระบบขัดข้องชั่วคราว' } }
  if (typeof liffId !== 'string' || !liffId) return { status: 503, body: { error: 'คลินิกยังไม่ได้เปิดใช้ปฏิทินนัด' } }
  if (req.method === 'GET') return { status: 200, body: { liffId } }
  if (req.method !== 'POST') return { status: 405, body: { error: 'method not allowed' } }

  let input: { idToken?: unknown; op?: unknown; args?: unknown }
  try { input = await req.json() } catch { return { status: 400, body: { error: 'bad request' } } }
  if (typeof input.idToken !== 'string' || input.idToken.length > 4096) return { status: 401, body: { error: 'กรุณาเปิดจาก LINE' } }
  const user = await verify(input.idToken, liffId.split('-')[0])
  if (!user) return { status: 401, body: { error: 'การเข้าสู่ระบบ LINE หมดอายุ กรุณาปิดแล้วเปิดใหม่' } }

  // only known keys, short strings
  const args: Record<string, string> = {}
  if (input.args && typeof input.args === 'object') {
    for (const [k, v] of Object.entries(input.args as Record<string, unknown>)) {
      if (KEYS.includes(k) && (typeof v === 'string' || typeof v === 'number')) args[k] = String(v).slice(0, 64)
    }
  }
  const fn = input.op === 'act' ? 'line_liff_act' : 'line_liff'
  const r = await db.rpc(fn, { p_user: user, p_args: args })
  if (r.error) { console.error(fn, r.error.message); return { status: 500, body: { error: 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่' } } }
  return { status: 200, body: r.data }
}
