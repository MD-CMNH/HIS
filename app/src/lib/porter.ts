// Porter (เวรเปล) module: row shapes, labels and a live data hook
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { errMsg } from './util'

export type Priority = 'stat' | 'urgent' | 'normal' | 'scheduled'
export type JobStatus = 'requested' | 'assigned' | 'at_pickup' | 'in_transit' | 'delivered' | 'completed' | 'cancelled'
export type EquipKind = 'wheelchair' | 'stretcher' | 'bed' | 'incubator' | 'walk'
export type Need = 'oxygen' | 'iv' | 'monitor' | 'isolation' | 'nurse_escort' | 'fall_risk'
export type LocKind = 'er' | 'opd' | 'ward' | 'icu' | 'or' | 'imaging' | 'lab' | 'pharmacy' | 'exit' | 'lift' | 'other'

export interface Floor { clinic_id: string; level: number; name: string }
export interface Loc {
  id: number; level: number; name: string; kind: LocKind
  x: number; y: number; w: number; d: number; restricted: boolean; active: boolean
}
export interface Equip { id: number; kind: Exclude<EquipKind, 'walk'>; code: string; status: 'available' | 'in_use' | 'maintenance'; active: boolean }
export interface Duty { user_id: string; on_duty: boolean; since: string }
export interface Job {
  id: number; job_no: number; patient_id: string | null; patient_label: string | null
  from_id: number; from_detail: string | null; to_id: number; to_detail: string | null
  priority: Priority; due_at: string | null; equipment: EquipKind; equipment_id: number | null
  needs: Need[]; porters_needed: number; note: string | null; status: JobStatus
  requested_by: string | null; requested_at: string; assigned_at: string | null; pickup_at: string | null
  transit_at: string | null; delivered_at: string | null; completed_at: string | null
  cancelled_at: string | null; cancel_reason: string | null
}
export interface JobStaff { job_id: number; user_id: string }
export interface Person { user_id: string; display_name: string; role: string; active: boolean }
export interface Kpi {
  jobs: number; jobs_prev: number; waiting: number; waiting_stat: number; active: number; done: number
  avg_wait: number | null; avg_wait_prev: number | null; avg_move: number | null
  on_time: number | null; on_time_prev: number | null
  porters: number; on_duty: number; busy: number
  equipment: Partial<Record<EquipKind, { free: number; total: number }>>
  sla: Record<Priority, number>
}

export const PRIORITY_TH: Record<Priority, string> = { stat: 'ฉุกเฉิน', urgent: 'ด่วน', normal: 'ปกติ', scheduled: 'นัดล่วงหน้า' }
export const SLA_MIN: Record<Priority, number> = { stat: 5, urgent: 10, normal: 20, scheduled: 10 }
export const PRIORITY_ORDER: Record<Priority, number> = { stat: 0, urgent: 1, normal: 2, scheduled: 3 }
export const EQUIP_TH: Record<EquipKind, string> = { wheelchair: 'รถเข็นนั่ง', stretcher: 'เปลนอน', bed: 'เตียง', incubator: 'ตู้อบเด็ก', walk: 'เดินพาไป' }
export const NEED_TH: Record<Need, string> = {
  oxygen: 'ออกซิเจน', iv: 'สายน้ำเกลือ', monitor: 'เครื่องติดตามสัญญาณชีพ',
  isolation: 'แยกโรค / ป้องกันการติดเชื้อ', nurse_escort: 'พยาบาลไปด้วย', fall_risk: 'เสี่ยงพลัดตกหกล้ม',
}
export const KIND_TH: Record<LocKind, string> = {
  er: 'ฉุกเฉิน', opd: 'ผู้ป่วยนอก', ward: 'หอผู้ป่วย', icu: 'ICU', or: 'ห้องผ่าตัด/หัตถการ', imaging: 'รังสี',
  lab: 'แล็บ', pharmacy: 'ห้องยา', exit: 'ทางเข้าออก', lift: 'ลิฟต์', other: 'อื่น ๆ',
}
// The 6 steps a porter job goes through
export const STEPS: { s: JobStatus; th: string; at: keyof Job }[] = [
  { s: 'requested', th: 'ขอเปล', at: 'requested_at' },
  { s: 'assigned', th: 'รับงาน', at: 'assigned_at' },
  { s: 'at_pickup', th: 'ถึงจุดรับ', at: 'pickup_at' },
  { s: 'in_transit', th: 'เคลื่อนย้าย', at: 'transit_at' },
  { s: 'delivered', th: 'ถึงปลายทาง', at: 'delivered_at' },
  { s: 'completed', th: 'ปิดงาน', at: 'completed_at' },
]
export const STATUS_TH: Record<JobStatus, string> = {
  requested: 'รอคนรับ', assigned: 'กำลังไปรับ', at_pickup: 'ถึงจุดรับ', in_transit: 'กำลังเคลื่อนย้าย',
  delivered: 'ถึงปลายทาง', completed: 'เสร็จ', cancelled: 'ยกเลิก',
}
export const NEXT: Partial<Record<JobStatus, { to: JobStatus; th: string }>> = {
  assigned: { to: 'at_pickup', th: 'ถึงจุดรับแล้ว' },
  at_pickup: { to: 'in_transit', th: 'เริ่มเคลื่อนย้าย' },
  in_transit: { to: 'delivered', th: 'ส่งถึงปลายทาง' },
  delivered: { to: 'completed', th: 'คืนอุปกรณ์ ปิดงาน' },
}
export const OPEN: JobStatus[] = ['requested', 'assigned', 'at_pickup', 'in_transit', 'delivered']
export const ACTIVE: JobStatus[] = ['assigned', 'at_pickup', 'in_transit', 'delivered']

export const jobCode = (n: number) => 'JOB-' + String(n).padStart(4, '0')
export const waitMin = (j: Job, now = Date.now()) => {
  const start = Math.max(new Date(j.requested_at).getTime(), j.due_at ? new Date(j.due_at).getTime() : 0)
  const end = j.pickup_at ? new Date(j.pickup_at).getTime() : now
  return Math.max(0, Math.round((end - start) / 60000))
}
export const late = (j: Job, now = Date.now()) => j.status === 'requested' && (!j.due_at || new Date(j.due_at).getTime() <= now) && waitMin(j, now) > SLA_MIN[j.priority]
export const sortJobs = (a: Job, b: Job) =>
  PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
  new Date(a.due_at ?? a.requested_at).getTime() - new Date(b.due_at ?? b.requested_at).getTime()

export function place(locs: Loc[], id: number, detail: string | null) {
  const l = locs.find(x => x.id === id)
  return l ? `ชั้น ${l.level} ${l.name}${detail ? ' ' + detail : ''}` : '-'
}

export interface PorterData {
  floors: Floor[]; locs: Loc[]; equip: Equip[]; duty: Duty[]; jobs: Job[]; jobStaff: JobStaff[]; people: Person[]
  kpi: Kpi | null; err: string; reload: () => Promise<void>
}

// Today's jobs plus anything still open, refreshed by realtime with a 30 s safety net
export function usePorterData(withKpi = true): PorterData {
  const [d, setD] = useState<Omit<PorterData, 'reload' | 'err' | 'kpi'>>({ floors: [], locs: [], equip: [], duty: [], jobs: [], jobStaff: [], people: [] })
  const [kpi, setKpi] = useState<Kpi | null>(null)
  const [err, setErr] = useState('')

  const reload = useCallback(async () => {
    const since = new Date(Date.now() - 24 * 3600000).toISOString()
    const [f, l, e, du, j, js, p, k] = await Promise.all([
      supabase.from('porter_floors').select('*').order('level'),
      supabase.from('porter_locations').select('*').order('level').order('name'),
      supabase.from('porter_equipment').select('*').order('kind').order('code'),
      supabase.from('porter_duty').select('*'),
      supabase.from('porter_jobs').select('*').or(`status.in.(${OPEN.join(',')}),requested_at.gte."${since}"`)
        .order('requested_at', { ascending: false }).limit(300),
      supabase.from('porter_job_staff').select('job_id, user_id'),
      supabase.from('staff').select('user_id, display_name, role, active'),
      withKpi ? supabase.rpc('porter_kpi') : Promise.resolve({ data: null, error: null }),
    ])
    const bad = [f, l, e, du, j, js, p, k].find(r => r.error)
    if (bad?.error) { setErr(errMsg(bad.error)); return }
    setErr('')
    setD({
      floors: f.data as Floor[], locs: l.data as Loc[], equip: e.data as Equip[], duty: du.data as Duty[],
      jobs: j.data as Job[], jobStaff: js.data as JobStaff[], people: p.data as Person[],
    })
    setKpi(k.data as Kpi | null)
  }, [withKpi])

  useEffect(() => {
    void reload()
    let t: ReturnType<typeof setTimeout> | undefined
    const soon = () => { clearTimeout(t); t = setTimeout(() => void reload(), 250) } // coalesce bursts
    const ch = supabase.channel('porter-live')
    for (const table of ['porter_jobs', 'porter_job_staff', 'porter_duty', 'porter_equipment']) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, soon)
    }
    ch.subscribe()
    const iv = setInterval(() => void reload(), 30000)
    return () => { void supabase.removeChannel(ch); clearInterval(iv); clearTimeout(t) }
  }, [reload])

  return { ...d, kpi, err, reload }
}

// Re-render every 30 s so waiting minutes stay current
export function useNow(ms = 30000) {
  const [n, setN] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return n
}
