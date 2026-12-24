import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { dayStart, bkkToday, errMsg, minsSince, thDate, thDateTime, thDay } from '../lib/util'
import { ageTh } from '../lib/patientId'
import { Msg, PatientBanner } from '../components/common'
import { Charges } from '../components/Charges'
import PatientRecord, { OrderFiles } from '../components/PatientRecord'
import { PtPrintButton, PtSoapFields } from '../components/PtNote'
import { TREATMENTS, toggleTreatment, treatmentOn, type PtSoap } from '../lib/ptnote'
import { ORDER_STATUS_TH, SessionTable, type Dept, type Order, type PtSession } from '../components/Orders'
import type { Appointment, Patient } from '../lib/types'
import { PtFiles } from './NoteScan'
import { BookForm, MoveForm } from '../components/Booking'
import { SlipButton } from '../components/ApptSlip'

// Physiotherapy / X-ray department: work list of doctors' orders, then
// record sessions (physio) or attach images and report (X-ray).

type Row = Order & { patients: Pick<Patient, 'hn' | 'full_name' | 'dob' | 'dob_year_only' | 'sex'> }
const SEL = '*, patients(hn, full_name, dob, dob_year_only, sex)'

export default function DeptPage({ dept }: { dept: Dept }) {
  const [open, setOpen] = useState<Row[]>([])
  const [today, setToday] = useState<Row[]>([])
  const [pick, setPick] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('service_orders').select(SEL).eq('dept', dept).in('status', ['ordered', 'in_progress']).order('ordered_at'),
      supabase.from('service_orders').select(SEL).eq('dept', dept).eq('status', 'done').gte('done_at', dayStart(bkkToday())).order('done_at', { ascending: false }),
    ])
    const e = a.error ?? b.error
    if (e) { setErr(errMsg(e)); return }
    setOpen(a.data as Row[]); setToday(b.data as Row[]); setErr('')
  }, [dept])
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 30000)
    return () => clearInterval(t)
  }, [load])

  const cur = [...open, ...today].find(o => o.id === pick) ?? null
  const done = (m: string) => { setOk(m); void load() }

  return (
    <div className="two">
      <div className="dept-list">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>รอทำ ({open.length})</h3>
          <button className="link" onClick={() => void load()} aria-label="โหลดใหม่"><RefreshCw size={16} /></button>
        </div>
        {open.length === 0 && <p className="mut">ไม่มีคำสั่งค้าง</p>}
        <div className="list">{open.map(o => <OrderItem key={o.id} o={o} on={o.id === pick} onClick={() => { setPick(o.id); setOk('') }} />)}</div>
        {today.length > 0 && <>
          <h3>เสร็จวันนี้ ({today.length})</h3>
          <div className="list">{today.map(o => <OrderItem key={o.id} o={o} on={o.id === pick} onClick={() => { setPick(o.id); setOk('') }} />)}</div>
        </>}
      </div>
      <div>
        <Msg err={err} ok={ok} />
        {!cur ? <p className="mut">เลือกผู้ป่วยจากรายการด้านซ้าย</p> : (
          <div key={cur.id}>
            <PatientBanner patientId={cur.patient_id} context={dept} />
            <OrderHead o={cur} />
            <details className="panel hist">
              <summary>ประวัติการรักษาย้อนหลัง และเอกสาร</summary>
              <PatientRecord patientId={cur.patient_id} />
            </details>
            {dept === 'physio' ? <Physio o={cur} onDone={done} /> : <Xray o={cur} onDone={done} />}
          </div>
        )}
      </div>
    </div>
  )
}

function OrderItem({ o, on, onClick }: { o: Row; on: boolean; onClick: () => void }) {
  const p = o.patients
  return (
    <button className="item" aria-current={on} onClick={onClick}>
      <span><b>{p.full_name}</b></span>
      <span className="mut">HN {p.hn} · {p.sex === 'F' ? 'หญิง' : 'ชาย'} {ageTh(p)} ปี</span>
      <span>{o.item}{o.dept === 'physio' && o.sessions > 1 ? ` · ${o.sessions} ครั้ง` : ''}</span>
      <span className="mut">{ORDER_STATUS_TH[o.status]} · สั่งเมื่อ {o.status === 'done' && o.done_at ? thDateTime(o.done_at) : waitText(o.ordered_at)}</span>
    </button>
  )
}

const waitText = (at: string) => {
  const m = minsSince(at)
  return m < 60 ? `${m} นาทีก่อน` : m < 1440 ? `${Math.floor(m / 60)} ชม.ก่อน` : thDate(at.slice(0, 10))
}

function OrderHead({ o }: { o: Order }) {
  const [by, setBy] = useState('')
  useEffect(() => {
    void supabase.from('staff').select('display_name').eq('user_id', o.ordered_by).maybeSingle()
      .then(({ data }) => setBy((data as { display_name: string } | null)?.display_name ?? ''))
  }, [o.ordered_by])
  return (
    <div className="panel ohead">
      <div><b>{o.item}</b>{o.dept === 'physio' ? ` · ${o.sessions} ครั้ง` : ''} <span className="chip">{ORDER_STATUS_TH[o.status]}</span></div>
      {o.indication && <div><b>ข้อบ่งชี้:</b> {o.indication}</div>}
      <div className="mut">สั่งโดย {by || '-'} · {thDateTime(o.ordered_at)}</div>
      {o.result && <div><b>{o.dept === 'xray' ? 'ผลอ่าน' : 'สรุป'}:</b> {o.result}</div>}
    </div>
  )
}

/** today's visit of the patient that is not paid yet (fees can still go on it) */
function useOpenVisit(patientId: string) {
  const { queue } = useApp()
  return queue.find(q => q.patient_id === patientId && ['triage', 'doctor', 'payment'].includes(q.status)) ?? null
}

function Billing({ patientId, n = 0 }: { patientId: string; n?: number }) {
  const { queue } = useApp()
  const v = useOpenVisit(patientId)
  const paid = queue.some(q => q.patient_id === patientId && (q.status === 'pharmacy' || q.status === 'done'))
  return v
    ? <Charges key={n} visitId={v.id} title={`ค่าบริการ (คิว ${v.queue_no} วันนี้)`} />
    : <p className="alert">{paid
        ? 'คิววันนี้ชำระเงินแล้ว — ค่าบริการที่ทำหลังชำระ ต้องให้การเงินยกเลิกใบเสร็จแล้วออกใหม่'
        : 'ผู้ป่วยยังไม่มีคิววันนี้ — ให้เวชระเบียนออกคิวก่อน ค่าบริการจึงจะไปถึงการเงิน'}</p>
}

function useActions(o: Order, onDone: (m: string) => void) {
  const [err, setErr] = useState('')
  const cancel = async () => {
    const why = prompt('ยกเลิกคำสั่งนี้ เหตุผล:', '')
    if (why === null) return
    const { error } = await supabase.rpc('cancel_order', { p_order: o.id, p_reason: why })
    if (error) setErr(errMsg(error)); else onDone('ยกเลิกคำสั่งแล้ว')
  }
  const close = async (q: string) => {
    const note = prompt(q, '')
    if (note === null) return
    const { error } = await supabase.rpc('close_order', { p_order: o.id, p_note: note })
    if (error) setErr(errMsg(error)); else onDone('ปิดคำสั่งแล้ว')
  }
  return { err, setErr, cancel, close }
}

const NO_SOAP: PtSoap = { s: '', o: '', a: '', p: '' }

function Physio({ o, onDone }: { o: Order; onDone: (m: string) => void }) {
  const [rows, setRows] = useState<PtSession[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [f, setF] = useState({ before: '', after: '', minutes: '30', treatment: '', note: '' })
  const [soap, setSoap] = useState<PtSoap>(NO_SOAP)
  const visit = useOpenVisit(o.patient_id)
  const [busy, setBusy] = useState(false)
  const [bill, setBill] = useState(0)
  const { err, setErr, cancel, close } = useActions(o, onDone)
  const active = o.status === 'ordered' || o.status === 'in_progress'

  const load = useCallback(async () => {
    const [s, st] = await Promise.all([
      supabase.from('pt_sessions').select('*').eq('order_id', o.id).order('session_no'),
      supabase.from('staff').select('user_id, display_name'),
    ])
    if (s.error) { setErr(errMsg(s.error)); return }
    const ss = s.data as PtSession[]
    setRows(ss)
    setNames(Object.fromEntries(((st.data ?? []) as { user_id: string; display_name: string }[]).map(x => [x.user_id, x.display_name])))
    // next session usually repeats the last treatment
    if (ss.length) setF(x => x.treatment ? x : { ...x, treatment: ss[ss.length - 1].treatment, minutes: String(ss[ss.length - 1].minutes ?? 30) })
  }, [o.id, setErr])
  useEffect(() => { void load() }, [load])

  const pain = (s: string) => s === '' ? null : Math.min(10, Math.max(0, Number(s)))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!f.treatment.trim()) { setErr('กรอกการรักษาที่ทำ'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('record_pt_session', {
      p_order: o.id, p_pain_before: pain(f.before), p_pain_after: pain(f.after),
      p_minutes: f.minutes ? Number(f.minutes) : null, p_treatment: f.treatment.trim(), p_note: f.note.trim() || null, p_soap: soap,
    })
    setBusy(false)
    if (error) { setErr(errMsg(error)); return }
    const s = data as PtSession, n = s.session_no
    setF(x => ({ ...x, before: '', after: '', note: '' })); setSoap(NO_SOAP)
    void load(); setBill(b => b + 1)
    onDone((n >= o.sessions ? `บันทึกครั้งที่ ${n} แล้ว ครบคอร์ส` : `บันทึกครั้งที่ ${n}/${o.sessions} แล้ว`)
      + (s.charge_id ? ' · คิดค่ากายภาพในบิลวันนี้แล้ว' : ' · ไม่ได้คิดค่ากายภาพ (ไม่มีคิววันนี้ที่ยังไม่ชำระ)'))
  }

  return (
    <>
      <div className="row" style={{ margin: '10px 0 16px' }}>
        <PtPrintButton orderId={o.id} />
        <span className="mut">พิมพ์บันทึกทั้งคอร์ส หรือใบเปล่าไว้เขียนมือ</span>
      </div>
      {rows.length > 0 && <>
        <h3>บันทึกที่ผ่านมา ({rows.length}/{o.sessions})</h3>
        <PainTrend rows={rows} />
        <SessionTable rows={rows} names={names} />
      </>}
      {active && (
        <form className="panel" onSubmit={e => void submit(e)} style={{ marginTop: 12 }}>
          <h3 style={{ marginTop: 0 }}>บันทึกครั้งที่ {rows.length + 1}</h3>
          <div className="g">
            <label>ปวดก่อนทำ (0–10)<input type="number" min={0} max={10} inputMode="numeric" value={f.before} onChange={e => setF({ ...f, before: e.target.value })} /></label>
            <label>ปวดหลังทำ (0–10)<input type="number" min={0} max={10} inputMode="numeric" value={f.after} onChange={e => setF({ ...f, after: e.target.value })} /></label>
            <label>เวลา (นาที)<input type="number" min={1} max={300} value={f.minutes} onChange={e => setF({ ...f, minutes: e.target.value })} /></label>
          </div>
          <PtSoapFields soap={soap} onChange={setSoap} part="soa" visit={visit} />
          <label>การรักษาที่ทำ<textarea rows={2} maxLength={2000} value={f.treatment} onChange={e => setF({ ...f, treatment: e.target.value })}
            placeholder="เช่น Hot pack 15 นาที, TENS 15 นาที, stretching exercise" /></label>
          <div className="chips" role="group" aria-label="การรักษาที่ทำ">{TREATMENTS.map(t => <button type="button" key={t} className={'chip' + (treatmentOn(f.treatment, t) ? ' on' : '')}
            aria-pressed={treatmentOn(f.treatment, t)} onClick={() => setF({ ...f, treatment: toggleTreatment(f.treatment, t) })}>{t}</button>)}</div>
          <PtSoapFields soap={soap} onChange={setSoap} part="p" last={rows[rows.length - 1]?.plan} />
          <label>หมายเหตุ<textarea rows={2} maxLength={2000} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="pri" disabled={busy}>บันทึก</button>
            <button type="button" onClick={() => void close('จบคอร์สก่อนกำหนด สรุปผล (ไม่บังคับ):')}>จบคอร์ส</button>
            <button type="button" className="link" onClick={() => void cancel()}>ยกเลิกคำสั่ง</button>
          </div>
        </form>
      )}
      <Msg err={err} />
      <details className="panel hist">
        <summary>ใบที่เขียนมือ (ถ่ายรูปเก็บเข้าคอร์สนี้)</summary>
        <div style={{ marginTop: 10 }}><PtFiles orderId={o.id} patientId={o.patient_id} visitId={o.visit_id} /></div>
      </details>
      <NextSession o={o} />
      <Billing patientId={o.patient_id} n={bill} />
    </>
  )
}

const NEXT = [{ label: 'อีก 2 วัน', days: 2 }, { label: 'อีก 3 วัน', days: 3 }, { label: '1 สัปดาห์', days: 7 }, { label: '2 สัปดาห์', days: 14 }]

/** Coming appointments of the patient, and booking the next session */
function NextSession({ o }: { o: Order }) {
  const [p, setP] = useState<Pick<Patient, 'id' | 'full_name' | 'line_name'> | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [open, setOpen] = useState(false)
  const [moving, setMoving] = useState('')
  const [ok, setOk] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('patients').select('id, full_name, line_name').eq('id', o.patient_id).single(),
      supabase.from('appointments').select('*').eq('patient_id', o.patient_id).eq('status', 'booked').gte('appt_date', bkkToday()).order('appt_date').order('appt_time'),
    ])
    const e = a.error ?? b.error
    if (e) { setErr(errMsg(e)); return }
    setP(a.data as typeof p); setAppts(b.data as Appointment[]); setErr('')
  }, [o.patient_id])
  useEffect(() => { void load() }, [load])
  const cancel = async (a: Appointment) => {
    const why = prompt(`ยกเลิกนัด ${thDay(a.appt_date)} ${a.appt_time.slice(0, 5)} น.${a.reason ? ` (${a.reason})` : ''}\nเหตุผล (ไม่บังคับ):`, '')
    if (why === null) return
    setOk('')
    const { error } = await supabase.from('appointments').update({ status: 'cancelled', cancel_reason: why.trim() || 'ยกเลิกโดยเจ้าหน้าที่' }).eq('id', a.id)
    if (error) setErr(errMsg(error)); else { setOk('ยกเลิกนัดแล้ว'); setMoving(''); void load() }
  }
  return (
    <>
      <h3 style={{ marginTop: 16 }}>นัดครั้งหน้า</h3>
      <Msg err={err} ok={ok} />
      {appts.map(a => (
        <div key={a.id} style={{ marginBottom: 8 }}>
          <div className="row">
            <b>{thDay(a.appt_date)} {a.appt_time.slice(0, 5)} น.</b><span className="mut">{a.reason}</span><SlipButton id={a.id} />
            <button className="link" onClick={() => { setOpen(false); setMoving(moving === a.id ? '' : a.id) }}>เลื่อน</button>
            <button className="link" onClick={() => void cancel(a)}>ยกเลิก</button>
          </div>
          {moving === a.id && <MoveForm id={a.id} initial={a.appt_date} onDone={m => { setMoving(''); setOk(m); void load() }} />}
        </div>
      ))}
      {!open
        ? <p><button disabled={!p} onClick={() => { setOpen(true); setMoving(''); setOk('') }}>+ นัดครั้งหน้า</button></p>
        : p && <BookForm patient={p} initial={bkkToday(1)} shortcuts={NEXT} defaultReason={`กายภาพ: ${o.item}`.slice(0, 200)}
            onBooked={m => { setOk(m); setOpen(false); void load() }} />}
    </>
  )
}

function PainTrend({ rows }: { rows: PtSession[] }) {
  const pts = rows.filter(r => r.pain_before != null || r.pain_after != null)
  if (pts.length < 2) return null
  const W = 320, H = 90, pad = 14
  const x = (i: number) => pad + (i * (W - 2 * pad)) / Math.max(1, pts.length - 1)
  const y = (v: number) => pad + ((10 - v) * (H - 2 * pad)) / 10
  const line = (k: 'pain_before' | 'pain_after') =>
    pts.map((r, i) => (r[k] == null ? null : `${x(i)},${y(r[k]!)}`)).filter(Boolean).join(' ')
  return (
    <figure className="trend" aria-label="แนวโน้มระดับปวด">
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="ax" />
        <polyline points={line('pain_before')} className="pb" />
        <polyline points={line('pain_after')} className="pa" />
        {pts.map((r, i) => r.pain_after != null && <circle key={r.id} cx={x(i)} cy={y(r.pain_after)} r={3} className="pa" />)}
      </svg>
      <figcaption><span className="k pb" /> ปวดก่อนทำ <span className="k pa" /> ปวดหลังทำ (0–10)</figcaption>
    </figure>
  )
}

function Xray({ o, onDone }: { o: Order; onDone: (m: string) => void }) {
  const { can } = useApp()
  const [result, setResult] = useState(o.result ?? '')
  const [busy, setBusy] = useState(false)
  const { err, setErr, cancel, close } = useActions(o, onDone)
  const visit = useOpenVisit(o.patient_id)
  const active = o.status === 'ordered' || o.status === 'in_progress'

  const report = async () => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('report_xray', { p_order: o.id, p_result: result })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone('บันทึกผลแล้ว แพทย์เห็นในประวัติผู้ป่วย')
  }

  return (
    <>
      <h3>ภาพเอกซเรย์</h3>
      <OrderFiles patientId={o.patient_id} orderId={o.id} visitId={o.visit_id ?? visit?.id ?? null} kind="xray"
        canUpload={can('radiology', 'doctor')} />
      {active && (
        <div className="panel" style={{ marginTop: 12 }}>
          <label>ผลอ่าน / รายงาน<textarea rows={4} maxLength={4000} value={result} onChange={e => setResult(e.target.value)}
            placeholder="เช่น No active pulmonary infiltration. Heart size normal." /></label>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="pri" disabled={busy || !result.trim()} onClick={() => void report()}>บันทึกผล (เสร็จ)</button>
            <button onClick={() => void close('ถ่ายเสร็จแล้ว ให้แพทย์อ่านเอง หมายเหตุ (ไม่บังคับ):')}>ถ่ายเสร็จ ไม่ต้องรายงาน</button>
            <button className="link" onClick={() => void cancel()}>ยกเลิกคำสั่ง</button>
          </div>
        </div>
      )}
      <Msg err={err} />
      <Billing patientId={o.patient_id} />
    </>
  )
}
