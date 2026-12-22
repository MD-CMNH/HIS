import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { thDate } from '../lib/util'
import {
  addLine, ADVICE, ALL_SYS, BACK, COURSE, DENY, DX, dxItem, guideFor, HAS, IX, lastLine, lineItems, PLAN, SYSTEMS,
  toggleAssoc, toggleItem, TOPICS, topicsOf, type Group, type Sys,
} from '../lib/soap'
import type { QueueRow } from '../lib/types'

export type Soap = Record<'s' | 'o' | 'a' | 'p', string>
const OPEN = 'his.soapPicks' // boxes whose quick picks are open on this device, e.g. "sa"
const startOpen = () => localStorage.getItem(OPEN) ?? (matchMedia('(max-width: 760px)').matches ? 's' : 'soap')
const LABEL = { s: 'S อาการ', o: 'O ตรวจร่างกาย', a: 'A การประเมิน', p: 'P แผนการรักษา' } as const

function Chip({ on, onClick, children, hint }: { on?: boolean; onClick: () => void; children: string; hint?: boolean }) {
  return <button type="button" className={'chip' + (on ? ' on' : '') + (hint ? ' hint' : '')} aria-pressed={hint ? undefined : !!on}
    disabled={hint && on} onClick={onClick}>{children}</button>
}
function Pick({ g, text, onText }: { g: Group; text: string; onText: (t: string) => void }) {
  const now = lineItems(text, g.label)
  return (
    <div className="cc-g" role="group" aria-label={g.label}>
      <b>{g.label}</b>
      <div className="chips">
        {[...(g.normal ? [g.normal] : []), ...g.items].map(x => <Chip key={x} on={now.includes(x)} onClick={() => onText(toggleItem(text, g, x))}>{x}</Chip>)}
      </div>
    </div>
  )
}

/** One examined system: the normal finding first, abnormal ones behind a button */
function SysPick({ g, text, onText }: { g: Group; text: string; onText: (t: string) => void }) {
  const [open, setOpen] = useState(false)
  const now = lineItems(text, g.label), normal = g.normal ?? ''
  return (
    <div className="cc-g sys" role="group" aria-label={g.label}>
      <b>{g.label}</b>
      <div className="chips">
        <Chip on={now.includes(normal)} onClick={() => onText(toggleItem(text, g, normal))}>{normal}</Chip>
        {g.items.filter(x => open || now.includes(x)).map(x => <Chip key={x} on={now.includes(x)} onClick={() => onText(toggleItem(text, g, x))}>{x}</Chip>)}
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'ย่อ' : 'ผิดปกติ…'}</button>
      </div>
    </div>
  )
}

/** SOAP note: taps write lines into the boxes, which stay editable */
export function SoapNote({ v, soap, onChange, onBlur, dx, onDx }: {
  v: QueueRow; soap: Soap; onChange: (k: keyof Soap, t: string) => void; onBlur: () => void
  dx: string[]; onDx: (code: string, on: boolean) => void
}) {
  const { icd } = useApp()
  const [open, setOpen] = useState(startOpen)
  const flip = (k: string) => { const n = open.includes(k) ? open.replace(k, '') : open + k; localStorage.setItem(OPEN, n); setOpen(n) }
  const [topics, setTopics] = useState(() => topicsOf(v.chief_complaint))
  const [more, setMore] = useState<Sys[]>([])
  const [last, setLast] = useState({ a: '', p: '', dx: [] as string[] })

  useEffect(() => {
    let live = true
    void supabase.from('visits').select('visit_date, soap_a, soap_p, visit_diagnoses(icd_code)').eq('patient_id', v.patient_id).neq('id', v.id)
      .eq('status', 'done').order('visit_date', { ascending: false }).limit(1).then(({ data }) => {
        const r = data?.[0] as { visit_date: string; soap_a: string | null; soap_p: string | null; visit_diagnoses: { icd_code: string }[] | null } | undefined
        if (live && r) setLast({ a: lastLine(thDate(r.visit_date), r.soap_a), p: lastLine(thDate(r.visit_date), r.soap_p), dx: (r.visit_diagnoses ?? []).map(d => d.icd_code) })
      })
    return () => { live = false }
  }, [v.id, v.patient_id])

  const gd = guideFor(topics)
  // a system already written in the note stays on screen
  const shown = ALL_SYS.filter(k => gd.sys.includes(k) || more.includes(k) || lineItems(soap.o, SYSTEMS[k].label).length)
    .sort((a, b) => Number(!gd.sys.includes(a)) - Number(!gd.sys.includes(b)))
  const rest = ALL_SYS.filter(k => !shown.includes(k))
  const codes = [...new Set([...last.dx, ...gd.dx])].filter(c => icd.some(i => i.code === c))
  const vs = [v.sys && v.dia && `BP ${v.sys}/${v.dia}`, v.pulse && `P ${v.pulse}`, v.temp && `T ${v.temp}`, v.rr && `RR ${v.rr}`, v.spo2 && `SpO₂ ${v.spo2}%`]
    .filter(Boolean).join(' · ')
  const cc = v.chief_complaint?.trim() ?? ''

  const picks: Record<keyof Soap, React.ReactNode> = {
    s: <>
      {cc && <div className="chips"><Chip hint on={soap.s.includes(cc)} onClick={() => onChange('s', addLine(soap.s, cc))}>{`+ ตามจุดซักประวัติ: ${cc}`}</Chip></div>}
      {gd.ask.length > 0 && ([HAS, DENY] as const).map(l => (
        <div key={l} className="cc-g" role="group" aria-label={l}>
          <b>{l}</b>
          <div className="chips">{gd.ask.map(x => <Chip key={x} on={lineItems(soap.s, l).includes(x)} onClick={() => onChange('s', toggleAssoc(soap.s, l, x))}>{x}</Chip>)}</div>
        </div>
      ))}
    </>,
    o: <>
      <p className="mut">แตะเฉพาะระบบที่ตรวจจริง ตัวเลือกที่เห็นคือผลปกติ</p>
      {vs && <div className="chips"><Chip hint on={soap.o.includes(vs)} onClick={() => onChange('o', addLine(soap.o, 'V/S: ' + vs))}>{`+ สัญญาณชีพ: ${vs}`}</Chip></div>}
      {shown.map(k => <SysPick key={k} g={SYSTEMS[k]} text={soap.o} onText={t => onChange('o', t)} />)}
      {rest.length > 0 && <select aria-label="เพิ่มระบบที่ตรวจ" value="" onChange={e => setMore(m => [...m, e.target.value as Sys])}>
        <option value="">+ เพิ่มระบบที่ตรวจ</option>{rest.map(k => <option key={k} value={k}>{SYSTEMS[k].label}</option>)}
      </select>}
    </>,
    a: <>
      {last.a && <div className="chips"><Chip hint on={soap.a.includes(last.a)} onClick={() => onChange('a', addLine(soap.a, last.a))}>{`+ ${last.a}`}</Chip></div>}
      {codes.length > 0 && (
        <div className="cc-g" role="group" aria-label="โรคที่พบบ่อยกับอาการนี้">
          <b>โรคที่พบบ่อย<span className="mut">แตะแล้วลงรหัส ICD-10 ให้ด้วย</span></b>
          <div className="chips">{codes.map(c => <Chip key={c} on={dx.includes(c)} onClick={() => onDx(c, !dx.includes(c))}>{dxItem(c, icd.find(i => i.code === c)?.name)}</Chip>)}</div>
        </div>
      )}
      <Pick g={COURSE} text={soap.a} onText={t => onChange('a', t)} />
    </>,
    p: <>
      {last.p && <div className="chips"><Chip hint on={soap.p.includes(last.p)} onClick={() => onChange('p', addLine(soap.p, last.p))}>{`+ ${last.p}`}</Chip></div>}
      <p className="mut">เป็นข้อความบันทึกเท่านั้น การสั่งยา เอกซเรย์ กายภาพ และนัด ให้ทำในหัวข้อด้านล่าง</p>
      {gd.ix.length > 0 && <Pick g={{ label: IX, items: gd.ix }} text={soap.p} onText={t => onChange('p', t)} />}
      <Pick g={PLAN} text={soap.p} onText={t => onChange('p', t)} />
      <Pick g={ADVICE} text={soap.p} onText={t => onChange('p', t)} />
      {gd.back.length > 0 && <Pick g={{ label: BACK, items: gd.back }} text={soap.p} onText={t => onChange('p', t)} />}
    </>,
  }

  return (
    <div className="cc soap">
      <h3>บันทึกการตรวจ (SOAP)</h3>
      {open && (
        <div className="cc-g" role="group" aria-label="ตัวเลือกตามอาการ">
          <b>ตัวเลือกตามอาการ</b>
          <div className="chips">
            {topics.map(t => <button type="button" key={t} className="chip on" aria-label={`เอา ${t} ออก`} onClick={() => setTopics(x => x.filter(y => y !== t))}>{t} ×</button>)}
            <select aria-label="เพิ่มอาการ" value="" onChange={e => setTopics(x => [...x, e.target.value])}>
              <option value="">{topics.length ? '+ เพิ่มอาการ' : '— เลือกอาการ —'}</option>
              {TOPICS.map(g => <optgroup key={g.group} label={g.group}>{g.names.filter(n => !topics.includes(n)).map(n => <option key={n}>{n}</option>)}</optgroup>)}
            </select>
          </div>
        </div>
      )}
      <div className="half">
        {(['s', 'o', 'a', 'p'] as const).map(k => (
          <section key={k} className="soap-box">
            <label>{LABEL[k]}
              <textarea value={soap[k]} rows={Math.min(12, Math.max(3, soap[k].split('\n').length + 1))} onChange={e => onChange(k, e.target.value)} onBlur={onBlur} />
            </label>
            <button type="button" className="link" aria-expanded={open.includes(k)} onClick={() => flip(k)}>{open.includes(k) ? 'ซ่อนตัวเลือกเร็ว' : 'เลือกเร็ว ▾'}</button>
            {open.includes(k) && picks[k]}
          </section>
        ))}
      </div>
    </div>
  )
}
export const dxLine = (a: string, item: string, on: boolean) => lineItems(a, DX).includes(item) === on ? a : toggleItem(a, { label: DX, items: [] }, item)
