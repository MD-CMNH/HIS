import { useCallback, useEffect, useRef, useState } from 'react'
import { Delete, IdCard, Printer } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { cidOk, errMsg } from '../lib/util'
import { KIOSK_PRINT_KEY, type KioskResult } from '../lib/screen'

type Step = 'home' | 'cid' | 'year' | 'busy' | 'done' | 'error'

const IDLE_S = 45   // clear a half-typed ID after this long untouched
const DONE_S = 15   // result screen goes back to the start
const ERR_S = 10

const fmtCid = (c: string) => {
  const parts = [c.slice(0, 1), c.slice(1, 5), c.slice(5, 10), c.slice(10, 12), c.slice(12, 13)]
  return parts.filter(Boolean).join('-')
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
  const [year, setYear] = useState('')
  const [res, setRes] = useState<KioskResult | null>(null)
  const [msg, setMsg] = useState('')
  const [left, setLeft] = useState(0)
  const touched = useRef(Date.now())
  const print = localStorage.getItem(KIOSK_PRINT_KEY) !== '0'

  const reset = useCallback(() => { setStep('home'); setCid(''); setYear(''); setRes(null); setMsg('') }, [])
  const bump = () => { touched.current = Date.now() }

  const submit = useCallback(async (c: string, y: string) => {
    setStep('busy')
    const { data, error } = await supabase.rpc('kiosk_checkin', { p_cid: c, p_birth_year_be: Number(y) })
    setCid(''); setYear('')
    if (error) { setMsg('ระบบขัดข้อง กรุณาติดต่อเคาน์เตอร์ (' + errMsg(error) + ')'); setStep('error'); return }
    const r = data as KioskResult
    if (!r.ok) { setMsg(REASON[r.reason ?? ''] ?? REASON.not_found); setStep('error'); return }
    setRes(r); setStep('done')
  }, [])

  const press = useCallback((k: string) => {
    bump()
    if (step === 'home' && /\d/.test(k)) { setStep('cid'); setCid(k); return }
    if (step === 'cid') {
      if (/\d/.test(k)) setCid(c => (c.length < 13 ? c + k : c))
      else if (k === 'del') setCid(c => c.slice(0, -1))
      else if (k === 'ok' && cidOk(cid)) setStep('year')
    } else if (step === 'year') {
      if (/\d/.test(k)) setYear(y => (y.length < 4 ? y + k : y))
      else if (k === 'del') setYear(y => y.slice(0, -1))
      else if (k === 'ok' && /^25\d\d$/.test(year)) void submit(cid, year)
    }
  }, [step, cid, year, submit])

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
    if (step === 'cid' || step === 'year') {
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
      <style>{`@media print{@page{size:80mm auto;margin:3mm}
        body *{visibility:hidden!important}
        .kticket,.kticket *{visibility:visible!important}
        .kticket{display:block!important;position:fixed;left:0;top:0;width:74mm}}`}</style>
      {corner}
      <header className="k-head">
        <b>{clinic || res?.clinic || 'คลินิก'}</b>
        <span>ตู้รับบัตรคิวอัตโนมัติ</span>
      </header>

      {step === 'home' && (
        <section className="k-main">
          <IdCard size={96} className="k-ico" aria-hidden="true" />
          <h1>รับบัตรคิว</h1>
          <p>สำหรับผู้ป่วยที่เคยมีประวัติกับคลินิกแล้ว<br />เตรียมบัตรประชาชน แล้วแตะปุ่มด้านล่าง</p>
          <button className="pri k-start" onClick={() => { bump(); setStep('cid') }}>เริ่มรับบัตรคิว</button>
          <p className="k-note">ผู้ป่วยใหม่ กรุณาติดต่อเคาน์เตอร์ลงทะเบียน</p>
        </section>
      )}

      {step === 'cid' && (
        <section className="k-main">
          <h2>กรอกเลขบัตรประชาชน 13 หลัก</h2>
          <div className={'k-field' + (cid.length === 13 && !cidOk(cid) ? ' bad' : '')}>{fmtCid(cid) || <span className="k-ph">_-____-_____-__-_</span>}</div>
          <p className="k-hint">{cid.length === 13 && !cidOk(cid) ? 'เลขบัตรไม่ถูกต้อง กรุณาตรวจสอบ' : `${cid.length}/13 หลัก`}</p>
          {pad(cidOk(cid), 'ถัดไป')}
          <button className="k-back" onClick={reset}>ยกเลิก</button>
        </section>
      )}

      {step === 'year' && (
        <section className="k-main">
          <h2>ปีเกิด (พ.ศ.)</h2>
          <div className="k-field">{year || <span className="k-ph">25__</span>}</div>
          <p className="k-hint">เช่น เกิดปี 2510 กด 2 5 1 0</p>
          {pad(/^25\d\d$/.test(year), 'รับบัตรคิว')}
          <button className="k-back" onClick={() => { bump(); setYear(''); setStep('cid') }}>ย้อนกลับ</button>
        </section>
      )}

      {step === 'busy' && <section className="k-main"><h2>กำลังออกบัตรคิว…</h2></section>}

      {step === 'done' && res && (
        <section className="k-main">
          <p className="k-lead">{res.existing ? 'คุณมีคิววันนี้แล้ว' : res.appointment ? 'เช็คอินนัดเรียบร้อย' : 'รับบัตรคิวเรียบร้อย'}</p>
          <div className="k-qno">{res.queue_no}</div>
          <p className="k-where">เชิญรอที่ <b>{res.station}</b></p>
          <p>มีผู้ป่วยก่อนหน้า {res.ahead} คน · ดูหมายเลขบนจอเรียกคิว</p>
          {print && <p className="k-note"><Printer size={22} aria-hidden="true" /> กรุณารับบัตรคิวที่ช่องด้านล่าง</p>}
          <button className="pri k-start" onClick={reset}>เสร็จสิ้น ({left})</button>
        </section>
      )}

      {step === 'error' && (
        <section className="k-main">
          <h2 className="k-err">{msg}</h2>
          <button className="pri k-start" onClick={reset}>กลับหน้าแรก ({left})</button>
        </section>
      )}

      {res && (
        <div className="kticket" aria-hidden="true">
          <div className="t-clinic">{res.clinic}</div>
          <div className="t-label">บัตรคิว</div>
          <div className="t-no">{res.queue_no}</div>
          <div className="t-where">{res.station}</div>
          <div>ก่อนหน้า {res.ahead} คน</div>
          <div className="t-at">{res.at}</div>
          <div className="t-foot">โปรดรอเรียกหมายเลขบนจอ</div>
        </div>
      )}
    </div>
  )
}
