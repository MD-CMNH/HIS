import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/util'
import { Msg } from '../components/common'

interface Row { id: number; at: string; actor: string | null; action: string; table_name: string | null; patient_id: string | null; detail: unknown }
interface Inc { id: number; at: string; kind: string; detail: string }

const ACT: Record<string, string> = { view: 'เปิดดูข้อมูล', insert: 'เพิ่ม', update: 'แก้ไข', delete: 'ลบ' }

export default function Audit() {
  const [rows, setRows] = useState<Row[]>([])
  const [inc, setInc] = useState<Inc[]>([])
  const [hn, setHn] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')

  useEffect(() => {
    void (async () => {
      const [a, b] = await Promise.all([
        supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(300),
        supabase.from('incidents').select('*').order('at', { ascending: false }).limit(50),
      ])
      if (a.error) { setErr(errMsg(a.error)); return }
      const list = a.data as Row[]
      setRows(list); setInc((b.data ?? []) as Inc[])
      const ids = [...new Set(list.map(r => r.patient_id).filter(Boolean))] as string[]
      if (ids.length) {
        const p = await supabase.from('patients').select('id, hn').in('id', ids)
        setHn(Object.fromEntries((p.data ?? []).map(x => [x.id, x.hn])))
      }
    })()
  }, [])

  return (
    <>
      <Msg err={err} />
      <h2>เหตุการณ์ความเสี่ยง</h2>
      {inc.length === 0 ? <p className="mut">ไม่มี</p> : (
        <div className="list">{inc.map(i => (
          <div key={i.id} className="alert soft"><b>{i.kind === 'near_miss_identity' ? 'เกือบจ่ายยาผิดคน' : i.kind} · {new Date(i.at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}</b>{i.detail}</div>
        ))}</div>
      )}
      <h2 style={{ marginTop: 24 }}>บันทึกการเข้าถึงและแก้ไข (300 รายการล่าสุด)</h2>
      <p className="mut">แก้ไขหรือลบไม่ได้ ใช้ตรวจสอบตาม PDPA ว่าใครเปิดดูข้อมูลผู้ป่วยรายใดเมื่อไร</p>
      <div className="scroll"><table>
        <thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>ตาราง</th><th>ผู้ป่วย</th><th>รายละเอียด</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.id}>
            <td>{new Date(r.at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}</td>
            <td>{r.actor ?? '-'}</td>
            <td>{ACT[r.action.toLowerCase()] ?? r.action}</td>
            <td>{r.table_name}</td>
            <td>{r.patient_id ? 'HN ' + (hn[r.patient_id] ?? '…') : ''}</td>
            <td className="mut">{r.action === 'view' ? (r.detail as { context?: string })?.context : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}
