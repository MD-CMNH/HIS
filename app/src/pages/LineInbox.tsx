import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg } from '../lib/util'
import { Msg } from '../components/common'

interface M {
  id: number
  patient_id: string
  body: string
  from_patient: boolean
  created_at: string
  send_status: string
  last_error: string | null
  patients: { hn: string; full_name: string } | null
}

const STATUS: Record<string, string> = {
  pending: 'รอส่ง', sending: 'กำลังส่ง', sent: 'ส่งแล้ว', no_link: 'ยังไม่เชื่อม LINE', failed: 'ส่งไม่สำเร็จ', inbound: '',
}
const when = (s: string) => new Date(s).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Messages patients send to the LINE OA, with a reply box per patient
export default function LineInbox() {
  const { staff } = useApp()
  const [msgs, setMsgs] = useState<M[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 7 * 86400000).toISOString()
    const { data, error } = await supabase.from('line_messages')
      .select('id, patient_id, body, from_patient, created_at, send_status, last_error, patients(hn, full_name)')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(500)
    if (error) setErr(errMsg(error)); else { setErr(''); setMsgs(data as unknown as M[]) }
  }, [])
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 20000)
    return () => clearInterval(t)
  }, [load])

  // one row per patient who wrote in, newest first
  const threads: M[] = []
  for (const m of msgs) if (m.from_patient && !threads.some(t => t.patient_id === m.patient_id)) threads.push(m)
  const failed = msgs.filter(m => m.send_status === 'failed')
  const pending = msgs.filter(m => m.send_status === 'pending' || m.send_status === 'sending')

  return (
    <div className="two">
      <div>
        <h2>ข้อความจากผู้ป่วย</h2>
        <Msg err={err} />
        {threads.length === 0 && <p className="mut">ไม่มีข้อความใน 7 วันที่ผ่านมา</p>}
        <div className="list">
          {threads.map(t => (
            <button key={t.patient_id} className="item" aria-current={sel === t.patient_id} onClick={() => setSel(t.patient_id)}>
              <span className="q" style={{ fontSize: 15 }}>{when(t.created_at).split(' ').slice(-1)}</span>
              <span><b>{t.patients?.full_name}</b> <span className="mut">HN {t.patients?.hn}</span></span>
              <span className="mut">{t.body.slice(0, 60)}</span>
            </button>
          ))}
        </div>
        <div className="kpi" style={{ marginTop: 16 }}>
          <div><b>{pending.length}</b>รอส่ง</div>
          <div className={failed.length ? 'hi' : ''}><b>{failed.length}</b>ส่งไม่สำเร็จ (7 วัน)</div>
        </div>
        {pending.length > 0 && pending.every(m => Date.now() - new Date(m.created_at).getTime() > 5 * 60000) && (
          <div className="alert soft"><b>ข้อความค้างรอส่งเกิน 5 นาที</b>ตรวจว่าได้ใส่ LINE_CHANNEL_ACCESS_TOKEN ใน Supabase แล้ว</div>
        )}
        {staff.role === 'admin' && <LineMenuSetup />}
      </div>
      <div>
        {sel ? <Thread key={sel} patientId={sel} msgs={msgs.filter(m => m.patient_id === sel)} onSent={load} />
          : <p className="mut">เลือกผู้ป่วยเพื่ออ่านและตอบข้อความ</p>}
      </div>
    </div>
  )
}

function Thread({ patientId, msgs, onSent }: { patientId: string; msgs: M[]; onSent: () => void }) {
  const { staff } = useApp()
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    const { error } = await supabase.from('line_messages')
      .insert({ clinic_id: staff.clinic_id, patient_id: patientId, body: `${body}\n— ${staff.display_name}` })
    if (error) setErr(errMsg(error)); else { setText(''); setErr(''); onSent() }
  }
  const list = [...msgs].reverse()
  return (
    <>
      <h3>{list[0]?.patients?.full_name} <span className="mut">HN {list[0]?.patients?.hn}</span></h3>
      <div className="chat">
        {list.map(m => (
          <div key={m.id} className={'bub' + (m.from_patient ? '' : ' me')}>
            {m.body}
            <small>{when(m.created_at)}{!m.from_patient && STATUS[m.send_status] ? ' · ' + STATUS[m.send_status] : ''}
              {m.send_status === 'failed' && m.last_error ? ` (${m.last_error.slice(0, 60)})` : ''}</small>
          </div>
        ))}
      </div>
      <form onSubmit={send} className="row" style={{ marginTop: 12 }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="พิมพ์ตอบผู้ป่วย (ส่งทาง LINE)" style={{ flex: 1 }} maxLength={1000} />
        <button className="pri">ส่ง</button>
      </form>
      <p className="mut">ห้ามส่งผลตรวจหรือข้อมูลการรักษาละเอียดทาง LINE ให้นัดมาคุยที่คลินิกหรือโทรแทน</p>
      <Msg err={err} />
    </>
  )
}

// Admin: install the patient rich menu (public/line/richmenu.jpg) on the LINE OA
function LineMenuSetup() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  async function install() {
    setBusy(true); setErr(''); setOk('')
    try {
      const blob = await (await fetch('/line/richmenu.jpg')).blob()
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      const { data, error } = await supabase.functions.invoke('line-richmenu', { body: { image: btoa(bin) } })
      if (error) {
        const ctx = (error as { context?: Response }).context
        const msg = ctx ? ((await ctx.json().catch(() => null)) as { error?: string } | null)?.error : null
        throw new Error(msg || error.message)
      }
      setOk(`ติดตั้งเมนูแล้ว (${(data as { richMenuId: string }).richMenuId.slice(-6)}) ผู้ป่วยจะเห็นเมนูใหม่เมื่อเปิดแชทครั้งถัดไป`)
    } catch (e) {
      setErr(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <h3>เมนู LINE OA (ผู้ดูแลระบบ)</h3>
      <p className="mut">เมนูรูปภาพด้านล่างแชทของผู้ป่วย กดแล้วส่งคำสั่งเดียวกับที่พิมพ์ เช่น คิวของฉัน เช็คอิน จองนัด</p>
      <img src="/line/richmenu.jpg" alt="ตัวอย่างเมนู LINE: คิวของฉัน เช็คอิน จองนัด ยืนยันนัด เลื่อนนัด ยกเลิกนัด ช่วยเหลือ"
        style={{ width: '100%', maxWidth: 420, borderRadius: 12, border: '1px solid var(--line)', margin: '8px 0' }} />
      <Msg err={err} ok={ok} />
      <button className="pri" disabled={busy} onClick={() => void install()}>{busy ? 'กำลังติดตั้ง…' : 'ติดตั้ง / อัปเดตเมนู LINE'}</button>
    </section>
  )
}
