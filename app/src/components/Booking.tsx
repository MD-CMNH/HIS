// Slot picking and booking, shared by the patient page, the appointment
// book and the exam room. Availability always comes from the database
// (appt_day / appt_calendar), the same rules the booking guard enforces.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { addDays, APPT_PREP, APPT_REASONS, bkkToday, errMsg, thDay } from '../lib/util'
import { Msg } from './common'
import { SlipButton } from './ApptSlip'
import type { CalDay, DaySlots, Patient } from '../lib/types'

function useCalendar(from: string, days: number, reloadKey = 0) {
  const [cal, setCal] = useState<CalDay[]>([])
  useEffect(() => {
    let live = true
    void supabase.rpc('appt_calendar', { p_from: from, p_days: days }).then(({ data }) => {
      if (live) setCal((data ?? []) as CalDay[])
    })
    return () => { live = false }
  }, [from, days, reloadKey])
  return cal
}

// Seven days from `from`; each shows free places or why it is closed
export function WeekStrip({ from, day, onDay, reloadKey }: { from: string; day: string; onDay: (d: string) => void; reloadKey?: number }) {
  const cal = useCalendar(from, 7, reloadKey)
  return (
    <div className="week" role="group" aria-label="เลือกวัน">
      {cal.map(c => {
        const free = c.capacity - c.booked
        return (
          <button key={c.day} type="button" aria-pressed={c.day === day} onClick={() => onDay(c.day)}
            className={c.closed || !c.capacity ? 'off' : free <= 0 ? 'full' : ''}>
            {thDay(c.day)}
            <small>{c.closed ? 'ปิด' : !c.capacity ? 'ไม่เปิด' : free <= 0 ? 'เต็ม' : `ว่าง ${free}`}</small>
          </button>
        )
      })}
    </div>
  )
}

export function SlotPicker({ initial, shortcuts, onPick, reloadKey = 0, busy }: {
  initial?: string
  shortcuts?: { label: string; days: number }[]
  onPick: (date: string, time: string) => void
  reloadKey?: number
  busy?: boolean
}) {
  const today = bkkToday()
  const [day, setDay] = useState(initial && initial >= today ? initial : today)
  const [info, setInfo] = useState<DaySlots | null>(null)
  const [err, setErr] = useState('')
  const from = day <= addDays(today, 3) ? today : addDays(day, -3)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('appt_day', { p_date: day })
    if (error) setErr(errMsg(error)); else { setErr(''); setInfo(data as DaySlots) }
  }, [day])
  useEffect(() => { void load() }, [load, reloadKey])

  return (
    <div className="picker">
      <div className="row">
        <button type="button" aria-label="วันก่อนหน้า" disabled={day <= today} onClick={() => setDay(addDays(day, -1))}>‹</button>
        <input type="date" aria-label="วันที่นัด" value={day} min={today} onChange={e => e.target.value && setDay(e.target.value)} style={{ width: 'auto' }} />
        <button type="button" aria-label="วันถัดไป" onClick={() => setDay(addDays(day, 1))}>›</button>
        {shortcuts?.map(s => (
          <button key={s.label} type="button" className="link" onClick={() => setDay(addDays(today, s.days))}>{s.label}</button>
        ))}
      </div>
      <WeekStrip from={from} day={day} onDay={setDay} reloadKey={reloadKey} />
      <Msg err={err} />
      {info?.closed && <div className="alert soft">คลินิกปิดวันนี้: {info.closed}</div>}
      {info && !info.closed && info.slots.length === 0 && <p className="mut">วันนี้ไม่ได้เปิดรับนัด (ดูเวลาทำการในหน้า "นัดหมาย")</p>}
      <div className="slots" style={{ marginTop: 8 }}>
        {info?.slots.map(s => {
          const free = s.cap - s.used
          return (
            <button key={s.time} type="button" disabled={busy || s.past || free <= 0} onClick={() => onPick(day, s.time)}>
              {s.time}<small>{s.past ? 'ผ่านแล้ว' : free <= 0 ? 'เต็ม' : `ว่าง ${free}`}</small>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** What to do before coming: tap or type. Items are separated by a new line. */
export function PrepPick({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  const now = value.split('\n').map(x => x.trim()).filter(Boolean)
  return (
    <div className="cc-g prep" role="group" aria-label="การเตรียมตัวก่อนมา">
      <b>การเตรียมตัวก่อนมา<span className="mut">พิมพ์ในใบนัด ไม่ส่งทาง LINE</span></b>
      <div className="chips">
        {APPT_PREP.map(x => <button type="button" key={x} className={'chip' + (now.includes(x) ? ' on' : '')} aria-pressed={now.includes(x)}
          onClick={() => onChange((now.includes(x) ? now.filter(y => y !== x) : [...now, x]).join('\n'))}>{x}</button>)}
      </div>
      <textarea aria-label="การเตรียมตัวก่อนมา" rows={Math.min(5, Math.max(1, now.length))} maxLength={500} value={value} onChange={e => onChange(e.target.value)} placeholder="แตะเลือก หรือพิมพ์เอง บรรทัดละข้อ" />
    </div>
  )
}

// Book one patient: reason + note, then a slot
export function BookForm({ patient, initial, shortcuts, defaultReason = '', onBooked }: {
  patient: Pick<Patient, 'id' | 'full_name' | 'line_name'>
  initial?: string
  shortcuts?: { label: string; days: number }[]
  defaultReason?: string
  onBooked?: (msg: string, id: string) => void
}) {
  const [reason, setReason] = useState(defaultReason)
  const [note, setNote] = useState('')
  const [prep, setPrep] = useState('')
  const [slip, setSlip] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [n, setN] = useState(0)

  const book = async (date: string, time: string) => {
    setBusy(true); setErr(''); setOk(''); setSlip('')
    const { data, error } = await supabase.from('appointments').insert({
      patient_id: patient.id, appt_date: date, appt_time: time, via: 'T',
      reason: reason.trim() || null, note: note.trim() || null, prep: prep.trim() || null,
    }).select('id').single()
    setBusy(false); setN(x => x + 1)
    if (error) { setErr(errMsg(error)); return }
    const m = `นัด ${patient.full_name} ${thDay(date)} ${time} น. แล้ว${patient.line_name ? ' · ส่งยืนยันทาง LINE' : ''}`
    setOk(m); setNote(''); setPrep(''); setSlip(data.id); onBooked?.(m, data.id)
  }

  return (
    <div className="panel">
      <div className="g">
        <label>เหตุผลที่นัด (พิมพ์ในใบนัด ไม่ส่งทาง LINE)
          <input list="appt-reasons" value={reason} maxLength={200} onChange={e => setReason(e.target.value)} />
        </label>
        <label>หมายเหตุถึงทีม (ไม่พิมพ์ในใบนัด)
          <input value={note} maxLength={1000} onChange={e => setNote(e.target.value)} placeholder="เช่น โทรเตือนผ่านลูกสาว" />
        </label>
      </div>
      <datalist id="appt-reasons">{APPT_REASONS.map(r => <option key={r} value={r} />)}</datalist>
      <PrepPick value={prep} onChange={setPrep} />
      <div style={{ marginTop: 10 }}>
        <SlotPicker initial={initial} shortcuts={shortcuts} onPick={book} busy={busy} reloadKey={n} />
      </div>
      <Msg err={err} ok={ok} />
      {slip && <SlipButton id={slip} />}
    </div>
  )
}

// Move an existing appointment (one message to the patient)
export function MoveForm({ id, initial, onDone }: { id: string; initial: string; onDone: (msg: string, id: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const move = async (date: string, time: string) => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('reschedule_appointment', { p_id: id, p_date: date, p_time: time })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onDone(`เลื่อนนัดเป็น ${thDay(date)} ${time} น. แล้ว`, (data as { id: string }).id)
  }
  return (
    <div className="panel" style={{ marginTop: 8 }}>
      <b>เลือกวันเวลาใหม่</b>
      <SlotPicker initial={initial} onPick={move} busy={busy} />
      <Msg err={err} />
    </div>
  )
}
