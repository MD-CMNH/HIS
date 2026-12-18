import { IdCard, Monitor } from 'lucide-react'

// For reception/admin: how the screen devices work, and a test run of the
// kiosk on this computer (uses this staff account; real devices sign in
// with a 'display' account that can see queue numbers only).
export default function KioskSetup() {
  return (
    <div className="stack">
      <div className="panel">
        <h2><IdCard size={20} aria-hidden="true" /> ตู้ Kiosk รับบัตรคิว</h2>
        <p>ผู้ป่วยที่มีประวัติแล้วกรอกเลขบัตรประชาชน 13 หลักและปีเกิด (พ.ศ.) แล้วได้คิวช่องทาง K ทันที ถ้ามีนัดวันนี้ระบบเช็คอินนัดให้
          ถ้ามีคิวค้างอยู่แล้วจะได้หมายเลขเดิม หน้าจอและบัตรคิวไม่แสดงชื่อผู้ป่วย ผู้ป่วยใหม่ยังต้องลงทะเบียนที่เคาน์เตอร์ (ต้องซักประวัติแพ้ยา)</p>
        <p className="mut">กรอกผิดเกิน 8 ครั้งใน 5 นาที ตู้จะพักการออกคิวชั่วคราว · ถ้าไม่มีคนแตะ 45 วินาที เลขที่กรอกค้างจะถูกล้าง</p>
        <a className="btn pri" href="#/kiosk-run">ทดลองตู้ Kiosk บนเครื่องนี้</a>
        <p className="mut">ออกจากโหมดทดลอง: กดค้างมุมซ้ายบนของจอ 3 วินาที</p>
      </div>
      <div className="panel">
        <h2><Monitor size={20} aria-hidden="true" /> ติดตั้งเครื่องจริง</h2>
        <ol>
          <li>ขอบัญชี <b>จอแสดงผล</b> จากผู้ดูแลระบบ (1 บัญชีใช้ได้หลายเครื่อง) บัญชีนี้เห็นได้แค่หมายเลขคิว ไม่เห็นข้อมูลผู้ป่วย</li>
          <li>เปิดเว็บระบบบนเครื่อง เข้าสู่ระบบด้วยบัญชีจอแสดงผล แล้วเลือก <b>จอเรียกคิว</b> หรือ <b>ตู้ Kiosk</b> เครื่องจะจำโหมดไว้</li>
          <li>จอเรียกคิว: ติ๊ก “ประกาศเสียง” หนึ่งครั้งหลังเปิดเครื่อง (เบราว์เซอร์ต้องการการแตะก่อนเล่นเสียง)</li>
          <li>ตู้ Kiosk: ใช้จอสัมผัส + เครื่องพิมพ์ความร้อน 80 มม. เปิด Chrome แบบล็อกจอและพิมพ์ทันทีด้วย <code>--kiosk --kiosk-printing</code></li>
          <li>เครื่องอ่านบัตรประชาชนที่ตั้งเป็นโหมดคีย์บอร์ด (พิมพ์เลขบัตรออกมาเอง) ใช้กับตู้ได้เลย</li>
        </ol>
      </div>
    </div>
  )
}
