// deno test supabase/functions/tests/line_test.ts
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1'
import { lineApi, MENU, retryKey, verifySignature, type LineApi, type Rpc, type TextMessage } from '../_shared/line.ts'
import { handleEvent, HELP } from '../line-webhook/handler.ts'
import { drain, STAFF_BOX } from '../line-send/sender.ts'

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
  const replies: TextMessage[][] = []
  const line: LineApi = {
    reply: (_t, m) => { replies.push(m); return Promise.resolve() },
    push: () => Promise.resolve({ result: 'ok' }),
    displayName: () => Promise.resolve('คุณแม่'),
  }
  return { line, replies }
}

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
  assertEquals(replies[0][0].text, 'เชื่อมต่อแล้ว')
  assertEquals(replies[0][0].quickReply?.items.length, 7)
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
  assertMatch(r.replies[0][0].text, /ได้รับข้อความแล้ว/)
  r = fakeLine()
  await handleEvent(msg('สวัสดี'), fakeDb({ line_inbound: 0 }).db, r.line)
  assertMatch(r.replies[0][0].text, /ยังไม่ได้เชื่อม/)
})

Deno.test('webhook: follow, sticker, unfollow, groups, database errors', async () => {
  let r = fakeLine()
  await handleEvent({ type: 'follow', replyToken: 'r', source: { type: 'user', userId: U } }, fakeDb({}).db, r.line)
  assertMatch(r.replies[0][0].text, /รหัส 6 หลัก/)

  r = fakeLine()
  await handleEvent({ type: 'message', replyToken: 'r', source: { type: 'user', userId: U }, message: { type: 'sticker' } }, fakeDb({}).db, r.line)
  assertEquals(r.replies[0][0].text, HELP)

  const u = fakeDb({ line_unlink_user: 1 })
  await handleEvent({ type: 'unfollow', source: { type: 'user', userId: U } }, u.db, fakeLine().line)
  assertEquals(u.calls[0][0], 'line_unlink_user')

  const g = fakeDb({})
  r = fakeLine()
  await handleEvent({ ...msg('คิว'), source: { type: 'group', userId: U } }, g.db, r.line)
  assertEquals(g.calls.length + r.replies.length, 0)

  r = fakeLine()
  await handleEvent(msg('คิว'), fakeDb({}, 'line_status').db, r.line)
  assertMatch(r.replies[0][0].text, /ขัดข้อง/)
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
    push: (to, text) => {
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
  assertEquals((await api.push(U, 'hi', 'k-1')).result, 'ok')
  assertEquals(seen[0].headers.get('x-line-retry-key'), 'k-1')
  assertEquals(seen[0].headers.get('authorization'), 'Bearer tok')
  assertEquals(await seen[0].json(), { to: U, messages: [{ type: 'text', text: 'hi', quickReply: MENU }] })
  status = 409; assertEquals((await api.push(U, 'hi', 'k-1')).result, 'ok')
  status = 429; assertEquals((await api.push(U, 'hi', 'k-1')).result, 'retry')
  status = 500; assertEquals((await api.push(U, 'hi', 'k-1')).result, 'retry')
  status = 400; assertEquals((await api.push(U, 'hi', 'k-1')).result, 'permanent')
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
  assertEquals(replies[0][0].text, 'จองนัด แล้ว')
  assertEquals(replies[0][0].quickReply?.items.length, 7) // no choices -> normal menu
})

Deno.test('push: every pushed message carries the menu', async () => {
  let body = ''
  const api = lineApi('t', (_u, init) => { body = String(init?.body); return Promise.resolve(new Response('{}')) })
  await api.push(U, 'เตือนนัดพรุ่งนี้', 'k')
  assertEquals(JSON.parse(body).messages[0].quickReply.items.length, 7)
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
  const stats = await drain(db, { push: (_to, _t, _k, q) => { qr = q; return Promise.resolve({ result: 'ok' }) } }, undefined, STAFF_BOX)
  assertEquals(stats.sent, 1)
  assertEquals(seen, ['staff_line_claim', 'staff_line_mark'])
  assertEquals((qr as { items: { action: { label: string } }[] }).items.map(i => i.action.label), ['รับงาน', 'งานเปล'])
})
