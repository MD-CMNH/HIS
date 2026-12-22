import { useEffect, useRef, useState } from 'react'
import { IdCard, LogOut, Monitor } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { KIOSK_PRINT_KEY, KIOSK_VOICE_KEY, SCREEN_KEY, useDisplayBoard } from '../lib/screen'
import { ReaderSetup } from '../components/CardReader'
import { useCardReader } from '../lib/cardReader'
import Board from './Board'
import Kiosk from './Kiosk'

// Home of a 'display' device account (TV or kiosk). The account can read
// queue numbers and issue kiosk tickets only. The chosen mode is kept on
// the device so it comes back after a reboot. Staff reach this menu again
// by holding the top-left corner for 3 seconds.
export default function Screens() {
  const { staff } = useApp()
  const [mode, setMode] = useState(() => localStorage.getItem(SCREEN_KEY) ?? '')
  const [print, setPrint] = useState(() => localStorage.getItem(KIOSK_PRINT_KEY) !== '0')
  const [voice, setVoice] = useState(() => localStorage.getItem(KIOSK_VOICE_KEY) !== '0')
  const board = useDisplayBoard(mode === 'board')
  const reader = useCardReader()
  const [setup, setSetup] = useState(false)
  const hold = useRef<number | undefined>(undefined)
  // the display account cannot read the clinics table; the board call names the clinic
  const [clinic, setClinic] = useState('')
  useEffect(() => {
    void supabase.rpc('display_board').then(({ data }) => setClinic((data as { clinic?: string } | null)?.clinic ?? ''))
  }, [])

  const choose = (m: string) => { localStorage.setItem(SCREEN_KEY, m); setMode(m) }
  const menu = () => { localStorage.removeItem(SCREEN_KEY); setMode('') }
  const togglePrint = (on: boolean) => { localStorage.setItem(KIOSK_PRINT_KEY, on ? '1' : '0'); setPrint(on) }
  const toggleVoice = (on: boolean) => { localStorage.setItem(KIOSK_VOICE_KEY, on ? '1' : '0'); setVoice(on) }

  if (mode === 'kiosk') return <Kiosk clinic={clinic} onHold={menu} />
  if (mode === 'board') {
    return (
      <>
        <div className="k-corner" aria-hidden="true"
          onPointerDown={() => { hold.current = window.setTimeout(menu, 3000) }}
          onPointerUp={() => clearTimeout(hold.current)} onPointerLeave={() => clearTimeout(hold.current)} />
        {board.err && <div className="alert hard" style={{ margin: 0 }}>เชื่อมต่อไม่ได้: {board.err} (ระบบจะลองใหม่เอง)</div>}
        <Board full rows={board.rows} title={board.clinic} mins={board.mins} />
      </>
    )
  }

  return (
    <main className="screens">
      <h1>ตั้งค่าเครื่องแสดงผล</h1>
      <p className="mut">{clinic} · {staff.display_name} · บัญชีนี้เห็นได้แค่หมายเลขคิว ไม่เห็นชื่อหรือข้อมูลผู้ป่วย</p>
      <div className="screens-pick">
        <button onClick={() => choose('board')}>
          <Monitor size={56} aria-hidden="true" />
          <b>จอเรียกคิว</b>
          <span>ทีวีหน้าห้องรอ แสดงหมายเลขคิวของแต่ละจุด พร้อมเสียงประกาศ</span>
        </button>
        <button onClick={() => choose('kiosk')}>
          <IdCard size={56} aria-hidden="true" />
          <b>ตู้ Kiosk รับบัตรคิว</b>
          <span>ผู้ป่วยเก่ากรอกเลขบัตรประชาชนหรือ HN และปีเกิด แล้วรับบัตรคิว</span>
        </button>
      </div>
      <label className="radio"><input type="checkbox" checked={print} onChange={e => togglePrint(e.target.checked)} />
        พิมพ์บัตรคิวที่ตู้ Kiosk (เครื่องพิมพ์ความร้อน 80 มม.)</label>
      <label className="radio"><input type="checkbox" checked={voice} onChange={e => toggleVoice(e.target.checked)} />
        เสียงแนะนำที่ตู้ Kiosk (บอกขั้นตอนและหมายเลขคิว)</label>
      {reader.status !== 'off' || setup
        ? <ReaderSetup s={reader} />
        : <button className="link" onClick={() => setSetup(true)}>ใช้เครื่องอ่านบัตรประชาชนกับตู้นี้</button>}
      <p className="mut">กลับมาหน้านี้ได้โดยกดค้างมุมซ้ายบนของจอ 3 วินาที</p>
      <button onClick={() => void supabase.auth.signOut()}><LogOut size={18} aria-hidden="true" /> ออกจากระบบ</button>
    </main>
  )
}
