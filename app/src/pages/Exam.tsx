import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, FREQ_PER_DAY, FREQ_TH, MEAL_TH, rxLabel } from '../lib/util'
import { CallButton, Msg, PatientBanner, usePicked, VisitList } from '../components/common'
import PatientRecord from '../components/PatientRecord'
import { BookForm } from '../components/Booking'
import { SlipButton } from '../components/ApptSlip'
import { Charges } from '../components/Charges'
import { CertSection } from '../components/Certs'
import { ReferralSection } from '../components/Referrals'
import { OrderSection } from '../components/Orders'
import { dxLine, SoapNote, type Soap } from '../components/SoapNote'
import { dxItem } from '../lib/soap'
import { NoteSection } from '../components/ProgressNote'
import type { Alert, QueueRow, Rx } from '../lib/types'

export default function Exam() {
  const { v, pick } = usePicked('doctor')
  const [done, setDone] = useState('')
  return (
    <div className="two">
      <div><h2>รอพบแพทย์</h2><VisitList status="doctor" selected={v?.id ?? null} onSelect={r => { pick(r); setDone('') }} /></div>
      <div>{v ? <ExamForm key={v.id} v={v} onDone={setDone} /> : done ? <Msg ok={done} /> : <p className="mut">เลือกผู้ป่วยจากรายการ</p>}</div>
    </div>
  )
}

function ExamForm({ v, onDone }: { v: QueueRow; onDone: (m: string) => void }) {
  const { icd, drugs } = useApp()
  const [soap, setSoap] = useState<Soap>({ s: v.soap_s ?? '', o: v.soap_o ?? '', a: v.soap_a ?? '', p: v.soap_p ?? '' })
  const [dx, setDx] = useState<string[]>([])
  const [dxIn, setDxIn] = useState('')
  const [rx, setRx] = useState<Rx[]>([])
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('visit_diagnoses').select('icd_code').eq('visit_id', v.id),
      supabase.from('prescriptions').select('*').eq('visit_id', v.id).order('id'),
    ])
    setDx((a.data ?? []).map(x => x.icd_code as string))
    setRx((b.data ?? []) as Rx[])
  }, [v.id])
  useEffect(() => { void load() }, [load])

  // Taps and typing are saved shortly after; saves go one at a time so an old one never lands last
  const latest = useRef(soap)
  const dirty = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const chain = useRef<Promise<boolean>>(Promise.resolve(true))
  const saveSoap = useCallback(() => {
    clearTimeout(timer.current)
    chain.current = chain.current.then(async () => {
      if (!dirty.current) return true
      dirty.current = false
      const x = latest.current
      const { error } = await supabase.from('visits')
        .update({ soap_s: x.s || null, soap_o: x.o || null, soap_a: x.a || null, soap_p: x.p || null }).eq('id', v.id)
      if (error) { dirty.current = true; setErr('บันทึก SOAP ไม่สำเร็จ: ' + errMsg(error)); return false }
      return true
    })
    return chain.current
  }, [v.id])
  const change = (k: keyof Soap, f: (t: string) => string) => {
    const t = f(latest.current[k])
    if (t === latest.current[k]) return
    latest.current = { ...latest.current, [k]: t }
    dirty.current = true
    setSoap(latest.current)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void saveSoap(), 800)
  }
  useEffect(() => {
    let live = true
    // the queue row can be a few seconds old: start from what is stored now
    void supabase.from('visits').select('soap_s, soap_o, soap_a, soap_p').eq('id', v.id).maybeSingle().then(({ data }) => {
      if (!live || !data || dirty.current) return
      const n = { s: data.soap_s ?? '', o: data.soap_o ?? '', a: data.soap_a ?? '', p: data.soap_p ?? '' }
      latest.current = n
      setSoap(n)
    })
    // switching to another patient keeps what was just tapped
    return () => { live = false; if (dirty.current) void saveSoap() }
  }, [v.id, saveSoap])

  const setDxCode = async (code: string, on: boolean) => {
    const { error } = on
      ? await supabase.from('visit_diagnoses').insert({ visit_id: v.id, icd_code: code })
      : await supabase.from('visit_diagnoses').delete().eq('visit_id', v.id).eq('icd_code', code)
    if (error) { setErr(errMsg(error)); return false }
    setErr('')
    change('a', a => dxLine(a, dxItem(code, icd.find(i => i.code === code)?.name), on))
    void load()
    return true
  }
  const addDx = async () => {
    const code = dxIn.split(' ')[0].trim().toUpperCase()
    if (!icd.some(i => i.code === code)) { setErr('ไม่พบรหัส ICD-10 นี้ในรายการ'); return }
    if (await setDxCode(code, true)) setDxIn('')
  }
  const delRx = async (id: number) => {
    const { error } = await supabase.from('prescriptions').delete().eq('id', id)
    if (error) setErr(errMsg(error)); else void load()
  }

  const finish = async () => {
    setErr('')
    if (!(await saveSoap())) return
    // pay first, then medicine: the cashier sends the patient on to the pharmacy
    const { error } = await supabase.from('visits').update({ status: 'payment' }).eq('id', v.id)
    if (error) setErr(errMsg(error))
    else onDone(`${v.queue_no} ส่งชำระเงินแล้ว${rx.length ? ' (ชำระแล้วไปรับยาที่ห้องยา)' : ''}`)
  }

  return (
    <>
      <PatientBanner patientId={v.patient_id} context="exam" visit={v} />
      <CallButton v={v} />
      <div className="panel vit" style={{ marginTop: 12 }}>
        <b>CC:</b> {v.chief_complaint} · BP {v.sys}/{v.dia} · P {v.pulse} · T {v.temp} · RR {v.rr ?? '-'} · SpO₂ {v.spo2}% · BW {v.weight ?? '-'} กก.
      </div>
      <details className="panel hist">
        <summary>ประวัติการรักษาย้อนหลัง และเอกสาร</summary>
        <PatientRecord patientId={v.patient_id} currentVisitId={v.id} />
      </details>

      <NoteSection visitId={v.id} patientId={v.patient_id} />
      <SoapNote v={v} soap={soap} onChange={(k, t) => change(k, () => t)} onBlur={() => void saveSoap()} dx={dx} onDx={(c, on) => void setDxCode(c, on)} />

      <h3 style={{ marginTop: 16 }}>การวินิจฉัย (ICD-10)</h3>
      <div className="chips">
        {dx.map(c => (
          <span key={c} className="chip">{c} {icd.find(i => i.code === c)?.name}
            <button className="x" aria-label={'ลบ ' + c} onClick={() => void setDxCode(c, false)}>×</button></span>
        ))}
      </div>
      <div className="row">
        <input list="icd" value={dxIn} onChange={e => setDxIn(e.target.value)} placeholder="พิมพ์รหัสหรือชื่อโรค" style={{ flex: 1 }} />
        <datalist id="icd">{icd.map(i => <option key={i.code} value={`${i.code} ${i.name}`} />)}</datalist>
        <button onClick={addDx}>เพิ่ม</button>
      </div>

      <h3 style={{ marginTop: 16 }}>สั่งยา</h3>
      {rx.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>ยา</th><th>วิธีใช้</th><th className="num">จำนวน</th><th></th></tr></thead>
          <tbody>{rx.map(r => {
            const d = drugs.find(x => x.id === r.drug_id)
            return (
              <tr key={r.id}>
                <td>{d?.name}{r.override_reason && <div className="mut">เหตุผลยืนยัน: {r.override_reason}</div>}</td>
                <td>{rxLabel(r, d?.unit ?? '')} {r.days} วัน</td>
                <td className="num">{r.qty} {d?.unit}</td>
                <td><button className="link" onClick={() => delRx(r.id)}>ลบ</button></td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      <RxForm visitId={v.id} onAdded={load} />

      <Charges visitId={v.id} />
      <h3 style={{ marginTop: 16 }}>สั่งกายภาพ / เอกซเรย์</h3>
      <OrderSection patientId={v.patient_id} visitId={v.id} />
      <h3 style={{ marginTop: 16 }}>ใบรับรองแพทย์</h3>
      <CertSection patientId={v.patient_id} visitId={v.id} />
      <h3 style={{ marginTop: 16 }}>ใบส่งตัว</h3>
      <ReferralSection patientId={v.patient_id} visitId={v.id} />
      <FollowUp v={v} />

      <Msg err={err} />
      <div className="row" style={{ marginTop: 16 }}>
        <button className="pri" onClick={finish} disabled={!dx.length}>
          ตรวจเสร็จ · ส่งชำระเงิน{rx.length ? ' (แล้วไปรับยา)' : ''}
        </button>
        {!dx.length && <span className="mut">ต้องลงการวินิจฉัยอย่างน้อย 1 รหัส</span>}
      </div>
    </>
  )
}

function RxForm({ visitId, onAdded }: { visitId: string; onAdded: () => void }) {
  const { drugs } = useApp()
  const [drug, setDrug] = useState('')
  const [dose, setDose] = useState('1')
  const [freq, setFreq] = useState<Rx['freq']>('TID')
  const [days, setDays] = useState('5')
  const [meal, setMeal] = useState<Rx['meal']>('pc')
  const [qty, setQty] = useState('')
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const loggedBlocks = useRef(new Set<string>())

  const autoQty = Math.ceil(Number(dose) * FREQ_PER_DAY[freq] * Number(days)) || 0
  const q = qty === '' ? autoQty : Number(qty)
  const d = drugs.find(x => String(x.id) === drug)

  // Ask the database (same rules the insert trigger enforces) as the doctor types
  useEffect(() => {
    if (!d) { setAlerts([]); return }
    let live = true
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('check_rx', { p_visit: visitId, p_drug: d.id, p_qty: q })
      if (!live) return
      if (error) { setErr(errMsg(error)); return }
      const list = (data ?? []) as Alert[]
      setAlerts(list)
      for (const a of list.filter(x => x.level === 'hard')) {
        const key = d.id + a.message
        if (loggedBlocks.current.has(key)) continue
        loggedBlocks.current.add(key)
        await supabase.from('drug_alerts').insert({ visit_id: visitId, drug_id: d.id, level: 'hard', message: a.message, action: 'blocked' })
      }
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [d, q, visitId])

  const hard = alerts.filter(a => a.level === 'hard')
  const soft = alerts.filter(a => a.level === 'soft')

  const add = async () => {
    if (!d) return
    setErr('')
    const { error } = await supabase.from('prescriptions').insert({
      visit_id: visitId, drug_id: d.id, dose: Number(dose), freq, days: Number(days), meal, qty: q,
      override_reason: soft.length ? reason.trim() || null : null,
    })
    if (error) { setErr(errMsg(error)); return }
    const log = [
      ...soft.map(a => ({ level: 'soft', message: a.message, action: 'overridden', reason: reason.trim() })),
      ...alerts.filter(a => a.level === 'info').map(a => ({ level: 'info', message: a.message, action: 'shown', reason: null })),
    ].map(x => ({ ...x, visit_id: visitId, drug_id: d.id }))
    if (log.length) await supabase.from('drug_alerts').insert(log)
    setDrug(''); setQty(''); setReason(''); setAlerts([])
    onAdded()
  }

  return (
    <div className="panel">
      <div className="g">
        <label style={{ gridColumn: '1 / -1' }}>ยา
          <select value={drug} onChange={e => { setDrug(e.target.value); setReason('') }}>
            <option value="">— เลือกยา —</option>
            {drugs.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}
          </select>
        </label>
        <label>ครั้งละ<input type="number" min="0.25" step="0.25" value={dose} onChange={e => setDose(e.target.value)} /></label>
        <label>ความถี่
          <select value={freq} onChange={e => setFreq(e.target.value as Rx['freq'])}>
            {Object.entries(FREQ_TH).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label>มื้อ
          <select value={meal} onChange={e => setMeal(e.target.value as Rx['meal'])}>
            {Object.entries(MEAL_TH).map(([k, l]) => <option key={k} value={k}>{l || 'ไม่ระบุ'}</option>)}
          </select>
        </label>
        <label>จำนวนวัน<input type="number" min="1" max="365" value={days} onChange={e => setDays(e.target.value)} /></label>
        <label>จำนวนจ่าย<input type="number" min="1" value={qty} placeholder={String(autoQty)} onChange={e => setQty(e.target.value)} /></label>
      </div>
      {alerts.map((a, i) => (
        <div key={i} className={'alert ' + a.level}>
          <b>{a.level === 'hard' ? 'ห้ามสั่ง' : a.level === 'soft' ? 'คำเตือน ต้องระบุเหตุผลถ้าจะสั่ง' : 'ข้อมูลประกอบ'}</b>{a.message}
        </div>
      ))}
      {soft.length > 0 && hard.length === 0 && (
        <label>เหตุผลที่ยืนยันสั่ง<input value={reason} onChange={e => setReason(e.target.value)} /></label>
      )}
      <Msg err={err} />
      <button style={{ marginTop: 8 }} onClick={add}
        disabled={!d || q <= 0 || hard.length > 0 || (soft.length > 0 && !reason.trim())}>
        + เพิ่มยา
      </button>
    </div>
  )
}

const FOLLOW_UP = [
  { label: '1 สัปดาห์', days: 7 }, { label: '2 สัปดาห์', days: 14 },
  { label: '1 เดือน', days: 28 }, { label: '3 เดือน', days: 84 },
]

function FollowUp({ v }: { v: QueueRow }) {
  const [open, setOpen] = useState(false)
  const [booked, setBooked] = useState({ m: '', id: '' })
  return (
    <>
      <h3 style={{ marginTop: 16 }}>นัดติดตาม</h3>
      {booked.id && <><Msg ok={booked.m} /><p><SlipButton id={booked.id} /></p></>}
      {!open
        ? <button onClick={() => setOpen(true)}>นัดครั้งถัดไป</button>
        : <BookForm patient={{ id: v.patient_id, full_name: v.full_name, line_name: v.has_line ? 'LINE' : null }}
            shortcuts={FOLLOW_UP} defaultReason="ติดตามอาการ" onBooked={(m, id) => { setBooked({ m, id }); setOpen(false) }} />}
    </>
  )
}
