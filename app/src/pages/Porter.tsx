import { lazy, Suspense, useState, type FormEvent } from 'react'
import { Box, List, Plus, Settings, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg, thTime } from '../lib/util'
import type { Patient } from '../lib/types'
import {
  ACTIVE, EQUIP_TH, jobCode, late, NEED_TH, NEXT, place, PRIORITY_TH, sortJobs, STATUS_TH, useNow, usePorterData,
  type EquipKind, type Job, type Need, type PorterData, type Priority,
} from '../lib/porter'
import { Msg } from '../components/common'
import { JobCard, Prio, Timeline } from '../components/porter/parts'
import PorterMobile from './PorterMobile'
import PorterSetup from './PorterSetup'

// three.js is big: load the 3D map only when someone opens it
const Map3D = lazy(() => import('../components/porter/Map3D'))

const delta = (a: number | null | undefined, b: number | null | undefined, unit: string, lowerIsBetter = false) => {
  if (a == null || b == null) return <span className="mut">เมื่อวาน -</span>
  const d = Math.round((a - b) * 10) / 10
  if (d === 0) return <span className="mut">เท่าเมื่อวาน</span>
  const good = lowerIsBetter ? d < 0 : d > 0
  return <span className={good ? 'up' : 'down'}>{d > 0 ? '+' : ''}{d}{unit} จากเมื่อวาน</span>
}

export default function Porter() {
  const { staff, can } = useApp()
  if (staff.role === 'porter') return <PorterMobile />
  return <Dispatch canRequest={can('nurse', 'doctor', 'reception')} isAdmin={staff.role === 'admin'} />
}

function Dispatch({ canRequest, isAdmin }: { canRequest: boolean; isAdmin: boolean }) {
  const data = usePorterData()
  const now = useNow()
  const [view, setView] = useState<'list' | 'map' | 'setup'>('list')
  const [sel, setSel] = useState<number | null>(null)
  const [asking, setAsking] = useState(false)
  const { jobs, locs, kpi, err } = data

  const waiting = jobs.filter(j => j.status === 'requested').sort(sortJobs)
  const active = jobs.filter(j => ACTIVE.includes(j.status)).sort(sortJobs)
  const done = jobs.filter(j => j.status === 'completed' || j.status === 'cancelled')
    .sort((a, b) => (b.completed_at ?? b.cancelled_at ?? '').localeCompare(a.completed_at ?? a.cancelled_at ?? '')).slice(0, 20)
  const job = jobs.find(j => j.id === sel) ?? null
  const who = (j: Job) => data.jobStaff.filter(s => s.job_id === j.id)
    .map(s => data.people.find(p => p.user_id === s.user_id)?.display_name ?? '?').join(', ')

  return (
    <>
      {kpi && (
        <div className="kpi">
          <div className={kpi.waiting_stat ? 'hi alarm' : 'hi'}>
            <b>{kpi.waiting}</b>รอคนรับ
            <span>{kpi.waiting_stat ? `ฉุกเฉิน ${kpi.waiting_stat} งาน` : 'ไม่มีงานฉุกเฉินค้าง'}</span>
          </div>
          <div><b>{kpi.active}</b>กำลังดำเนินการ<span className="mut">เสร็จแล้ววันนี้ {kpi.done} จาก {kpi.jobs} งาน</span></div>
          <div><b>{kpi.avg_wait ?? '-'}<small> นาที</small></b>รอเฉลี่ยจนถึงจุดรับ{delta(kpi.avg_wait, kpi.avg_wait_prev, ' นาที', true)}</div>
          <div><b>{kpi.on_time ?? '-'}<small>%</small></b>ทันเวลาตามเป้า{delta(kpi.on_time, kpi.on_time_prev, '%')}</div>
          <div><b>{kpi.on_duty}<small>/{kpi.porters}</small></b>เปลเข้าเวร<span className="mut">ว่าง {Math.max(0, kpi.on_duty - kpi.busy)} คน · ไม่ว่าง {kpi.busy} คน</span></div>
        </div>
      )}
      <Msg err={err} />

      <div className="row" style={{ marginBottom: 12 }}>
        <div className="seg" role="group" aria-label="มุมมอง">
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={18} aria-hidden="true" /> รายการงาน</button>
          <button aria-pressed={view === 'map'} onClick={() => setView('map')}><Box size={18} aria-hidden="true" /> แผนที่ 3 มิติ</button>
          {isAdmin && <button aria-pressed={view === 'setup'} onClick={() => setView('setup')}><Settings size={18} aria-hidden="true" /> ตั้งค่าผังอาคาร</button>}
        </div>
        <span style={{ flex: 1 }} />
        {canRequest && view !== 'setup' && (
          <button className="pri" onClick={() => setAsking(a => !a)} aria-expanded={asking}>
            {asking ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />} {asking ? 'ปิดฟอร์ม' : 'ขอเปล'}
          </button>
        )}
      </div>

      {asking && view !== 'setup' && <RequestForm data={data} onDone={id => { setAsking(false); setSel(id) }} />}

      {view === 'setup' && <PorterSetup data={data} />}
      {view === 'map' && (
        <Suspense fallback={<div className="panel mut">กำลังโหลดแผนที่ 3 มิติ…</div>}>
          <Map3D data={data} selected={sel} onSelect={setSel} now={now} />
        </Suspense>
      )}

      {view !== 'setup' && (
        <div className="porter">
          <div className="pcols">
            <section>
              <h2>รอคนรับ <span className="cnt">{waiting.length}</span></h2>
              {!waiting.length && <p className="mut">ไม่มีงานรอ</p>}
              <div className="list">{waiting.map(j => <JobCard key={j.id} j={j} locs={locs} now={now} selected={j.id === sel} onClick={() => setSel(j.id)} />)}</div>
            </section>
            <section>
              <h2>กำลังดำเนินการ <span className="cnt">{active.length}</span></h2>
              {!active.length && <p className="mut">ไม่มีงานที่กำลังทำ</p>}
              <div className="list">{active.map(j => <JobCard key={j.id} j={j} locs={locs} now={now} who={who(j)} selected={j.id === sel} onClick={() => setSel(j.id)} />)}</div>
            </section>
            <section>
              <h2>เสร็จล่าสุด</h2>
              {!done.length && <p className="mut">ยังไม่มีงานที่เสร็จ</p>}
              <div className="list">{done.map(j => <JobCard key={j.id} j={j} locs={locs} now={now} who={who(j)} selected={j.id === sel} onClick={() => setSel(j.id)} />)}</div>
            </section>
          </div>
          <aside className="pside">
            {job ? <JobDetail key={job.id} j={job} data={data} now={now} who={who(job)} onClose={() => setSel(null)} /> : <p className="panel mut">เลือกงานเพื่อดูรายละเอียด มอบหมาย หรือยกเลิก</p>}
            <Porters data={data} />
            <Equipment data={data} />
          </aside>
        </div>
      )}
    </>
  )
}

function RequestForm({ data, onDone }: { data: PorterData; onDone: (id: number) => void }) {
  const { locs, floors, kpi } = data
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Patient[]>([])
  const [pt, setPt] = useState<Patient | null>(null)
  const [f, setF] = useState({ from_id: '', from_detail: '', to_id: '', to_detail: '', priority: 'normal' as Priority, due_at: '', equipment: 'wheelchair' as EquipKind, porters_needed: 1, note: '' })
  const [needs, setNeeds] = useState<Need[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(x => ({ ...x, [k]: v }))
  const usable = locs.filter(l => l.active)

  const search = async () => {
    const s = q.trim().replace(/[%,()"]/g, '')
    if (!s) return
    const { data: rows, error } = await supabase.from('patients').select('*')
      .or(`hn.eq.${s.padStart(6, '0')},cid.eq.${s},full_name.ilike.%${s}%,phone.eq.${s}`).limit(8)
    if (error) setErr(errMsg(error)); else { setErr(''); setFound(rows as Patient[]); setPt(rows?.length === 1 ? rows[0] as Patient : null) }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const due = f.priority === 'scheduled' && f.due_at ? new Date(f.due_at).toISOString() : null
    const { data: id, error } = await supabase.rpc('porter_request', { p: {
      ...f, from_id: Number(f.from_id), to_id: Number(f.to_id), due_at: due, needs, patient_id: pt?.id ?? null,
    } })
    setBusy(false)
    if (error) setErr(errMsg(error)); else { await data.reload(); onDone(id as number) }
  }
  const LocSelect = ({ k }: { k: 'from_id' | 'to_id' }) => (
    <select required value={f[k]} onChange={e => set(k, e.target.value)}>
      <option value="">เลือก</option>
      {floors.map(fl => (
        <optgroup key={fl.level} label={`ชั้น ${fl.level} ${fl.name}`}>
          {usable.filter(l => l.level === fl.level).map(l => (
            <option key={l.id} value={l.id} disabled={k === 'to_id' && String(l.id) === f.from_id}>{l.name}{l.restricted ? ' (พื้นที่ควบคุม)' : ''}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
  const eq = f.equipment !== 'walk' ? kpi?.equipment[f.equipment] : undefined

  return (
    <form className="panel" onSubmit={submit} style={{ marginBottom: 16 }}>
      <h2>ขอเปล</h2>
      <div className="row">
        <label style={{ flex: 1 }}>ผู้ป่วย (ไม่บังคับ) HN / เลขบัตร / ชื่อ
          <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void search() } }} />
        </label>
        <button type="button" onClick={() => void search()} style={{ alignSelf: 'end' }}>ค้นหา</button>
      </div>
      {found.length > 1 && <div className="row" style={{ marginTop: 8 }}>{found.map(p => <button type="button" key={p.id} aria-pressed={pt?.id === p.id} onClick={() => setPt(p)}>{p.hn} {p.full_name}</button>)}</div>}
      {pt && <p className="chip ok" style={{ display: 'inline-block' }}>HN {pt.hn} {pt.full_name} <button type="button" className="x" aria-label="ไม่ระบุผู้ป่วย" onClick={() => { setPt(null); setFound([]) }}>×</button></p>}

      <div className="g" style={{ marginTop: 10 }}>
        <label>รับที่{LocSelect({ k: 'from_id' })}</label>
        <label>เตียง / ห้อง<input value={f.from_detail} maxLength={40} onChange={e => set('from_detail', e.target.value)} placeholder="เช่น เตียง 3" /></label>
        <label>ส่งที่{LocSelect({ k: 'to_id' })}</label>
        <label>เตียง / ห้อง<input value={f.to_detail} maxLength={40} onChange={e => set('to_detail', e.target.value)} /></label>
      </div>

      <fieldset style={{ marginTop: 10 }}>
        <legend>ความเร่งด่วน</legend>
        <div className="row">
          {(Object.keys(PRIORITY_TH) as Priority[]).map(p => (
            <button type="button" key={p} className={'prio-btn ' + p} aria-pressed={f.priority === p} onClick={() => set('priority', p)}>
              {PRIORITY_TH[p]}<small>{p === 'scheduled' ? 'ระบุเวลา' : `ภายใน ${kpi?.sla[p] ?? ''} นาที`}</small>
            </button>
          ))}
        </div>
        {f.priority === 'scheduled' && <label style={{ maxWidth: 260 }}>เวลารับ<input type="datetime-local" required value={f.due_at} onChange={e => set('due_at', e.target.value)} /></label>}
      </fieldset>

      <div className="g" style={{ marginTop: 10 }}>
        <label>อุปกรณ์
          <select value={f.equipment} onChange={e => set('equipment', e.target.value as EquipKind)}>
            {(Object.keys(EQUIP_TH) as EquipKind[]).map(k => <option key={k} value={k}>{EQUIP_TH[k]}</option>)}
          </select>
        </label>
        <label>จำนวนพนักงานเปล
          <select value={f.porters_needed} onChange={e => set('porters_needed', Number(e.target.value))}>
            {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} คน</option>)}
          </select>
        </label>
      </div>
      {eq && eq.free === 0 && <div className="alert soft">{EQUIP_TH[f.equipment]} ว่าง 0 จาก {eq.total} คัน งานจะรอจนมีคืน</div>}

      <fieldset style={{ marginTop: 10 }}>
        <legend>ต้องดูแลระหว่างทาง</legend>
        <div className="row">
          {(Object.keys(NEED_TH) as Need[]).map(n => (
            <label key={n} className="radio">
              <input type="checkbox" checked={needs.includes(n)} onChange={e => setNeeds(x => e.target.checked ? [...x, n] : x.filter(y => y !== n))} />
              {NEED_TH[n]}
            </label>
          ))}
        </div>
      </fieldset>
      <label style={{ marginTop: 10 }}>หมายเหตุถึงพนักงานเปล<textarea maxLength={300} value={f.note} onChange={e => set('note', e.target.value)} rows={2} /></label>
      <Msg err={err} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="pri" disabled={busy}>{busy ? 'กำลังส่ง…' : 'ส่งคำขอเปล'}</button>
        <span className="mut">พนักงานเปลที่เข้าเวรจะได้รับแจ้งทาง LINE (ไม่มีชื่อผู้ป่วยในข้อความ)</span>
      </div>
    </form>
  )
}

function JobDetail({ j, data, now, who, onClose }: { j: Job; data: PorterData; now: number; who: string; onClose: () => void }) {
  const { can } = useApp()
  const { locs, people, duty, equip } = data
  const [pick, setPick] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const run = async (fn: string, args: Record<string, unknown>, okMsg: string) => {
    const { data: r, error } = await supabase.rpc(fn, args)
    if (error) { setErr(errMsg(error)); setOk('') } else { setErr(''); setOk(typeof r === 'string' ? r : okMsg); await data.reload() }
  }
  const porters = people.filter(p => p.role === 'porter' && p.active)
  const onDuty = (id: string) => duty.some(d => d.user_id === id && d.on_duty)
  const busy = (id: string) => data.jobStaff.some(s => s.user_id === id && data.jobs.some(x => x.id === s.job_id && ACTIVE.includes(x.status)))
  const next = NEXT[j.status]
  const canManage = can('nurse', 'reception')
  const eqCode = equip.find(e => e.id === j.equipment_id)?.code

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{jobCode(j.job_no)} <Prio p={j.priority} /></h2>
        <button className="link" onClick={onClose} aria-label="ปิดรายละเอียด"><X size={18} /></button>
      </div>
      <Timeline j={j} />
      {late(j, now) && <div className="alert hard">เกินเวลาเป้าหมาย ({PRIORITY_TH[j.priority]})</div>}
      <dl className="dl">
        <dt>สถานะ</dt><dd>{STATUS_TH[j.status]}{j.cancel_reason ? ` · ${j.cancel_reason}` : ''}</dd>
        {j.patient_label && <><dt>ผู้ป่วย</dt><dd>{j.patient_label}</dd></>}
        <dt>รับที่</dt><dd>{place(locs, j.from_id, j.from_detail)}</dd>
        <dt>ส่งที่</dt><dd>{place(locs, j.to_id, j.to_detail)}</dd>
        {j.due_at && <><dt>เวลารับ</dt><dd>{thTime(j.due_at)}</dd></>}
        <dt>อุปกรณ์</dt><dd>{EQUIP_TH[j.equipment]}{eqCode ? ` ${eqCode}` : ''} · {j.porters_needed} คน</dd>
        {j.needs.length > 0 && <><dt>ต้องดูแล</dt><dd>{j.needs.map(n => <span key={n} className="chip warn">{NEED_TH[n]}</span>)}</dd></>}
        {j.note && <><dt>หมายเหตุ</dt><dd>{j.note}</dd></>}
        {who && <><dt>พนักงานเปล</dt><dd>{who}</dd></>}
        <dt>ขอโดย</dt><dd>{people.find(p => p.user_id === j.requested_by)?.display_name ?? '-'} · {thTime(j.requested_at)}</dd>
      </dl>
      <Msg err={err} ok={ok} />

      {canManage && j.status === 'requested' && (
        <fieldset>
          <legend>มอบหมายให้ (ต้องการ {j.porters_needed} คน)</legend>
          {!porters.length && <p className="mut">ยังไม่มีบัญชีพนักงานเปล</p>}
          <div className="row">
            {porters.map(p => (
              <label key={p.user_id} className="radio">
                <input type="checkbox" checked={pick.includes(p.user_id)} onChange={e => setPick(x => e.target.checked ? [...x, p.user_id] : x.filter(y => y !== p.user_id))} />
                {p.display_name} <span className="mut">{busy(p.user_id) ? 'ไม่ว่าง' : onDuty(p.user_id) ? 'ว่าง' : 'นอกเวร'}</span>
              </label>
            ))}
          </div>
          <button className="pri" disabled={!pick.length} onClick={() => void run('porter_assign', { p_job: j.id, p_users: pick }, 'มอบหมายแล้ว แจ้ง LINE ให้พนักงานเปลแล้ว')}>มอบหมาย</button>
        </fieldset>
      )}
      {canManage && next && (
        <button onClick={() => void run('porter_step', { p_job: j.id, p_to: next.to }, '')}>บันทึกแทน: {next.th}</button>
      )}
      {can('nurse', 'doctor', 'reception') && ['requested', 'assigned', 'at_pickup'].includes(j.status) && (
        <div className="row" style={{ marginTop: 10 }}>
          <input placeholder="เหตุผลที่ยกเลิก" value={reason} onChange={e => setReason(e.target.value)} style={{ flex: 1 }} aria-label="เหตุผลที่ยกเลิก" />
          <button className="danger" disabled={reason.trim().length < 3} onClick={() => void run('porter_cancel', { p_job: j.id, p_reason: reason.trim() }, 'ยกเลิกงานแล้ว')}>ยกเลิกงาน</button>
        </div>
      )}
    </div>
  )
}

function Porters({ data }: { data: PorterData }) {
  const ps = data.people.filter(p => p.role === 'porter' && p.active)
  const jobOf = (id: string) => data.jobs.find(j => ACTIVE.includes(j.status) && data.jobStaff.some(s => s.job_id === j.id && s.user_id === id))
  return (
    <div className="panel">
      <h3>พนักงานเปล</h3>
      {!ps.length && <p className="mut">ยังไม่มีบัญชีพนักงานเปล (ผู้ดูแลระบบเพิ่มได้ในหน้าจัดการผู้ใช้)</p>}
      <ul className="plain">
        {ps.map(p => {
          const on = data.duty.find(d => d.user_id === p.user_id)?.on_duty
          const j = jobOf(p.user_id)
          return (
            <li key={p.user_id}>
              <span className={'pdot ' + (j ? 'busy' : on ? 'on' : 'off')} aria-hidden="true" />
              <b>{p.display_name}</b>
              <span className="mut">{j ? `${jobCode(j.job_no)} ${STATUS_TH[j.status]}` : on ? 'ว่าง' : 'นอกเวร'}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Equipment({ data }: { data: PorterData }) {
  const kinds = [...new Set(data.equip.filter(e => e.active).map(e => e.kind))]
  const ST = { available: 'ว่าง', in_use: 'ใช้งาน', maintenance: 'ซ่อม' }
  return (
    <div className="panel">
      <h3>อุปกรณ์</h3>
      {!kinds.length && <p className="mut">ยังไม่มีอุปกรณ์</p>}
      {kinds.map(k => {
        const es = data.equip.filter(e => e.active && e.kind === k)
        return (
          <div key={k} style={{ marginBottom: 8 }}>
            <b>{EQUIP_TH[k]}</b> <span className="mut">ว่าง {es.filter(e => e.status === 'available').length}/{es.length}</span>
            <div className="row" style={{ gap: 4, marginTop: 4 }}>
              {es.map(e => <span key={e.id} className={'chip ' + (e.status === 'available' ? 'ok' : e.status === 'maintenance' ? 'bad' : 'warn')} title={ST[e.status]}>{e.code} {ST[e.status]}</span>)}
            </div>
          </div>
        )
      })}
    </div>
  )
}
