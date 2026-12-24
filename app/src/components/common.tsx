import { useEffect, useState } from 'react'
import { Megaphone } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, minsSince, RIGHTS_TH, STATION_TH } from '../lib/util'
import { agentName, ageTh, docBadge, NO_ID_TH } from '../lib/patientId'
import { AllergyEditor } from './Allergies'
import type { Allergy, Patient, QueueRow, VisitStatus } from '../lib/types'

export function Msg({ err, ok }: { err?: string; ok?: string }) {
  if (err) return <div className="alert hard" role="alert">{err}</div>
  if (ok) return <div className="alert ok" role="status">{ok}</div>
  return null
}

export function Esi({ n }: { n: number | null }) {
  if (!n) return null
  return <span className={'esi e' + n}>ESI {n}</span>
}

export function VisitList({ status, selected, onSelect }: {
  status: VisitStatus; selected: string | null; onSelect: (v: QueueRow) => void
}) {
  const { queue } = useApp()
  const rows = queue.filter(q => q.status === status).sort((a, b) => a.ahead - b.ahead)
  if (!rows.length) return <p className="mut">ไม่มีผู้ป่วยรอ</p>
  return (
    <div className="list">
      {rows.map(v => (
        <button key={v.id} className="item" aria-current={v.id === selected} onClick={() => onSelect(v)}>
          <span className="q">{v.queue_no}</span>
          <span><b>{v.full_name}</b> <Esi n={v.esi} /></span>
          <span className="mut">HN {v.hn} · รอ {minsSince(v.status_at)} นาที{v.called_at ? ' · เรียกแล้ว' : ''}</span>
        </button>
      ))}
    </div>
  )
}

export function usePicked(status: VisitStatus) {
  const { queue } = useApp()
  const [id, setId] = useState<string | null>(null)
  const v = queue.find(q => q.id === id && q.status === status) ?? null
  return { v, pick: (r: QueueRow) => setId(r.id), clear: () => setId(null) }
}

// Patient identity banner: name, HN, age, rights and allergies in red.
// Opening it writes a 'view' entry to the audit log (PDPA access trail).
export function PatientBanner({ patientId, context, visit }: { patientId: string; context: string; visit?: QueueRow }) {
  const { drugs, groups, can } = useApp()
  const [edit, setEdit] = useState(false)
  const [tick, setTick] = useState(0) // after an allergy change
  const [p, setP] = useState<Patient | null>(null)
  const [al, setAl] = useState<Allergy[]>([])
  const [meds, setMeds] = useState<number[]>([])
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    void (async () => {
      const [a, b, c] = await Promise.all([
        supabase.from('patients').select('*').eq('id', patientId).single(),
        supabase.from('patient_allergies').select('*').eq('patient_id', patientId),
        supabase.from('patient_meds').select('drug_id').eq('patient_id', patientId),
      ])
      if (!live) return
      if (a.error) { setErr(errMsg(a.error)); return }
      setP(a.data as Patient); setAl((b.data ?? []) as Allergy[]); setMeds((c.data ?? []).map(x => x.drug_id as number))
      if (!tick) await supabase.rpc('log_patient_view', { p_patient: patientId, p_context: context })
    })()
    return () => { live = false }
  }, [patientId, context, tick])

  if (err) return <Msg err={err} />
  if (!p) return <div className="ban mut">กำลังโหลด…</div>

  return (
    <div className="ban">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          {visit && <span className="qbig">{visit.queue_no}</span>}
          <span className="nm">{p.full_name}</span>
        </div>
        {visit && <Esi n={visit.esi} />}
      </div>
      <div className="mut">
        HN {p.hn} · {p.sex === 'F' ? 'หญิง' : 'ชาย'} {ageTh(p)} ปี · สิทธิ {RIGHTS_TH[p.rights]}
        {p.phone ? ' · โทร ' + p.phone : ''}{p.line_name ? ' · LINE: ' + p.line_name + (p.line_proxy ? ' (ญาติ)' : '') : ''}
      </div>
      <div className="chips">
        {docBadge(p) && <span className="chip warn">{docBadge(p)}{p.no_id_reason && p.no_id_reason !== 'stateless' ? ': ' + NO_ID_TH[p.no_id_reason] : ''}</span>}
        {p.allergy_status === 'none'
          ? <span className="chip ok">ไม่มีประวัติแพ้ยา (ซักแล้ว)</span>
          : al.length
            ? al.map(a => <span key={a.id} className="chip bad">⚠ แพ้ {agentName(a.agent, drugs, groups)}: {a.reaction}</span>)
            : <span className="chip bad">⚠ มีประวัติแพ้ยา แต่ยังไม่ได้ระบุยา ตรวจสอบก่อนสั่งหรือจ่ายยา</span>}
        {meds.map(m => <span key={m} className="chip">ยาประจำ: {drugs.find(d => d.id === m)?.name ?? m}</span>)}
        {!edit && can('reception', 'nurse', 'doctor', 'pharmacist') && <button type="button" className="link" onClick={() => setEdit(true)}>แก้ประวัติแพ้ยา</button>}
      </div>
      {edit && <AllergyEditor p={p} rows={al} onChange={() => setTick(t => t + 1)} onClose={() => setEdit(false)} />}
    </div>
  )
}

export function CallButton({ v }: { v: QueueRow }) {
  const [err, setErr] = useState('')
  const call = async () => {
    const { error } = await supabase.from('visits').update({ called_at: new Date().toISOString() }).eq('id', v.id)
    setErr(error ? errMsg(error) : '')
  }
  return (
    <>
      <button type="button" className="mint" onClick={call}>
        <Megaphone size={18} aria-hidden="true" /> เรียกคิว {v.queue_no} ที่{STATION_TH[v.status] ?? ''}{v.called_at ? ' อีกครั้ง' : ''}
      </button>
      {v.has_line && <span className="mut"> ส่ง LINE ให้ผู้ป่วยด้วย</span>}
      <Msg err={err} />
    </>
  )
}
