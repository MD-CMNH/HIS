import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FileBadge, Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkDay, bkkToday, errMsg, thDateTime } from '../lib/util'
import { ageTh, docForCert } from '../lib/patientId'
import { Msg } from './common'
import type { Clinic, Patient } from '../lib/types'

// Medical certificates: the doctor fills the form, the server numbers it
// (MCyy-nnnnn) and copies the doctor's name and licence; the paper is
// printed on A4 and signed by hand. Reprints say "สำเนา".

export interface Cert {
  id: string; patient_id: string; visit_id: string | null; cert_no: string
  kind: 'general' | 'work' | 'driving'; exam_date: string; address: string | null
  weight: number | null; height: number | null; sys: number | null; dia: number | null; pulse: number | null
  history: string | null; findings: string | null; diagnosis: string | null; opinion: string | null
  rest_from: string | null; rest_to: string | null; no_listed_disease: boolean | null
  doctor_id: string; doctor_name: string; doctor_license: string; issued_at: string
  printed_count: number; voided_at: string | null; void_reason: string | null
}

export const CERT_KIND_TH = { general: 'ทั่วไป / ลาป่วย', work: 'สมัครงาน / ตรวจสุขภาพ (5 โรค)', driving: 'ประกอบการขอใบอนุญาตขับรถ' } as const

const FIVE = 'โรคเรื้อน วัณโรคในระยะอันตราย โรคเท้าช้างในระยะปรากฏอาการเป็นที่รังเกียจแก่สังคม การติดยาเสพติดให้โทษ และโรคพิษสุราเรื้อรัง'
const OPINIONS = ['ควรพักรักษาตัว', 'สามารถทำงานได้ตามปกติ', 'สุขภาพร่างกายแข็งแรง ไม่เป็นอุปสรรคต่อการทำงาน', 'ได้มารับการตรวจรักษาจริง']

const longDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })
const days = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000) + 1

/** Certificates of a patient (or one visit), with issue / reprint / cancel. */
export function CertSection({ patientId, visitId, defaultVisitId }: { patientId: string; visitId?: string; defaultVisitId?: string }) {
  const { can, staff } = useApp()
  const [rows, setRows] = useState<Cert[]>([])
  const [form, setForm] = useState(false)
  const [print, setPrint] = useState<Cert | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    let q = supabase.from('med_certs').select('*').eq('patient_id', patientId).order('issued_at', { ascending: false })
    if (visitId) q = q.eq('visit_id', visitId)
    const { data, error } = await q
    if (error) setErr(errMsg(error)); else setRows(data as Cert[])
  }, [patientId, visitId])
  useEffect(() => { void load() }, [load])

  const voidCert = async (c: Cert) => {
    const why = prompt(`ยกเลิกใบรับรอง ${c.cert_no}? เหตุผล:`, '')
    if (why === null) return
    const { error } = await supabase.rpc('void_cert', { p_id: c.id, p_reason: why })
    if (error) setErr(errMsg(error)); else void load()
  }

  return (
    <div className="certs">
      {can('doctor') && !form && (
        <button onClick={() => setForm(true)}><FileBadge size={18} aria-hidden="true" /> ออกใบรับรองแพทย์</button>
      )}
      {form && <CertForm patientId={patientId} visitId={visitId ?? defaultVisitId}
        onCancel={() => setForm(false)} onIssued={c => { setForm(false); void load(); setPrint(c) }} />}
      <Msg err={err} />
      {rows.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>เลขที่</th><th>ประเภท</th><th>วันที่ออก</th><th>แพทย์</th><th></th></tr></thead>
          <tbody>{rows.map(c => (
            <tr key={c.id} className={c.voided_at ? 'void' : ''}>
              <td><b>{c.cert_no}</b></td>
              <td>{CERT_KIND_TH[c.kind]}{c.diagnosis ? <div className="mut">{c.diagnosis}</div> : null}</td>
              <td>{thDateTime(c.issued_at)}</td>
              <td>{c.doctor_name}</td>
              <td>{c.voided_at
                ? <span className="mut">ยกเลิก: {c.void_reason}</span>
                : <span className="row">
                    <button className="link" onClick={() => setPrint(c)}>พิมพ์{c.printed_count ? ' (สำเนา)' : ''}</button>
                    {(c.doctor_id === staff.user_id || can('admin')) && staff.role !== 'nurse' &&
                      <button className="link" onClick={() => void voidCert(c)}>ยกเลิก</button>}
                  </span>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {print && <CertPrint cert={print} onClose={() => { setPrint(null); void load() }} />}
    </div>
  )
}

function CertForm({ patientId, visitId, onIssued, onCancel }: {
  patientId: string; visitId?: string; onIssued: (c: Cert) => void; onCancel: () => void
}) {
  const { staff } = useApp()
  const [f, setF] = useState({
    kind: 'general' as Cert['kind'], exam_date: bkkToday(), address: '', weight: '', height: '', sys: '', dia: '', pulse: '',
    history: '', findings: '', diagnosis: '', opinion: '', rest_from: '', rest_to: '', no_listed_disease: true, doctor_license: '',
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string | boolean) => setF(x => ({ ...x, [k]: v }))

  // prefill: vitals and diagnoses of the visit, the doctor's saved licence
  useEffect(() => {
    void supabase.from('staff').select('license_no').eq('user_id', staff.user_id).maybeSingle()
      .then(({ data }) => { const l = (data as { license_no: string | null } | null)?.license_no; if (l) set('doctor_license', l) })
    if (!visitId) return
    void supabase.from('visits').select('weight, sys, dia, pulse, visit_diagnoses(icd_code, icd10(name))').eq('id', visitId).maybeSingle()
      .then(({ data }) => {
        const v = data as { weight: number | null; sys: number | null; dia: number | null; pulse: number | null
          visit_diagnoses: { icd_code: string; icd10: { name: string } | null }[] } | null
        if (!v) return
        setF(x => ({
          ...x, weight: v.weight?.toString() ?? '', sys: v.sys?.toString() ?? '', dia: v.dia?.toString() ?? '', pulse: v.pulse?.toString() ?? '',
          diagnosis: x.diagnosis || v.visit_diagnoses.map(d => `${d.icd10?.name ?? ''} (${d.icd_code})`).join(', '),
        }))
      })
  }, [visitId, staff.user_id])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (f.rest_to && !f.rest_from) { setErr('ระบุวันเริ่มพักด้วย'); return }
    setBusy(true); setErr('')
    const n = (s: string) => (s.trim() ? Number(s) : null)
    const { data, error } = await supabase.rpc('issue_cert', { p: {
      patient_id: patientId, visit_id: visitId ?? null, kind: f.kind, exam_date: f.exam_date, address: f.address,
      weight: n(f.weight), height: n(f.height), sys: n(f.sys), dia: n(f.dia), pulse: n(f.pulse),
      history: f.history, findings: f.findings, diagnosis: f.diagnosis, opinion: f.opinion,
      rest_from: f.rest_from || null, rest_to: f.rest_to || null,
      no_listed_disease: f.kind === 'general' ? null : f.no_listed_disease, doctor_license: f.doctor_license,
    } })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onIssued(data as Cert)
  }

  const fit = f.kind !== 'general'
  return (
    <form className="panel certform" onSubmit={submit}>
      <h3 style={{ marginTop: 0 }}>ออกใบรับรองแพทย์</h3>
      <div className="seg" role="radiogroup" aria-label="ประเภท">
        {(Object.keys(CERT_KIND_TH) as Cert['kind'][]).map(k => (
          <button type="button" key={k} aria-pressed={f.kind === k} onClick={() => set('kind', k)}>{CERT_KIND_TH[k]}</button>
        ))}
      </div>
      <div className="g">
        <label>วันที่ตรวจ<input type="date" value={f.exam_date} max={bkkToday()} onChange={e => set('exam_date', e.target.value)} required /></label>
        <label>เลขที่ใบอนุญาตประกอบวิชาชีพเวชกรรม<input value={f.doctor_license} onChange={e => set('doctor_license', e.target.value)} required placeholder="เช่น ว.12345" maxLength={40} /></label>
        {fit && <label style={{ gridColumn: '1/-1' }}>ที่อยู่ผู้รับการตรวจ<input value={f.address} onChange={e => set('address', e.target.value)} maxLength={300} /></label>}
        <label>น้ำหนัก (กก.)<input inputMode="decimal" value={f.weight} onChange={e => set('weight', e.target.value)} /></label>
        <label>ส่วนสูง (ซม.)<input inputMode="decimal" value={f.height} onChange={e => set('height', e.target.value)} /></label>
        <label>ความดันโลหิต<span className="row"><input inputMode="numeric" value={f.sys} onChange={e => set('sys', e.target.value)} style={{ width: 70 }} aria-label="ตัวบน" /> / <input inputMode="numeric" value={f.dia} onChange={e => set('dia', e.target.value)} style={{ width: 70 }} aria-label="ตัวล่าง" /></span></label>
        <label>ชีพจร (/นาที)<input inputMode="numeric" value={f.pulse} onChange={e => set('pulse', e.target.value)} /></label>
      </div>
      {fit && <label>โรคประจำตัว / ประวัติสำคัญ (ผู้รับการตรวจแจ้ง)<textarea value={f.history} onChange={e => set('history', e.target.value)} placeholder="เช่น ไม่มีโรคประจำตัว ไม่เคยผ่าตัด ไม่เป็นโรคลมชัก" /></label>}
      <label>ผลการตรวจร่างกาย<textarea value={f.findings} onChange={e => set('findings', e.target.value)} placeholder={fit ? 'เช่น ร่างกายปกติ ไม่พบความผิดปกติ' : ''} /></label>
      <label>การวินิจฉัย<input value={f.diagnosis} onChange={e => set('diagnosis', e.target.value)} maxLength={1000} /></label>
      <label>ความเห็นแพทย์<textarea value={f.opinion} onChange={e => set('opinion', e.target.value)} /></label>
      <div className="chips">{OPINIONS.map(o => <button type="button" key={o} className="chip" onClick={() => set('opinion', f.opinion ? `${f.opinion} ${o}` : o)}>+ {o}</button>)}</div>
      {!fit && (
        <div className="g">
          <label>ควรพักตั้งแต่วันที่<input type="date" value={f.rest_from} onChange={e => set('rest_from', e.target.value)} /></label>
          <label>ถึงวันที่<input type="date" value={f.rest_to} min={f.rest_from} onChange={e => set('rest_to', e.target.value)} /></label>
          {f.rest_from && f.rest_to && <p className="mut" style={{ alignSelf: 'end' }}>รวม {days(f.rest_from, f.rest_to)} วัน</p>}
        </div>
      )}
      {fit && <label className="radio"><input type="checkbox" checked={f.no_listed_disease} onChange={e => set('no_listed_disease', e.target.checked)} />
        ไม่ปรากฏอาการของ{FIVE}{f.kind === 'driving' ? ' และไม่มีอาการหรือโรคที่เป็นอุปสรรคต่อการขับขี่' : ''}</label>}
      <Msg err={err} />
      <div className="row">
        <button className="pri" disabled={busy}>{busy ? 'กำลังออก…' : 'ออกเลขที่และพิมพ์'}</button>
        <button type="button" onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
}

export function CertPrint({ cert: c, onClose }: { cert: Cert; onClose: () => void }) {
  const [p, setP] = useState<Patient | null>(null)
  const [clinic, setClinic] = useState<Clinic | null>(null)
  const [err, setErr] = useState('')
  const [no, setNo] = useState(c.printed_count + 1) // number the next print will carry
  const [go, setGo] = useState(false)
  useEffect(() => {
    void Promise.all([
      supabase.from('patients').select('*').eq('id', c.patient_id).single(),
      supabase.from('clinics').select('*').single(),
    ]).then(([a, b]) => { setP(a.data as Patient); setClinic(b.data as Clinic) })
  }, [c.patient_id])

  const doPrint = async () => {
    const { data, error } = await supabase.rpc('cert_printed', { p_id: c.id })
    if (error) { setErr(errMsg(error)); return }
    setNo(data as number); setGo(true) // render with the right number, then print
  }
  useEffect(() => {
    if (!go) return
    window.print()
    setGo(false); setNo(n => n + 1)
  }, [go])
  const copy = no > 1
  const fit = c.kind !== 'general'

  return (
    <div className="certmodal" role="dialog" aria-modal="true" aria-label={'ใบรับรองแพทย์ ' + c.cert_no}>
      <style>{`@media print{@page{size:A4;margin:14mm}
        body *{visibility:hidden!important}
        .certpaper,.certpaper *{visibility:visible!important}
        .certpaper{position:absolute;left:0;top:0;width:100%;box-shadow:none!important;margin:0!important}
        .kticket{display:none!important}}`}</style>
      <div className="certbar">
        <b>ใบรับรองแพทย์ {c.cert_no}</b>
        <span className="row">
          {!c.voided_at && <button className="pri" onClick={() => void doPrint()} disabled={!p}><Printer size={18} aria-hidden="true" /> พิมพ์{copy ? ' (สำเนา)' : ''}</button>}
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
      </div>
      <Msg err={err} />
      {p && (
        <article className="certpaper">
          {c.voided_at && <div className="cert-void">ยกเลิก</div>}
          <header className="cert-head">
            <div>
              <b className="cert-clinic">{clinic?.name}</b>
              {clinic?.legal_name && clinic.legal_name !== clinic.name && <div>{clinic.legal_name}</div>}
              {clinic?.address && <div>{clinic.address}</div>}
              <div>{[clinic?.phone && 'โทร ' + clinic.phone, clinic?.license_no && 'ใบอนุญาตสถานพยาบาลเลขที่ ' + clinic.license_no].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="cert-no">เลขที่ {c.cert_no}{copy && <div className="cert-copy">สำเนา</div>}</div>
          </header>
          <h1>ใบรับรองแพทย์</h1>
          {c.kind === 'driving' && <p className="cert-sub">ประกอบการขอใบอนุญาตขับรถ</p>}
          {c.kind === 'work' && <p className="cert-sub">ตรวจสุขภาพ</p>}

          {fit && <>
            <h2>ส่วนที่ 1 ของผู้ขอรับใบรับรองสุขภาพ</h2>
            <p>ข้าพเจ้า <u>{p.full_name}</u> {docForCert(p)[0]} <u>{docForCert(p)[1]}</u>{c.address ? <> ที่อยู่ <u>{c.address}</u></> : null}</p>
            <p>ขอรับรองว่าข้อมูลสุขภาพที่แจ้งต่อแพทย์เป็นความจริง: {c.history || 'ไม่มีโรคประจำตัว'}</p>
            <p className="cert-sign">ลงชื่อ ........................................ ผู้ขอรับใบรับรองสุขภาพ</p>
            <h2>ส่วนที่ 2 ของแพทย์</h2>
          </>}

          <p>ข้าพเจ้า <u>{c.doctor_name}</u> ใบอนุญาตประกอบวิชาชีพเวชกรรมเลขที่ <u>{c.doctor_license}</u></p>
          <p>ได้ทำการตรวจร่างกาย <u>{p.full_name}</u>{!fit && p.id_type !== 'none' && <> {docForCert(p)[0]} <u>{docForCert(p)[1]}</u></>} อายุ <u>{ageTh(p)}</u> ปี
            HN {p.hn} เมื่อวันที่ <u>{longDate(c.exam_date)}</u></p>
          {(c.weight || c.height || c.sys || c.pulse) && (
            <p>{[c.weight && `น้ำหนัก ${c.weight} กก.`, c.height && `ส่วนสูง ${c.height} ซม.`,
              c.sys && `ความดันโลหิต ${c.sys}/${c.dia ?? '-'} มม.ปรอท`, c.pulse && `ชีพจร ${c.pulse} ครั้ง/นาที`].filter(Boolean).join('  ')}</p>
          )}
          {c.findings && <p><b>ผลการตรวจ:</b> {c.findings}</p>}
          {c.diagnosis && <p><b>การวินิจฉัย:</b> {c.diagnosis}</p>}
          {c.opinion && <p><b>ความเห็นแพทย์:</b> {c.opinion}</p>}
          {c.rest_from && c.rest_to && (
            <p>สมควรหยุดพักรักษาตัวตั้งแต่วันที่ <u>{longDate(c.rest_from)}</u> ถึงวันที่ <u>{longDate(c.rest_to)}</u> รวม <u>{days(c.rest_from, c.rest_to)}</u> วัน</p>
          )}
          {fit && c.no_listed_disease && (
            <p>ขอรับรองว่าบุคคลดังกล่าวไม่ปรากฏอาการของ{FIVE}{c.kind === 'driving' ? ' และไม่มีอาการหรือโรคที่เป็นอุปสรรคต่อการขับขี่' : ''}</p>
          )}
          <div className="cert-signdoc">
            <p>ลงชื่อ ........................................ แพทย์ผู้ตรวจ</p>
            <p>( {c.doctor_name} )</p>
            <p>ออกให้ ณ วันที่ {longDate(bkkDay(c.issued_at))}</p>
          </div>
          {fit && <p className="cert-foot">ใบรับรองแพทย์ฉบับนี้ให้ใช้ได้ 1 เดือนนับแต่วันที่ตรวจร่างกาย</p>}
          {copy && <p className="cert-foot">สำเนา · พิมพ์ครั้งที่ {no}</p>}
        </article>
      )}
    </div>
  )
}
