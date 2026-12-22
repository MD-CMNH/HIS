import { useCallback, useEffect, useRef, useState } from 'react'
import { BellRing, Delete, IdCard, Printer } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/util'
import { TicketPaper } from '../components/TicketPaper'
import { cidUsable } from '../lib/patientId'
import { KIOSK_PRINT_KEY, KIOSK_VOICE_KEY, type KioskResult } from '../lib/screen'
import { readerText } from '../components/CardReader'
import { takeCard, useCardReader } from '../lib/cardReader'
import { hush, say, spellQueue } from '../lib/speak'

type Step = 'home' | 'cid' | 'hn' | 'year' | 'busy' | 'done' | 'error'

const IDLE_S = 45   // clear a half-typed ID after this long untouched
const DONE_S = 15   // result screen goes back to the start
const ERR_S = 10
const HELP_S = 10   // "staff are coming" message stays this long

const HELP_OK = 'แจ้งเจ้าหน้าที่แล้ว กรุณารอสักครู่ เจ้าหน้าที่กำลังมาช่วย'
const HELP_FAIL = 'แจ้งเจ้าหน้าที่ไม่สำเร็จ กรุณาติดต่อเคาน์เตอร์'

const fmtCid = (c: string) => {
  const parts = [c.slice(0, 1), c.slice(1, 5), c.slice(5, 10), c.slice(10, 12), c.slice(12, 13)]
  return parts.filter(Boolean).join('-')
}

// B.E. or C.E. (passport holders), up to this year
const yearOk = (y: string) => {
  const n = Number(y), ce = n >= 2400 ? n - 543 : n, now = new Date().getFullYear()
  return /^\d{4}$/.test(y) && ce > now - 130 && ce <= now
}

const REASON: Record<string, string> = {
  bad_cid: 'เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
  not_found: 'ไม่พบข้อมูลที่ตรงกัน หากเป็นผู้ป่วยใหม่ หรือข้อมูลไม่ตรง กรุณาติดต่อเคาน์เตอร์ลงทะเบียน',
  locked: 'ตู้พักการใช้งานชั่วคราว กรุณาติดต่อเคาน์เตอร์',
}

// Self check-in for registered patients: ID number + birth year (two
// identifiers), then a K-queue ticket. Works with a touch screen, a
// keyboard, or an ID reader that types the number like a keyboard.
export default function Kiosk({ clinic, onHold }: { clinic?: string; onHold?: () => void }) {
  const [step, setStep] = useState<Step>('home')
  const [cid, setCid] = useState('')
  const [hn, setHn] = useState('') // used instead of cid by patients without a Thai ID card
  const [year, setYear] = useState('')
  const [res, setRes] = useState<KioskResult | null>(null)
  const [msg, setMsg] = useState('')
  const [left, setLeft] = useState(0)
  const touched = useRef(Date.now())
  const [help, setHelp] = useState('')
  const print = localStorage.getItem(KIOSK_PRINT_KEY) !== '0'
  const voice = localStorage.getItem(KIOSK_VOICE_KEY) !== '0'
  const speak = useCallback((t: string) => { if (voice) say(t) }, [voice])

  const reset = useCallback(() => { setStep('home'); setCid(''); setHn(''); setYear(''); setRes(null); setMsg('') }, [])
  const bump = () => { touched.current = Date.now() }

  const submit = useCallback(async (c: string, y: string) => {
    setStep('busy')
    const { data, error } = await supabase.rpc('kiosk_checkin', { p_cid: c, p_birth_year_be: Number(y) })
    setCid(''); setHn(''); setYear('')
    // set the countdown with the step, so the button never shows "(0)"
    if (error) { setMsg('ระบบขัดข้อง กรุณาติดต่อเคาน์เตอร์ (' + errMsg(error) + ')'); setLeft(ERR_S); setStep('error'); return }
    const r = data as KioskResult
    if (!r.ok) { setMsg(REASON[r.reason ?? ''] ?? REASON.not_found); setLeft(ERR_S); setStep('error'); return }
    setRes(r); setLeft(DONE_S); setStep('done')
  }, [])

  // ID card in the reader: number and birth year come from the chip
  const reader = useCardReader()
  const hasReader = !['off', 'connecting', 'offline', 'no_reader'].includes(reader.status)
  useEffect(() => {
    if (step === 'busy' || !takeCard(reader)) return
    touched.current = Date.now()
    setHn(''); setYear(''); setRes(null)
    const c = reader.card
    if (!c) { setCid(''); setMsg(readerText(reader)); setLeft(ERR_S); setStep('error') }
    else if (c.dob) void submit(c.cid, String(Number(c.dob.slice(0, 4)) + 543))
    else { setCid(c.cid); setStep('year') }
  }, [reader, step, submit])
  const takeBack = hasReader && reader.status !== 'empty'

  const press = useCallback((k: string) => {
    bump()
    if (step === 'home' && /\d/.test(k)) { setStep('cid'); setCid(k); return }
    if (step === 'cid') {
      if (/\d/.test(k)) setCid(c => (c.length < 13 ? c + k : c))
      else if (k === 'del') setCid(c => c.slice(0, -1))
      else if (k === 'ok' && cidUsable(cid)) setStep('year')
    } else if (step === 'hn') {
      if (/\d/.test(k)) setHn(c => (c.length < 8 ? c + k : c))
      else if (k === 'del') setHn(c => c.slice(0, -1))
      else if (k === 'ok' && Number(hn) > 0) setStep('year')
    } else if (step === 'year') {
      if (/\d/.test(k)) setYear(y => (y.length < 4 ? y + k : y))
      else if (k === 'del') setYear(y => y.slice(0, -1))
      else if (k === 'ok' && yearOk(year)) void submit(hn || cid, year)
    }
  }, [step, cid, hn, year, submit])

  // physical keyboard / ID reader in keyboard mode
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('del')
      else if (e.key === 'Enter') press('ok')
      else if (e.key === 'Escape') reset()
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [press, reset])

  // timers: idle clear on input steps, countdown on result/error
  useEffect(() => {
    if (step === 'cid' || step === 'hn' || step === 'year') {
      const t = setInterval(() => { if (Date.now() - touched.current > IDLE_S * 1000) reset() }, 1000)
      return () => clearInterval(t)
    }
    if (step === 'done' || step === 'error') {
      const total = step === 'done' ? DONE_S : ERR_S
      const t0 = Date.now()
      setLeft(total)
      const t = setInterval(() => {
        const l = total - Math.floor((Date.now() - t0) / 1000)
        if (l <= 0) reset(); else setLeft(l)
      }, 250)
      return () => clearInterval(t)
    }
  }, [step, reset])

  // spoken guidance for each screen (after the patient has touched the
  // kiosk; browsers do not allow speech before a first tap)
  useEffect(() => {
    if (step === 'home' || step === 'busy') { hush(); return }
    if (step === 'cid') speak('กรุณากรอกเลขบัตรประชาชน สิบสามหลัก หรือเสียบบัตรที่เครื่องอ่าน')
    else if (step === 'hn') speak('กรุณากรอกเลข เอช เอ็น จากบัตรคิวหรือบัตรนัด')
    else if (step === 'year') speak('กรุณากรอกปีเกิด สี่หลัก แล้วกด รับบัตรคิว')
    else if (step === 'error') speak(msg)
    else if (step === 'done' && res?.queue_no) {
      const lead = res.existing ? 'คุณมีคิววันนี้แล้ว' : res.appointment ? 'เช็คอินนัดเรียบร้อย' : 'รับบัตรคิวเรียบร้อย'
      speak(`${lead} หมายเลข ${spellQueue(res.queue_no)} เชิญรอที่ ${res.station ?? ''}${print ? ' กรุณารับบัตรคิวด้านล่าง' : ''}`)
    }
  }, [step, msg, res, print, speak])

  const callStaff = async () => {
    bump()
    const { data, error } = await supabase.rpc('kiosk_call_staff')
    const ok = !error && (data as { ok?: boolean } | null)?.ok
    setHelp(ok ? HELP_OK : HELP_FAIL)
    speak(ok ? HELP_OK : HELP_FAIL)
  }
  useEffect(() => {
    if (!help) return
    const t = setTimeout(() => setHelp(''), HELP_S * 1000)
    return () => clearTimeout(t)
  }, [help])

  useEffect(() => {
    if (step === 'done' && print) { const t = setTimeout(() => window.print(), 300); return () => clearTimeout(t) }
  }, [step, print])

  // hold the top-left corner for 3 s: staff menu (switch screen / sign out)
  const hold = useRef<number | undefined>(undefined)
  const corner = onHold && (
    <div className="k-corner" aria-hidden="true"
      onPointerDown={() => { hold.current = window.setTimeout(onHold, 3000) }}
      onPointerUp={() => clearTimeout(hold.current)} onPointerLeave={() => clearTimeout(hold.current)} />
  )

  const pad = (ok: boolean, okLabel: string) => (
    <div className="k-pad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)}>{d}</button>)}
      <button className="k-del" onClick={() => press('del')} aria-label="ลบ"><Delete size={34} /></button>
      <button onClick={() => press('0')}>0</button>
      <button className="pri k-ok" disabled={!ok} onClick={() => press('ok')}>{okLabel}</button>
    </div>
  )

  return (
    <div className="kiosk" onPointerDown={bump}>
      {corner}
      <header className="k-head">
        <b>{clinic || res?.clinic || 'คลินิก'}</b>
        <button className="k-help" onClick={() => void callStaff()}>
          <BellRing size="1.2em" aria-hidden="true" /> เรียกเจ้าหน้าที่
        </button>
      </header>
      {help && (
        <div className="k-helpmsg" role="status" onClick={() => setHelp('')}>
          <BellRing size={64} aria-hidden="true" />
          <p>{help}</p>
          <button className="pri k-start">ตกลง</button>
        </div>
      )}

      {step === 'home' && (
        <section className="k-main">
          <IdCard size={96} className="k-ico" aria-hidden="true" />
          <h1>รับบัตรคิว</h1>
          {hasReader
            ? <p><b>เสียบบัตรประชาชนที่เครื่องอ่าน</b><br />สำหรับผู้ป่วยที่เคยมีประวัติกับคลินิกแล้ว</p>
            : <p>สำหรับผู้ป่วยที่เคยมีประวัติกับคลินิกแล้ว<br />ใช้เลขบัตรประชาชน หรือเลข HN ของคลินิก</p>}
          {reader.status === 'reading' && <p className="k-lead" role="status">{readerText(reader)}</p>}
          <button className="pri k-start" onClick={() => { bump(); setStep('cid') }}>{hasReader ? 'กรอกเลขบัตรเอง' : 'ใช้เลขบัตรประชาชน'}</button>
          <button className="k-back k-hn" onClick={() => { bump(); setStep('hn') }}>ไม่มีบัตร / Passport: ใช้เลข HN</button>
          <p className="k-note">ผู้ป่วยใหม่ กรุณาติดต่อเคาน์เตอร์ลงทะเบียน</p>
        </section>
      )}

      {step === 'cid' && (
        <section className="k-main">
          <h2>กรอกเลขบัตรประชาชน 13 หลัก</h2>
          <div className={'k-field' + (cid.length === 13 && !cidUsable(cid) ? ' bad' : '')}>{fmtCid(cid) || <span className="k-ph">_-____-_____-__-_</span>}</div>
          <p className="k-hint">{cid.length === 13 && !cidUsable(cid) ? 'เลขบัตรไม่ถูกต้อง กรุณาตรวจสอบ' : `${cid.length}/13 หลัก`}</p>
          {pad(cidUsable(cid), 'ถัดไป')}
          <button className="k-back" onClick={reset}>ยกเลิก</button>
        </section>
      )}

      {step === 'hn' && (
        <section className="k-main">
          <h2>กรอกเลข HN</h2>
          <div className="k-field">{hn || <span className="k-ph">000000</span>}</div>
          <p className="k-hint">ดูเลข HN ที่บัตรคิวจากเคาน์เตอร์ ถ้าไม่ทราบ กด “เรียกเจ้าหน้าที่”</p>
          {pad(Number(hn) > 0, 'ถัดไป')}
          <button className="k-back" onClick={reset}>ยกเลิก</button>
        </section>
      )}

      {step === 'year' && (
        <section className="k-main">
          <h2>ปีเกิด (พ.ศ. หรือ ค.ศ.)</h2>
          <div className="k-field">{year || <span className="k-ph">____</span>}</div>
          <p className="k-hint">เช่น 2510 หรือ 1967</p>
          {pad(yearOk(year), 'รับบัตรคิว')}
          <button className="k-back" onClick={() => { bump(); setYear(''); setStep(hn ? 'hn' : 'cid') }}>ย้อนกลับ</button>
        </section>
      )}

      {step === 'busy' && <section className="k-main"><h2>กำลังออกบัตรคิว…</h2></section>}

      {step === 'done' && res && (
        <section className="k-main">
          <p className="k-lead">{res.existing ? 'คุณมีคิววันนี้แล้ว' : res.appointment ? 'เช็คอินนัดเรียบร้อย' : 'รับบัตรคิวเรียบร้อย'}</p>
          <div className="k-qno">{res.queue_no}</div>
          <p className="k-where">เชิญรอที่ <b>{res.station}</b></p>
          <p>มีผู้ป่วยก่อนหน้า {res.ahead} คน · ดูหมายเลขบนจอเรียกคิว</p>
          {takeBack && <p className="k-lead">อย่าลืมดึงบัตรประชาชนคืน</p>}
          {print && <p className="k-note"><Printer size={22} aria-hidden="true" /> กรุณารับบัตรคิวที่ช่องด้านล่าง</p>}
          <button className="pri k-start" onClick={reset}>เสร็จสิ้น ({left})</button>
        </section>
      )}

      {step === 'error' && (
        <section className="k-main">
          <h2 className="k-err">{msg}</h2>
          {takeBack && <p className="k-lead">อย่าลืมดึงบัตรประชาชนคืน</p>}
          <button className="pri k-start" onClick={reset}>กลับหน้าแรก ({left})</button>
        </section>
      )}

      {res && (
        <TicketPaper>
          <div className="t-clinic">{res.clinic}</div>
          <div className="t-label">บัตรคิว</div>
          <div className="t-no">{res.queue_no}</div>
          <div className="t-where">{res.station}</div>
          <div>ก่อนหน้า {res.ahead} คน</div>
          <div className="t-at">{res.at}</div>
          <div className="t-foot">โปรดรอเรียกหมายเลขบนจอ</div>
        </TicketPaper>
      )}
    </div>
  )
}
