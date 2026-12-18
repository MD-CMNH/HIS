// LINE Messaging API helpers shared by line-webhook and line-send.

export interface Rpc {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export type PushResult = 'ok' | 'retry' | 'permanent'

export type QuickAction =
  | { type: 'message'; label: string; text: string }
  | { type: 'postback'; label: string; data: string; displayText: string }
export interface QuickReply { type: 'action'; action: QuickAction }
export interface TextMessage { type: 'text'; text: string; quickReply?: { items: QuickReply[] } }

// Shortcut buttons under every message the OA sends (max 13)
export const quick = (label: string): QuickReply => ({ type: 'action', action: { type: 'message', label, text: label } })
export const MENU = { items: ['คิวของฉัน', 'เช็คอิน', 'จองนัด', 'ยืนยันนัด', 'เลื่อนนัด', 'ยกเลิกนัด', 'ช่วยเหลือ'].map(quick) }
// Porters get their own shortcut instead of the patient menu
export const STAFF_MENU = { items: [quick('งานเปล')] }

export interface Choice { label: string; data: string }
// Choices become postback buttons (max 13); their data comes back as the next step
export function postbacks(options: Choice[], tail: QuickReply[] = []): { items: QuickReply[] } {
  const items: QuickReply[] = options.slice(0, 13 - tail.length).map(o => ({
    type: 'action',
    action: { type: 'postback', label: o.label.slice(0, 20), data: o.data.slice(0, 300), displayText: o.label },
  }))
  return { items: [...items, ...tail] }
}

export interface LineApi {
  reply(replyToken: string, messages: TextMessage[]): Promise<void>
  push(to: string, text: string, retryKey: string, quickReply?: { items: QuickReply[] }): Promise<{ result: PushResult; detail?: string }>
  displayName(userId: string): Promise<string | null>
}

const API = 'https://api.line.me/v2/bot'

export function lineApi(token: string, fetchFn: typeof fetch = fetch): LineApi {
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  return {
    async reply(replyToken, messages) {
      const r = await fetchFn(`${API}/message/reply`, { method: 'POST', headers: auth, body: JSON.stringify({ replyToken, messages }) })
      if (!r.ok) console.error('LINE reply failed', r.status, await r.text())
    },
    async push(to, text, retryKey, quickReply = MENU) {
      const r = await fetchFn(`${API}/message/push`, {
        method: 'POST',
        headers: { ...auth, 'X-Line-Retry-Key': retryKey },
        body: JSON.stringify({ to, messages: [{ type: 'text', text, quickReply }] }),
      })
      if (r.ok) return { result: 'ok' }
      const detail = `LINE ${r.status}: ${(await r.text()).slice(0, 300)}`
      // 409 with a retry key means LINE already accepted this exact push
      if (r.status === 409) return { result: 'ok', detail }
      if (r.status === 429 || r.status >= 500) return { result: 'retry', detail }
      return { result: 'permanent', detail } // bad user id, user blocked the OA, bad token, ...
    },
    async displayName(userId) {
      const r = await fetchFn(`${API}/profile/${encodeURIComponent(userId)}`, { headers: auth })
      if (!r.ok) return null
      return ((await r.json()) as { displayName?: string }).displayName ?? null
    },
  }
}

// X-Line-Signature = base64(HMAC-SHA256(channel secret, raw body))
export async function verifySignature(body: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))
  const expected = btoa(String.fromCharCode(...mac))
  if (expected.length !== signature.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  return diff === 0
}

// Same message + same recipient -> same key, so a retried push is never delivered twice
export async function retryKey(messageId: number | string, to: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${messageId}:${to}`)))
  h[6] = (h[6] & 0x0f) | 0x40
  h[8] = (h[8] & 0x3f) | 0x80
  const x = [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`
}
