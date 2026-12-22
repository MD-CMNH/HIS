import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg, ESI_TH } from '../lib/util'
import { CallButton, Msg, PatientBanner, usePicked, VisitList } from '../components/common'
import { NotePrintButton } from '../components/ProgressNote'
import { ComplaintPicker } from '../components/ComplaintPicker'
import { complaintFlags, noPicks, type Picks } from '../lib/complaint'
import type { QueueRow } from '../lib/types'

export default function Triage() {
  const { v, pick } = usePicked('triage')
  const [done, setDone] = useState<{ m: string; id: string } | null>(null)
  return (
    <div className="two">
      <div><h2>รอซักประวัติ</h2><VisitList status="triage" selected={v?.id ?? null} onSelect={r => { pick(r); setDone(null) }} /></div>
      <div>{v ? <TriageForm key={v.id} v={v} onDone={setDone} /> : done ? <><Msg ok={done.m} /><NotePrintButton visitId={done.id} /></> : <p className="mut">เลือกผู้ป่วยจากรายการ</p>}</div>
    </div>
  )
}

const FIELDS = [
  ['weight', 'น้ำหนัก (กก.)', '0.1'], ['sys', 'BP บน', '1'], ['dia', 'BP ล่าง', '1'], ['pulse', 'ชีพจร', '1'],
  ['temp', 'อุณหภูมิ °C', '0.1'], ['rr', 'หายใจ /นาที', '1'], ['spo2', 'SpO₂ %', '1'],
] as const

function TriageForm({ v, onDone }: { v: QueueRow; onDone: (d: { m: string; id: string }) => void }) {
  const [f, setF] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {}
    for (const [k] of FIELDS) o[k] = v[k] == null ? '' : String(v[k])
    o.esi = v.esi ? String(v.esi) : ''
    o.cc = v.chief_complaint ?? ''
    return o
  })
  const [picks, setPicks] = useState<Picks>(noPicks)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const set = (k: string, x: string) => setF(o => ({ ...o, [k]: x }))
  const num = (k: string) => (f[k] === '' ? null : Number(f[k]))

  // Red flags suggest ESI 2; the nurse still decides
  const flags: string[] = []
  const sp = num('spo2'), sy = num('sys'), pu = num('pulse'), te = num('temp'), rr = num('rr')
  if (sp != null && sp < 92) flags.push('SpO₂ ต่ำกว่า 92%')
  if (sy != null && (sy < 90 || sy >= 180)) flags.push('ความดันผิดปกติมาก')
  if (pu != null && (pu > 130 || pu < 45)) flags.push('ชีพจรผิดปกติ')
  if (te != null && te >= 39.5) flags.push('ไข้สูง')
  if (rr != null && (rr > 28 || rr < 10)) flags.push('อัตราหายใจผิดปกติ')
  const cc = complaintFlags(picks)
  flags.push(...cc.red)

  const save = async (send: boolean, e?: FormEvent) => {
    e?.preventDefault()
    setErr(''); setOk('')
    const row = {
      weight: num('weight'), sys: num('sys'), dia: num('dia'), pulse: num('pulse'), temp: num('temp'),
      rr: num('rr'), spo2: num('spo2'), esi: num('esi'), chief_complaint: f.cc.trim() || null,
      ...(send ? { status: 'doctor' as const } : {}),
    }
    const { error } = await supabase.from('visits').update(row).eq('id', v.id)
    if (error) setErr(errMsg(error)); else if (send) onDone({ m: `ส่ง ${v.queue_no} พบแพทย์แล้ว`, id: v.id }); else setOk('บันทึกแล้ว')
  }

  return (
    <form onSubmit={e => save(true, e)}>
      <PatientBanner patientId={v.patient_id} context="triage" visit={v} />
      <CallButton v={v} />
      <div className="panel" style={{ marginTop: 12 }}>
        <ComplaintPicker v={v} text={f.cc} onText={t => set('cc', t)} picks={picks} onPicks={setPicks} />
        {cc.askOnset && <div className="alert info"><b>ถามเวลาที่เริ่มเป็น</b>ถ้าเพิ่งเป็นทันทีภายใน 24 ชั่วโมง อาจเป็นโรคหลอดเลือดสมอง</div>}
        <div className="g" style={{ marginTop: 8 }}>
          {FIELDS.map(([k, l, step]) => (
            <label key={k}>{l}<input type="number" step={step} inputMode="decimal" value={f[k]} onChange={e => set(k, e.target.value)} /></label>
          ))}
        </div>
        {flags.length > 0 && (
          <div className="alert soft"><b>สัญญาณอันตราย: {flags.join(', ')}</b>พิจารณา ESI 2 และแจ้งแพทย์ทันที</div>
        )}
        <label style={{ marginTop: 8 }}>ระดับความเร่งด่วน (ESI)
          <select value={f.esi} onChange={e => set('esi', e.target.value)} required>
            <option value="">— เลือก —</option>
            {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{ESI_TH[n]}</option>)}
          </select>
        </label>
      </div>
      <Msg err={err} ok={ok} />
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" onClick={() => save(false)}>บันทึก</button>
        <button className="pri">บันทึกและส่งพบแพทย์</button>
      </div>
    </form>
  )
}
