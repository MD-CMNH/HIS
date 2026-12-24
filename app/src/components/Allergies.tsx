import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, thDateTime } from '../lib/util'
import { agentName } from '../lib/patientId'
import type { Allergy, Patient } from '../lib/types'

/** Drug group, a drug on the list, or typed by hand ('t:…') */
export function AgentPicker({ value, onChange }: { value: string; onChange: (agent: string) => void }) {
  const { drugs, groups } = useApp()
  const free = value.startsWith('t:')
  return (
    <div>
      <label>ยา / กลุ่มยาที่แพ้
        <select value={free ? 't:' : value} onChange={e => onChange(e.target.value)}>
          <option value="">— เลือก —</option>
          <option value="t:">ไม่มีในรายการ (พิมพ์เอง)</option>
          <optgroup label="กลุ่มยา">{groups.filter(g => g.code !== 'other').map(g => <option key={g.code} value={'g:' + g.code}>{g.name}</option>)}</optgroup>
          <optgroup label="ยาเฉพาะตัว">{drugs.map(d => <option key={d.id} value={'d:' + d.code}>{d.name}</option>)}</optgroup>
        </select>
      </label>
      {free && <label style={{ marginTop: 8 }}>ชื่อยาหรือสิ่งที่แพ้
        <input value={value.slice(2)} maxLength={100} onChange={e => onChange('t:' + e.target.value)} placeholder="เช่น Phenytoin, สารทึบรังสี" />
        <span className="mut">ระบบจะแสดงเตือนทุกครั้งที่สั่งยา แต่ห้ามสั่งอัตโนมัติให้ไม่ได้ ถ้ามีในรายการให้เลือกจากรายการ</span>
      </label>}
    </div>
  )
}
export const agentOk = (a: string) => a.length > 2 && a.slice(2).trim().length > 0

interface Log { id: number; action: 'add' | 'remove' | 'none'; agent: string | null; reaction: string | null; reason: string | null; by_name: string | null; at: string }
const ACT_TH = { add: 'เพิ่ม', remove: 'นำออก', none: 'ยืนยันว่าไม่แพ้ยา' } as const

/** Add or take out allergies of a registered patient. Not a <form>: it also opens inside pages that have one. */
export function AllergyEditor({ p, rows, onChange, onClose }: { p: Patient; rows: Allergy[]; onChange: () => void; onClose: () => void }) {
  const { drugs, groups, can } = useApp()
  const [agent, setAgent] = useState('')
  const [reaction, setReaction] = useState('')
  const [out, setOut] = useState<{ id: number; why: string } | null>(null)
  const [log, setLog] = useState<Log[]>([])
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [warn, setWarn] = useState('')
  const [busy, setBusy] = useState(false)
  const clinical = can('nurse', 'doctor', 'pharmacist')

  const loadLog = useCallback(async () => {
    const { data } = await supabase.from('patient_allergy_log').select('*').eq('patient_id', p.id).order('at', { ascending: false }).order('id', { ascending: false }).limit(30)
    setLog((data ?? []) as Log[])
  }, [p.id])
  useEffect(() => { void loadLog() }, [loadLog])

  const run = async (q: PromiseLike<{ data: unknown; error: unknown }>, done: string) => {
    setBusy(true); setErr(''); setOk(''); setWarn('')
    const { data, error } = await q
    setBusy(false)
    if (error) { setErr(errMsg(error)); return }
    setOk(done); setAgent(''); setReaction(''); setOut(null)
    if (typeof data === 'string' && data) setWarn(data)
    onChange(); void loadLog()
  }

  return (
    <div className="panel" style={{ marginTop: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>ประวัติแพ้ยา HN {p.hn}</b><button type="button" className="link" onClick={onClose}>ปิด</button>
      </div>
      {rows.map(a => (
        <div key={a.id} style={{ marginTop: 8 }}>
          <div className="row"><b>{agentName(a.agent, drugs, groups)}</b><span>{a.reaction}</span>
            {clinical && out?.id !== a.id && <button type="button" className="link" onClick={() => setOut({ id: a.id, why: '' })}>นำออก</button>}</div>
          {out?.id === a.id && (
            <div className="row">
              <label style={{ flex: 1 }}>เหตุผลที่นำออก<input autoFocus value={out.why} onChange={e => setOut({ id: a.id, why: e.target.value })} placeholder="เช่น บันทึกผิดคน, ทดสอบแล้วไม่แพ้" /></label>
              <button type="button" disabled={busy || out.why.trim().length < 3} style={{ alignSelf: 'end' }}
                onClick={() => void run(supabase.rpc('remove_allergy', { p_id: a.id, p_reason: out.why }), 'นำรายการออกแล้ว')}>ยืนยันนำออก</button>
              <button type="button" className="link" style={{ alignSelf: 'end' }} onClick={() => setOut(null)}>ไม่นำออก</button>
            </div>
          )}
        </div>
      ))}
      {!rows.length && p.allergy_status === 'yes' && (
        <div className="alert soft" style={{ marginTop: 8 }}>ยังไม่ได้ระบุว่าแพ้ยาอะไร เพิ่มรายการด้านล่าง
          {clinical && <> หรือถ้าซักซ้ำแล้วไม่แพ้ยา <button type="button" disabled={busy}
            onClick={() => { if (confirm(`ยืนยันว่าซักประวัติซ้ำแล้ว ${p.full_name} ไม่มีประวัติแพ้ยา`)) void run(supabase.rpc('confirm_no_allergy', { p_patient: p.id }), 'บันทึกว่าไม่มีประวัติแพ้ยาแล้ว') }}>ยืนยันว่าไม่แพ้ยา</button></>}
        </div>
      )}
      <div className="g" style={{ marginTop: 12 }}>
        <AgentPicker value={agent} onChange={setAgent} />
        <label>อาการ<input value={reaction} onChange={e => setReaction(e.target.value)} placeholder="เช่น ผื่น, หน้าบวม, หายใจลำบาก" /></label>
      </div>
      {err && <div className="alert hard" role="alert">{err}</div>}
      {ok && <div className="alert ok" role="status">{ok}</div>}
      {warn && <div className="alert hard" role="alert"><b>มียาที่แพ้ในใบสั่งยาที่ยังไม่ได้จ่าย</b>{warn} แจ้งแพทย์และห้องยาให้เปลี่ยนยา ระบบจะไม่ให้จ่ายยานี้</div>}
      <button type="button" className="pri" style={{ marginTop: 8 }} disabled={busy || !agentOk(agent) || !reaction.trim()}
        onClick={() => void run(supabase.rpc('add_allergy', { p_patient: p.id, p_agent: agent, p_reaction: reaction }), 'เพิ่มประวัติแพ้ยาแล้ว')}>+ เพิ่มรายการแพ้</button>
      {log.length > 0 && <details style={{ marginTop: 12 }}><summary>ประวัติการแก้ไข ({log.length})</summary>
        <ul>{log.map(l => <li key={l.id}>{ACT_TH[l.action]}{l.agent && ` ${agentName(l.agent, drugs, groups)} (${l.reaction})`}{l.reason && ` เหตุผล: ${l.reason}`}
          <span className="mut"> · {l.by_name} {thDateTime(l.at)}</span></li>)}</ul></details>}
    </div>
  )
}
