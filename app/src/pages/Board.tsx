import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/app'
import { STATION_TH } from '../lib/util'
import type { BoardRow } from '../lib/screen'

const STATIONS = ['triage', 'doctor', 'payment', 'pharmacy'] as const

// Waiting-room display. Shows queue numbers only (no names) for privacy,
// and can announce each call in Thai through the browser's speech engine.
export default function Board({ full, onExit, rows, title }: { full?: boolean; onExit?: () => void; rows?: BoardRow[]; title?: string }) {
  const ctx = useApp()
  const queue: BoardRow[] = rows ?? ctx.queue
  const [voice, setVoice] = useState(false)
  const said = useRef(new Map<string, string>())

  useEffect(() => {
    for (const v of queue) {
      if (!v.called_at) continue
      const key = v.id + v.status
      if (said.current.get(key) === v.called_at) continue
      said.current.set(key, v.called_at)
      const fresh = Date.now() - new Date(v.called_at).getTime() < 60000
      if (voice && fresh && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(`ขอเชิญหมายเลข ${v.queue_no.split('').join(' ')} ที่${STATION_TH[v.status] ?? ''}`)
        u.lang = 'th-TH'
        speechSynthesis.speak(u)
      }
    }
  }, [queue, voice])

  const body = (
    <div className="board">
      {STATIONS.map(s => {
        const st = queue.filter(q => q.status === s)
        const now = st.filter(q => q.called_at).sort((a, b) => b.called_at!.localeCompare(a.called_at!))[0]
        const next = st.filter(q => q.id !== now?.id).sort((a, b) => a.ahead - b.ahead).slice(0, 4)
        return (
          <div key={s}>
            <h3>{STATION_TH[s]}</h3>
            <div className="now">{now?.queue_no ?? <span className="idle">รอเรียก</span>}</div>
            <div className="nx">ถัดไป: {next.map(q => q.queue_no).join('  ') || '-'}</div>
          </div>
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
          <label className="radio"><input type="checkbox" checked={voice} onChange={e => setVoice(e.target.checked)} />ประกาศเสียง</label>
        </div>
        {body}
      </>
    )
  }
  return (
    <div className="boardfull">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <label className="radio" style={{ color: '#fff' }}><input type="checkbox" checked={voice} onChange={e => setVoice(e.target.checked)} />ประกาศเสียง</label>
        {title && <b className="boardtitle">{title}</b>}
        {onExit && <button onClick={onExit}>ออกจากจอเรียกคิว</button>}
      </div>
      {body}
    </div>
  )
}
