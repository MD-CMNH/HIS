import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkToday, CHANNEL_TH, errMsg, minsSince, STATUS_TH } from '../lib/util'
import { Esi, Msg } from '../components/common'
import type { Appointment, VisitStatus } from '../lib/types'

const COLS: VisitStatus[] = ['triage', 'doctor', 'pharmacy', 'payment', 'done']

type ApptRow = Appointment & { patients: { hn: string; full_name: string } | null }

export default function Queue() {
  const { queue, can } = useApp()
  const [appts, setAppts] = useState<ApptRow[]>([])
  const [err, setErr] = useState('')

  const loadAppts = useCallback(async () => {
    const { data, error } = await supabase.from('appointments')
      .select('*, patients(hn, full_name)').eq('appt_date', bkkToday()).order('appt_time')
    if (error) setErr(errMsg(error)); else setAppts(data as ApptRow[])
  }, [])
  useEffect(() => { void loadAppts() }, [loadAppts, queue.length])

  const cancel = async (id: string, q: string) => {
    if (!confirm(`ยกเลิกคิว ${q}?`)) return
    const { error } = await supabase.from('visits').update({ status: 'cancelled' }).eq('id', id)
    setErr(error ? errMsg(error) : '')
  }

  const waiting = queue.filter(q => !['done', 'cancelled'].includes(q.status))
  const longest = waiting.reduce((m, q) => Math.max(m, minsSince(q.status_at)), 0)

  return (
    <>
      <div className="kpi">
        <div className="hi"><b>{waiting.length}</b>กำลังรับบริการ</div>
        <div><b>{queue.filter(q => q.status === 'done').length}</b>เสร็จแล้ววันนี้</div>
        <div><b>{longest}</b>นาที รอนานสุด</div>
        <div><b>{appts.filter(a => a.status === 'booked').length}</b>นัดที่ยังไม่มา</div>
      </div>
      <Msg err={err} />
      <div className="cols">
        {COLS.map(s => {
          const rows = queue.filter(q => q.status === s).sort((a, b) => a.ahead - b.ahead)
          return (
            <section key={s} className="col panel">
              <h3><span>{STATUS_TH[s]}</span><span>{rows.length}</span></h3>
              <div className="list">
                {rows.map(v => (
                  <div key={v.id} className="card">
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <b className="q">{v.queue_no}</b><Esi n={v.esi} />
                    </div>
                    <div>{v.full_name}</div>
                    <div className="mut">HN {v.hn} · {CHANNEL_TH[v.channel]}{s !== 'done' ? ` · ${minsSince(v.status_at)} นาที` : ''}</div>
                    {s !== 'done' && can('reception') &&
                      <button className="link" onClick={() => cancel(v.id, v.queue_no)}>ยกเลิกคิว</button>}
                  </div>
                ))}
              </div>
            </section>
          )
        })}
      </div>

      <h2 style={{ marginTop: 24 }}>นัดหมายวันนี้</h2>
      {appts.length === 0 ? <p className="mut">ไม่มีนัด</p> : (
        <div className="scroll"><table>
          <thead><tr><th>เวลา</th><th>ผู้ป่วย</th><th>ช่องทาง</th><th>สถานะ</th></tr></thead>
          <tbody>
            {appts.map(a => (
              <tr key={a.id}>
                <td>{a.appt_time.slice(0, 5)}</td>
                <td>{a.patients?.full_name} <span className="mut">HN {a.patients?.hn}</span></td>
                <td>{CHANNEL_TH[a.via]}</td>
                <td>{{ booked: 'รอเช็คอิน', checked: 'เช็คอินแล้ว', noshow: 'ไม่มาตามนัด', cancelled: 'ยกเลิก' }[a.status]}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  )
}
