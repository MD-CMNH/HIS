import { useCallback, useEffect, useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, thDate } from '../lib/util'
import { Msg } from './common'

interface Link { id: number; display_name: string | null; is_proxy: boolean; created_at: string }

const OA_ID = import.meta.env.VITE_LINE_OA_ID as string | undefined // e.g. @123abcde

// Link a patient (or a relative) to the clinic's LINE OA with a one-time code
export default function LineLinks({ patientId }: { patientId: string }) {
  const { can } = useApp()
  const [links, setLinks] = useState<Link[]>([])
  const [code, setCode] = useState<{ code: string; proxy: boolean; until: number } | null>(null)
  const [err, setErr] = useState('')
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    const { data } = await supabase.from('line_links').select('id, display_name, is_proxy, created_at')
      .eq('patient_id', patientId).order('created_at')
    setLinks((data ?? []) as Link[])
  }, [patientId])
  useEffect(() => { void load() }, [load])

  // refresh while a code is showing, so the new link appears once the patient sends it
  useEffect(() => {
    if (!code) return
    const t = setInterval(() => { tick(x => x + 1); void load() }, 5000)
    return () => clearInterval(t)
  }, [code, load])

  const make = async (proxy: boolean) => {
    setErr('')
    const { data, error } = await supabase.rpc('line_new_code', { p_patient: patientId, p_proxy: proxy })
    if (error) setErr(errMsg(error)); else setCode({ code: data as string, proxy, until: Date.now() + 15 * 60000 })
  }
  const unlink = async (l: Link) => {
    if (!confirm(`ยกเลิกการเชื่อม LINE "${l.display_name ?? 'LINE'}"? จะไม่ได้รับข้อความแจ้งอีก`)) return
    const { error } = await supabase.from('line_links').delete().eq('id', l.id)
    if (error) setErr(errMsg(error)); else void load()
  }

  const left = code ? Math.max(0, Math.ceil((code.until - Date.now()) / 60000)) : 0
  const editor = can('reception', 'nurse', 'doctor')

  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <b>LINE</b>
      {links.length === 0 && <p className="mut">ยังไม่ได้เชื่อม LINE ผู้ป่วยจะไม่ได้รับแจ้งนัดและคิว</p>}
      {links.map(l => (
        <div key={l.id} className="row" style={{ justifyContent: 'space-between' }}>
          <span className="row" style={{ gap: 6, display: 'inline-flex' }}><CircleCheck size={18} color="var(--ok)" aria-hidden="true" /> {l.display_name ?? 'LINE'} {l.is_proxy ? '(ญาติ/ผู้ดูแล)' : '(ผู้ป่วยเอง)'} <span className="mut">· {thDate(l.created_at)}</span></span>
          {editor && <button className="link" onClick={() => unlink(l)}>ยกเลิกการเชื่อม</button>}
        </div>
      ))}
      {editor && (
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => make(false)}>รหัสเชื่อม LINE ผู้ป่วย</button>
          <button onClick={() => make(true)}>รหัสเชื่อม LINE ญาติ</button>
        </div>
      )}
      {code && left > 0 && (
        <div className="ticket" style={{ marginTop: 10 }}>
          <span className="big" aria-label="รหัสเชื่อม LINE">{code.code}</span>
          <span>
            {code.proxy ? 'ให้ญาติ' : 'ให้ผู้ป่วย'}เพิ่มเพื่อน LINE คลินิก{OA_ID ? ` (${OA_ID})` : ''} แล้วส่งรหัสนี้ในแชท<br />
            ใช้ได้ 1 ครั้ง หมดอายุในอีก {left} นาที
            {OA_ID && <><br /><a href={`https://line.me/R/ti/p/${encodeURIComponent(OA_ID)}`} target="_blank" rel="noreferrer">เปิดลิงก์เพิ่มเพื่อน</a></>}
          </span>
        </div>
      )}
      <Msg err={err} />
    </div>
  )
}
