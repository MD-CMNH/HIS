import { Check } from 'lucide-react'
import { thTime } from '../../lib/util'
import { jobCode, NEED_TH, EQUIP_TH, place, PRIORITY_TH, STATUS_TH, STEPS, waitMin, late, type Job, type Loc } from '../../lib/porter'

export function Prio({ p }: { p: Job['priority'] }) {
  return <span className={'prio ' + p}>{PRIORITY_TH[p]}</span>
}

// 6-step tracker: done steps show their time, the current one is highlighted
export function Timeline({ j }: { j: Job }) {
  const cur = STEPS.findIndex(s => s.s === j.status)
  return (
    <ol className="steps" aria-label="ขั้นตอนงาน">
      {STEPS.map((s, i) => {
        const at = j[s.at] as string | null
        const state = j.status === 'cancelled' ? (at ? 'done' : 'off') : i < cur || j.status === 'completed' ? 'done' : i === cur ? 'now' : 'off'
        return (
          <li key={s.s} className={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="dot" aria-hidden="true">{state === 'done' ? <Check size={14} /> : i + 1}</span>
            <b>{s.th}</b>
            <small>{at ? thTime(at) : ''}</small>
          </li>
        )
      })}
    </ol>
  )
}

export function JobCard({ j, locs, now, who, selected, onClick }: {
  j: Job; locs: Loc[]; now: number; who?: string; selected?: boolean; onClick?: () => void
}) {
  const w = waitMin(j, now)
  return (
    <button className={'job ' + j.priority + (late(j, now) ? ' late' : '')} aria-current={selected} onClick={onClick}>
      <span className="row" style={{ justifyContent: 'space-between' }}>
        <b>{jobCode(j.job_no)}</b>
        <span className="row" style={{ gap: 6 }}>
          <Prio p={j.priority} />
          {j.status !== 'requested' && <span className="chip">{STATUS_TH[j.status]}</span>}
        </span>
      </span>
      <span className="route">{place(locs, j.from_id, j.from_detail)} <span aria-hidden="true">→</span><span className="sr"> ไป </span> {place(locs, j.to_id, j.to_detail)}</span>
      <span className="mut">
        {EQUIP_TH[j.equipment]}
        {j.porters_needed > 1 ? ` · ${j.porters_needed} คน` : ''}
        {j.needs.length ? ' · ' + j.needs.map(n => NEED_TH[n]).join(', ') : ''}
      </span>
      <span className="mut">
        {j.status === 'requested'
          ? j.due_at && new Date(j.due_at).getTime() > now ? `รับเวลา ${thTime(j.due_at)}` : `รอ ${w} นาที`
          : who ?? ''}
        {j.status === 'completed' && j.completed_at ? ` · เสร็จ ${thTime(j.completed_at)}` : ''}
      </span>
    </button>
  )
}
