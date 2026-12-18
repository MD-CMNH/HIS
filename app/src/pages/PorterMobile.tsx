import { useEffect, useState } from 'react'
import { BellRing, CircleCheck, MessageCircle, Power } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, thTime } from '../lib/util'
import {
  ACTIVE, EQUIP_TH, jobCode, NEED_TH, NEXT, place, sortJobs, useNow, usePorterData, waitMin,
  type Job, type PorterData,
} from '../lib/porter'
import { Msg } from '../components/common'
import { Prio, Timeline } from '../components/porter/parts'

const OA_ID = import.meta.env.VITE_LINE_OA_ID as string | undefined

// Phone screen for porters: duty switch, my jobs with big step buttons, jobs to accept
export default function PorterMobile() {
  const { staff } = useApp()
  const data = usePorterData(false)
  const now = useNow()
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const me = staff.user_id
  const onDuty = data.duty.find(d => d.user_id === me)?.on_duty ?? false
  const mine = data.jobs.filter(j => ACTIVE.includes(j.status) && data.jobStaff.some(s => s.job_id === j.id && s.user_id === me)).sort(sortJobs)
  const open = data.jobs.filter(j => j.status === 'requested').sort(sortJobs)
  const doneToday = data.jobs.filter(j => j.status === 'completed' && j.completed_at && now - new Date(j.completed_at).getTime() < 16 * 3600000
    && data.jobStaff.some(s => s.job_id === j.id && s.user_id === me)).length

  const run = async (fn: string, args: Record<string, unknown>) => {
    const { data: r, error } = await supabase.rpc(fn, args)
    if (error) { setErr(errMsg(error)); setOk('') } else { setErr(''); setOk(typeof r === 'string' ? r : ''); await data.reload() }
  }

  return (
    <div className="pm">
      <div className={'panel duty ' + (onDuty ? 'on' : '')}>
        <div>
          <b>{onDuty ? 'อยู่ในเวร' : 'นอกเวร'}</b>
          <span className="mut">{onDuty ? `รับงานใหม่ทาง LINE และหน้านี้ · ปิดงานวันนี้ ${doneToday} งาน` : 'เข้าเวรเพื่อรับแจ้งงานใหม่'}</span>
        </div>
        <button className={onDuty ? '' : 'pri'} onClick={() => void run('porter_set_duty', { p_on: !onDuty })}>
          <Power size={18} aria-hidden="true" /> {onDuty ? 'ออกเวร' : 'เข้าเวร'}
        </button>
      </div>
      <Msg err={err || data.err} ok={ok} />

      <h2>งานของฉัน</h2>
      {!mine.length && <p className="mut">ไม่มีงานที่ต้องทำ</p>}
      {mine.map(j => <MyJob key={j.id} j={j} data={data} run={run} />)}

      <h2 style={{ marginTop: 20 }}>งานรอรับ <span className="cnt">{open.length}</span></h2>
      {!open.length && <p className="mut">ไม่มีงานรอ</p>}
      <div className="list">
        {open.map(j => (
          <div key={j.id} className={'job ' + j.priority}>
            <span className="row" style={{ justifyContent: 'space-between' }}><b>{jobCode(j.job_no)}</b><Prio p={j.priority} /></span>
            <span className="route">{place(data.locs, j.from_id, j.from_detail)} → {place(data.locs, j.to_id, j.to_detail)}</span>
            <span className="mut">
              {EQUIP_TH[j.equipment]}{j.porters_needed > 1 ? ` · ${j.porters_needed} คน` : ''}
              {' · '}{j.due_at && new Date(j.due_at).getTime() > now ? `รับเวลา ${thTime(j.due_at)}` : `รอ ${waitMin(j, now)} นาที`}
            </span>
            <button className="pri big" onClick={() => void run('porter_accept', { p_job: j.id })}><BellRing size={20} aria-hidden="true" /> รับงานนี้</button>
          </div>
        ))}
      </div>

      <LineLink />
    </div>
  )
}

function MyJob({ j, data, run }: { j: Job; data: PorterData; run: (fn: string, a: Record<string, unknown>) => Promise<void> }) {
  const next = NEXT[j.status]
  const free = data.equip.filter(e => e.active && e.kind === j.equipment && (e.status === 'available' || e.id === j.equipment_id))
  const [eq, setEq] = useState<string>(j.equipment_id ? String(j.equipment_id) : '')
  const pickEq = j.equipment !== 'walk' && ['assigned', 'at_pickup'].includes(j.status)
  const needEq = pickEq && j.status === 'at_pickup' && !j.equipment_id && !eq
  return (
    <div className={'panel myjob ' + j.priority}>
      <div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{jobCode(j.job_no)}</h3><Prio p={j.priority} /></div>
      <Timeline j={j} />
      <dl className="dl">
        <dt>รับที่</dt><dd><b>{place(data.locs, j.from_id, j.from_detail)}</b></dd>
        <dt>ส่งที่</dt><dd><b>{place(data.locs, j.to_id, j.to_detail)}</b></dd>
        {j.patient_label && <><dt>ผู้ป่วย</dt><dd>{j.patient_label}<br /><small className="mut">ตรวจชื่อและ HN กับป้ายข้อมือก่อนเคลื่อนย้าย</small></dd></>}
        <dt>อุปกรณ์</dt><dd>{EQUIP_TH[j.equipment]}{j.porters_needed > 1 ? ` · ${j.porters_needed} คน` : ''}</dd>
        {j.needs.length > 0 && <><dt>ต้องดูแล</dt><dd>{j.needs.map(n => <span key={n} className="chip warn">{NEED_TH[n]}</span>)}</dd></>}
        {j.note && <><dt>หมายเหตุ</dt><dd>{j.note}</dd></>}
      </dl>
      {pickEq && (
        <label>เลือก{EQUIP_TH[j.equipment]}
          <select value={eq} onChange={e => setEq(e.target.value)}>
            <option value="">{free.length ? 'เลือกคันที่ใช้' : 'ไม่มีว่าง'}</option>
            {free.map(e => <option key={e.id} value={e.id}>{e.code}</option>)}
          </select>
        </label>
      )}
      {next && (
        <button className="pri big" disabled={needEq}
          onClick={() => void run('porter_step', { p_job: j.id, p_to: next.to, p_equipment: pickEq && eq && Number(eq) !== j.equipment_id ? Number(eq) : null })}>
          {next.th}
        </button>
      )}
      {needEq && <p className="mut">เลือกอุปกรณ์ก่อนเริ่มเคลื่อนย้าย</p>}
      {j.status === 'assigned' && <button className="link" onClick={() => void run('porter_release', { p_job: j.id })}>คืนงาน (ให้คนอื่นรับ)</button>}
    </div>
  )
}

// Link this porter's LINE so new jobs arrive as LINE messages with an accept button
function LineLink() {
  const { staff } = useApp()
  const [linked, setLinked] = useState<string | null | undefined>(undefined)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const load = async () => {
    const { data, error } = await supabase.from('staff_line_links').select('display_name').eq('user_id', staff.user_id).maybeSingle()
    if (error) setErr(errMsg(error)); else setLinked(data ? (data.display_name as string | null) ?? 'LINE' : null)
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => {
    const { data, error } = await supabase.rpc('staff_line_new_code')
    if (error) setErr(errMsg(error)); else { setErr(''); setCode(data as string) }
  }
  const unlink = async () => {
    const { error } = await supabase.from('staff_line_links').delete().eq('user_id', staff.user_id)
    if (error) setErr(errMsg(error)); else { setCode(''); void load() }
  }
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h3><MessageCircle size={18} aria-hidden="true" /> แจ้งงานทาง LINE</h3>
      <Msg err={err} />
      {linked === undefined ? <p className="mut">กำลังโหลด…</p> : linked ? (
        <>
          <p><CircleCheck size={18} aria-hidden="true" style={{ verticalAlign: '-3px', color: 'var(--ok)' }} /> เชื่อมกับ LINE "{linked}" แล้ว</p>
          <button className="link" onClick={() => void unlink()}>ยกเลิกการเชื่อม</button>
        </>
      ) : code ? (
        <>
          <p>ส่งรหัสนี้ในแชท LINE ของคลินิกภายใน 15 นาที</p>
          <p className="code8">{code.slice(0, 4)} {code.slice(4)}</p>
          {OA_ID && <a className="btn" href={`https://line.me/R/ti/p/${encodeURIComponent(OA_ID)}`} target="_blank" rel="noreferrer">เปิด LINE คลินิก</a>}
          <button className="link" onClick={() => void load()}>ส่งแล้ว ตรวจสอบอีกครั้ง</button>
        </>
      ) : (
        <>
          <p className="mut">เชื่อม LINE เพื่อรับแจ้งงานใหม่และกดรับงานได้จากแชท ข้อความไม่มีชื่อผู้ป่วย</p>
          <button onClick={() => void make()}>สร้างรหัสเชื่อม LINE</button>
        </>
      )}
    </div>
  )
}
