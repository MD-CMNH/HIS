// deno test supabase/functions/tests/line_test.ts
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1'
import { card, lineApi, plain, retryKey, verifySignature, type FlexMessage, type LineApi, type Message, type Rpc } from '../_shared/line.ts'
import { imageType, installMenu, MENU_NAME, patientMenu, porterMenu, RICH_MENU } from '../line-richmenu/menu.ts'
import { handleEvent, HELP } from '../line-webhook/handler.ts'
import { drain, STAFF_BOX } from '../line-send/sender.ts'
import { handle, lineVerify } from '../line-liff/liff.ts'

const U = 'U' + 'a'.repeat(32)

function fakeDb(answers: Record<string, unknown>, fail?: string) {
  const calls: [string, Record<string, unknown>][] = []
  const db: Rpc = {
    rpc(fn, args) {
      calls.push([fn, args])
      if (fn === fail) return Promise.resolve({ data: null, error: { message: 'boom' } })
      const a = answers[fn]
      return Promise.resolve({ data: typeof a === 'function' ? (a as () => unknown)() : a ?? null, error: null })
    },
  }
  return { db, calls }
}

function fakeLine() {
  const replies: Message[][] = []
  const menus: (string | null)[] = []
  const line: LineApi = {
    reply: (_t, m) => { replies.push(m); return Promise.resolve() },
    push: () => Promise.resolve({ result: 'ok' }),
    displayName: () => Promise.resolve('คุณแม่'),
    setUserMenu: (_u, name) => { menus.push(name); return Promise.resolve() },
  }
  return { line, replies, menus }
}
// footer buttons of a flex card
const footer = (m: Message) => ((m as FlexMessage).contents.footer as { contents: { style: string; action: Record<string, string> }[] } | undefined)?.contents ?? []

const msg = (text: string) => ({ type: 'message', replyToken: 'r', source: { type: 'user', userId: U }, message: { type: 'text', text } })

Deno.test('signature: accepts LINE signature, rejects tampering', async () => {
  const body = '{"events":[]}'
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('s3cret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))))
  assert(await verifySignature(body, sig, 's3cret'))
  assert(!(await verifySignature(body + ' ', sig, 's3cret')))
  assert(!(await verifySignature(body, sig, 'other')))
  assert(!(await verifySignature(body, null, 's3cret')))
})

Deno.test('retry key: stable UUID per message and recipient', async () => {
  const a = await retryKey(7, U), b = await retryKey(7, U), c = await retryKey(8, U)
  assertEquals(a, b)
  assert(a !== c)
  assertMatch(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

Deno.test('webhook: 6-digit code links with the LINE display name', async () => {
  const { db, calls } = fakeDb({ line_link: 'เชื่อมต่อแล้ว' })
  const { line, replies } = fakeLine()
  await handleEvent(msg(' 123 456 '), db, line)
  assertEquals(calls, [['line_link', { p_user: U, p_code: '123456', p_display: 'คุณแม่' }]])
  assertEquals(plain(replies[0][0]), 'เชื่อมต่อแล้ว')
  assertEquals(replies[0][0].type, 'flex') // patients get cards; the rich menu replaces chips
  assertEquals(replies[0][0].quickReply, undefined)
})

Deno.test('webhook: commands route to the right database function', async () => {
  for (const [t, fn] of [['คิวของฉัน', 'line_status'], ['นัด', 'line_status'], ['เช็คอิน', 'line_checkin'], ['ยกเลิกการเชื่อมต่อ', 'line_unlink_user']]) {
    const { db, calls } = fakeDb({ line_status: 's', line_checkin: 'c', line_unlink_user: 1 })
    await handleEvent(msg(t), db, fakeLine().line)
    assertEquals(calls[0][0], fn, t)
  }
})

Deno.test('webhook: free text goes to staff; unlinked users are told how to link', async () => {
  let r = fakeLine()
  await handleEvent(msg('ขอเลื่อนนัด'), fakeDb({ line_inbound: 1 }).db, r.line)
  assertMatch(plain(r.replies[0][0]), /ได้รับข้อความแล้ว/)
  r = fakeLine()
  await handleEvent(msg('สวัสดี'), fakeDb({ line_inbound: 0 }).db, r.line)
  assertMatch(plain(r.replies[0][0]), /ยังไม่ได้เชื่อม/)
})

Deno.test('webhook: follow, sticker, unfollow, groups, database errors', async () => {
  let r = fakeLine()
  await handleEvent({ type: 'follow', replyToken: 'r', source: { type: 'user', userId: U } }, fakeDb({}).db, r.line)
  assertMatch(plain(r.replies[0][0]), /รหัส 6 หลัก/)

  r = fakeLine()
  await handleEvent({ type: 'message', replyToken: 'r', source: { type: 'user', userId: U }, message: { type: 'sticker' } }, fakeDb({}).db, r.line)
  assertEquals(plain(r.replies[0][0]), HELP)

  const u = fakeDb({ line_unlink_user: 1 })
  await handleEvent({ type: 'unfollow', source: { type: 'user', userId: U } }, u.db, fakeLine().line)
  assertEquals(u.calls[0][0], 'line_unlink_user')

  const g = fakeDb({})
  r = fakeLine()
  await handleEvent({ ...msg('คิว'), source: { type: 'group', userId: U } }, g.db, r.line)
  assertEquals(g.calls.length + r.replies.length, 0)

  r = fakeLine()
  await handleEvent(msg('คิว'), fakeDb({}, 'line_status').db, r.line)
  assertMatch(plain(r.replies[0][0]), /ขัดข้อง/)
})

Deno.test('sender: marks sent, no_link, retry and failed', async () => {
  const marks: Record<number, string> = {}
  let claimed = false
  const db: Rpc = {
    rpc(fn, a) {
      if (fn === 'line_claim') {
        const data = claimed ? [] : [
          { id: 1, body: 'ok', recipients: [U] },
          { id: 2, body: 'nobody', recipients: [] },
          { id: 3, body: 'busy', recipients: [U] },
          { id: 4, body: 'blocked', recipients: [U] },
          { id: 5, body: 'half', recipients: [U, 'U' + 'b'.repeat(32)] },
        ]
        claimed = true
        return Promise.resolve({ data, error: null })
      }
      marks[a.p_id as number] = a.p_status as string
      return Promise.resolve({ data: null, error: null })
    },
  }
  const pushed: string[] = []
  const stats = await drain(db, {
    push: (to, m) => {
      const text = plain(m)
      pushed.push(text)
      if (text === 'busy') return Promise.resolve({ result: 'retry', detail: 'LINE 429' })
      if (text === 'blocked' || (text === 'half' && to !== U)) return Promise.resolve({ result: 'permanent', detail: 'LINE 400' })
      return Promise.resolve({ result: 'ok' })
    },
  })
  assertEquals(marks, { 1: 'sent', 2: 'no_link', 3: 'retry', 4: 'failed', 5: 'sent' })
  assertEquals(stats, { sent: 2, noLink: 1, retry: 1, failed: 1 })
  assert(!pushed.includes('nobody'))
})

Deno.test('LINE API client: push sends retry key; 409 counts as delivered; 429 retries', async () => {
  const seen: Request[] = []
  let status = 200
  const api = lineApi('tok', ((input: string, init?: RequestInit) => {
    seen.push(new Request(input, init))
    return Promise.resolve(new Response(status === 200 ? '{}' : '{"message":"x"}', { status }))
  }) as typeof fetch)
  assertEquals((await api.push(U, { type: 'text', text: 'hi' }, 'k-1')).result, 'ok')
  assertEquals(seen[0].headers.get('x-line-retry-key'), 'k-1')
  assertEquals(seen[0].headers.get('authorization'), 'Bearer tok')
  assertEquals(await seen[0].json(), { to: U, messages: [{ type: 'text', text: 'hi' }] })
  status = 409; assertEquals((await api.push(U, { type: 'text', text: 'hi' }, 'k-1')).result, 'ok')
  status = 429; assertEquals((await api.push(U, { type: 'text', text: 'hi' }, 'k-1')).result, 'retry')
  status = 500; assertEquals((await api.push(U, { type: 'text', text: 'hi' }, 'k-1')).result, 'retry')
  status = 400; assertEquals((await api.push(U, { type: 'text', text: 'hi' }, 'k-1')).result, 'permanent')
})

Deno.test('webhook: appointment commands start the line_appt flow', async () => {
  const { db, calls } = fakeDb({ line_appt: { text: 'เลือกวัน', options: [{ label: 'จ. 28 ธ.ค. 69', data: 'a=book&p=x&d=2026-12-28' }] } })
  const { line, replies } = fakeLine()
  await handleEvent(msg('จองนัด'), db, line)
  await handleEvent(msg('ยกเลิก นัด'), db, line)
  await handleEvent(msg('ยืนยันนัด'), db, line)
  assertEquals(calls.map(c => (c[1].p_args as { a: string }).a), ['book', 'cancel', 'confirm'])
  const item = replies[0][0].quickReply!.items[0].action
  assertEquals(item, { type: 'postback', label: 'จ. 28 ธ.ค. 69', data: 'a=book&p=x&d=2026-12-28', displayText: 'จ. 28 ธ.ค. 69' })
})

Deno.test('webhook: postback passes only known keys to the database', async () => {
  const { db, calls } = fakeDb({ line_appt: { text: 'จองนัด แล้ว' } })
  const { line, replies } = fakeLine()
  await handleEvent({ type: 'postback', replyToken: 'r', source: { type: 'user', userId: U },
    postback: { data: 'a=book&p=00000000-0000-4000-8000-000000000101&d=2026-12-28&t=09:30&evil=1' } }, db, line)
  assertEquals(calls, [['line_appt', { p_user: U, p_args: { a: 'book', p: '00000000-0000-4000-8000-000000000101', d: '2026-12-28', t: '09:30' } }]])
  assertEquals(plain(replies[0][0]), 'จองนัด แล้ว')
  assertEquals(replies[0][0].quickReply, undefined) // no choices -> no chips
})

Deno.test('card: queue call gets a big number; other text is wrapped; alt text is the body', () => {
  const body = (m: FlexMessage) => JSON.stringify(m.contents)
  const call = card('ถึงคิว A006 แล้ว เชิญที่ จุดซักประวัติ')
  assertEquals(call.altText, 'ถึงคิว A006 แล้ว เชิญที่ จุดซักประวัติ')
  assertMatch(body(call), /"text":"A006","wrap":false,"color":"#0B5E59","size":"5xl"/)
  assertMatch(body(call), /"text":"เชิญที่ จุดซักประวัติ"/)
  assertMatch(body(card('เช็คอินแล้ว ได้คิว K002 มีผู้ป่วยก่อนหน้า 4 คน')), /"text":"K002"/)
  const note = card('เตือนนัดพรุ่งนี้ 09:30')
  assertMatch(body(note), /"text":"นัดหมาย"/)
  assert(!/5xl/.test(body(note)))
  assertEquals(card('x', { items: [] }).quickReply, undefined)
})

Deno.test('sender: patient pushes are cards, staff pushes stay text with job buttons', async () => {
  const got: Message[] = []
  let n = 0
  const db: Rpc = {
    rpc(fn) {
      if (fn === 'line_claim') return Promise.resolve({ data: n++ ? [] : [{ id: 1, body: 'ถึงคิว A001 แล้ว เชิญที่ ห้องตรวจ', recipients: [U] }], error: null })
      return Promise.resolve({ data: null, error: null })
    },
  }
  await drain(db, { push: (_to, m) => { got.push(m); return Promise.resolve({ result: 'ok' }) } })
  assertEquals(got[0].type, 'flex')
})

Deno.test('rich menu: areas tile the image; only small JPEG/PNG accepted', () => {
  const total = RICH_MENU.areas.reduce((a, x) => a + x.bounds.width * x.bounds.height, 0)
  assertEquals(total, RICH_MENU.size.width * RICH_MENU.size.height)
  for (const a of RICH_MENU.areas) assert(a.bounds.x + a.bounds.width <= 2500 && a.bounds.y + a.bounds.height <= 1686)
  assertEquals(RICH_MENU.areas.map(a => a.action.label), ['คิวของฉัน', 'เช็คอิน', 'จองนัด', 'ยืนยันนัด', 'เลื่อนนัด', 'ยกเลิกนัด', 'ช่วยเหลือ'])
  assertEquals(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0])), 'image/jpeg')
  assertEquals(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])), 'image/png')
  assertEquals(imageType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0, 0, 0, 0])), null)
  assertEquals(imageType(new Uint8Array(1024 * 1024 + 1).fill(0xff)), null)
})

Deno.test('rich menu: create, upload, set default, then delete older copies only', async () => {
  const calls: string[] = []
  const f = ((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url.replace(/^https:\/\/api(-data)?\.line\.me\/v2\/bot/, '')}`)
    if (url.endsWith('/richmenu/list')) return Promise.resolve(Response.json({ richmenus: [{ richMenuId: 'old', name: MENU_NAME }, { richMenuId: 'other', name: 'x' }] }))
    if (url.endsWith('/richmenu')) return Promise.resolve(Response.json({ richMenuId: 'new' }))
    return Promise.resolve(new Response('{}'))
  }) as typeof fetch
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5])
  assertEquals(await installMenu('t', jpg, f), 'new')
  assertEquals(calls, ['GET /richmenu/list', 'POST /richmenu', 'POST /richmenu/new/content', 'POST /user/all/richmenu/new', 'DELETE /richmenu/old'])
})

Deno.test('webhook: 8-digit staff code links and porter commands go to line_porter', async () => {
  const { db, calls } = fakeDb({ line_link: 'เชื่อม LINE กับบัญชีพนักงานแล้ว', line_porter: { text: 'งานรอรับ', options: [{ label: 'รับ JOB-0001', data: 'a=pa&x=12' }] } })
  const { line, replies } = fakeLine()
  await handleEvent(msg('1234 5678'), db, line)
  await handleEvent(msg('งานเปล'), db, line)
  await handleEvent({ type: 'postback', replyToken: 'r', source: { type: 'user', userId: U }, postback: { data: 'a=ps&x=12&t=at_pickup' } }, db, line)
  assertEquals(calls, [
    ['line_link', { p_user: U, p_code: '12345678', p_display: 'คุณแม่' }],
    ['line_porter', { p_user: U, p_args: { a: 'pl' } }],
    ['line_porter', { p_user: U, p_args: { a: 'ps', x: '12', t: 'at_pickup' } }],
  ])
  assertEquals(replies[0][0].quickReply?.items.length, 1) // staff shortcut, not the patient menu
  const items = replies[1][0].quickReply!.items
  assertEquals(items[0].action, { type: 'postback', label: 'รับ JOB-0001', data: 'a=pa&x=12', displayText: 'รับ JOB-0001' })
  assertEquals(items[1].action, { type: 'message', label: 'งานเปล', text: 'งานเปล' })
})

Deno.test('sender: staff outbox pushes job buttons with its own claim/mark', async () => {
  const seen: string[] = []
  let claimed = false
  const db: Rpc = {
    rpc(fn) {
      seen.push(fn)
      if (fn === 'staff_line_claim') {
        const data = claimed ? [] : [{ id: 9, body: 'งานใหม่', recipients: [U], buttons: [{ label: 'รับงาน', data: 'a=pa&x=9' }] }]
        claimed = true
        return Promise.resolve({ data, error: null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  }
  let qr: unknown
  const stats = await drain(db, { push: (_to, m) => { qr = m.quickReply; return Promise.resolve({ result: 'ok' }) } }, undefined, STAFF_BOX)
  assertEquals(stats.sent, 1)
  assertEquals(seen, ['staff_line_claim', 'staff_line_mark'])
  assertEquals((qr as { items: { action: { label: string } }[] }).items.map(i => i.action.label), ['รับงาน', 'งานเปล'])
})

Deno.test('card: buttons go in the footer; first of several is the main one; bad links dropped', () => {
  const m = card('เตือนนัดพรุ่งนี้', undefined, [
    { label: 'ยืนยันมาตามนัด', data: 'a=confirm&x=1' },
    { label: 'เลื่อนนัด', uri: 'https://liff.line.me/2001234567-AbCdEfGh?x=1' },
    { label: 'ยกเลิกนัด', data: 'a=cancel&x=1' },
    { label: 'แปลก', uri: 'javascript:alert(1)' },
  ])
  const f = footer(m)
  assertEquals(f.map(b => b.action.label), ['ยืนยันมาตามนัด', 'เลื่อนนัด', 'ยกเลิกนัด'])
  assertEquals(f.map(b => b.style), ['primary', 'secondary', 'secondary'])
  assertEquals(f[0].action, { type: 'postback', label: 'ยืนยันมาตามนัด', data: 'a=confirm&x=1', displayText: 'ยืนยันมาตามนัด' })
  assertEquals(f[1].action.type, 'uri')
  assertEquals(footer(card('ข้อความ')).length, 0)
})

Deno.test('sender: patient card carries the appointment buttons', async () => {
  let claimed = false
  const db: Rpc = {
    rpc(fn) {
      if (fn === 'line_claim') {
        const data = claimed ? [] : [{ id: 5, body: 'เตือนนัดพรุ่งนี้', recipients: [U], buttons: [{ label: 'ยืนยันมาตามนัด', data: 'a=confirm&x=1' }] }]
        claimed = true
        return Promise.resolve({ data, error: null })
      }
      return Promise.resolve({ data: null, error: null })
    },
  }
  let sent: Message | undefined
  await drain(db, { push: (_to, m) => { sent = m; return Promise.resolve({ result: 'ok' }) } })
  assertEquals(footer(sent!).map(b => b.action.data), ['a=confirm&x=1'])
  assertEquals(sent!.quickReply, undefined)
})

Deno.test('webhook: chat booking shows the calendar link as a card button', async () => {
  const { db } = fakeDb({ line_appt: { text: 'จองนัดให้ นาย ก เลือกวัน', options: [{ label: 'จ. 28 ธ.ค. 69', data: 'a=book&d=2026-12-28' }],
    link: { label: 'เปิดปฏิทินเลือกวัน', uri: 'https://liff.line.me/2001234567-AbCdEfGh?p=1' } } })
  const { line, replies } = fakeLine()
  await handleEvent(msg('จองนัด'), db, line)
  assertEquals(footer(replies[0][0]).map(b => [b.style, b.action.uri]), [['primary', 'https://liff.line.me/2001234567-AbCdEfGh?p=1']])
  assertEquals(replies[0][0].quickReply?.items.length, 1)
})

Deno.test('webhook: porter link switches to the porter menu; losing it switches back', async () => {
  const { line, menus } = fakeLine()
  await handleEvent(msg('12345678'), fakeDb({ line_link: 'เชื่อม LINE กับบัญชีพนักงาน ก แล้ว\nจะได้รับแจ้งงานเปลทาง LINE นี้' }).db, line)
  await handleEvent(msg('12345678'), fakeDb({ line_link: 'เชื่อม LINE กับบัญชีพนักงาน พยาบาล แล้ว' }).db, line)
  await handleEvent(msg('งานเปล'), fakeDb({ line_porter: { text: 'LINE นี้ยังไม่ได้เชื่อมกับบัญชีพนักงานเปล สร้างรหัส' } }).db, line)
  await handleEvent({ type: 'unfollow', source: { type: 'user', userId: U } }, fakeDb({}).db, line)
  assertEquals(menus, ['his-porter-menu', null, null])
})

Deno.test('rich menus: LIFF turns "จองนัด" into a link; porter menu tiles its image', () => {
  assertEquals(patientMenu('2001234567-AbCdEfGh').areas[2].action, { type: 'uri', label: 'จองนัด', uri: 'https://liff.line.me/2001234567-AbCdEfGh' })
  const p = porterMenu('https://his.example/#/porter')
  assertEquals(p.areas.reduce((a, x) => a + x.bounds.width * x.bounds.height, 0), p.size.width * p.size.height)
  assertEquals(p.areas.map(a => a.action.label), ['งานเปล', 'เปิดแอป', 'ช่วยเหลือ'])
})

Deno.test('rich menu: a non-default menu is not made the default', async () => {
  const calls: string[] = []
  const f = ((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url.replace(/^https:\/\/api(-data)?\.line\.me\/v2\/bot/, '')}`)
    if (url.endsWith('/richmenu/list')) return Promise.resolve(Response.json({ richmenus: [] }))
    if (url.endsWith('/richmenu')) return Promise.resolve(Response.json({ richMenuId: 'p' }))
    return Promise.resolve(new Response('{}'))
  }) as typeof fetch
  await installMenu('t', new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5]), f, porterMenu('https://x'), false)
  assertEquals(calls, ['GET /richmenu/list', 'POST /richmenu', 'POST /richmenu/p/content'])
})

Deno.test('liff: identity comes only from a verified LINE token; only known keys pass', async () => {
  const { db, calls } = fakeDb({ line_liff_config: '2001234567-AbCdEfGh', line_liff: { linked: true }, line_liff_act: { text: 'เลื่อนนัด แล้ว' } })
  const seen: string[] = []
  const verify = (tok: string, ch: string) => { seen.push(ch); return Promise.resolve(tok === 'good' ? U : null) }
  const post = (body: unknown) => new Request('https://x/line-liff', { method: 'POST', body: JSON.stringify(body) })
  assertEquals((await handle(new Request('https://x/line-liff'), db, verify)).body, { liffId: '2001234567-AbCdEfGh' })
  assertEquals((await handle(post({ op: 'data' }), db, verify)).status, 401)
  assertEquals((await handle(post({ idToken: 'bad', op: 'data' }), db, verify)).status, 401)
  const r = await handle(post({ idToken: 'good', op: 'act', args: { a: 'move', x: 'id1', d: '2026-12-28', t: '09:00', p_user: 'Uevil', evil: 1 } }), db, verify)
  assertEquals(r, { status: 200, body: { text: 'เลื่อนนัด แล้ว' } })
  assertEquals(seen, ['2001234567', '2001234567'])
  assertEquals(calls.at(-1), ['line_liff_act', { p_user: U, p_args: { a: 'move', x: 'id1', d: '2026-12-28', t: '09:00' } }])
  await handle(post({ idToken: 'good', args: { p: 'pid' } }), db, verify)
  assertEquals(calls.at(-1), ['line_liff', { p_user: U, p_args: { p: 'pid' } }])
  // no LIFF app set: the calendar is closed
  assertEquals((await handle(new Request('https://x/line-liff'), fakeDb({}).db, verify)).status, 503)
})

Deno.test('liff: token check insists on our channel and a real user id', async () => {
  const f = (body: unknown, ok = true) => (() => Promise.resolve(Response.json(body, { status: ok ? 200 : 400 }))) as unknown as typeof fetch
  const exp = Math.floor(Date.now() / 1000) + 600
  assertEquals(await lineVerify(f({ sub: U, aud: '200', exp }))('t', '200'), U)
  assertEquals(await lineVerify(f({ sub: U, aud: '999', exp }))('t', '200'), null)
  assertEquals(await lineVerify(f({ sub: 'x', aud: '200', exp }))('t', '200'), null)
  assertEquals(await lineVerify(f({ sub: U, aud: '200', exp: 1 }))('t', '200'), null)
  assertEquals(await lineVerify(f({ error: 'invalid' }, false))('t', '200'), null)
})
