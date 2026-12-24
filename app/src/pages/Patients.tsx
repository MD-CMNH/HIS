import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkToday, cidOk, errMsg, RIGHTS_TH, STATUS_TH, thDate, thDateTime, thDay } from '../lib/util'

const PRINT_KEY = 'his.counter.print'
import { ageTh, docArgs, docBadge, docError, docText, emptyDoc, patientFilter, type IdDoc } from '../lib/patientId'
import { DobField, IdDocEditor, IdDocFields } from '../components/IdDocFields'
import { AgentPicker, agentOk } from '../components/Allergies'
import PatientEdit from '../components/PatientEdit'
import { ReaderBar } from '../components/CardReader'
import { cardDiff, cardDoc, cardName, takeCard, useCardReader, type ThaiCard } from '../lib/cardReader'
import { TicketPaper } from '../components/TicketPaper'
import { Msg, PatientBanner } from '../components/common'
import { Barcode } from '../components/Barcode'
import LineLinks from '../components/LineLinks'
import PatientRecord from '../components/PatientRecord'
import { SlipButton } from '../components/ApptSlip'
import { BookForm, MoveForm } from '../components/Booking'
import type { Appointment, Patient, Visit } from '../lib/types'

export default function Patients() {
  const { can } = useApp()
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Patient[]>([])
  const [sel, setSel] = useState<Patient | null>(null)
  const [mode, setMode] = useState<'view' | 'new'>('view')
  const [err, setErr] = useState('')
  const [miss, setMiss] = useState('') // a valid ID number that matched nobody
  const box = useRef<HTMLInputElement>(null)
  const front = can('reception', 'nurse', 'doctor')
  const [card, setCard] = useState<ThaiCard | null>(null) // last card read, until the next search
  const reader = useCardReader()

  // a card was put in: open the patient, or start a registration filled from the card
  useEffect(() => {
    if (!front || !takeCard(reader) || !reader.card) return
    const c = reader.card
    void supabase.from('patients').select('*').eq('cid', c.cid).limit(1).then(({ data, error }) => {
      if (error) { setErr(errMsg(error)); return }
      const p = (data as Patient[])[0]
      setErr(''); setQ(''); setMiss(''); setCard(c)
      if (p) { setRows([p]); setSel(p); setMode('view') }
      else { setRows([]); setSel(null); setMode('new') }
    })
  }, [reader, front])

  // F2 anywhere: jump here and put the cursor in the search box
  useEffect(() => {
    const f = () => { box.current?.focus(); box.current?.select() }
    addEventListener('his:find', f)
    return () => removeEventListener('his:find', f)
  }, [])

  const search = async (e?: FormEvent) => {
    e?.preventDefault()
    const s = q.replace(/[\s-]/g, ''), filter = patientFilter(q)
    setMiss(''); setCard(null)
    if (!filter) { setRows([]); return }
    const { data, error } = await supabase.from('patients').select('*')
      .or(filter).limit(30)
    if (error) { setErr(errMsg(error)); return }
    const list = data as Patient[]
    setErr(''); setRows(list)
    // a scanned HN or ID card gives one exact match: open it straight away
    if (list.length === 1) { setSel(list[0]); setMode('view') }
    if (!list.length && (cidOk(s) || /^[067]\d{12}$/.test(s))) setMiss(s)
    box.current?.select()
  }

  return (
    <div className="two">
      <div>
        <form onSubmit={search} className="row">
          <label style={{ flex: 1 }}>ค้นหา HN / เลขบัตร / พาสปอร์ต / ชื่อ / โทร <kbd>F2</kbd>
            <input ref={box} value={q} onChange={e => setQ(e.target.value)} autoFocus
              placeholder="พิมพ์ หรือสแกนบาร์โค้ด HN" />
          </label>
          <button className="pri" style={{ alignSelf: 'end' }}>ค้นหา</button>
        </form>
        {front && <ReaderBar />}
        <Msg err={err} />
        {miss && front && (
          <div className="alert" style={{ marginTop: 12 }}>
            ไม่พบเลขบัตร {miss} ในระบบ
            <button className="pri" style={{ marginLeft: 8 }} onClick={() => { setMode('new'); setSel(null) }}>ลงทะเบียนด้วยเลขนี้</button>
          </div>
        )}
        <div className="list" style={{ marginTop: 12 }}>
          {rows.map(p => (
            <button key={p.id} className="item" aria-current={sel?.id === p.id && mode === 'view'}
              onClick={() => { setSel(p); setMode('view') }}>
              <span className="q">{p.hn}</span>
              <span><b>{p.full_name}</b></span>
              <span className="mut">{ageTh(p)} ปี · {RIGHTS_TH[p.rights]}{docBadge(p) && ' · ' + docBadge(p)}</span>
            </button>
          ))}
        </div>
        {front &&
          <button style={{ marginTop: 12, width: '100%' }} onClick={() => { setMode('new'); setSel(null); setCard(null) }}>+ ลงทะเบียนผู้ป่วยใหม่</button>}
      </div>
      <div>
        {mode === 'new' && <Register key={card?.cid ?? miss} cid={miss} card={card} onDone={p => { setSel(p); setMode('view'); setRows([p]); setMiss('') }}
          onUse={p => { setSel(p); setMode('view'); setRows([p]); setMiss('') }} />}
        {mode === 'view' && sel && card?.cid === sel.cid && <CardCheck c={card} p={sel} />}
        {mode === 'view' && sel && <PatientDetail key={sel.id} p={sel} onChange={p => { setSel(p); setRows(r => r.map(x => x.id === p.id ? p : x)) }} />}
        {mode === 'view' && !sel && <p className="mut">ค้นหาผู้ป่วยก่อนออกคิวหรือนัด เพื่อไม่ให้มีเวชระเบียนซ้ำ</p>}
      </div>
    </div>
  )
}

const expired = (c: ThaiCard) => !!c.expires && c.expires < bkkToday()

/** The card found this record: say so, and list anything that differs */
function CardCheck({ c, p }: { c: ThaiCard; p: Patient }) {
  const diff = cardDiff(c, p)
  if (expired(c)) diff.push(`บัตรหมดอายุ ${thDate(c.expires)}`)
  return diff.length
    ? <div className="alert soft"><b>พบจากบัตรประชาชน แต่มีข้อมูลที่ต้องตรวจ</b>{diff.join(' · ')}</div>
    : <p className="mut" role="status">พบจากบัตรประชาชน ชื่อและวันเกิดตรงกับเวชระเบียน</p>
}

function PatientDetail({ p, onChange }: { p: Patient; onChange: (p: Patient) => void }) {
  const { can } = useApp()
  const [editId, setEditId] = useState(false)
  const [edit, setEdit] = useState(false)
  const [ticket, setTicket] = useState<Visit | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [moving, setMoving] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [clinic, setClinic] = useState('')
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem(PRINT_KEY) === '1')
  const busy = useRef(false)

  useEffect(() => {
    void supabase.from('clinics').select('name').limit(1).maybeSingle()
      .then(({ data }) => setClinic((data as { name: string } | null)?.name ?? ''))
  }, [])

  const loadAppts = useCallback(async () => {
    const { data } = await supabase.from('appointments').select('*').eq('patient_id', p.id)
      .gte('appt_date', bkkToday()).eq('status', 'booked').order('appt_date').order('appt_time')
    setAppts((data ?? []) as Appointment[])
  }, [p.id])
  useEffect(() => { void loadAppts() }, [loadAppts])

  const issue = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    setErr(''); setOk('')
    const { data, error } = await supabase.rpc('open_visit', { p_patient: p.id, p_channel: 'A' })
    busy.current = false
    if (error) { setErr(errMsg(error)); return }
    setTicket(data as Visit); void loadAppts()
    if (localStorage.getItem(PRINT_KEY) === '1') setTimeout(() => window.print(), 300)
  }, [p.id, loadAppts])

  // F4: issue the walk-in queue for the patient on screen
  const reception = can('reception')
  useEffect(() => {
    if (!reception) return
    const f = (e: KeyboardEvent) => { if (e.key === 'F4') { e.preventDefault(); void issue() } }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [reception, issue])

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
      <PatientBanner key={[p.id_type, p.cid, p.passport_no, p.dob, p.full_name, p.sex, p.phone, p.rights].join()} patientId={p.id} context="registration" />
      <div className="row">
        <span className="mut">{docText(p)}</span>
        {front && !editId && <button className={p.id_type === 'none' ? '' : 'link'} onClick={() => { setEdit(false); setEditId(true) }}>{p.id_type === 'none' ? 'เพิ่มเอกสาร' : 'แก้ไขเอกสาร'}</button>}
        {front && !edit && <button className="link" onClick={() => { setEditId(false); setEdit(true); setOk('') }}>แก้ข้อมูลผู้ป่วย</button>}
      </div>
      {(p.address || p.contact_name || p.contact_phone) && !edit && <p className="mut" style={{ margin: '4px 0' }}>
        {p.address && <>ที่อยู่ {p.address}<br /></>}
        {(p.contact_name || p.contact_phone) && <>ผู้ติดต่อฉุกเฉิน {[p.contact_name, p.contact_relation && `(${p.contact_relation})`, p.contact_phone && `โทร ${p.contact_phone}`].filter(Boolean).join(' ')}</>}
      </p>}
      {edit && <PatientEdit p={p} onCancel={() => setEdit(false)} onDone={n => { setEdit(false); setOk('บันทึกข้อมูลผู้ป่วยแล้ว'); onChange(n) }} />}
      {editId && <IdDocEditor p={p} onCancel={() => setEditId(false)} onDone={n => { setEditId(false); setOk('บันทึกเอกสารแล้ว'); onChange(n) }} />}
      {reception && (
        <div className="row">
          <button className="pri" onClick={() => void issue()}>ออกคิว Walk-in <kbd>F4</kbd></button>
          <label className="radio">
            <input type="checkbox" checked={autoPrint}
              onChange={e => { setAutoPrint(e.target.checked); localStorage.setItem(PRINT_KEY, e.target.checked ? '1' : '0') }} />
            พิมพ์บัตรคิวทันที
          </label>
        </div>
      )}
      {ticket && (
        <div className="ticket" style={{ marginTop: 12 }}>
          <span className="big">{ticket.queue_no}</span>
          <span>VN {ticket.vn}<br />ส่งไป{ticket.status === 'triage' ? 'จุดซักประวัติ' : 'ตามสถานะเดิม'}</span>
          <button onClick={() => window.print()}>พิมพ์บัตรคิว</button>
        </div>
      )}
      {ticket && (
        <TicketPaper>
          {clinic && <div className="t-clinic">{clinic}</div>}
          <div className="t-label">บัตรคิว</div>
          <div className="t-no">{ticket.queue_no}</div>
          <div className="t-where">{ticket.status === 'triage' ? 'จุดซักประวัติ' : STATUS_TH[ticket.status]}</div>
          <Barcode value={p.hn} height={40} />
          <div>HN {p.hn}</div>
          <div className="t-at">{thDateTime(ticket.status_at)}</div>
          <div className="t-foot">โปรดรอเรียกหมายเลขบนจอ</div>
        </TicketPaper>
      )}
      <Msg err={err} ok={ok} />
      <PatientRecord patientId={p.id} />
      <LineLinks patientId={p.id} />

      <h3 style={{ marginTop: 20 }}>นัดหมายที่รออยู่</h3>
      {appts.length === 0 && <p className="mut">ไม่มีนัด</p>}
      {appts.map(a => (
        <div key={a.id} style={{ marginBottom: 6 }}>
          <div className="row">
            <b>{thDay(a.appt_date)} {a.appt_time.slice(0, 5)} น.</b>
            <span className="mut">{a.reason ?? ''}{a.via === 'L' ? ' · จองทาง LINE' : ''}{a.confirmed_at ? ' · ยืนยันแล้ว' : ''}</span>
            {front && <>
              <SlipButton id={a.id} link />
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

function Register({ cid = '', card, onDone, onUse }: { cid?: string; card?: ThaiCard | null; onDone: (p: Patient) => void; onUse: (p: Patient) => void }) {
  const [f, setF] = useState({ full_name: card ? cardName(card) : '', dob: card?.dob ?? '', dob_year_only: !!card?.dob_year_only, sex: card?.sex || 'F', phone: '', rights: 'cash', line_name: '', line_proxy: false })
  const [status, setStatus] = useState<'' | 'none' | 'yes'>('')
  const [al, setAl] = useState<AllergyIn[]>([{ agent: '', reaction: '' }])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  const [doc, setDoc] = useState<IdDoc>(() => card ? cardDoc(card) : emptyDoc(cid))
  const [dups, setDups] = useState<Patient[]>([])
  // any edit to the identity fields needs a fresh duplicate check
  useEffect(() => setDups([]), [f.full_name, f.dob, f.phone])

  const submit = async (e: FormEvent | null, notDuplicate = false) => {
    e?.preventDefault()
    const bad = docError(doc) || (f.dob ? '' : 'กรอกวันเกิดหรือปีเกิด')
    if (bad) { setErr(bad); return }
    if (!status) { setErr('ต้องถามและบันทึกประวัติแพ้ยาทุกครั้ง'); return }
    const list = al.filter(a => agentOk(a.agent) && a.reaction.trim())
    if (status === 'yes' && !list.length) { setErr('ระบุยาที่แพ้และอาการอย่างน้อย 1 รายการ'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('register_patient', {
      ...docArgs(doc), p_full_name: f.full_name, p_dob: f.dob, p_sex: f.sex, p_phone: f.phone || null,
      p_rights: f.rights, p_allergy_status: status, p_allergies: status === 'yes' ? list : [],
      p_line_name: f.line_name || null, p_line_proxy: f.line_proxy,
      p_dob_year_only: f.dob_year_only, p_not_duplicate: notDuplicate,
    })
    if (error?.message.startsWith('DUPLICATE')) {
      const r = await supabase.rpc('patient_duplicates', { p_full_name: f.full_name, p_dob: f.dob, p_dob_year_only: f.dob_year_only, p_phone: f.phone || null })
      setDups((r.data ?? []) as Patient[])
    }
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone(data as Patient)
  }

  return (
    <form onSubmit={submit} className="panel">
      <h2>ลงทะเบียนผู้ป่วยใหม่</h2>
      {card && <div className="alert info" role="status"><b>กรอกจากบัตรประชาชนแล้ว</b>เทียบหน้ากับบัตร แล้วเติมโทรศัพท์ สิทธิ และประวัติแพ้ยา
        {!card.sex && ' · บัตรไม่ระบุเพศ ให้เลือกเอง'}{expired(card) && ` · บัตรหมดอายุ ${thDate(card.expires)}`}</div>}
      <IdDocFields d={doc} onChange={setDoc} />
      <div className="g">
        <label>ชื่อ-สกุล<input value={f.full_name} onChange={e => set('full_name', e.target.value)} required /></label>
        <DobField dob={f.dob} yearOnly={f.dob_year_only} onChange={(dob, dob_year_only) => setF(x => ({ ...x, dob, dob_year_only }))} />
        <label>เพศ<select value={f.sex} onChange={e => set('sex', e.target.value)}><option value="F">หญิง</option><option value="M">ชาย</option></select></label>
        <label>โทรศัพท์<input inputMode="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
        <label>สิทธิการรักษา
          <select value={f.rights} onChange={e => set('rights', e.target.value)}>
            {Object.entries(RIGHTS_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {f.rights !== 'cash' && (doc.id_type === 'none' || doc.id_type === 'passport') &&
            <span className="mut">การเบิกสิทธินี้มักต้องใช้เลข 13 หลัก ตรวจสิทธิก่อนรับบริการ</span>}
        </label>
      </div>

      <fieldset style={{ marginTop: 12 }}>
        <legend>ประวัติแพ้ยา (ต้องตอบ)</legend>
        <label className="radio"><input type="radio" name="al" checked={status === 'none'} onChange={() => setStatus('none')} />ซักแล้ว ไม่มีประวัติแพ้ยา</label>
        <label className="radio"><input type="radio" name="al" checked={status === 'yes'} onChange={() => setStatus('yes')} />มีประวัติแพ้ยา</label>
        {status === 'yes' && al.map((a, i) => (
          <div key={i} className="g">
            <AgentPicker value={a.agent} onChange={agent => setAl(x => x.map((y, j) => j === i ? { ...y, agent } : y))} />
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
      {dups.length > 0 && (
        <div className="panel" style={{ marginTop: 12 }}>
          <b>เป็นคนเดียวกันหรือไม่</b>
          {dups.map(p => (
            <div key={p.id} className="row" style={{ marginTop: 8 }}>
              <span><b>HN {p.hn} {p.full_name}</b> <span className="mut">{p.dob_year_only ? `เกิดปี ${Number(p.dob.slice(0, 4)) + 543}` : `เกิด ${thDate(p.dob)}`}{p.phone ? ` · โทร ${p.phone}` : ''} · {docText(p)}</span></span>
              <button type="button" className="mint" onClick={() => onUse(p)}>คนเดียวกัน ใช้ HN นี้</button>
            </div>
          ))}
          <button type="button" style={{ marginTop: 12 }} disabled={busy} onClick={() => void submit(null, true)}>คนละคน ออก HN ใหม่</button>
        </div>
      )}
      {!dups.length && <button className="pri" disabled={busy} style={{ marginTop: 12 }}>{busy ? 'กำลังบันทึก…' : 'บันทึกและออก HN'}</button>}
    </form>
  )
}
