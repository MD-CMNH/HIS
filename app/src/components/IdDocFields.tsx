import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { bkkToday, cidOk, errMsg, thDate, thDateTime } from '../lib/util'
import {
  cidUsable, COUNTRIES, COUNTRIES_TOP, countryTh, docArgs, docError, docText, emptyDoc, ID_TYPE_TH, isNonThai, NO_ID_TH, type IdDoc,
} from '../lib/patientId'
import type { IdHistory, IdType, NoIdReason, Patient } from '../lib/types'
import { cardDoc, cardName, useCardReader } from '../lib/cardReader'
import { Msg } from './common'

/** Document type first, then only the fields that type needs */
export function IdDocFields({ d, onChange }: { d: IdDoc; onChange: (d: IdDoc) => void }) {
  const [moved, setMoved] = useState(false)
  const set = (x: Partial<IdDoc>) => onChange({ ...d, ...x })
  const setCid = (raw: string) => {
    const cid = raw.replace(/\D/g, '').slice(0, 13)
    // a Thai card never starts with 0, 6 or 7: switch the type for the clerk
    const toPink = d.id_type === 'thai' && isNonThai(cid)
    if (toPink) setMoved(true)
    set({ cid, id_confirmed: false, ...(toPink ? { id_type: 'pink' as const } : {}) })
  }
  const card = d.id_type === 'thai' || d.id_type === 'pink'
  const full = d.cid.length === 13
  const bad = full && !(d.id_type === 'pink' ? cidUsable(d.cid) : cidOk(d.cid))
  const confirm = d.id_type === 'pink' && full && !cidOk(d.cid) && cidUsable(d.cid)
  return (
    <fieldset style={{ marginBottom: 12 }}>
      <legend>เอกสารยืนยันตัวตน</legend>
      <div className="row" role="radiogroup" aria-label="ชนิดเอกสาร">
        {(Object.keys(ID_TYPE_TH) as IdType[]).map(t => (
          <label key={t} className="radio"><input type="radio" name="idtype" checked={d.id_type === t}
            onChange={() => { setMoved(false); set({ id_type: t, id_confirmed: false }) }} />{ID_TYPE_TH[t]}</label>
        ))}
      </div>
      <div className="g">
        {card && (
          <label>เลขบัตร 13 หลัก
            <input inputMode="numeric" value={d.cid} onChange={e => setCid(e.target.value)} required aria-invalid={bad} />
            {bad ? <span className="err">เลขไม่ถูกต้อง ตรวจกับบัตรอีกครั้ง</span> : <span className="mut">{d.cid.length}/13 หลัก</span>}
          </label>
        )}
        {d.id_type === 'passport' && <>
          <label>เลขพาสปอร์ต
            <input value={d.passport_no} maxLength={24} autoCapitalize="characters" onChange={e => set({ passport_no: e.target.value.toUpperCase() })} required />
          </label>
          <label>ประเทศที่ออกพาสปอร์ต
            <select value={d.passport_country} onChange={e => set({ passport_country: e.target.value })} required>
              <option value="">— เลือก —</option>
              <optgroup label="พบบ่อย">{COUNTRIES_TOP.map(c => <option key={c} value={c}>{countryTh(c)}</option>)}</optgroup>
              <optgroup label="ทั้งหมด">{COUNTRIES.map(x => <option key={x.c} value={x.c}>{x.th}</option>)}</optgroup>
            </select>
          </label>
        </>}
        {d.id_type === 'none' && (
          <label>เหตุผลที่ไม่มีเอกสาร
            <select value={d.no_id_reason} onChange={e => set({ no_id_reason: e.target.value as NoIdReason | '' })} required>
              <option value="">— เลือก —</option>
              {Object.entries(NO_ID_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        )}
      </div>
      {moved && d.id_type === 'pink' && <p className="mut">เลขขึ้นต้นด้วย {d.cid[0] ?? '0'} ไม่ใช่บัตรคนไทย ระบบเปลี่ยนชนิดเป็นบัตรหัว 0 / บัตรชมพูให้แล้ว</p>}
      {confirm && (
        <div className="alert soft">
          เลขนี้ไม่ตรงสูตรตรวจสอบ อาจพิมพ์ผิด
          <label className="radio"><input type="checkbox" checked={d.id_confirmed} onChange={e => set({ id_confirmed: e.target.checked })} />เทียบกับบัตรจริงแล้ว เลขถูกต้อง</label>
        </div>
      )}
      {d.id_type === 'none' && (
        <p className="mut">ระบบใช้ HN แทนเลขบัตร ห้ามใส่เลขสมมติหรือเลขของคนอื่น นำเอกสารมาภายหลังเพิ่มใน HN เดิมได้
          {d.no_id_reason === 'child' && ' · เด็กไทยใช้เลข 13 หลักในสูติบัตรหรือทะเบียนบ้านได้'}</p>
      )}
    </fieldset>
  )
}

/** Birthday, or only the birth year (B.E.) when the day is unknown */
export function DobField({ dob, yearOnly, onChange }: { dob: string; yearOnly: boolean; onChange: (dob: string, yearOnly: boolean) => void }) {
  const [y, setY] = useState(yearOnly && dob ? String(Number(dob.slice(0, 4)) + 543) : '')
  const now = Number(bkkToday().slice(0, 4))
  const year = (v: string) => {
    const t = v.replace(/\D/g, '').slice(0, 4)
    setY(t)
    const ce = Number(t) - 543
    onChange(t.length === 4 && ce > now - 130 && ce <= now ? `${ce}-01-01` : '', true)
  }
  return (
    <div>
      {yearOnly
        ? <label>ปีเกิด (พ.ศ.) โดยประมาณ<input inputMode="numeric" value={y} onChange={e => year(e.target.value)} placeholder="เช่น 2510" required aria-invalid={y.length === 4 && !dob} /></label>
        : <label>วันเกิด<input type="date" value={dob} max={bkkToday()} onChange={e => onChange(e.target.value, false)} required /></label>}
      <label className="radio"><input type="checkbox" checked={yearOnly} onChange={e => { setY(''); onChange('', e.target.checked) }} />รู้แค่ปีเกิด</label>
    </div>
  )
}

/** Add or replace the document of a registered patient; HN stays the same */
export function IdDocEditor({ p, onDone, onCancel }: { p: Patient; onDone: (p: Patient) => void; onCancel: () => void }) {
  const [d, setD] = useState<IdDoc>(() => p.id_type === 'none' ? emptyDoc() : {
    id_type: p.id_type, cid: p.cid ?? '', id_confirmed: p.id_confirmed, passport_no: p.passport_no ?? '',
    passport_country: p.passport_country ?? '', no_id_reason: '',
  })
  const [dob, setDob] = useState({ dob: p.dob, yearOnly: p.dob_year_only })
  const [old, setOld] = useState<IdHistory[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const { card } = useCardReader()
  useEffect(() => {
    void supabase.from('patient_id_history').select('*').eq('patient_id', p.id).order('changed_at', { ascending: false }).limit(20)
      .then(({ data }) => setOld((data ?? []) as IdHistory[]))
  }, [p.id])
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const bad = docError(d) || (dob.dob ? '' : 'กรอกวันเกิดหรือปีเกิด')
    if (bad) { setErr(bad); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('set_patient_id_doc', { p_patient: p.id, ...docArgs(d), p_dob: dob.dob, p_dob_year_only: dob.yearOnly })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone(data as Patient)
  }
  return (
    <form onSubmit={save} className="panel" style={{ marginTop: 12 }}>
      <h3>เอกสารของ HN {p.hn}</h3>
      {card && <button type="button" className="mint" style={{ marginBottom: 12 }}
        onClick={() => { setD(cardDoc(card)); if (card.dob) setDob({ dob: card.dob, yearOnly: card.dob_year_only }) }}>
        ใช้ข้อมูลจากบัตรที่เสียบอยู่: {cardName(card)}</button>}
      <IdDocFields d={d} onChange={setD} />
      <DobField key={dob.dob === card?.dob ? 'card' : 'own'} dob={dob.dob} yearOnly={dob.yearOnly} onChange={(x, y) => setDob({ dob: x, yearOnly: y })} />
      <Msg err={err} />
      <div className="row" style={{ marginTop: 12 }}>
        <button className="pri" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึกเอกสาร'}</button>
        <button type="button" onClick={onCancel}>ยกเลิก</button>
      </div>
      {old.length > 0 && <>
        <h4>ข้อมูลเดิมก่อนแก้ไข</h4>
        <ul>{old.map(h => <li key={h.id}>{h.full_name && `${h.full_name} · `}{docText(h)} · {h.dob_year_only ? `เกิดปี ${Number(h.dob.slice(0, 4)) + 543}` : `เกิด ${thDate(h.dob)}`}
          <span className="mut"> · แก้โดย {h.changed_by} {thDateTime(h.changed_at)}</span></li>)}</ul>
      </>}
    </form>
  )
}
