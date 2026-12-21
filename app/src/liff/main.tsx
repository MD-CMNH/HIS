import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import liff from '@line/liff'
import '@fontsource/noto-sans-thai/400.css'
import '@fontsource/noto-sans-thai/600.css'
import './liff.css'

// LINE booking calendar (LIFF). Opened from the rich menu "จองนัด", the
// calendar button in chat, or "เลื่อนนัด" on a reminder card (?x=<appointment>).
// Identity is the LINE ID token, checked by the line-liff Edge Function.

const API = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/line-liff`

interface Appt { x: string; p: string; name: string; d: string; t: string; confirmed: boolean }
interface Day { d: string; free: string[]; taken: boolean }
interface Data {
  linked: boolean
  patient?: string | null
  move?: { x: string; d: string; t: string } | null
  patients?: { id: string; name: string }[]
  appts?: Appt[]
  days?: Day[]
  early_min?: number
}
interface ActResult { text: string; ok: boolean }

const thDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(d + 'T00:00:00+07:00').toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', ...o })
const PERIODS: [string, (t: string) => boolean][] = [
  ['เช้า', t => t < '12:00'], ['บ่าย', t => t >= '12:00' && t < '17:00'], ['เย็น', t => t >= '17:00'],
]

async function token(): Promise<string> {
  // local testing only: the token is still checked by LINE on the server
  const dev = import.meta.env.DEV ? new URLSearchParams(location.search).get('devtoken') : null
  if (dev) return dev
  const t = liff.getIDToken()
  if (!t) throw new Error('ไม่ได้รับสิทธิ์จาก LINE กรุณาปิดแล้วเปิดใหม่')
  return t
}

async function api<T>(op: 'data' | 'act', args: Record<string, string>): Promise<T> {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: await token(), op, args }) })
  const body = await r.json().catch(() => ({})) as T & { error?: string }
  if (!r.ok) throw new Error(body.error ?? 'ระบบขัดข้อง กรุณาลองใหม่')
  return body
}

function App() {
  const params = useMemo(() => new URLSearchParams(location.search), [])
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  const [data, setData] = useState<Data | null>(null)
  const [args, setArgs] = useState<Record<string, string>>(() => {
    const a: Record<string, string> = {}
    for (const k of ['x', 'p']) { const v = params.get(k); if (v) a[k] = v }
    return a
  })
  const [day, setDay] = useState('')
  const [time, setTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Appt | null>(null)

  // LIFF login
  useEffect(() => {
    void (async () => {
      try {
        if (!(import.meta.env.DEV && params.get('devtoken'))) {
          const cfg = await fetch(API).then(r => r.json()) as { liffId?: string; error?: string }
          if (!cfg.liffId) throw new Error(cfg.error ?? 'ยังไม่ได้เปิดใช้ปฏิทินนัด')
          await liff.init({ liffId: cfg.liffId })
          if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return }
        }
        setReady(true)
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    })()
  }, [params])

  const load = useCallback(async (a: Record<string, string>) => {
    setErr('')
    try {
      const d = await api<Data>('data', a)
      setData(d)
      setDay(''); setTime('')
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }, [])
  useEffect(() => { if (ready) void load(args) }, [ready, args, load])

  const act = async (a: Record<string, string>) => {
    setBusy(true); setErr('')
    try {
      const r = await api<ActResult>('act', a)
      if (r.ok) setDone(r.text)
      else { await load(args); setErr(r.text) } // slot may have filled meanwhile: refresh, then say why
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    setBusy(false)
  }

  const close = () => { if (liff.isInClient()) liff.closeWindow(); else { setDone(null); setArgs({}) } }

  if (done) {
    return (
      <main className="lf">
        <div className="done" role="status">
          <div className="tick" aria-hidden="true">✓</div>
          <p>{done}</p>
          <button className="pri" onClick={close}>ปิดหน้านี้</button>
          <button onClick={() => { setDone(null); setArgs({}); setCancelling(null) }}>ดูนัดของฉัน</button>
        </div>
      </main>
    )
  }
  if (!data) {
    return <main className="lf">{err ? <p className="err" role="alert">{err}</p> : <p className="mut center">กำลังโหลด…</p>}</main>
  }
  if (!data.linked) {
    return (
      <main className="lf">
        <h1>นัดหมาย</h1>
        <p className="card">LINE นี้ยังไม่ได้เชื่อมกับข้อมูลผู้ป่วย ขอรหัส 6 หลักที่เคาน์เตอร์คลินิก แล้วส่งรหัสในแชทของคลินิก</p>
        <button onClick={close}>ปิด</button>
      </main>
    )
  }

  const patients = data.patients ?? []
  const name = patients.find(p => p.id === data.patient)?.name
  const days = data.days ?? []
  const sel = days.find(d => d.d === day)
  const move = data.move

  return (
    <main className="lf">
      <h1>{move ? 'เลื่อนนัด' : 'จองนัด'}{name && patients.length > 1 ? <small> · {name}</small> : null}</h1>
      {err && <p className="err" role="alert">{err}</p>}

      {!move && !!data.appts?.length && (
        <section>
          <h2>นัดที่รออยู่</h2>
          {data.appts.map(a => (
            <div className="appt" key={a.x}>
              <div>
                <b>{thDay(a.d, { weekday: 'long', day: 'numeric', month: 'long' })} {a.t} น.</b>
                <span className="mut">{patients.length > 1 ? a.name + ' · ' : ''}{a.confirmed ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'}</span>
              </div>
              <div className="row">
                {!a.confirmed && <button disabled={busy} onClick={() => void act({ a: 'confirm', x: a.x })}>ยืนยัน</button>}
                <button disabled={busy} onClick={() => setArgs({ x: a.x })}>เลื่อน</button>
                <button disabled={busy} className="ghost" onClick={() => setCancelling(a)}>ยกเลิก</button>
              </div>
              {cancelling?.x === a.x && (
                <div className="confirm" role="alertdialog" aria-label="ยืนยันยกเลิกนัด">
                  <span>ยกเลิกนัดนี้ใช่ไหม</span>
                  <button className="danger" disabled={busy} onClick={() => void act({ a: 'cancel', x: a.x, ok: '1' })}>ยกเลิกนัด</button>
                  <button disabled={busy} onClick={() => setCancelling(null)}>ไม่ยกเลิก</button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {move && (
        <p className="card">นัดเดิม <b>{thDay(move.d, { weekday: 'long', day: 'numeric', month: 'long' })} {move.t} น.</b><br />เลือกวันและเวลาใหม่ด้านล่าง
          <button className="link" onClick={() => setArgs({})}>ไม่เลื่อนแล้ว</button></p>
      )}

      {!data.patient && (
        <section>
          <h2>จองนัดให้ใคร</h2>
          {patients.map(p => <button key={p.id} className="wide" onClick={() => setArgs({ p: p.id })}>{p.name}</button>)}
        </section>
      )}

      {data.patient && (
        <section>
          <h2>{move ? 'เลือกวันใหม่' : 'เลือกวัน'}</h2>
          <Calendar days={days} value={day} onPick={d => {
            setDay(d); setTime('')
            requestAnimationFrame(() => document.getElementById('times')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
          }} />
          {!days.some(d => d.free.length) && <p className="mut">ช่วงนี้ไม่มีรอบว่าง กรุณาโทรติดต่อคลินิก</p>}
        </section>
      )}

      {sel && (
        <section id="times">
          <h2>เลือกเวลา · {thDay(sel.d, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          {PERIODS.map(([label, has]) => {
            const ts = sel.free.filter(has)
            return ts.length ? (
              <div key={label} className="period">
                <span className="mut">{label}</span>
                <div className="times">
                  {ts.map(t => <button key={t} aria-pressed={time === t} onClick={() => setTime(t)}>{t}</button>)}
                </div>
              </div>
            ) : null
          })}
        </section>
      )}

      {sel && time && (
        <div className="bar">
          <span>{move ? 'เลื่อนเป็น' : 'นัด'} <b>{thDay(sel.d)} {time} น.</b></span>
          <button className="pri" disabled={busy}
            onClick={() => void act(move ? { a: 'move', x: move.x, d: sel.d, t: time } : { a: 'book', p: data.patient!, d: sel.d, t: time })}>
            {busy ? 'กำลังบันทึก…' : move ? 'ยืนยันเลื่อนนัด' : 'ยืนยันจองนัด'}
          </button>
        </div>
      )}
      {data.early_min != null && data.patient && (
        <p className="mut small">มาถึงคลินิกแล้วกด "เช็คอิน" ในแชทได้ตั้งแต่ {data.early_min} นาทีก่อนเวลานัด</p>
      )}
    </main>
  )
}

// Month grids covering the bookable range; days without free times are disabled
function Calendar({ days, value, onPick }: { days: Day[]; value: string; onPick: (d: string) => void }) {
  const byDate = new Map(days.map(d => [d.d, d]))
  const months: string[] = []
  for (const d of days) if (!months.includes(d.d.slice(0, 7))) months.push(d.d.slice(0, 7))
  return (
    <>
      {months.map(m => {
        const [y, mo] = m.split('-').map(Number)
        const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay()
        const n = new Date(Date.UTC(y, mo, 0)).getUTCDate()
        const all: (string | null)[] = [...Array(first).fill(null), ...Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`)]
        // only the weeks that touch the bookable range
        const lo = days[0]?.d ?? '', hi = days[days.length - 1]?.d ?? ''
        const cells: (string | null)[] = []
        for (let w = 0; w < all.length; w += 7) {
          const week = all.slice(w, w + 7)
          if (week.some(c => c && c >= lo && c <= hi)) cells.push(...week)
        }
        return (
          <div className="month" key={m}>
            <h3>{thDay(m + '-01', { month: 'long', year: 'numeric' })}</h3>
            <div className="grid" role="grid">
              {['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map(w => <span key={w} className="wd">{w}</span>)}
              {cells.map((c, i) => {
                if (!c) return <span key={'e' + i} />
                const d = byDate.get(c)
                const open = !!d?.free.length
                return (
                  <button key={c} className={'day' + (d?.taken ? ' taken' : '')} disabled={!open} aria-pressed={value === c}
                    aria-label={thDay(c, { weekday: 'long', day: 'numeric', month: 'long' }) + (open ? ` ว่าง ${d!.free.length} รอบ` : d?.taken ? ' มีนัดแล้ว' : ' ไม่เปิดรับ')}
                    onClick={() => onPick(c)}>
                    {Number(c.slice(8))}
                    {open && <i>{d!.free.length}</i>}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
