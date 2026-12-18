// What the clinic's LINE OA answers. All data access goes through
// service_role-only database functions (see migrations line_oa and
// appointment_book).
import { MENU, postbacks, STAFF_MENU, type Choice, type LineApi, type Rpc, type TextMessage } from '../_shared/line.ts'

export interface LineEvent {
  type: string
  replyToken?: string
  source?: { type: string; userId?: string }
  message?: { type: string; text?: string }
  postback?: { data: string }
}

interface ChoiceReply { text: string; options?: Choice[] }

const text = (t: string): TextMessage => ({ type: 'text', text: t, quickReply: MENU })

// Choices from line_appt / line_porter become postback buttons
function choices(r: ChoiceReply): TextMessage {
  if (!r.options?.length) return text(r.text)
  return { type: 'text', text: r.text, quickReply: postbacks(r.options) }
}

// Porter replies always keep the "งานเปล" shortcut
const porterReply = (r: ChoiceReply): TextMessage =>
  ({ type: 'text', text: r.text, quickReply: postbacks(r.options ?? [], STAFF_MENU.items) })
const PORTER_ACTIONS = ['pl', 'pa', 'ps']

export const HELP = [
  'พิมพ์หรือกดเมนูด้านล่าง',
  '• รหัส 6 หลักจากคลินิก: เชื่อม LINE นี้กับข้อมูลผู้ป่วย',
  '• เจ้าหน้าที่เปล: ส่งรหัส 8 หลักจากแอป แล้วพิมพ์ "งานเปล"',
  '• คิวของฉัน: ดูคิววันนี้และนัดถัดไป',
  '• เช็คอิน: เช็คอินเมื่อมาถึงคลินิกตามนัด',
  '• จองนัด / เลื่อนนัด / ยกเลิกนัด: เลือกวันและเวลาจากปุ่ม',
  '• ยืนยันนัด: ยืนยันว่าจะมาตามนัด',
  '• ยกเลิกการเชื่อมต่อ: หยุดรับข้อความจากคลินิก',
  'ข้อความอื่นจะส่งถึงเจ้าหน้าที่ ถ้าฉุกเฉินโทร 1669',
].join('\n')

const WELCOME = 'ขอบคุณที่เพิ่มเพื่อนกับคลินิก\nขอรหัส 6 หลักที่เคาน์เตอร์ แล้วส่งรหัสมาในแชทนี้ เพื่อรับแจ้งนัดและคิวทาง LINE\n\n' + HELP

const APPT_COMMANDS: Record<string, string> = {
  'จองนัด': 'book', 'นัดใหม่': 'book', 'ทำนัด': 'book',
  'เลื่อนนัด': 'move',
  'ยกเลิกนัด': 'cancel',
  'ยืนยันนัด': 'confirm', 'ยืนยัน': 'confirm',
}

async function call(db: Rpc, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  return data
}

// postback data is "a=book&p=<uuid>&d=2026-12-20"; only known keys go to the database
export function parsePostback(data: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(data)) if (['a', 'p', 'x', 'd', 'per', 't', 'ok'].includes(k)) out[k] = v.slice(0, 64)
  return out
}

export async function handleEvent(ev: LineEvent, db: Rpc, line: LineApi): Promise<void> {
  const user = ev.source?.type === 'user' ? ev.source.userId : undefined
  if (!user) return // ignore groups / rooms: patient data only goes to 1:1 chats

  if (ev.type === 'unfollow') {
    await call(db, 'line_unlink_user', { p_user: user })
    return
  }
  if (!ev.replyToken) return
  const send = (m: TextMessage) => line.reply(ev.replyToken!, [m])
  const reply = (t: string) => send(text(t))
  const appt = async (args: Record<string, string>) =>
    send(choices(await call(db, 'line_appt', { p_user: user, p_args: args }) as ChoiceReply))
  const porter = async (args: Record<string, string>) =>
    send(porterReply(await call(db, 'line_porter', { p_user: user, p_args: args }) as ChoiceReply))

  try {
    if (ev.type === 'follow') return reply(WELCOME)
    if (ev.type === 'postback' && ev.postback?.data) {
      const args = parsePostback(ev.postback.data)
      return PORTER_ACTIONS.includes(args.a) ? porter(args) : appt(args)
    }
    if (ev.type !== 'message') return
    if (ev.message?.type !== 'text') return reply(HELP)

    const raw = (ev.message.text ?? '').trim()
    const cmd = raw.replace(/\s+/g, '').toLowerCase()

    // 6 digits = patient code from the counter, 8 digits = staff code made in the app
    if (/^\d{6}$|^\d{8}$/.test(cmd)) {
      const name = await line.displayName(user)
      const r = String(await call(db, 'line_link', { p_user: user, p_code: cmd, p_display: name ?? '' }))
      return cmd.length === 8 ? send({ type: 'text', text: r, quickReply: STAFF_MENU }) : reply(r)
    }
    if (['งานเปล', 'งานของฉัน', 'เปล', 'porter'].includes(cmd)) return porter({ a: 'pl' })
    if (['คิว', 'คิวของฉัน', 'สถานะ', 'นัด', 'นัดของฉัน', 'queue'].includes(cmd)) {
      return reply(String(await call(db, 'line_status', { p_user: user })))
    }
    if (['เช็คอิน', 'เช็กอิน', 'checkin', 'check-in'].includes(cmd)) {
      return reply(String(await call(db, 'line_checkin', { p_user: user })))
    }
    if (APPT_COMMANDS[cmd]) return appt({ a: APPT_COMMANDS[cmd] })
    if (cmd === 'ยกเลิกการเชื่อมต่อ') {
      const n = Number(await call(db, 'line_unlink_user', { p_user: user }))
      return reply(n ? 'ยกเลิกการเชื่อมต่อแล้ว จะไม่ได้รับข้อความแจ้งนัดและคิวอีก' : 'LINE นี้ยังไม่ได้เชื่อมกับข้อมูลผู้ป่วย')
    }
    if (['ช่วยเหลือ', 'help', 'เมนู', 'menu'].includes(cmd)) return reply(HELP)

    const n = Number(await call(db, 'line_inbound', { p_user: user, p_text: raw }))
    return reply(n
      ? 'ได้รับข้อความแล้ว เจ้าหน้าที่จะตอบกลับในเวลาทำการ ถ้าฉุกเฉินโทร 1669'
      : 'LINE นี้ยังไม่ได้เชื่อมกับข้อมูลผู้ป่วย ขอรหัส 6 หลักที่เคาน์เตอร์ แล้วส่งรหัสมาในแชทนี้')
  } catch (e) {
    console.error(e)
    return reply('ขออภัย ระบบขัดข้องชั่วคราว กรุณาลองใหม่ หรือติดต่อเคาน์เตอร์')
  }
}
