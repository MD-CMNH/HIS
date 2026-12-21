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
export interface FlexMessage { type: 'flex'; altText: string; contents: Record<string, unknown>; quickReply?: { items: QuickReply[] } }
export type Message = TextMessage | FlexMessage
// What the chat list / notification shows for a message
export const plain = (m: Message): string => m.type === 'text' ? m.text : m.altText

export const quick = (label: string): QuickReply => ({ type: 'action', action: { type: 'message', label, text: label } })
// Patients use the rich menu (see line-richmenu); porters get one shortcut chip instead
export const STAFF_MENU = { items: [quick('งานเปล')] }
// rich menu names (line-richmenu installs them; porters are switched to theirs when they link)
export const PATIENT_MENU_NAME = 'his-patient-menu'
export const PORTER_MENU_NAME = 'his-porter-menu'

export interface Choice { label: string; data: string }
// A button under a card: a postback (data) or a link (uri, e.g. the LIFF calendar)
export interface CardButton { label: string; data?: string; uri?: string; style?: 'primary' | 'secondary' }
// Choices become postback buttons (max 13); their data comes back as the next step
export function postbacks(options: Choice[], tail: QuickReply[] = []): { items: QuickReply[] } {
  const items: QuickReply[] = options.slice(0, 13 - tail.length).map(o => ({
    type: 'action',
    action: { type: 'postback', label: o.label.slice(0, 20), data: o.data.slice(0, 300), displayText: o.label },
  }))
  return { items: [...items, ...tail] }
}

const TEAL = '#127F78', TEAL_D = '#0B5E59', GOLD = '#D8B25E', INK = '#0B3B39', MUTED = '#5B6B69'

// Patient-facing messages are cards: a queue number gets a big display, anything else is wrapped text.
// No names or clinical details are added here; the card shows only the message body.
export function card(body: string, quickReply?: { items: QuickReply[] }, buttons: CardButton[] = []): FlexMessage {
  const q = body.match(/(ถึงคิว|ได้คิว)\s+([A-Z]{1,2}\d{2,4})/)
  const called = q?.[1] === 'ถึงคิว'
  const tag = q ? 'แจ้งคิว' : /นัด/.test(body) ? 'นัดหมาย' : 'ข้อความจากคลินิก'
  const t = (text: string, o: Record<string, unknown> = {}) => ({ type: 'text', text, wrap: true, color: INK, size: 'md', ...o })
  const contents: Record<string, unknown>[] = [
    { type: 'box', layout: 'horizontal', alignItems: 'center', spacing: 'sm', contents: [
      { type: 'box', layout: 'vertical', width: '6px', height: '18px', backgroundColor: GOLD, cornerRadius: '3px', contents: [] },
      t(tag, { size: 'sm', weight: 'bold', color: TEAL, wrap: false }),
    ] },
  ]
  if (q) {
    const rest = called ? body.slice(body.indexOf(q[0]) + q[0].length).replace(/^\s*แล้ว\s*/, '') : body
    contents.push(
      t(called ? 'ถึงคิวของคุณแล้ว' : 'หมายเลขคิวของคุณ', { size: 'sm', color: MUTED, margin: 'lg' }),
      t(q[2], { size: '5xl', weight: 'bold', color: TEAL_D, wrap: false }),
      t(rest.trim() || body, { margin: 'md' }),
    )
  } else {
    contents.push(t(body, { margin: 'md', lineSpacing: '6px' }))
  }
  const m: FlexMessage = {
    type: 'flex',
    altText: body.slice(0, 1500), // LINE's limit
    contents: { type: 'bubble', body: { type: 'box', layout: 'vertical', paddingAll: '20px', contents } },
  }
  // first of several buttons is the main one (e.g. "ยืนยันมาตามนัด")
  const footer = buttons.filter(b => b.label && (b.data || b.uri?.startsWith('https://'))).slice(0, 4).map((b, i, all) => {
    const style = b.style ?? (i === 0 && all.length > 1 ? 'primary' : 'secondary')
    return {
      type: 'button', height: 'sm', style, ...(style === 'primary' ? { color: TEAL } : {}),
      action: b.uri
        ? { type: 'uri', label: b.label.slice(0, 20), uri: b.uri }
        : { type: 'postback', label: b.label.slice(0, 20), data: b.data!.slice(0, 300), displayText: b.label },
    }
  })
  if (footer.length) {
    ;(m.contents as Record<string, unknown>).footer = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', paddingTop: '0px', contents: footer }
  }
  if (quickReply?.items.length) m.quickReply = quickReply
  return m
}

export interface LineApi {
  reply(replyToken: string, messages: Message[]): Promise<void>
  push(to: string, message: Message, retryKey: string): Promise<{ result: PushResult; detail?: string }>
  displayName(userId: string): Promise<string | null>
  // switch one user to the named rich menu (null = back to the default menu)
  setUserMenu(userId: string, menuName: string | null): Promise<void>
}

const API = 'https://api.line.me/v2/bot'

export function lineApi(token: string, fetchFn: typeof fetch = fetch): LineApi {
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  return {
    async reply(replyToken, messages) {
      const r = await fetchFn(`${API}/message/reply`, { method: 'POST', headers: auth, body: JSON.stringify({ replyToken, messages }) })
      if (!r.ok) console.error('LINE reply failed', r.status, await r.text())
    },
    async push(to, message, retryKey) {
      const r = await fetchFn(`${API}/message/push`, {
        method: 'POST',
        headers: { ...auth, 'X-Line-Retry-Key': retryKey },
        body: JSON.stringify({ to, messages: [message] }),
      })
      if (r.ok) return { result: 'ok' }
      const detail = `LINE ${r.status}: ${(await r.text()).slice(0, 300)}`
      // 409 with a retry key means LINE already accepted this exact push
      if (r.status === 409) return { result: 'ok', detail }
      if (r.status === 429 || r.status >= 500) return { result: 'retry', detail }
      return { result: 'permanent', detail } // bad user id, user blocked the OA, bad token, ...
    },
    async setUserMenu(userId, menuName) {
      const u = encodeURIComponent(userId)
      if (!menuName) {
        await fetchFn(`${API}/user/${u}/richmenu`, { method: 'DELETE', headers: auth })
        return
      }
      const r = await fetchFn(`${API}/richmenu/list`, { headers: auth })
      if (!r.ok) return console.error('LINE richmenu list failed', r.status)
      const menu = ((await r.json()) as { richmenus?: { richMenuId: string; name: string }[] }).richmenus?.find(x => x.name === menuName)
      if (!menu) return // menu not installed yet: the user keeps the default
      const l = await fetchFn(`${API}/user/${u}/richmenu/${menu.richMenuId}`, { method: 'POST', headers: auth })
      if (!l.ok) console.error('LINE link richmenu failed', l.status, await l.text())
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
