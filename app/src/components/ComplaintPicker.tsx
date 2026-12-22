import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { thDate } from '../lib/util'
import { complaintFlags, findSymptom, mergeText, noPicks, pastComplaint, picksText, SYMPTOMS, UNITS, type Picks } from '../lib/complaint'
import type { QueueRow } from '../lib/types'

/** Chief complaint: tap the symptom, its details and how long; the text below stays editable */
export function ComplaintPicker({ v, text, onText, picks, onPicks }: {
  v: QueueRow; text: string; onText: (t: string) => void; picks: Picks; onPicks: (p: Picks) => void
}) {
  const [hints, setHints] = useState<{ label: string; text: string }[]>([])

  // Today's appointment reason and the last visit, offered as one-tap text
  useEffect(() => {
    let live = true
    void (async () => {
      const [a, b] = await Promise.all([
        supabase.from('appointments').select('reason').eq('visit_id', v.id).limit(1),
        supabase.from('visits').select('visit_date, chief_complaint').eq('patient_id', v.patient_id).neq('id', v.id)
          .eq('status', 'done').not('chief_complaint', 'is', null).order('visit_date', { ascending: false }).limit(1),
      ])
      if (!live) return
      const reason = (a.data?.[0]?.reason as string | null)?.trim(), last = b.data?.[0], past = pastComplaint(last?.chief_complaint ?? '')
      setHints([
        ...(reason ? [{ label: `ตามนัด: ${reason}`, text: `มาตามนัด: ${reason}` }] : []),
        ...(last && past ? [{ label: `ติดตามอาการเดิม (${thDate(last.visit_date)}): ${past}`, text: `ติดตามอาการเดิม: ${past}` }] : []),
      ])
    })()
    return () => { live = false }
  }, [v.id, v.patient_id])

  const change = (p: Picks) => { onText(mergeText(text, picksText(picks), picksText(p))); onPicks(p) }
  // once the generated words are edited by hand they are the nurse's own text
  const type = (t: string) => {
    const gen = picksText(picks)
    if (!t.trim()) onPicks(noPicks)
    else if (gen && !t.includes(gen)) onPicks({ ...noPicks, held: complaintFlags(picks).red })
    onText(t)
  }
  const on = (name: string) => picks.list.some(x => x.name === name)
  const toggle = (name: string) => change({ ...picks, list: on(name) ? picks.list.filter(x => x.name !== name) : [...picks.list, { name, opts: [] }] })
  const toggleOpt = (name: string, o: string) => change({ ...picks, list: picks.list.map(x => x.name !== name ? x
    : { ...x, opts: x.opts.includes(o) ? x.opts.filter(y => y !== o) : [...x.opts, o] }) })

  return (
    <div className="cc">
      <h3>อาการสำคัญ</h3>
      {hints.length > 0 && (
        <div className="chips">
          {hints.map(h => <button type="button" key={h.label} className="chip hint" title={h.label} disabled={text.includes(h.text)}
            onClick={() => onText(mergeText(text, '', h.text))}>+ {h.label}</button>)}
        </div>
      )}
      {SYMPTOMS.map(g => (
        <div key={g.group} className="cc-g" role="group" aria-label={g.group}>
          <span className="mut">{g.group}</span>
          <div className="chips">
            {g.items.map(s => <button type="button" key={s.name} className={'chip' + (on(s.name) ? ' on' : '')} aria-pressed={on(s.name)} onClick={() => toggle(s.name)}>{s.name}</button>)}
          </div>
        </div>
      ))}
      {picks.list.length > 0 && (
        <div className="cc-more">
          {picks.list.map(x => !!findSymptom(x.name)?.opts.length && (
            <div key={x.name} className="cc-g" role="group" aria-label={`รายละเอียด ${x.name}`}>
              <b>{x.name}</b>
              <div className="chips">
                {findSymptom(x.name)!.opts.map(o => <button type="button" key={o} className={'chip' + (x.opts.includes(o) ? ' on' : '')} aria-pressed={x.opts.includes(o)} onClick={() => toggleOpt(x.name, o)}>{o}</button>)}
              </div>
            </div>
          ))}
          <div className="cc-g" role="group" aria-label="ระยะเวลา">
            <b>เป็นมานาน</b>
            <div className="chips">
              <input type="number" min="1" step="1" inputMode="numeric" aria-label="จำนวน" placeholder="จำนวน" value={picks.n}
                onChange={e => change({ ...picks, n: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
              {UNITS.map(u => <button type="button" key={u} className={'chip' + (picks.unit === u ? ' on' : '')} aria-pressed={picks.unit === u} onClick={() => change({ ...picks, unit: u })}>{u}</button>)}
            </div>
          </div>
        </div>
      )}
      <label>ข้อความที่จะบันทึก (พิมพ์เพิ่มหรือแก้ได้)
        <textarea value={text} onChange={e => type(e.target.value)} placeholder="แตะอาการด้านบน หรือพิมพ์เอง" required />
      </label>
    </div>
  )
}
