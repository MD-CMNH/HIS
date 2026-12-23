import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, thDate, thDateTime } from '../lib/util'
import { Msg } from './common'
import { PtPrintButton } from './PtNote'

// Doctor's orders to the physiotherapy and X-ray departments. The
// departments work them from their own pages (pages/Dept.tsx).

export type Dept = 'physio' | 'xray'
export type OrderStatus = 'ordered' | 'in_progress' | 'done' | 'cancelled'
export interface Order {
  id: string; clinic_id: string; patient_id: string; visit_id: string | null; dept: Dept
  item: string; indication: string | null; sessions: number; status: OrderStatus
  ordered_by: string; ordered_at: string; result: string | null; result_by: string | null; result_at: string | null
  done_at: string | null; cancelled_by: string | null; cancelled_reason: string | null
}
export interface PtSession {
  id: number; order_id: string; patient_id: string; visit_id: string | null; session_no: number; at: string; by: string
  pain_before: number | null; pain_after: number | null; minutes: number | null; treatment: string; note: string | null
  subjective: string | null; objective: string | null; assessment: string | null; plan: string | null
  charge_id: number | null
}

export const DEPT_TH: Record<Dept, string> = { physio: 'กายภาพบำบัด', xray: 'เอกซเรย์' }
export const ORDER_STATUS_TH: Record<OrderStatus, string> = {
  ordered: 'รอทำ', in_progress: 'กำลังทำ', done: 'เสร็จแล้ว', cancelled: 'ยกเลิก',
}
const QUICK: Record<Dept, string[]> = {
  physio: ['กายภาพคอ / บ่า', 'กายภาพหลังส่วนล่าง', 'ฝึกเดิน / การทรงตัว', 'ฟื้นฟูผู้ป่วยอัมพาตครึ่งซีก', 'ฝึกการกลืน / พูด', 'กระตุ้นไฟฟ้า (TENS)', 'อัลตราซาวด์รักษา'],
  xray: ['Chest PA', 'C-spine AP/Lat', 'L-S spine AP/Lat', 'Skull AP/Lat', 'Knee AP/Lat', 'Shoulder AP'],
}

export const orderLabel = (o: Pick<Order, 'dept' | 'item' | 'sessions'>) =>
  `${DEPT_TH[o.dept]}: ${o.item}${o.dept === 'physio' && o.sessions > 1 ? ` (${o.sessions} ครั้ง)` : ''}`

/** In the exam room: order physiotherapy / X-ray for this visit, see the patient's open orders. */
export function OrderSection({ patientId, visitId }: { patientId: string; visitId: string }) {
  const [rows, setRows] = useState<Order[]>([])
  const [done, setDone] = useState<Record<string, number>>({})
  const [dept, setDept] = useState<Dept>('physio')
  const [item, setItem] = useState('')
  const [ind, setInd] = useState('')
  const [n, setN] = useState('5')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    // this visit's orders + anything still open from earlier visits
    const { data, error } = await supabase.from('service_orders').select('*').eq('patient_id', patientId)
      .or(`visit_id.eq.${visitId},status.in.(ordered,in_progress)`).order('ordered_at', { ascending: false })
    if (error) { setErr(errMsg(error)); return }
    const os = data as Order[]
    setRows(os)
    const ids = os.filter(o => o.dept === 'physio').map(o => o.id)
    if (ids.length) {
      const s = await supabase.from('pt_sessions').select('order_id').in('order_id', ids)
      const c: Record<string, number> = {}
      for (const r of (s.data ?? []) as { order_id: string }[]) c[r.order_id] = (c[r.order_id] ?? 0) + 1
      setDone(c)
    }
  }, [patientId, visitId])
  useEffect(() => { void load() }, [load])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!item.trim()) { setErr('เลือกหรือพิมพ์รายการที่สั่ง'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('order_service', {
      p_visit: visitId, p_dept: dept, p_item: item.trim(), p_indication: ind.trim() || null,
      p_sessions: dept === 'physio' ? Math.max(1, Number(n) || 1) : 1,
    })
    setBusy(false)
    if (error) setErr(errMsg(error)); else { setItem(''); setInd(''); void load() }
  }

  const cancel = async (o: Order) => {
    const why = prompt(`ยกเลิกคำสั่ง ${orderLabel(o)}? เหตุผล:`, '')
    if (why === null) return
    const { error } = await supabase.rpc('cancel_order', { p_order: o.id, p_reason: why })
    if (error) setErr(errMsg(error)); else void load()
  }

  return (
    <div className="orders">
      <form className="panel" onSubmit={e => void submit(e)}>
        <div className="seg" role="group" aria-label="แผนก">
          {(['physio', 'xray'] as Dept[]).map(d => (
            <button type="button" key={d} aria-pressed={dept === d} onClick={() => { setDept(d); setItem('') }}>{DEPT_TH[d]}</button>
          ))}
        </div>
        <div className="chips" style={{ margin: '10px 0' }}>
          {QUICK[dept].map(q => (
            <button type="button" key={q} className={'chip' + (item === q ? ' on' : '')} onClick={() => setItem(q)}>{q}</button>
          ))}
        </div>
        <div className="g">
          <label>รายการ<input value={item} onChange={e => setItem(e.target.value)} maxLength={200} placeholder={dept === 'xray' ? 'เช่น Chest PA' : 'เช่น กายภาพหลังส่วนล่าง'} /></label>
          <label>ข้อบ่งชี้ / สิ่งที่ต้องการ<input value={ind} onChange={e => setInd(e.target.value)} maxLength={1000} placeholder="เช่น R/O pneumonia, ปวดหลังร้าวลงขาซ้าย" /></label>
          {dept === 'physio' && <label>จำนวนครั้ง<input type="number" min={1} max={60} value={n} onChange={e => setN(e.target.value)} /></label>}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="pri" disabled={busy}>สั่ง{DEPT_TH[dept]}</button>
          <span className="mut">ค่าบริการจะคิดเมื่อแผนกทำจริง</span>
        </div>
      </form>
      <Msg err={err} />
      {rows.length > 0 && (
        <ul className="olist">
          {rows.map(o => (
            <li key={o.id} className={'o-' + o.status}>
              <span><b>{orderLabel(o)}</b>{o.indication ? <span className="mut"> · {o.indication}</span> : null}</span>
              <span className="mut">
                {o.visit_id === visitId ? 'สั่งวันนี้' : `สั่ง ${thDate(o.ordered_at.slice(0, 10))}`} · {ORDER_STATUS_TH[o.status]}
                {o.dept === 'physio' && o.status !== 'cancelled' ? ` · ทำแล้ว ${done[o.id] ?? 0}/${o.sessions}` : ''}
              </span>
              {o.result && <span className="o-result"><b>ผล:</b> {o.result}</span>}
              {(o.status === 'ordered' || o.status === 'in_progress') && <button className="link" onClick={() => void cancel(o)}>ยกเลิก</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Read-only list of a patient's orders with sessions and results (history tab). */
export function OrderHistory({ patientId }: { patientId: string }) {
  const { staff } = useApp()
  const [rows, setRows] = useState<Order[] | null>(null)
  const [ses, setSes] = useState<PtSession[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  useEffect(() => {
    void (async () => {
      const [o, s, st] = await Promise.all([
        supabase.from('service_orders').select('*').eq('patient_id', patientId).order('ordered_at', { ascending: false }),
        supabase.from('pt_sessions').select('*').eq('patient_id', patientId).order('session_no'),
        supabase.from('staff').select('user_id, display_name'),
      ])
      if (o.error) { setErr(errMsg(o.error)); return }
      setRows(o.data as Order[]); setSes((s.data ?? []) as PtSession[])
      setNames(Object.fromEntries(((st.data ?? []) as { user_id: string; display_name: string }[]).map(x => [x.user_id, x.display_name])))
    })()
  }, [patientId, staff.clinic_id])

  if (err) return <Msg err={err} />
  if (!rows) return <p className="mut">กำลังโหลด…</p>
  if (!rows.length) return <p className="mut">ยังไม่มีคำสั่งกายภาพหรือเอกซเรย์</p>
  return (
    <div className="timeline">
      {rows.map(o => {
        const ss = ses.filter(s => s.order_id === o.id)
        return (
          <details key={o.id} className="tl">
            <summary>
              <b>{thDate(o.ordered_at.slice(0, 10))}</b>
              <span className="mut">{ORDER_STATUS_TH[o.status]}{o.dept === 'physio' ? ` · ${ss.length}/${o.sessions} ครั้ง` : ''} · สั่งโดย {names[o.ordered_by] ?? '-'}</span>
              <span className="tl-cc">{orderLabel(o)}</span>
            </summary>
            <div className="tl-body">
              {o.indication && <p><b>ข้อบ่งชี้:</b> {o.indication}</p>}
              {o.result && <p><b>{o.dept === 'xray' ? 'ผลอ่านฟิล์ม' : 'สรุป'}:</b> {o.result} <span className="mut">— {names[o.result_by ?? ''] ?? ''} {o.result_at ? thDateTime(o.result_at) : ''}</span></p>}
              {o.cancelled_reason && <p className="mut">ยกเลิก: {o.cancelled_reason}</p>}
              {ss.length > 0 && <><SessionTable rows={ss} names={names} /><div className="row" style={{ marginTop: 8 }}><PtPrintButton orderId={o.id} /></div></>}
            </div>
          </details>
        )
      })}
    </div>
  )
}

export function SessionTable({ rows, names }: { rows: PtSession[]; names: Record<string, string> }) {
  return (
    <div className="scroll"><table className="pt-table">
      <thead><tr><th>ครั้งที่</th><th>วันที่</th><th>ปวด ก่อน→หลัง</th><th>นาที</th><th>บันทึก / การรักษา</th><th>ผู้บันทึก</th></tr></thead>
      <tbody>{rows.map(s => (
        <tr key={s.id}>
          <td>{s.session_no}</td>
          <td>{thDateTime(s.at)}</td>
          <td><PainPair a={s.pain_before} b={s.pain_after} /></td>
          <td>{s.minutes ?? '-'}</td>
          <td>
            {([['S', s.subjective], ['O', s.objective], ['A', s.assessment]] as const).map(([k, t]) => t && <div key={k} className="pt-soap"><b>{k}</b> {t}</div>)}
            <div className="pt-soap">{(s.subjective || s.objective || s.assessment || s.plan) && <b>Rx </b>}{s.treatment}</div>
            {s.plan && <div className="pt-soap"><b>P</b> {s.plan}</div>}
            {s.note && <div className="mut">{s.note}</div>}
          </td>
          <td>{names[s.by] ?? '-'}</td>
        </tr>
      ))}</tbody>
    </table></div>
  )
}

function PainPair({ a, b }: { a: number | null; b: number | null }) {
  if (a == null && b == null) return <>-</>
  const better = a != null && b != null && b < a
  return <span className={better ? 'pain-down' : ''}>{a ?? '-'} → {b ?? '-'}</span>
}
