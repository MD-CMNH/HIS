import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg } from '../lib/util'
import { Barcode } from './Barcode'
import { PrepPick } from './Booking'
import { Msg } from './common'
import type { Appointment, Clinic, Patient } from '../lib/types'

// The appointment slip handed to the patient. The team's internal note is
// deliberately not on it.

const SIZE = {
  a4: { th: 'A4 (ใช้ครึ่งแผ่นบน)', page: 'size:A4;margin:10mm' },
  a5: { th: 'A5 แนวนอน', page: 'size:A5 landscape;margin:10mm' },
  roll: { th: 'กระดาษม้วน 80 มม.', page: 'margin:3mm' },
} as const
type Size = keyof typeof SIZE
const KEY = 'his.slipSize'

export function SlipButton({ id, link }: { id: string; link?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={link ? 'link' : undefined} onClick={() => setOpen(true)}>{link ? 'ใบนัด' : <><Printer size={18} aria-hidden="true" /> พิมพ์ใบนัด</>}</button>
    {open && <Slip id={id} onClose={() => setOpen(false)} />}
  </>
}

type Row = Appointment & { patients: Pick<Patient, 'hn' | 'full_name' | 'line_name'> }

function Slip({ id, onClose }: { id: string; onClose: () => void }) {
  const { policy, can } = useApp()
  const edit = can('reception', 'nurse', 'doctor', 'physio') // who may change an appointment
  const [d, setD] = useState<{ a: Row; clinic: Clinic; by: string } | null>(null)
  const [prep, setPrep] = useState('')
  const [err, setErr] = useState('')
  const [size, setSize] = useState<Size>(() => { const x = localStorage.getItem(KEY) ?? ''; return x in SIZE ? x as Size : 'a4' })

  useEffect(() => {
    let live = true
    void (async () => {
      const [a, c, st] = await Promise.all([
        supabase.from('appointments').select('*, patients(hn, full_name, line_name)').eq('id', id).single(),
        supabase.from('clinics').select('*').single(),
        supabase.from('staff').select('user_id, display_name'),
      ])
      if (!live) return
      const e = a.error ?? c.error
      if (e) { setErr(errMsg(e)); return }
      const row = a.data as unknown as Row
      setD({ a: row, clinic: c.data as Clinic, by: row.via === 'L' ? 'จองทาง LINE' : (st.data ?? []).find(x => x.user_id === row.created_by)?.display_name ?? '' })
      setPrep(row.prep ?? '')
    })()
    return () => { live = false }
  }, [id])

  const doPrint = async () => {
    if (!d) return
    const t = prep.trim() || null
    if (edit && t !== d.a.prep) { // keep what was printed, for reprints
      const { error } = await supabase.from('appointments').update({ prep: t }).eq('id', id)
      if (error) { setErr(errMsg(error)); return }
      setD({ ...d, a: { ...d.a, prep: t } })
    }
    window.print()
  }

  const a = d?.a, c = d?.clinic
  const day = a && new Date(a.appt_date + 'T00:00:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const todo = prep.split('\n').map(x => x.trim()).filter(Boolean)
  return createPortal(
    <div className="certmodal" role="dialog" aria-modal="true" aria-label="ใบนัด">
      <style>{`@media print{@page{${SIZE[size].page}}
        html,body{background:#fff!important}
        body>*:not(.certmodal){display:none!important}
        .certmodal{position:static!important;overflow:visible!important;padding:0!important;background:none!important}
        .certmodal>*:not(.slip){display:none!important}}`}</style>
      <div className="certbar pn-bar">
        <label>ขนาดกระดาษ<select value={size} onChange={e => { const s = e.target.value as Size; localStorage.setItem(KEY, s); setSize(s) }}>{Object.entries(SIZE).map(([k, x]) => <option key={k} value={k}>{x.th}</option>)}</select></label>
        <span className="row">
          <button className="pri" disabled={!d} onClick={() => void doPrint()}><Printer size={18} aria-hidden="true" /> พิมพ์</button>
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
        {edit && <div className="slip-prep"><PrepPick value={prep} onChange={setPrep} /></div>}
      </div>
      <Msg err={err} />
      {a && c && (
        <article className={'slip' + (size === 'roll' ? ' roll' : '')}>
          <header>
            <div>
              <b className="slip-clinic">{c.name}</b>
              {c.address && <div>{c.address}</div>}
              {c.phone && <div>โทร {c.phone}</div>}
            </div>
            <h1>ใบนัด</h1>
          </header>
          <div className="slip-who">
            <div><b className="slip-name">{a.patients.full_name}</b><div>HN <b>{a.patients.hn}</b></div></div>
            <Barcode value={a.patients.hn} height={40} />
          </div>
          <div className="slip-when"><b>{day}</b><b className="slip-time">เวลา {a.appt_time.slice(0, 5)} น.</b></div>
          <div className="slip-body">
            <div>
              {a.reason && <p><b>นัดเพื่อ:</b> {a.reason}</p>}
              {todo.length > 0 && <><p><b>การเตรียมตัวก่อนมา</b></p><ul>{todo.map(x => <li key={x}>{x}</li>)}</ul></>}
            </div>
            <div>
              <p><b>เมื่อถึงวันนัด</b></p>
              <ul>
                <li>นำใบนัดและบัตรประชาชนหรือพาสปอร์ตมาด้วย</li>
                {policy && <li>เช็คอินได้ตั้งแต่ {policy.early_min} นาทีก่อนเวลานัด ถ้าเลยเวลานัดเกิน {policy.grace_min} นาที คิวนัดจะถูกคืน</li>}
                <li>มาไม่ได้หรือต้องการเลื่อน โปรดแจ้งล่วงหน้า{c.phone && <> โทร <span style={{ whiteSpace: 'nowrap' }}>{c.phone}</span></>}{a.patients.line_name ? ' หรือกดเลื่อนนัดใน LINE ของคลินิก' : ''}</li>
                <li>อาการแย่ลงก่อนวันนัด มาพบแพทย์ได้ทันที ฉุกเฉินโทร 1669</li>
              </ul>
            </div>
          </div>
          {d.by && <footer>ผู้นัด: {d.by}</footer>}
        </article>
      )}
    </div>,
    document.body,
  )
}
