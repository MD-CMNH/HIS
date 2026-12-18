import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { age, bkkToday, cidOk, errMsg, RIGHTS_TH, thDay } from '../lib/util'
import { Msg, PatientBanner } from '../components/common'
import LineLinks from '../components/LineLinks'
import { BookForm, MoveForm } from '../components/Booking'
import type { Appointment, Patient, Visit } from '../lib/types'

export default function Patients() {
  const { can } = useApp()
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Patient[]>([])
  const [sel, setSel] = useState<Patient | null>(null)
  const [mode, setMode] = useState<'view' | 'new'>('view')
  const [err, setErr] = useState('')

  const search = async (e?: FormEvent) => {
    e?.preventDefault()
    const s = q.trim().replace(/[%,()]/g, '')
    if (!s) { setRows([]); return }
    const { data, error } = await supabase.from('patients').select('*')
      .or(`hn.eq.${s.padStart(6, '0')},cid.eq.${s},full_name.ilike.%${s}%,phone.eq.${s}`).limit(30)
    if (error) setErr(errMsg(error)); else { setErr(''); setRows(data as Patient[]) }
  }

  return (
    <div className="two">
      <div>
        <form onSubmit={search} className="row">
          <label style={{ flex: 1 }}>ค้นหา HN / เลขบัตร / ชื่อ / โทร
            <input value={q} onChange={e => setQ(e.target.value)} autoFocus />
          </label>
          <button className="pri" style={{ alignSelf: 'end' }}>ค้นหา</button>
        </form>
        <Msg err={err} />
        <div className="list" style={{ marginTop: 12 }}>
          {rows.map(p => (
            <button key={p.id} className="item" aria-current={sel?.id === p.id && mode === 'view'}
              onClick={() => { setSel(p); setMode('view') }}>
              <span className="q">{p.hn}</span>
              <span><b>{p.full_name}</b></span>
              <span className="mut">{age(p.dob)} ปี · {RIGHTS_TH[p.rights]}</span>
            </button>
          ))}
        </div>
        {can('reception', 'nurse', 'doctor') &&
          <button style={{ marginTop: 12, width: '100%' }} onClick={() => { setMode('new'); setSel(null) }}>+ ลงทะเบียนผู้ป่วยใหม่</button>}
      </div>
      <div>
        {mode === 'new' && <Register onDone={p => { setSel(p); setMode('view'); setRows([p]) }} />}
        {mode === 'view' && sel && <PatientDetail key={sel.id} p={sel} />}
        {mode === 'view' && !sel && <p className="mut">ค้นหาผู้ป่วยก่อนออกคิวหรือนัด เพื่อไม่ให้มีเวชระเบียนซ้ำ</p>}
      </div>
    </div>
  )
}

function PatientDetail({ p }: { p: Patient }) {
  const { can } = useApp()
  const [ticket, setTicket] = useState<Visit | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [moving, setMoving] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  const loadAppts = useCallback(async () => {
    const { data } = await supabase.from('appointments').select('*').eq('patient_id', p.id)
      .gte('appt_date', bkkToday()).eq('status', 'booked').order('appt_date').order('appt_time')
    setAppts((data ?? []) as Appointment[])
  }, [p.id])
  useEffect(() => { void loadAppts() }, [loadAppts])

  const issue = async () => {
    setErr(''); setOk('')
    const { data, error } = await supabase.rpc('open_visit', { p_patient: p.id, p_channel: 'A' })
    if (error) setErr(errMsg(error)); else { setTicket(data as Visit); void loadAppts() }
  }

  const cancelAppt = async (a: Appointment) => {
    const why = prompt('ยกเลิกนัดนี้? เหตุผล (ไม่บังคับ):', '')
    if (why === null) return
    const { error } = await supabase.from('appointments')
      .update({ status: 'cancelled', cancel_reason: why.trim() || 'ยกเลิกโดยเจ้าหน้าที่' }).eq('id', a.id)
    if (error) setErr(errMsg(error)); else { setOk('ยกเลิกนัดแล้ว'); void loadAppts() }
  }

  const front = can('reception', 'nurse', 'doctor')

  return (
    <>
      <PatientBanner patientId={p.id} context="registration" />
      {can('reception') && (
        <div className="row">
          <button className="pri" onClick={issue}>ออกคิว Walk-in</button>
        </div>
      )}
      {ticket && (
        <div className="ticket" style={{ marginTop: 12 }}>
          <span className="big">{ticket.queue_no}</span>
          <span>VN {ticket.vn}<br />ส่งไป{ticket.status === 'triage' ? 'จุดซักประวัติ' : 'ตามสถานะเดิม'}</span>
        </div>
      )}
      <Msg err={err} ok={ok} />
      <LineLinks patientId={p.id} />

      <h3 style={{ marginTop: 20 }}>นัดหมายที่รออยู่</h3>
      {appts.length === 0 && <p className="mut">ไม่มีนัด</p>}
      {appts.map(a => (
        <div key={a.id} style={{ marginBottom: 6 }}>
          <div className="row">
            <b>{thDay(a.appt_date)} {a.appt_time.slice(0, 5)} น.</b>
            <span className="mut">{a.reason ?? ''}{a.via === 'L' ? ' · จองทาง LINE' : ''}{a.confirmed_at ? ' · ยืนยันแล้ว' : ''}</span>
            {front && <>
              <button className="link" onClick={() => setMoving(moving === a.id ? null : a.id)}>เลื่อน</button>
              <button className="link" onClick={() => cancelAppt(a)}>ยกเลิก</button>
            </>}
          </div>
          {moving === a.id && <MoveForm id={a.id} initial={a.appt_date} onDone={m => { setMoving(null); setOk(m); void loadAppts() }} />}
        </div>
      ))}
      {front && <>
        <h3 style={{ marginTop: 16 }}>นัดใหม่</h3>
        <BookForm patient={p} initial={bkkToday(1)} onBooked={() => void loadAppts()} />
      </>}
    </>
  )
}

interface AllergyIn { agent: string; reaction: string }

function Register({ onDone }: { onDone: (p: Patient) => void }) {
  const { drugs, groups } = useApp()
  const [f, setF] = useState({ cid: '', full_name: '', dob: '', sex: 'F', phone: '', rights: 'cash', line_name: '', line_proxy: false })
  const [status, setStatus] = useState<'' | 'none' | 'yes'>('')
  const [al, setAl] = useState<AllergyIn[]>([{ agent: '', reaction: '' }])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  const cidBad = f.cid.length === 13 && !cidOk(f.cid)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!cidOk(f.cid)) { setErr('เลขบัตรประชาชนไม่ถูกต้อง'); return }
    if (!status) { setErr('ต้องถามและบันทึกประวัติแพ้ยาทุกครั้ง'); return }
    const list = al.filter(a => a.agent && a.reaction.trim())
    if (status === 'yes' && !list.length) { setErr('ระบุยาที่แพ้และอาการอย่างน้อย 1 รายการ'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('register_patient', {
      p_cid: f.cid, p_full_name: f.full_name, p_dob: f.dob, p_sex: f.sex, p_phone: f.phone || null,
      p_rights: f.rights, p_allergy_status: status, p_allergies: status === 'yes' ? list : [],
      p_line_name: f.line_name || null, p_line_proxy: f.line_proxy,
    })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone(data as Patient)
  }

  return (
    <form onSubmit={submit} className="panel">
      <h2>ลงทะเบียนผู้ป่วยใหม่</h2>
      <div className="g">
        <label>เลขบัตรประชาชน 13 หลัก
          <input inputMode="numeric" maxLength={13} value={f.cid} onChange={e => set('cid', e.target.value.replace(/\D/g, ''))} required aria-invalid={cidBad} />
          {cidBad && <span className="err">เลขไม่ถูกต้อง</span>}
        </label>
        <label>ชื่อ-สกุล<input value={f.full_name} onChange={e => set('full_name', e.target.value)} required /></label>
        <label>วันเกิด<input type="date" value={f.dob} max={bkkToday()} onChange={e => set('dob', e.target.value)} required /></label>
        <label>เพศ<select value={f.sex} onChange={e => set('sex', e.target.value)}><option value="F">หญิง</option><option value="M">ชาย</option></select></label>
        <label>โทรศัพท์<input inputMode="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
        <label>สิทธิการรักษา
          <select value={f.rights} onChange={e => set('rights', e.target.value)}>
            {Object.entries(RIGHTS_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>

      <fieldset style={{ marginTop: 12 }}>
        <legend>ประวัติแพ้ยา (ต้องตอบ)</legend>
        <label className="radio"><input type="radio" name="al" checked={status === 'none'} onChange={() => setStatus('none')} />ซักแล้ว ไม่มีประวัติแพ้ยา</label>
        <label className="radio"><input type="radio" name="al" checked={status === 'yes'} onChange={() => setStatus('yes')} />มีประวัติแพ้ยา</label>
        {status === 'yes' && al.map((a, i) => (
          <div key={i} className="g">
            <label>ยา / กลุ่มยาที่แพ้
              <select value={a.agent} onChange={e => setAl(x => x.map((y, j) => j === i ? { ...y, agent: e.target.value } : y))}>
                <option value="">— เลือก —</option>
                <optgroup label="กลุ่มยา">{groups.map(g => <option key={g.code} value={'g:' + g.code}>{g.name}</option>)}</optgroup>
                <optgroup label="ยาเฉพาะตัว">{drugs.map(d => <option key={d.id} value={'d:' + d.code}>{d.name}</option>)}</optgroup>
              </select>
            </label>
            <label>อาการ<input value={a.reaction} onChange={e => setAl(x => x.map((y, j) => j === i ? { ...y, reaction: e.target.value } : y))} /></label>
          </div>
        ))}
        {status === 'yes' && <button type="button" className="link" onClick={() => setAl(x => [...x, { agent: '', reaction: '' }])}>+ เพิ่มรายการ</button>}
      </fieldset>

      <fieldset style={{ marginTop: 12 }}>
        <legend>LINE (ไม่บังคับ)</legend>
        <div className="g">
          <label>ชื่อผู้รับข้อความ<input value={f.line_name} onChange={e => set('line_name', e.target.value)} /></label>
          <label className="radio"><input type="checkbox" checked={f.line_proxy} onChange={e => set('line_proxy', e.target.checked)} />ญาติรับแทน</label>
        </div>
      </fieldset>

      <Msg err={err} />
      <button className="pri" disabled={busy} style={{ marginTop: 12 }}>{busy ? 'กำลังบันทึก…' : 'บันทึกและออก HN'}</button>
    </form>
  )
}
