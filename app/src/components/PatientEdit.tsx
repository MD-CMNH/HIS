import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg, RIGHTS_TH } from '../lib/util'
import { Msg } from './common'
import type { Patient } from '../lib/types'

const RELATIONS = ['คู่สมรส', 'บุตร', 'บิดา', 'มารดา', 'พี่น้อง', 'ผู้ดูแล', 'เพื่อน']

/** Name, contact and rights of a registered patient. Document and birthday are in IdDocEditor. */
export default function PatientEdit({ p, onDone, onCancel }: { p: Patient; onDone: (p: Patient) => void; onCancel: () => void }) {
  const [f, setF] = useState({
    full_name: p.full_name, sex: p.sex, phone: p.phone ?? '', rights: p.rights as string, address: p.address ?? '',
    contact_name: p.contact_name ?? '', contact_relation: p.contact_relation ?? '', contact_phone: p.contact_phone ?? '',
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string) => setF(x => ({ ...x, [k]: v }))
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('update_patient', {
      p_patient: p.id, p_full_name: f.full_name, p_sex: f.sex, p_phone: f.phone, p_rights: f.rights, p_address: f.address,
      p_contact_name: f.contact_name, p_contact_relation: f.contact_relation, p_contact_phone: f.contact_phone,
    })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone(data as Patient)
  }
  return (
    <form onSubmit={save} className="panel" style={{ marginTop: 12 }}>
      <h3 style={{ marginTop: 0 }}>แก้ข้อมูลผู้ป่วย HN {p.hn}</h3>
      <div className="g">
        <label style={{ gridColumn: '1 / -1' }}>ชื่อ-สกุล<input value={f.full_name} onChange={e => set('full_name', e.target.value)} required /></label>
        <label>เพศ<select value={f.sex} onChange={e => set('sex', e.target.value)}><option value="F">หญิง</option><option value="M">ชาย</option></select></label>
        <label>โทรศัพท์<input inputMode="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
        <label>สิทธิการรักษา<select value={f.rights} onChange={e => set('rights', e.target.value)}>
          {Object.entries(RIGHTS_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label style={{ gridColumn: '1 / -1' }}>ที่อยู่<textarea rows={2} maxLength={300} value={f.address} onChange={e => set('address', e.target.value)} /></label>
      </div>
      <fieldset style={{ marginTop: 12 }}>
        <legend>ผู้ติดต่อฉุกเฉิน</legend>
        <div className="g">
          <label>ชื่อ<input maxLength={120} value={f.contact_name} onChange={e => set('contact_name', e.target.value)} /></label>
          <label>เกี่ยวข้องเป็น<input maxLength={60} list="relations" value={f.contact_relation} onChange={e => set('contact_relation', e.target.value)} />
            <datalist id="relations">{RELATIONS.map(r => <option key={r} value={r} />)}</datalist></label>
          <label>โทรศัพท์ผู้ติดต่อ<input inputMode="tel" maxLength={40} value={f.contact_phone} onChange={e => set('contact_phone', e.target.value)} /></label>
        </div>
      </fieldset>
      {f.full_name.trim() !== p.full_name && <p className="mut">ระบบเก็บชื่อเดิม "{p.full_name}" ไว้ในประวัติ ใช้เมื่อเปลี่ยนชื่อหรือสะกดผิดเท่านั้น ถ้าเป็นคนละคนให้ลงทะเบียนใหม่</p>}
      <p className="mut">วันเกิดและเลขบัตร แก้ที่ปุ่ม "{p.id_type === 'none' ? 'เพิ่มเอกสาร' : 'แก้ไขเอกสาร'}"</p>
      <Msg err={err} />
      <div className="row">
        <button className="pri" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        <button type="button" onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
}
