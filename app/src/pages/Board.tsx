import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { STATION_TH } from '../lib/util'
import { chime, say, spellQueue } from '../lib/speak'
import type { BoardRow } from '../lib/screen'

const STATIONS = ['triage', 'doctor', 'payment', 'pharmacy'] as const
type Station = typeof STATIONS[number]
export type Minutes = Partial<Record<Station, number>>

const FLASH_MS = 15000 // a fresh call blinks and fills the banner this long
const GAP_MS = 5500    // between two spoken calls

/** "about N minutes" for a new patient at a station; rounded so it does not jump */
export function waitText(waiting: number, perPatient = 5): string {
  if (!waiting) return 'ไม่มีคิวรอ'
  const m = waiting * perPatient
  const r = m <= 10 ? Math.max(1, Math.round(m)) : Math.round(m / 5) * 5
  return `รอ ${waiting} คิว · ประมาณ ${r} นาที`
}

// Waiting-room display. Shows queue numbers only (no names) for privacy,
// and can announce each call in Thai through the browser's speech engine.
export default function Board({ full, onExit, rows, title, mins: given }: {
  full?: boolean; onExit?: () => void; rows?: BoardRow[]; title?: string; mins?: Minutes
}) {
  const ctx = useApp()
  const queue: BoardRow[] = rows ?? ctx.queue
  const [voice, setVoice] = useState(() => { const v = localStorage.getItem('his.boardVoice'); return v ? v === '1' : !!full })
  const [now, setNow] = useState(() => Date.now())
  const [own, setOwn] = useState<Minutes>({})
  const said = useRef(new Map<string, string>())
  const primed = useRef(false)
  const todo = useRef<string[]>([])
  const mins = given ?? own

  // clock + blinking need a tick
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])

  // staff board reads the queue itself; ask the server for minutes per patient
  useEffect(() => {
    if (given) return
    const load = () => void supabase.rpc('board_minutes').then(({ data }) => { if (data) setOwn(data as Minutes) })
    load(); const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [given])

  // queue up announcements for new calls (one at a time, so none is cut off)
  useEffect(() => {
    for (const v of queue) {
      if (!v.called_at) continue
      const key = v.id + v.status
      if (said.current.get(key) === v.called_at) continue
      said.current.set(key, v.called_at)
      // calls already on screen when it opens are not read out
      const recent = Date.now() - new Date(v.called_at).getTime() < 60000
      if (primed.current && recent) todo.current.push(`ขอเชิญหมายเลข ${spellQueue(v.queue_no)} ที่${STATION_TH[v.status] ?? ''}`)
    }
    if (queue.length || rows) primed.current = true
  }, [queue, rows])
  useEffect(() => {
    const t = setInterval(() => {
      const next = todo.current.shift()
      if (!next || !voice) return
      chime(); setTimeout(() => say(next), 700)
    }, GAP_MS)
    return () => clearInterval(t)
  }, [voice])

  const toggleVoice = (on: boolean) => { localStorage.setItem('his.boardVoice', on ? '1' : '0'); setVoice(on) }
  const fresh = (r: BoardRow) => !!r.called_at && now - new Date(r.called_at).getTime() < FLASH_MS
  const latest = queue.filter(fresh).sort((a, b) => b.called_at!.localeCompare(a.called_at!))[0]

  const body = (
    <div className="board">
      {STATIONS.map(s => {
        const st = queue.filter(q => q.status === s)
        const cur = st.filter(q => q.called_at).sort((a, b) => b.called_at!.localeCompare(a.called_at!))[0]
        const rest = st.filter(q => q.id !== cur?.id).sort((a, b) => a.ahead - b.ahead)
        return (
          <section key={s} className={cur && fresh(cur) ? 'calling' : ''}>
            <h3>{STATION_TH[s]}</h3>
            <div className="now">{cur?.queue_no ?? <span className="idle">รอเรียก</span>}</div>
            <div className="nx"><span>ถัดไป</span> {rest.slice(0, 4).map(q => <b key={q.id}>{q.queue_no}</b>)}{!rest.length && '-'}</div>
            <div className="wait">{waitText(rest.length, mins[s])}</div>
          </section>
        )
      })}
    </div>
  )

  if (!full) {
    return (
      <>
        <p className="mut">เปิดหน้านี้บนจอทีวีหน้าห้องรอ แสดงเฉพาะหมายเลขคิว ไม่แสดงชื่อผู้ป่วย</p>
        <div className="row" style={{ marginBottom: 12 }}>
          <a className="btn pri" href="#/board">เปิดแบบเต็มจอ</a>
          <label className="radio"><input type="checkbox" checked={voice} onChange={e => toggleVoice(e.target.checked)} />ประกาศเสียง</label>
        </div>
        {body}
      </>
    )
  }
  return (
    <div className="boardfull">
      <div className="bhead">
        <b className="boardtitle">{title}</b>
        <span className="clock">{new Date(now).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}</span>
        <span className="row">
          <label className="radio"><input type="checkbox" checked={voice} onChange={e => toggleVoice(e.target.checked)} />ประกาศเสียง</label>
          {onExit && <button onClick={onExit}>ออกจากจอเรียกคิว</button>}
        </span>
      </div>
      <div className={'bcall' + (latest ? ' on' : '')} role="status" aria-live="assertive">
        {latest
          ? <>ขอเชิญหมายเลข <b>{latest.queue_no}</b> ที่{STATION_TH[latest.status]}</>
          : <span className="quiet">เมื่อถึงคิว หมายเลขจะขึ้นที่นี่พร้อมเสียงประกาศ</span>}
      </div>
      {body}
    </div>
  )
}
