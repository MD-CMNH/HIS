import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Send } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkDay, errMsg, RIGHTS_TH, rxLabel, thDateTime, thTime } from '../lib/util'
import { ageTh, docForCert } from '../lib/patientId'
import { longDate, PrintPaper } from './PrintPaper'
import { Msg } from './common'
import type { Patient, Rx } from '../lib/types'

// Referral letters: prefilled from the visit, checked by the doctor, numbered
// by the server (RFyy-nnnnn). Allergies are copied from the record on issue.

export interface Referral {
  id: string; patient_id: string; ref_no: string
  urgency: 'routine' | 'urgent' | 'emergency'; purpose: 'treat' | 'consult' | 'investigate' | 'admit' | 'rights'
  to_kind: 'hospital' | 'clinic'; to_name: string; to_dept: string | null; to_contact: string | null
  transport: 'self' | 'relative' | 'ambulance'; reason: string; history: string | null; findings: string | null
  diagnosis: string; treatment: string | null; meds: string | null; allergies: string
  doctor_id: string; doctor_name: string; doctor_license: string; issued_at: string
  printed_count: number; voided_at: string | null; void_reason: string | null
}
const URGENCY_TH = { routine: 'ไม่เร่งด่วน', urgent: 'เร่งด่วน', emergency: 'ฉุกเฉิน' } as const
const PURPOSE_TH = { treat: 'รักษาต่อ', consult: 'ปรึกษาแพทย์เฉพาะทาง', investigate: 'ตรวจเพิ่มเติม', admit: 'รับไว้เป็นผู้ป่วยใน', rights: 'ใช้สิทธิการรักษา' } as const
const TRANSPORT_TH = { self: 'เดินทางเอง', relative: 'ญาตินำส่ง', ambulance: 'รถพยาบาล' } as const
const REASONS = ['ต้องตรวจ CT / MRI', 'ต้องผ่าตัดหรือทำหัตถการ', 'ต้องนอนโรงพยาบาล', 'เกินขีดความสามารถของคลินิก', 'ผู้ป่วยหรือญาติขอไปรักษาต่อ']

/** Referral letters of a patient (or one visit), with issue / reprint / cancel. */
export function ReferralSection({ patientId, visitId, defaultVisitId }: { patientId: string; visitId?: string; defaultVisitId?: string }) {
  const { can, staff } = useApp()
  const [rows, setRows] = useState<Referral[]>([])
  const [form, setForm] = useState(false)
  const [print, setPrint] = useState<Referral | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    let q = supabase.from('referrals').select('*').eq('patient_id', patientId).order('issued_at', { ascending: false })
    if (visitId) q = q.eq('visit_id', visitId)
    const { data, error } = await q
    if (error) setErr(errMsg(error)); else setRows(data as Referral[])
  }, [patientId, visitId])
  useEffect(() => { void load() }, [load])

  const cancel = async (r: Referral) => {
    const why = prompt(`ยกเลิกใบส่งตัว ${r.ref_no}? เหตุผล:`, '')
    if (why === null) return
    const { error } = await supabase.rpc('void_referral', { p_id: r.id, p_reason: why })
    if (error) setErr(errMsg(error)); else void load()
  }

  return (
    <div className="certs">
      {can('doctor') && !form && <button onClick={() => setForm(true)}><Send size={18} aria-hidden="true" /> ออกใบส่งตัว</button>}
      {form && <ReferralForm patientId={patientId} visitId={visitId ?? defaultVisitId}
        onCancel={() => setForm(false)} onIssued={r => { setForm(false); void load(); setPrint(r) }} />}
      <Msg err={err} />
      {rows.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>เลขที่</th><th>ส่งไปที่</th><th>วันที่ออก</th><th>แพทย์</th><th></th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id} className={r.voided_at ? 'void' : ''}>
              <td><b>{r.ref_no}</b></td>
              <td>{r.to_name}{r.to_dept ? ` · ${r.to_dept}` : ''}<div className="mut">{URGENCY_TH[r.urgency]} · {PURPOSE_TH[r.purpose]}</div></td>
              <td>{thDateTime(r.issued_at)}</td>
              <td>{r.doctor_name}</td>
              <td>{r.voided_at
                ? <span className="mut">ยกเลิก: {r.void_reason}</span>
                : <span className="row">
                    <button className="link" onClick={() => setPrint(r)}>พิมพ์{r.printed_count ? ' (สำเนา)' : ''}</button>
                    {(r.doctor_id === staff.user_id || staff.role === 'admin') && <button className="link" onClick={() => void cancel(r)}>ยกเลิก</button>}
                  </span>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {print && <ReferralPrint r={print} onClose={() => { setPrint(null); void load() }} />}
    </div>
  )
}

interface VisitData {
  chief_complaint: string | null; soap_s: string | null; soap_o: string | null; soap_p: string | null
  sys: number | null; dia: number | null; pulse: number | null; temp: number | null; rr: number | null; spo2: number | null; weight: number | null
  visit_diagnoses: { icd_code: string; icd10: { name: string } | null }[]
  prescriptions: Pick<Rx, 'drug_id' | 'dose' | 'freq' | 'meal' | 'days'>[]
}

function ReferralForm({ patientId, visitId, onIssued, onCancel }: {
  patientId: string; visitId?: string; onIssued: (r: Referral) => void; onCancel: () => void
}) {
  const { staff, drugs } = useApp()
  const [f, setF] = useState({
    urgency: 'routine' as Referral['urgency'], purpose: 'treat' as Referral['purpose'], to_kind: 'hospital' as Referral['to_kind'],
    to_name: '', to_dept: '', to_contact: '', transport: 'self' as Referral['transport'],
    reason: '', history: '', findings: '', diagnosis: '', treatment: '', meds: '', doctor_license: '',
  })
  const [places, setPlaces] = useState<Pick<Referral, 'to_kind' | 'to_name' | 'to_dept' | 'to_contact'>[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))

  // Prefill once from the record; whatever the doctor already typed stays
  useEffect(() => {
    let live = true
    void (async () => {
      const [lic, meds, past, vis] = await Promise.all([
        supabase.from('staff').select('license_no').eq('user_id', staff.user_id).maybeSingle(),
        supabase.from('patient_meds').select('drug_id').eq('patient_id', patientId),
        supabase.from('referrals').select('to_kind, to_name, to_dept, to_contact').is('voided_at', null).order('issued_at', { ascending: false }).limit(200),
        visitId ? supabase.from('visits').select('chief_complaint, soap_s, soap_o, soap_p, sys, dia, pulse, temp, rr, spo2, weight, visit_diagnoses(icd_code, icd10(name)), prescriptions(drug_id, dose, freq, meal, days)').eq('id', visitId).maybeSingle() : null,
      ])
      if (!live) return
      const e = lic.error ?? meds.error ?? past.error ?? vis?.error
      if (e) setErr(`ดึงข้อมูลมาเติมให้ไม่ครบ: ${errMsg(e)}`)
      const seen = new Set<string>()
      setPlaces(((past.data ?? []) as typeof places).filter(x => !seen.has(x.to_name) && seen.add(x.to_name)))
      const name = (id: number) => drugs.find(d => d.id === id)?.name ?? 'ยา #' + id
      const v = (vis?.data ?? null) as unknown as VisitData | null
      const vit = v ? [v.sys && `BP ${v.sys}/${v.dia ?? '-'}`, v.pulse && `P ${v.pulse}`, v.temp && `T ${v.temp}`, v.rr && `RR ${v.rr}`,
        v.spo2 && `SpO₂ ${v.spo2}%`, v.weight && `น้ำหนัก ${v.weight} กก.`].filter(Boolean).join('  ') : ''
      const rx = v?.prescriptions.map(r => `${name(r.drug_id)} ${rxLabel(r, drugs.find(d => d.id === r.drug_id)?.unit ?? '')} ${r.days} วัน`) ?? []
      const fill = {
        doctor_license: (lic.data as { license_no: string | null } | null)?.license_no ?? '',
        meds: (meds.data ?? []).map(m => name(m.drug_id as number)).join(', '),
        history: [v?.chief_complaint && v.soap_s?.includes(v.chief_complaint) ? '' : v?.chief_complaint, v?.soap_s].filter(Boolean).join('\n'),
        findings: [vit, vit ? v?.soap_o?.replace(/^V\/S: .*\n?/m, '') : v?.soap_o].filter(Boolean).join('\n'),
        diagnosis: v?.visit_diagnoses.map(d => `${d.icd10?.name ?? ''} (${d.icd_code})`).join(', ') ?? '',
        treatment: [v?.soap_p, rx.length && 'ยาที่สั่งครั้งนี้: ' + rx.join('; ')].filter(Boolean).join('\n'),
      }
      setF(x => ({ ...x, ...Object.fromEntries(Object.entries(fill).filter(([k]) => !x[k as keyof typeof x])) }))
    })()
    return () => { live = false }
  }, [patientId, visitId, staff.user_id, drugs])

  // a place used before fills in its department and contact
  const setPlace = (to_name: string) => {
    const k = places.find(x => x.to_name === to_name)
    setF(x => ({ ...x, to_name, ...(k ? { to_kind: k.to_kind, to_dept: x.to_dept || (k.to_dept ?? ''), to_contact: x.to_contact || (k.to_contact ?? '') } : {}) }))
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('issue_referral', { p: { ...f, patient_id: patientId, visit_id: visitId ?? null } })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onIssued(data as Referral)
  }
  const seg = <K extends 'urgency' | 'to_kind'>(k: K, label: string, o: Record<string, string>) => (
    <div className="seg" role="group" aria-label={label}>
      {Object.entries(o).map(([x, t]) => <button type="button" key={x} aria-pressed={f[k] === x} onClick={() => set(k, x)}>{t}</button>)}
    </div>
  )

  return (
    <form className="panel certform" onSubmit={submit}>
      <h3 style={{ marginTop: 0 }}>ออกใบส่งตัว</h3>
      <div className="row">
        {seg('to_kind', 'ส่งไปที่', { hospital: 'โรงพยาบาล', clinic: 'คลินิก' })}
        {seg('urgency', 'ความเร่งด่วน', URGENCY_TH)}
      </div>
      {f.urgency === 'emergency' && <div className="alert soft"><b>กรณีฉุกเฉิน</b>โทรประสานปลายทางก่อนส่ง และใส่ชื่อผู้รับเรื่องไว้ในช่องผู้ประสานงาน</div>}
      <div className="g">
        <label style={{ gridColumn: '1/-1' }}>ชื่อ{f.to_kind === 'clinic' ? 'คลินิก' : 'โรงพยาบาล'}ปลายทาง
          <input list="refplaces" value={f.to_name} onChange={e => setPlace(e.target.value)} required minLength={2} maxLength={200} />
          <datalist id="refplaces">{places.map(x => <option key={x.to_name} value={x.to_name} />)}</datalist>
        </label>
        <label>แผนก / แพทย์ผู้รับ<input value={f.to_dept} onChange={e => set('to_dept', e.target.value)} maxLength={200} placeholder="เช่น อายุรกรรมประสาท" /></label>
        <label>ผู้ประสานงาน / โทร<input value={f.to_contact} onChange={e => set('to_contact', e.target.value)} maxLength={200} /></label>
        <label>ส่งเพื่อ<select value={f.purpose} onChange={e => set('purpose', e.target.value)}>{Object.entries(PURPOSE_TH).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>การเดินทาง<select value={f.transport} onChange={e => set('transport', e.target.value)}>{Object.entries(TRANSPORT_TH).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      </div>
      <label>เหตุผลที่ส่งตัว<textarea value={f.reason} onChange={e => set('reason', e.target.value)} required maxLength={2000} /></label>
      <div className="chips">{REASONS.map(o => <button type="button" key={o} className="chip" onClick={() => set('reason', f.reason ? `${f.reason} ${o}` : o)}>+ {o}</button>)}</div>
      <p className="mut">ข้อมูลด้านล่างดึงจากการตรวจครั้งนี้ ตรวจและแก้ก่อนออกใบ ส่วนประวัติแพ้ยาระบบใส่จากเวชระเบียนให้เอง</p>
      <label>การวินิจฉัย<input value={f.diagnosis} onChange={e => set('diagnosis', e.target.value)} required maxLength={1000} /></label>
      <label>อาการสำคัญและประวัติ<textarea rows={3} value={f.history} onChange={e => set('history', e.target.value)} maxLength={4000} /></label>
      <label>ผลตรวจร่างกาย / ผลตรวจอื่น<textarea rows={3} value={f.findings} onChange={e => set('findings', e.target.value)} maxLength={4000} /></label>
      <label>การรักษาที่ให้แล้ว<textarea rows={3} value={f.treatment} onChange={e => set('treatment', e.target.value)} maxLength={4000} /></label>
      <label>ยาที่ใช้ประจำ<textarea value={f.meds} onChange={e => set('meds', e.target.value)} maxLength={2000} /></label>
      <label>เลขที่ใบอนุญาตประกอบวิชาชีพเวชกรรม<input value={f.doctor_license} onChange={e => set('doctor_license', e.target.value)} required placeholder="เช่น ว.12345" maxLength={40} /></label>
      <Msg err={err} />
      <div className="row">
        <button className="pri" disabled={busy}>{busy ? 'กำลังออก…' : 'ออกเลขที่และพิมพ์'}</button>
        <button type="button" onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
}

function ReferralPrint({ r, onClose }: { r: Referral; onClose: () => void }) {
  const [p, setP] = useState<Patient | null>(null)
  useEffect(() => { void supabase.from('patients').select('*').eq('id', r.patient_id).single().then(({ data }) => setP(data as Patient)) }, [r.patient_id])
  const part = (t: string, x: string | null) => x && <p className="ref-part"><b>{t}:</b> {x}</p>
  return (
    <PrintPaper title="ใบส่งตัว" no={r.ref_no} printed={r.printed_count} voided={!!r.voided_at} ready={!!p} onClose={onClose}
      count={() => supabase.rpc('referral_printed', { p_id: r.id })}>
      {p && <div className="refpaper">
        <h1>ใบส่งตัวผู้ป่วย</h1>
        <p className="cert-sub">{r.urgency === 'routine' ? URGENCY_TH.routine : <b className="ref-urg">{URGENCY_TH[r.urgency]}</b>} · ส่งเพื่อ{PURPOSE_TH[r.purpose]} · {TRANSPORT_TH[r.transport]}</p>
        <p><b>เรียน</b> แพทย์ผู้รับการส่งตัว <u>{r.to_name}</u>{r.to_dept && <> แผนก/แพทย์ <u>{r.to_dept}</u></>}{r.to_contact && <> ผู้ประสานงาน <u>{r.to_contact}</u></>}</p>
        <p>ขอส่งผู้ป่วย <u>{p.full_name}</u> เพศ{p.sex === 'M' ? 'ชาย' : 'หญิง'} อายุ <u>{ageTh(p)}</u> ปี HN {p.hn}
          {p.id_type !== 'none' && <> {docForCert(p)[0]} <u>{docForCert(p)[1]}</u></>}{p.phone && <> โทร <u>{p.phone}</u></>} สิทธิ {RIGHTS_TH[p.rights]}</p>
        <p className="ref-al"><b>ประวัติแพ้ยา:</b> {r.allergies}</p>
        {part('เหตุผลที่ส่งตัว', r.reason)}
        {part('การวินิจฉัย', r.diagnosis)}
        {part('อาการสำคัญและประวัติ', r.history)}
        {part('ผลการตรวจ', r.findings)}
        {part('การรักษาที่ให้แล้ว', r.treatment)}
        {part('ยาที่ใช้ประจำ', r.meds)}
        <div className="cert-signdoc">
          <p>ลงชื่อ ........................................ แพทย์ผู้ส่ง</p>
          <p>( {r.doctor_name} ) ใบอนุญาตเลขที่ {r.doctor_license}</p>
          <p>วันที่ {longDate(bkkDay(r.issued_at))} เวลา {thTime(r.issued_at)}</p>
        </div>
        <section className="ref-reply">
          <b>ส่วนตอบกลับจากสถานพยาบาลปลายทาง</b> (อ้างอิงเลขที่ {r.ref_no})
          <p>การวินิจฉัย <i /></p>
          <p>การรักษาและคำแนะนำ <i /></p>
          <p><i /></p>
          <p>ลงชื่อแพทย์ <i /> วันที่ <i /></p>
        </section>
      </div>}
    </PrintPaper>
  )
}
