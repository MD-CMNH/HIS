// Drain the line_messages outbox: claim pending rows, push each to every
// linked LINE user, then record the outcome.
import { card, postbacks, retryKey, STAFF_MENU, type CardButton, type Choice, type LineApi, type Message, type Rpc } from '../_shared/line.ts'

// staff rows: buttons are quick replies (porter jobs); patient rows: buttons under the card (appointment)
interface Claimed { id: number; body: string; recipients: string[]; buttons?: (Choice & CardButton)[] | null }

// Patient outbox (line_messages) and staff outbox (staff_line_messages, porter jobs)
export const PATIENT_BOX = { claim: 'line_claim', mark: 'line_mark', staff: false }
export const STAFF_BOX = { claim: 'staff_line_claim', mark: 'staff_line_mark', staff: true }
type Box = typeof PATIENT_BOX

export interface DrainStats { sent: number; noLink: number; retry: number; failed: number }

export async function drain(db: Rpc, line: Pick<LineApi, 'push'>, opts = { batch: 50, maxBatches: 5 }, box: Box = PATIENT_BOX): Promise<DrainStats> {
  const stats: DrainStats = { sent: 0, noLink: 0, retry: 0, failed: 0 }
  for (let b = 0; b < opts.maxBatches; b++) {
    const { data, error } = await db.rpc(box.claim, { p_limit: opts.batch })
    if (error) throw new Error(box.claim + ': ' + error.message)
    const rows = (data ?? []) as Claimed[]
    if (!rows.length) break

    for (const m of rows) {
      let status: 'sent' | 'no_link' | 'retry' | 'failed'
      let err: string | null = null
      if (!m.recipients.length) {
        status = 'no_link'
      } else {
        const msg: Message = box.staff
          ? { type: 'text', text: m.body, quickReply: postbacks(m.buttons ?? [], STAFF_MENU.items) }
          : card(m.body, undefined, m.buttons ?? [])
        const results = await Promise.all(m.recipients.map(async to =>
          line.push(to, msg, await retryKey(box.staff ? `s${m.id}` : m.id, to))))
        err = results.map(r => r.detail).filter(Boolean).join(' | ') || null
        if (results.every(r => r.result === 'ok')) status = 'sent'
        else if (results.some(r => r.result === 'retry')) status = 'retry'
        // some recipients got it, others never will (e.g. a relative blocked the OA)
        else if (results.some(r => r.result === 'ok')) status = 'sent'
        else status = 'failed'
      }
      const r = await db.rpc(box.mark, { p_id: m.id, p_status: status, p_error: err })
      if (r.error) throw new Error(box.mark + ': ' + r.error.message)
      stats[status === 'no_link' ? 'noLink' : status === 'sent' ? 'sent' : status] += 1
    }
    if (rows.length < opts.batch) break
  }
  return stats
}
