import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Camera, FileBadge, FileText, Paperclip, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkToday, errMsg, rxLabel, thDate, thDateTime } from '../lib/util'
import { Msg } from './common'
import type { Rx } from '../lib/types'
import { CertSection } from './Certs'
import { ReferralSection } from './Referrals'
import { OrderHistory } from './Orders'

// A patient's past visits (vitals, SOAP, diagnoses, drugs, doctor) and
// scanned documents (handwritten notes, certificates, outside results…).

const BUCKET = 'patient-docs'
export const DOC_KIND_TH = {
  handwritten: 'บันทึกแพทย์ (เขียนมือ)',
  cert: 'ใบรับรองแพทย์',
  lab: 'ผลแล็บ',
  xray: 'เอกซเรย์ / ภาพทางการแพทย์',
  physio: 'กายภาพบำบัด',
  referral: 'ใบส่งตัว / ผลจากที่อื่น',
  consent: 'ใบยินยอม',
  other: 'อื่นๆ',
} as const
type Kind = keyof typeof DOC_KIND_TH

interface Doc {
  id: string; visit_id: string | null; kind: Kind; title: string | null; doc_date: string
  path: string; mime: string; size_bytes: number; uploaded_by: string; uploaded_at: string; order_id: string | null
  removed_at: string | null; removed_reason: string | null
}
interface PastVisit {
  id: string; vn: string; visit_date: string; status: string; chief_complaint: string | null
  sys: number | null; dia: number | null; pulse: number | null; temp: number | null; rr: number | null
  spo2: number | null; weight: number | null
  soap_s: string | null; soap_o: string | null; soap_a: string | null; soap_p: string | null
  visit_diagnoses: { icd_code: string }[]
  prescriptions: Pick<Rx, 'drug_id' | 'dose' | 'freq' | 'meal' | 'days' | 'qty'>[]
  visit_status_log: { status: string; by: string | null; at: string }[]
}

const MAX_SIDE = 2400 // px; handwriting stays legible, files stay small

// Phone photos are large: scale them down and save as JPEG. PDFs and small
// images are kept as they are.
async function prepare(f: File): Promise<{ blob: Blob; mime: string; ext: string }> {
  if (f.type === 'application/pdf') return { blob: f, mime: f.type, ext: 'pdf' }
  if (!f.type.startsWith('image/')) throw new Error(`${f.name}: รองรับเฉพาะรูปภาพและ PDF`)
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(f) } catch { throw new Error(`${f.name}: เปิดไฟล์รูปนี้ไม่ได้ (ลองถ่ายใหม่เป็น JPEG)`) }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  if (scale === 1 && f.size < 1.5e6 && ['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    bmp.close()
    return { blob: f, mime: f.type, ext: f.type.split('/')[1].replace('jpeg', 'jpg') }
  }
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error(`${f.name}: แปลงรูปไม่สำเร็จ`)
  return { blob, mime: 'image/jpeg', ext: 'jpg' }
}

export default function PatientRecord({ patientId, currentVisitId }: { patientId: string; currentVisitId?: string }) {
  const { staff, can, drugs, icd } = useApp()
  const [tab, setTab] = useState<'history' | 'docs' | 'orders' | 'certs'>('history')
  const [visits, setVisits] = useState<PastVisit[]>([])
  const [docs, setDocs] = useState<Doc[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [view, setView] = useState<Doc | null>(null)
  const [err, setErr] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    const [v, d, s] = await Promise.all([
      supabase.from('visits')
        .select('id, vn, visit_date, status, chief_complaint, sys, dia, pulse, temp, rr, spo2, weight, soap_s, soap_o, soap_a, soap_p, visit_diagnoses(icd_code), prescriptions(drug_id, dose, freq, meal, days, qty), visit_status_log(status, by, at)')
        .eq('patient_id', patientId).neq('status', 'cancelled')
        .order('visit_date', { ascending: false }).order('created_at', { ascending: false }).limit(100),
      supabase.from('patient_documents').select('*').eq('patient_id', patientId)
        .order('doc_date', { ascending: false }).order('uploaded_at', { ascending: false }),
      supabase.from('staff').select('user_id, display_name'),
    ])
    const e = v.error ?? d.error
    if (e) { setErr(errMsg(e)); return }
    setVisits(v.data as PastVisit[]); setDocs(d.data as Doc[])
    setNames(Object.fromEntries(((s.data ?? []) as { user_id: string; display_name: string }[]).map(x => [x.user_id, x.display_name])))
    setErr(''); setLoaded(true)
    // short-lived links for thumbnails (files are private)
    const imgs = (d.data as Doc[]).filter(x => x.mime.startsWith('image/') && !x.removed_at).map(x => x.path)
    if (imgs.length) {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrls(imgs, 900)
      setUrls(Object.fromEntries((data ?? []).filter(x => x.signedUrl && x.path).map(x => [x.path as string, x.signedUrl as string])))
    }
  }, [patientId])
  useEffect(() => { void load() }, [load])

  const open = async (d: Doc) => {
    // PDF opens in a new tab: open it now (pop-up blockers), fill it after
    const win = d.mime === 'application/pdf' ? window.open('', '_blank') : null
    void supabase.rpc('log_document_view', { p_id: d.id })
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(d.path, 600)
    if (error || !data) { win?.close(); setErr(error ? errMsg(error) : 'เปิดไฟล์ไม่ได้'); return }
    if (win) win.location.href = data.signedUrl
    else { setUrls(u => ({ ...u, [d.path]: data.signedUrl })); setView(d) }
  }

  const remove = async (d: Doc) => {
    const why = prompt('ทำเครื่องหมายว่าลบเอกสารนี้ (ไฟล์ยังเก็บไว้ตรวจสอบได้) เหตุผล:', '')
    if (why === null) return
    const { error } = await supabase.rpc('remove_document', { p_id: d.id, p_reason: why })
    if (error) setErr(errMsg(error)); else { setView(null); void load() }
  }

  const past = visits.filter(v => v.id !== currentVisitId)
  const live = docs.filter(d => !d.removed_at)
  const openVisit = currentVisitId ?? visits.find(v => v.visit_date === bkkToday() && v.status !== 'done')?.id
  const upload = can('reception', 'nurse', 'doctor', 'physio', 'radiology')
  const docsOf = (visitId: string) => live.filter(d => d.visit_id === visitId)
  const doctorOf = (v: PastVisit) => {
    const out = v.visit_status_log.filter(l => l.status === 'pharmacy' || l.status === 'payment').sort((a, b) => a.at.localeCompare(b.at))[0]
    return out?.by ? names[out.by] : undefined
  }

  return (
    <section className="record">
      <div className="seg" role="group" aria-label="ประวัติผู้ป่วย">
        <button aria-pressed={tab === 'history'} onClick={() => setTab('history')}>ประวัติการรักษา{loaded ? ` (${past.length})` : ''}</button>
        <button aria-pressed={tab === 'docs'} onClick={() => setTab('docs')}><Paperclip size={16} aria-hidden="true" /> เอกสาร{loaded ? ` (${live.length})` : ''}</button>
        <button aria-pressed={tab === 'orders'} onClick={() => setTab('orders')}><Activity size={16} aria-hidden="true" /> กายภาพ / เอกซเรย์</button>
        <button aria-pressed={tab === 'certs'} onClick={() => setTab('certs')}><FileBadge size={16} aria-hidden="true" /> ใบรับรอง / ใบส่งตัว</button>
      </div>
      <Msg err={err} />

      {tab === 'history' && (
        !loaded ? <p className="mut">กำลังโหลด…</p> : past.length === 0 ? <p className="mut">ยังไม่มีประวัติการรักษาก่อนหน้า</p> : (
          <div className="timeline">
            {past.map(v => {
              const vd = docsOf(v.id), doc = doctorOf(v)
              return (
                <details key={v.id} className="tl">
                  <summary>
                    <b>{thDate(v.visit_date)}</b>
                    <span className="mut">VN {v.vn}{doc ? ` · ${doc}` : ''}{v.status !== 'done' ? ' · ยังไม่จบ' : ''}</span>
                    <span className="tl-cc">{v.chief_complaint || 'ไม่ได้บันทึกอาการ'}</span>
                    <span className="chips">
                      {v.visit_diagnoses.map(x => <span key={x.icd_code} className="chip">{x.icd_code}</span>)}
                      {vd.length > 0 && <span className="chip"><Paperclip size={12} aria-hidden="true" /> {vd.length}</span>}
                    </span>
                  </summary>
                  <div className="tl-body">
                    <p className="mut">BP {v.sys ?? '-'}/{v.dia ?? '-'} · P {v.pulse ?? '-'} · T {v.temp ?? '-'} · RR {v.rr ?? '-'} · SpO₂ {v.spo2 ?? '-'}% · BW {v.weight ?? '-'} กก.</p>
                    {(['s', 'o', 'a', 'p'] as const).map(k => {
                      const t = v[`soap_${k}`]
                      return t ? <p key={k}><b>{k.toUpperCase()}:</b> {t}</p> : null
                    })}
                    {v.visit_diagnoses.length > 0 && <p><b>วินิจฉัย:</b> {v.visit_diagnoses.map(x => `${x.icd_code} ${icd.find(i => i.code === x.icd_code)?.name ?? ''}`).join(', ')}</p>}
                    {v.prescriptions.length > 0 && (
                      <ul className="tl-rx">{v.prescriptions.map((r, i) => {
                        const d = drugs.find(x => x.id === r.drug_id)
                        return <li key={i}><b>{d?.name ?? 'ยา #' + r.drug_id}</b> {rxLabel(r, d?.unit ?? '')} {r.days} วัน · {r.qty} {d?.unit}</li>
                      })}</ul>
                    )}
                    {vd.length > 0 && <DocGrid docs={vd} urls={urls} onOpen={open} />}
                  </div>
                </details>
              )
            })}
          </div>
        )
      )}

      {tab === 'docs' && <>
        {upload && <Upload patientId={patientId} clinicId={staff.clinic_id} visits={visits} defaultVisit={currentVisitId ?? visits.find(v => v.visit_date === bkkToday())?.id} onDone={load} />}
        {!loaded ? <p className="mut">กำลังโหลด…</p> : live.length === 0 ? <p className="mut">ยังไม่มีเอกสาร</p> : <DocGrid docs={live} urls={urls} onOpen={open} showKind />}
        {docs.length > live.length && (
          <details className="mut" style={{ marginTop: 12 }}>
            <summary>เอกสารที่ถูกลบ ({docs.length - live.length})</summary>
            <ul>{docs.filter(d => d.removed_at).map(d => (
              <li key={d.id}>{thDate(d.doc_date)} · {DOC_KIND_TH[d.kind]}{d.title ? ` · ${d.title}` : ''} — ลบเมื่อ {thDateTime(d.removed_at!)}: {d.removed_reason}</li>
            ))}</ul>
          </details>
        )}
      </>}

      {tab === 'orders' && <OrderHistory patientId={patientId} />}
      {tab === 'certs' && <>
        <h4>ใบรับรองแพทย์</h4>
        <CertSection patientId={patientId} defaultVisitId={openVisit} />
        <h4>ใบส่งตัว</h4>
        <ReferralSection patientId={patientId} defaultVisitId={openVisit} />
      </>}

      {view && <Lightbox doc={view} url={urls[view.path]} by={names[view.uploaded_by]}
        canRemove={view.uploaded_by === staff.user_id || can('doctor')} onRemove={() => void remove(view)} onClose={() => setView(null)} />}
    </section>
  )
}

function DocGrid({ docs, urls, onOpen, showKind }: { docs: Doc[]; urls: Record<string, string>; onOpen: (d: Doc) => void; showKind?: boolean }) {
  return (
    <div className="docs">
      {docs.map(d => (
        <button key={d.id} className="doc" onClick={() => onOpen(d)}>
          {d.mime.startsWith('image/') && urls[d.path]
            ? <img src={urls[d.path]} alt="" loading="lazy" />
            : <span className="doc-pdf"><FileText size={40} aria-hidden="true" />{d.mime === 'application/pdf' ? 'PDF' : ''}</span>}
          <span className="doc-cap">
            {showKind && <b>{DOC_KIND_TH[d.kind]}</b>}
            {d.title && <span>{d.title}</span>}
            <span className="mut">{thDate(d.doc_date)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

function Upload({ patientId, clinicId, visits, defaultVisit, onDone }: {
  patientId: string; clinicId: string; visits: PastVisit[]; defaultVisit?: string; onDone: () => void
}) {
  const [kind, setKind] = useState<Kind>('handwritten')
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(bkkToday())
  const [visit, setVisit] = useState(defaultVisit ?? '')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const cam = useRef<HTMLInputElement>(null), pick = useRef<HTMLInputElement>(null)
  const recent = useMemo(() => visits.slice(0, 30), [visits])

  useEffect(() => { if (defaultVisit) setVisit(defaultVisit) }, [defaultVisit])

  const send = async (files: FileList | null) => {
    if (!files?.length) return
    setErr(''); setOk('')
    let n = 0
    for (const f of Array.from(files)) {
      setBusy(`กำลังอัปโหลด ${n + 1}/${files.length}…`)
      try {
        const { blob, mime, ext } = await prepare(f)
        if (blob.size > 20 * 1024 * 1024) throw new Error(`${f.name}: ไฟล์ใหญ่เกิน 20 MB`)
        const path = `${clinicId}/${patientId}/${crypto.randomUUID()}.${ext}`
        const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false })
        if (up.error) throw up.error
        const { error } = await supabase.from('patient_documents').insert({
          clinic_id: clinicId, patient_id: patientId, visit_id: visit || null, kind,
          title: title.trim() || null, doc_date: date, path, mime, size_bytes: blob.size,
        })
        if (error) throw error
        n++
      } catch (e) { setErr(errMsg(e)); break }
    }
    setBusy('')
    if (n) { setOk(`อัปโหลดแล้ว ${n} ไฟล์`); setTitle(''); onDone() }
    if (cam.current) cam.current.value = ''
    if (pick.current) pick.current.value = ''
  }

  return (
    <div className="panel upload">
      <div className="g">
        <label>ประเภทเอกสาร
          <select value={kind} onChange={e => setKind(e.target.value as Kind)}>
            {Object.entries(DOC_KIND_TH).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label>ชื่อ / หมายเหตุ (ไม่บังคับ)<input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="เช่น MRI สมอง รพ.มหาราช" /></label>
        <label>วันที่ของเอกสาร<input type="date" value={date} max={bkkToday()} onChange={e => setDate(e.target.value)} /></label>
        <label>ผูกกับครั้งที่มา
          <select value={visit} onChange={e => setVisit(e.target.value)}>
            <option value="">ไม่ผูก (เอกสารทั่วไป)</option>
            {recent.map(v => <option key={v.id} value={v.id}>{thDate(v.visit_date)} · VN {v.vn}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="pri" disabled={!!busy} onClick={() => cam.current?.click()}><Camera size={18} aria-hidden="true" /> ถ่ายรูป</button>
        <button disabled={!!busy} onClick={() => pick.current?.click()}><Paperclip size={18} aria-hidden="true" /> เลือกไฟล์ (รูป / PDF)</button>
        <span className="mut">{busy || 'เลือกได้หลายไฟล์ต่อครั้ง เช่น เอกสารหลายหน้า'}</span>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={e => void send(e.target.files)} />
      <input ref={pick} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden onChange={e => void send(e.target.files)} />
      <Msg err={err} ok={ok} />
    </div>
  )
}

function Lightbox({ doc: d, url, by, canRemove, onRemove, onClose }: {
  doc: Doc; url?: string; by?: string; canRemove: boolean; onRemove: () => void; onClose: () => void
}) {
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={DOC_KIND_TH[d.kind]} onClick={onClose}>
      <div className="lb-bar" onClick={e => e.stopPropagation()}>
        <span><b>{DOC_KIND_TH[d.kind]}</b>{d.title ? ` · ${d.title}` : ''} · {thDate(d.doc_date)}
          <span className="lb-meta"> · อัปโหลดโดย {by ?? '-'} {thDateTime(d.uploaded_at)}</span></span>
        <span className="row">
          <a className="btn" href={url} target="_blank" rel="noreferrer">เปิดเต็มจอ</a>
          {canRemove && <button onClick={onRemove}>ลบ</button>}
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
      </div>
      <img src={url} alt={DOC_KIND_TH[d.kind]} onClick={e => e.stopPropagation()} />
    </div>
  )
}

/** Images / PDFs that belong to one department order (e.g. X-ray films), with upload. */
export function OrderFiles({ patientId, orderId, visitId, kind, canUpload }: {
  patientId: string; orderId: string; visitId: string | null; kind: Kind; canUpload: boolean
}) {
  const { staff, can } = useApp()
  const [docs, setDocs] = useState<Doc[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [view, setView] = useState<Doc | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const cam = useRef<HTMLInputElement>(null), pick = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('patient_documents').select('*').eq('order_id', orderId)
      .is('removed_at', null).order('uploaded_at')
    if (error) { setErr(errMsg(error)); return }
    const ds = data as Doc[]
    setDocs(ds)
    const imgs = ds.filter(x => x.mime.startsWith('image/')).map(x => x.path)
    if (imgs.length) {
      const r = await supabase.storage.from(BUCKET).createSignedUrls(imgs, 900)
      setUrls(Object.fromEntries((r.data ?? []).filter(x => x.signedUrl && x.path).map(x => [x.path as string, x.signedUrl as string])))
    }
  }, [orderId])
  useEffect(() => { void load() }, [load])

  const send = async (files: FileList | null) => {
    if (!files?.length) return
    setErr('')
    let i = 0
    for (const f of Array.from(files)) {
      setBusy(`กำลังอัปโหลด ${++i}/${files.length}…`)
      try {
        const { blob, mime, ext } = await prepare(f)
        if (blob.size > 20 * 1024 * 1024) throw new Error(`${f.name}: ไฟล์ใหญ่เกิน 20 MB`)
        const path = `${staff.clinic_id}/${patientId}/${crypto.randomUUID()}.${ext}`
        const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false })
        if (up.error) throw up.error
        const { error } = await supabase.from('patient_documents').insert({
          clinic_id: staff.clinic_id, patient_id: patientId, visit_id: visitId, order_id: orderId, kind,
          doc_date: bkkToday(), path, mime, size_bytes: blob.size,
        })
        if (error) throw error
      } catch (e) { setErr(errMsg(e)); break }
    }
    setBusy('')
    if (cam.current) cam.current.value = ''
    if (pick.current) pick.current.value = ''
    void load()
  }

  const open = async (d: Doc) => {
    const win = d.mime === 'application/pdf' ? window.open('', '_blank') : null
    void supabase.rpc('log_document_view', { p_id: d.id })
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(d.path, 600)
    if (error || !data) { win?.close(); setErr(error ? errMsg(error) : 'เปิดไฟล์ไม่ได้'); return }
    if (win) win.location.href = data.signedUrl
    else { setUrls(u => ({ ...u, [d.path]: data.signedUrl })); setView(d) }
  }

  const remove = async (d: Doc) => {
    const why = prompt('ทำเครื่องหมายว่าลบไฟล์นี้ (ไฟล์ยังเก็บไว้ตรวจสอบได้) เหตุผล:', '')
    if (why === null) return
    const { error } = await supabase.rpc('remove_document', { p_id: d.id, p_reason: why })
    if (error) setErr(errMsg(error)); else { setView(null); void load() }
  }

  return (
    <div className="ofiles">
      {canUpload && (
        <div className="row">
          <button className="pri" disabled={!!busy} onClick={() => cam.current?.click()}><Camera size={18} aria-hidden="true" /> ถ่ายรูปฟิล์ม / จอ</button>
          <button disabled={!!busy} onClick={() => pick.current?.click()}><Paperclip size={18} aria-hidden="true" /> เลือกไฟล์ (JPEG / PNG / PDF)</button>
          <span className="mut">{busy || 'ไฟล์ DICOM ให้ export เป็น JPEG จากเครื่องก่อน'}</span>
          <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={e => void send(e.target.files)} />
          <input ref={pick} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden onChange={e => void send(e.target.files)} />
        </div>
      )}
      <Msg err={err} />
      {docs.length ? <DocGrid docs={docs} urls={urls} onOpen={d => void open(d)} /> : <p className="mut">ยังไม่มีภาพ</p>}
      {view && <Lightbox doc={view} url={urls[view.path]} canRemove={view.uploaded_by === staff.user_id || can('doctor')}
        onRemove={() => void remove(view)} onClose={() => setView(null)} />}
    </div>
  )
}
