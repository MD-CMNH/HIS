import { useState } from 'react'
import { IdCard } from 'lucide-react'
import { READER_ERR, READER_FILE, READER_VERSION, setReader, useCardReader, type ReaderState } from '../lib/cardReader'

const TEXT: Record<ReaderState['status'], string> = {
  off: '', connecting: 'กำลังเชื่อมเครื่องอ่านบัตร…', offline: 'ติดต่อโปรแกรมอ่านบัตรไม่ได้',
  no_reader: 'ไม่พบเครื่องอ่านบัตร ตรวจสาย USB', empty: 'พร้อมอ่านบัตร เสียบบัตรประชาชนได้เลย',
  reading: 'กำลังอ่านบัตร อย่าเพิ่งดึงออก…', ready: 'อ่านบัตรแล้ว', error: '',
}

export const readerText = (s: ReaderState) => s.status === 'error' ? READER_ERR[s.error ?? ''] ?? READER_ERR.read_failed : TEXT[s.status]

/** Reader status line on the registration page; opens the setup steps when something is missing */
export function ReaderBar() {
  const s = useCardReader()
  const [open, setOpen] = useState(false)
  if (s.status === 'off' && !open) {
    return <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => setOpen(true)}>
      <IdCard size={18} aria-hidden="true" /> เชื่อมเครื่องอ่านบัตรประชาชน</button>
  }
  const bad = s.status === 'offline' || s.status === 'no_reader' || s.status === 'error'
  const old = !!s.version && s.version !== READER_VERSION
  return (
    <div style={{ marginTop: 8 }}>
      {s.status !== 'off' && (
        <div className="row" role="status">
          <span className={'chip' + (bad ? ' bad' : s.status === 'ready' || s.status === 'empty' ? ' ok' : '')}><IdCard size={16} aria-hidden="true" /> {readerText(s)}</span>
          <button type="button" className="link" onClick={() => setOpen(!open)}>{open ? 'ซ่อน' : s.status === 'offline' ? 'วิธีแก้' : 'ตั้งค่า'}</button>
        </div>
      )}
      {old && <p className="mut">โปรแกรมอ่านบัตรมีรุ่นใหม่ {READER_VERSION} <a href={READER_FILE} download>ดาวน์โหลด</a> แล้วเปิดติดตั้งทับได้เลย</p>}
      {open && <ReaderSetup s={s} onClose={() => setOpen(false)} />}
    </div>
  )
}

export function ReaderSetup({ s, onClose }: { s: ReaderState; onClose?: () => void }) {
  return (
    <div className="panel" style={{ marginTop: 8 }}>
      <h3 style={{ marginTop: 0 }}>ติดตั้งเครื่องอ่านบัตรบนเครื่องนี้</h3>
      <ol style={{ paddingInlineStart: 20 }}>
        <li>เสียบเครื่องอ่านบัตรแบบ USB (มาตรฐาน PC/SC) ใช้ได้กับ Windows 10 หรือ 11</li>
        <li><a href={READER_FILE} download>ดาวน์โหลดโปรแกรมอ่านบัตร</a> แล้วเปิดไฟล์ กด Yes (ใช่) เพื่อติดตั้ง ทำครั้งเดียว
          <br /><span className="mut">Windows อาจเตือน "Windows protected your PC" เพราะโปรแกรมของคลินิกยังไม่มีลายเซ็นดิจิทัล กด More info แล้ว Run anyway</span></li>
        <li>กดปุ่มเชื่อมด้านล่าง ถ้าเบราว์เซอร์ถามขอเข้าถึงอุปกรณ์หรือแอปในเครื่อง ให้กด <b>อนุญาต (Allow)</b>
          <br /><span className="mut">เคยกดไม่อนุญาตไป: กดไอคอนหน้าที่อยู่เว็บ เปลี่ยนสิทธิ์นี้เป็นอนุญาต แล้วโหลดหน้าใหม่</span></li>
      </ol>
      <div className="row">
        {s.status === 'off'
          ? <button type="button" className="pri" onClick={() => setReader(true)}>เชื่อมเครื่องอ่านบัตร</button>
          : <button type="button" onClick={() => setReader(false)}>เลิกใช้บนเครื่องนี้</button>}
        {onClose && <button type="button" className="link" onClick={onClose}>ปิด</button>}
      </div>
      {s.status !== 'off' && <p role="status">สถานะ: <b>{readerText(s)}</b></p>}
      <p className="mut">โปรแกรมอ่านเฉพาะเลขบัตร ชื่อ วันเกิด เพศ และวันหมดอายุ ไม่อ่านที่อยู่และรูป ไม่บันทึกลงเครื่อง</p>
    </div>
  )
}
