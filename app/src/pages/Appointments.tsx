import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { addDays, APPT_STATUS_TH, bkkToday, CHANNEL_TH, DOW_TH, errMsg, thDate, thDay, thTime } from '../lib/util'
import { patientFilter } from '../lib/patientId'
import { Msg } from '../components/common'
import { BookForm, MoveForm, WeekStrip } from '../components/Booking'
import { SlipButton } from '../components/ApptSlip'
import type { Appointment, Closure, Hours, Patient, QueuePolicy } from '../lib/types'

type Row = Appointment & { patients: Pick<Patient, 'hn' | 'full_name' | 'phone' | 'line_name'> | null }

export default function Appointments() {
  const { can } = useApp()
  const today = bkkToday()
  const [day, setDay] = useState(today)
  const [rows, setRows] = useState<Row[]>([])
  const [closed, setClosed] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [onlyUnconfirmed, setOnlyUnconfirmed] = useState(false)
  const [moving, setMoving] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [settings, setSettings] = useState(false)
  const [n, setN] = useState(0)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [slip, setSlip] = useState('') // just moved: offer its new slip
  const reload = () => setN(x => x + 1)

  const load = useCallback(async () => {
    const [a, c] = await Promise.all([
      supabase.from('appointments').select('*, patients(hn, full_name, phone, line_name)').eq('appt_date', day).order('appt_time').order('created_at'),
      supabase.from('clinic_closures').select('reason').eq('day', day).maybeSingle(),
    ])
    if (a.error) setErr(errMsg(a.error)); else setRows(a.data as Row[])
    setClosed((c.data?.reason as string | undefined) ?? null)
  }, [day])
  useEffect(() => { void load() }, [load, n])

  const act = async (p: PromiseLike<{ error: unknown }>, msg: string) => {
    setErr(''); setOk(''); setSlip('')
    const { error } = await p
    if (error) setErr(errMsg(error)); else { setOk(msg); reload() }
  }
  const cancel = (a: Row) => {
    const why = prompt(`ยกเลิกนัด ${a.patients?.full_name} ${a.appt_time.slice(0, 5)} น.\nเหตุผล (ไม่บังคับ):`, '')
    if (why === null) return
    void act(supabase.from('appointments').update({ status: 'cancelled', cancel_reason: why.trim() || 'ยกเลิกโดยเจ้าหน้าที่' }).eq('id', a.id),
      'ยกเลิกนัดแล้ว')
  }
  const confirmByPhone = (a: Row) =>
    void act(supabase.from('appointments').update({ confirmed_at: new Date().toISOString() }).eq('id', a.id), 'บันทึกว่ายืนยันแล้ว')
  const checkIn = (a: Row) =>
    void act(supabase.rpc('open_visit', { p_patient: a.patient_id, p_channel: a.via }), `เช็คอิน ${a.patients?.full_name} แล้ว`)

  const live = rows.filter(r => r.status !== 'cancelled')
  const shown = rows.filter(r => (showAll || r.status !== 'cancelled') && (!onlyUnconfirmed || (r.status === 'booked' && !r.confirmed_at)))
  const from = addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7)) // Monday of this week

  return (
    <>
      <div className="row noprint" style={{ justifyContent: 'space-between' }}>
        <div className="row">
          <button aria-label="สัปดาห์ก่อน" onClick={() => setDay(addDays(day, -7))}>«</button>
          <input type="date" aria-label="วันที่" value={day} onChange={e => e.target.value && setDay(e.target.value)} style={{ width: 'auto' }} />
          <button aria-label="สัปดาห์ถัดไป" onClick={() => setDay(addDays(day, 7))}>»</button>
          <button className="link" onClick={() => setDay(today)}>วันนี้</button>
          <button className="link" onClick={() => setDay(addDays(today, 1))}>พรุ่งนี้</button>
        </div>
        <div className="row">
          {can('reception', 'nurse', 'doctor') && <button className="pri" onClick={() => { setAdding(x => !x); setSettings(false) }}>+ นัดใหม่</button>}
          <button onClick={() => print()}>พิมพ์รายชื่อ</button>
          {can() && <button onClick={() => { setSettings(x => !x); setAdding(false) }}>เวลาทำการ / วันหยุด</button>}
        </div>
      </div>
      <div className="noprint"><WeekStrip from={from} day={day} onDay={setDay} reloadKey={n} /></div>

      {settings && <Settings onChange={reload} onGo={d => { setDay(d); setSettings(false) }} />}
      {adding && <NewAppointment day={day} onBooked={() => { setOk(''); setSlip(''); reload() }} />}

      <h2 style={{ marginTop: 16 }}>นัดหมาย{DOW_TH[new Date(day + 'T00:00:00Z').getUTCDay()]} {thDate(day)}</h2>
      {closed && <div className="alert soft"><b>คลินิกปิดวันนี้: {closed}</b>{live.some(r => r.status === 'booked') && 'ยังมีนัดค้างอยู่ด้านล่าง ต้องโทรแจ้งและเลื่อนนัด'}</div>}
      <div className="kpi">
        <div className="hi"><b>{live.length}</b>นัดทั้งหมด</div>
        <div><b>{live.filter(r => r.status === 'booked').length}</b>รอมา</div>
        <div><b>{live.filter(r => r.status === 'booked' && !r.confirmed_at).length}</b>ยังไม่ยืนยัน</div>
        <div><b>{live.filter(r => r.status === 'noshow').length}</b>ไม่มาตามนัด</div>
      </div>
      <Msg err={err} ok={ok} />
      {slip && <p className="noprint"><SlipButton id={slip} /></p>}
      <div className="row noprint">
        <label className="radio"><input type="checkbox" checked={onlyUnconfirmed} onChange={e => setOnlyUnconfirmed(e.target.checked)} />เฉพาะที่ยังไม่ยืนยัน (ไว้โทรเตือน)</label>
        <label className="radio"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />แสดงที่ยกเลิก</label>
      </div>

      {shown.length === 0 ? <p className="mut">ไม่มีนัด</p> : (
        <div className="scroll"><table>
          <thead><tr><th>เวลา</th><th>ผู้ป่วย</th><th>เหตุผล / หมายเหตุ</th><th>ช่องทาง</th><th>สถานะ</th><th className="noprint"></th></tr></thead>
          <tbody>
            {shown.map(a => (
              <Fragment key={a.id}>
              <tr className={a.status === 'cancelled' ? 'dim' : undefined}>
                <td><b>{a.appt_time.slice(0, 5)}</b></td>
                <td>
                  {a.patients?.full_name}
                  <div className="mut">HN {a.patients?.hn}{a.patients?.phone ? ` · ${a.patients.phone}` : ''}{a.patients?.line_name ? ' · LINE' : ''}</div>
                </td>
                <td>{a.reason ?? <span className="mut">-</span>}{a.prep && <div className="pt-soap">เตรียมตัว: {a.prep.split('\n').join(' · ')}</div>}{a.note && <div className="mut">{a.note}</div>}</td>
                <td>{a.via === 'L' ? 'LINE' : 'เจ้าหน้าที่'}</td>
                <td>
                  {APPT_STATUS_TH[a.status]}
                  {a.status === 'booked' && <div className="mut">{a.confirmed_at ? `ยืนยันแล้ว ${thTime(a.confirmed_at)}` : 'ยังไม่ยืนยัน'}</div>}
                  {a.status === 'cancelled' && a.cancel_reason && <div className="mut">{a.cancel_reason}</div>}
                  {a.status === 'checked' && <div className="mut">{CHANNEL_TH[a.via]}</div>}
                </td>
                <td className="noprint">
                  {a.status === 'booked' && (
                    <div className="row">
                      {day === today && can('reception') && <button className="mint" onClick={() => checkIn(a)}>เช็คอิน</button>}
                      {can('reception', 'nurse', 'doctor') && <>
                        <SlipButton id={a.id} link />
                        {!a.confirmed_at && <button className="link" onClick={() => confirmByPhone(a)}>ยืนยันทางโทรศัพท์</button>}
                        <button className="link" onClick={() => setMoving(moving === a.id ? null : a.id)}>เลื่อน</button>
                        <button className="link" onClick={() => cancel(a)}>ยกเลิก</button>
                      </>}
                    </div>
                  )}
                </td>
              </tr>
              {moving === a.id && (
                <tr className="noprint"><td colSpan={6}>
                  <MoveForm id={a.id} initial={day} onDone={(m, id) => { setMoving(null); setOk(m); setSlip(id); reload() }} />
                </td></tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table></div>
      )}
      <p className="note noprint">ระบบส่ง LINE เตือนผู้ป่วยตอน 18:00 น. ของวันก่อนนัด และ 30 นาทีก่อนนัด ผู้ป่วยกดยืนยัน เลื่อน หรือยกเลิกเองได้ทาง LINE
        ส่วนผู้ป่วยที่ไม่มี LINE ให้ใช้ตัวกรอง "ยังไม่ยืนยัน" แล้วโทรเตือน เหตุผลที่นัดจะไม่ถูกส่งทาง LINE</p>
    </>
  )
}

function NewAppointment({ day, onBooked }: { day: string; onBooked: () => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Patient[]>([])
  const [p, setP] = useState<Patient | null>(null)
  const [err, setErr] = useState('')
  const search = async (e: FormEvent) => {
    e.preventDefault()
    const s = patientFilter(q)
    if (!s) return
    const { data, error } = await supabase.from('patients').select('*')
      .or(s).limit(10)
    if (error) setErr(errMsg(error)); else { setErr(''); setFound(data as Patient[]); setP(data?.length === 1 ? data[0] as Patient : null) }
  }
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <h3>นัดใหม่</h3>
      <form onSubmit={search} className="row">
        <label style={{ flex: 1 }}>ค้นหาผู้ป่วย HN / เลขบัตร / พาสปอร์ต / ชื่อ / โทร<input value={q} onChange={e => setQ(e.target.value)} autoFocus /></label>
        <button className="pri" style={{ alignSelf: 'end' }}>ค้นหา</button>
      </form>
      <Msg err={err} />
      {found.length > 1 && (
        <div className="row" style={{ marginTop: 8 }}>
          {found.map(f => <button key={f.id} aria-pressed={p?.id === f.id} onClick={() => setP(f)}>{f.hn} {f.full_name}</button>)}
        </div>
      )}
      {found.length === 0 && q && <p className="mut">ผู้ป่วยใหม่ให้ลงทะเบียนที่หน้า "เวชระเบียน" ก่อน</p>}
      {p && <div style={{ marginTop: 10 }}><b>{p.full_name}</b> <span className="mut">HN {p.hn}</span>
        <BookForm key={p.id} patient={p} initial={day} onBooked={onBooked} /></div>}
    </div>
  )
}

// Admin: opening hours per weekday, slot length and size, closed dates
function Settings({ onChange, onGo }: { onChange: () => void; onGo: (d: string) => void }) {
  const { reloadRefs, staff } = useApp()
  const [hours, setHours] = useState<Hours[]>([])
  const [closures, setClosures] = useState<Closure[]>([])
  const [pol, setPol] = useState<QueuePolicy | null>(null)
  const [add, setAdd] = useState({ dow: 1, open: '09:00', close: '12:00' })
  const [cl, setCl] = useState({ day: '', reason: '' })
  const [booked, setBooked] = useState<Record<string, number>>({})
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  const load = useCallback(async () => {
    const [h, c, p] = await Promise.all([
      supabase.from('clinic_hours').select('*').order('dow').order('open_time'),
      supabase.from('clinic_closures').select('*').gte('day', bkkToday()).order('day'),
      supabase.from('queue_policy').select('*').maybeSingle(),
    ])
    setHours((h.data ?? []) as Hours[]); setClosures((c.data ?? []) as Closure[]); setPol(p.data as QueuePolicy)
    const days = (c.data ?? []).map(x => x.day as string)
    if (days.length) {
      const { data } = await supabase.from('appointments').select('appt_date').in('appt_date', days).eq('status', 'booked')
      const m: Record<string, number> = {}
      for (const r of data ?? []) m[r.appt_date as string] = (m[r.appt_date as string] ?? 0) + 1
      setBooked(m)
    } else setBooked({})
  }, [])
  useEffect(() => { void load() }, [load])

  const run = async (p: PromiseLike<{ error: unknown }>, msg: string) => {
    setErr(''); setOk('')
    const { error } = await p
    if (error) setErr(errMsg(error)); else { setOk(msg); void load(); onChange() }
  }
  const savePolicy = (e: FormEvent) => {
    e.preventDefault()
    if (!pol) return
    void run(supabase.from('queue_policy').update({
      slot_min: pol.slot_min, cap: pol.cap, open_time: pol.open_time, close_time: pol.close_time, line_book_days: pol.line_book_days,
    }).eq('clinic_id', staff.clinic_id), 'บันทึกแล้ว').then(() => reloadRefs())
  }

  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <h3>เวลาทำการและวันหยุด</h3>
      <Msg err={err} ok={ok} />
      <div className="half">
        <div>
          <b>เวลาเปิดรับนัด</b>
          {hours.length === 0 && pol && <p className="mut">ยังไม่ได้กำหนด: เปิดทุกวัน {pol.open_time.slice(0, 5)}–{pol.close_time.slice(0, 5)} น.
            เมื่อเพิ่มช่วงเวลาแรก วันที่ไม่มีช่วงเวลาจะถือว่าปิด</p>}
          <table><tbody>
            {DOW_TH.map((d, i) => {
              const hs = hours.filter(h => h.dow === i)
              return (
                <tr key={d}><td>{d}</td><td>
                  {hs.length === 0 ? <span className="mut">{hours.length ? 'ปิด' : '-'}</span> : hs.map(h => (
                    <span key={h.id} className="chip">{h.open_time.slice(0, 5)}–{h.close_time.slice(0, 5)}
                      <button className="x" aria-label={`ลบช่วง ${d} ${h.open_time.slice(0, 5)}`}
                        onClick={() => void run(supabase.from('clinic_hours').delete().eq('id', h.id), 'ลบช่วงเวลาแล้ว')}>×</button></span>
                  ))}
                </td></tr>
              )
            })}
          </tbody></table>
          <form className="row" style={{ marginTop: 8 }} onSubmit={e => {
            e.preventDefault()
            void run(supabase.from('clinic_hours').insert({ dow: add.dow, open_time: add.open, close_time: add.close }), 'เพิ่มช่วงเวลาแล้ว')
          }}>
            <label>วัน<select value={add.dow} onChange={e => setAdd(x => ({ ...x, dow: Number(e.target.value) }))}>
              {DOW_TH.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
            <label>เปิด<input type="time" value={add.open} onChange={e => setAdd(x => ({ ...x, open: e.target.value }))} /></label>
            <label>ปิด<input type="time" value={add.close} onChange={e => setAdd(x => ({ ...x, close: e.target.value }))} /></label>
            <button style={{ alignSelf: 'end' }}>เพิ่มช่วง</button>
          </form>
          {pol && (
            <form className="g" style={{ marginTop: 12 }} onSubmit={savePolicy}>
              <label>รอบละ (นาที)<input type="number" min={5} max={240} value={pol.slot_min} onChange={e => setPol({ ...pol, slot_min: Number(e.target.value) })} /></label>
              <label>รับต่อรอบ (คน)<input type="number" min={1} value={pol.cap} onChange={e => setPol({ ...pol, cap: Number(e.target.value) })} /></label>
              <label>จองผ่าน LINE ล่วงหน้าได้ (วัน)<input type="number" min={1} max={180} value={pol.line_book_days} onChange={e => setPol({ ...pol, line_book_days: Number(e.target.value) })} /></label>
              <button style={{ alignSelf: 'end' }}>บันทึก</button>
            </form>
          )}
          <p className="mut">เปลี่ยนความยาวรอบแล้ว นัดเดิมที่ไม่ตรงรอบใหม่ยังอยู่ แต่จองเพิ่มในเวลานั้นไม่ได้</p>
        </div>
        <div>
          <b>วันหยุด / ปิดคลินิก</b>
          {closures.length === 0 && <p className="mut">ไม่มีวันหยุดที่กำหนดไว้</p>}
          {closures.map(c => (
            <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
              <span>{thDay(c.day)} · {c.reason}
                {booked[c.day] ? <> · <button className="link err" onClick={() => onGo(c.day)}>มีนัดค้าง {booked[c.day]} ราย ต้องเลื่อน</button></> : null}</span>
              <button className="link" onClick={() => void run(supabase.from('clinic_closures').delete().eq('id', c.id), 'ลบวันหยุดแล้ว')}>ลบ</button>
            </div>
          ))}
          <form className="row" style={{ marginTop: 8 }} onSubmit={e => {
            e.preventDefault()
            void run(supabase.from('clinic_closures').insert({ day: cl.day, reason: cl.reason.trim() }), 'เพิ่มวันหยุดแล้ว')
              .then(() => setCl({ day: '', reason: '' }))
          }}>
            <label>วันที่<input type="date" required min={bkkToday()} value={cl.day} onChange={e => setCl(x => ({ ...x, day: e.target.value }))} /></label>
            <label style={{ flex: 1 }}>เหตุผล<input required maxLength={200} value={cl.reason} placeholder="เช่น วันสงกรานต์" onChange={e => setCl(x => ({ ...x, reason: e.target.value }))} /></label>
            <button style={{ alignSelf: 'end' }}>เพิ่มวันหยุด</button>
          </form>
        </div>
      </div>
    </div>
  )
}
