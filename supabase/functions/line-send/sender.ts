// Drain the line_messages outbox: claim pending rows, push each to every
// linked LINE user, then record the outcome.
import { retryKey, type LineApi, type Rpc } from '../_shared/line.ts'

interface Claimed { id: number; body: string; recipients: string[] }

export interface DrainStats { sent: number; noLink: number; retry: number; failed: number }

export async function drain(db: Rpc, line: Pick<LineApi, 'push'>, opts = { batch: 50, maxBatches: 5 }): Promise<DrainStats> {
  const stats: DrainStats = { sent: 0, noLink: 0, retry: 0, failed: 0 }
  for (let b = 0; b < opts.maxBatches; b++) {
    const { data, error } = await db.rpc('line_claim', { p_limit: opts.batch })
    if (error) throw new Error('line_claim: ' + error.message)
    const rows = (data ?? []) as Claimed[]
    if (!rows.length) break

    for (const m of rows) {
      let status: 'sent' | 'no_link' | 'retry' | 'failed'
      let err: string | null = null
      if (!m.recipients.length) {
        status = 'no_link'
      } else {
        const results = await Promise.all(m.recipients.map(async to => line.push(to, m.body, await retryKey(m.id, to))))
        err = results.map(r => r.detail).filter(Boolean).join(' | ') || null
        if (results.every(r => r.result === 'ok')) status = 'sent'
        else if (results.some(r => r.result === 'retry')) status = 'retry'
        // some recipients got it, others never will (e.g. a relative blocked the OA)
        else if (results.some(r => r.result === 'ok')) status = 'sent'
        else status = 'failed'
      }
      const r = await db.rpc('line_mark', { p_id: m.id, p_status: status, p_error: err })
      if (r.error) throw new Error('line_mark: ' + r.error.message)
      stats[status === 'no_link' ? 'noLink' : status === 'sent' ? 'sent' : status] += 1
    }
    if (rows.length < opts.batch) break
  }
  return stats
}
