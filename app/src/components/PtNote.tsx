import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { ageTh, allergyText } from '../lib/patientId'
import { PT_LABEL, PT_PICKS, TREATMENTS, type PtSoap } from '../lib/ptnote'
import { addLine, lineItems, toggleItem } from '../lib/soap'
import { errMsg, thDate, thDateTime } from '../lib/util'
import { Msg } from './common'
import { Body, Guide, Qr } from './NoteFigures'
import type { Order, PtSession } from './Orders'
import type { Clinic, Patient, QueueRow } from '../lib/types'

// The physiotherapist's progress note: S/O/A/P with quick picks on screen,
// and two papers: the recorded course, or a blank sheet to write on whose QR
// opens the upload page of the same order.

const OPEN = 'his.ptPicks'

export function PtSoapFields({ soap, onChange, part, visit, last }: {
  soap: PtSoap; onChange: (s: PtSoap) => void; part: 'soa' | 'p'; visit?: QueueRow | null; last?: string | null
}) {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) !== '0')
  const vs = visit?.sys && visit.dia ? `BP ${visit.sys}/${visit.dia}${visit.pulse ? ` · P ${visit.pulse}` : ''}` : ''
  const set = (k: keyof PtSoap, t: string) => onChange({ ...soap, [k]: t })
  return (
    <div className="soap pt-form">
      {part === 'soa' && <label className="radio"><input type="checkbox" checked={open} onChange={e => { setOpen(e.target.checked); localStorage.setItem(OPEN, e.target.checked ? '1' : '0') }} />แสดงตัวเลือกเร็ว (แตะเฉพาะที่ถามหรือตรวจจริง)</label>}
      {([...part] as (keyof PtSoap)[]).map(k => (
        <section key={k} className="soap-box">
          <label>{PT_LABEL[k]}
            <textarea value={soap[k]} maxLength={k === 'o' ? 4000 : 2000} rows={Math.min(10, Math.max(2, soap[k].split('\n').length))} onChange={e => set(k, e.target.value)} />
          </label>
          {k === 'o' && vs && !soap.o.includes(vs) && <div className="chips"><button type="button" className="chip hint" onClick={() => set('o', addLine(soap.o, 'V/S: ' + vs))}>+ สัญญาณชีพวันนี้: {vs}</button></div>}
          {k === 'p' && last && !soap.p.includes(last) && <div className="chips"><button type="button" className="chip hint" onClick={() => set('p', last)}>+ ใช้แผนครั้งก่อน</button></div>}
          {(open || part === 'p') && PT_PICKS[k].map(g => (
            <div key={g.label} className="cc-g" role="group" aria-label={g.label}>
              <b>{g.label}</b>
              <div className="chips">{[...(g.normal ? [g.normal] : []), ...g.items].map(x => {
                const on = lineItems(soap[k], g.label).includes(x)
                return <button type="button" key={x} className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => set(k, toggleItem(soap[k], g, x))}>{x}</button>
              })}</div>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

export function PtPrintButton({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => setOpen(true)}><Printer size={18} aria-hidden="true" /> พิมพ์ Progress note กายภาพ</button>
    {open && <PtPrint orderId={orderId} onClose={() => setOpen(false)} />}
  </>
}

interface Data { o: Order; p: Patient; clinic: Clinic; allergy: string; rows: PtSession[]; names: Record<string, string>; dx: string }

function PtPrint({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { drugs, groups } = useApp()
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<'blank' | 'all' | number>('blank')

  useEffect(() => {
    let live = true
    void (async () => {
      const { data: o, error } = await supabase.from('service_orders').select('*').eq('id', orderId).single()
      if (error) { if (live) setErr(errMsg(error)); return }
      const pid = (o as Order).patient_id
      const [p, al, c, s, st, dx] = await Promise.all([
        supabase.from('patients').select('*').eq('id', pid).single(),
        supabase.from('patient_allergies').select('agent, reaction').eq('patient_id', pid),
        supabase.from('clinics').select('*').single(),
        supabase.from('pt_sessions').select('*').eq('order_id', orderId).order('session_no'),
        supabase.from('staff').select('user_id, display_name'),
        supabase.from('visit_diagnoses').select('icd_code, icd10(name)').eq('visit_id', (o as Order).visit_id ?? '00000000-0000-0000-0000-000000000000'),
      ])
      if (!live) return
      // a sheet with a wrong allergy line or missing sessions must not be printed
      const e = p.error ?? al.error ?? c.error ?? s.error ?? st.error ?? dx.error
      if (e) { setErr(errMsg(e)); return }
      const rows = s.data as PtSession[]
      setD({
        o: o as Order, p: p.data as Patient, clinic: c.data as Clinic, rows,
        allergy: allergyText(p.data as Patient, al.data ?? [], drugs, groups),
        names: Object.fromEntries((st.data as { user_id: string; display_name: string }[]).map(x => [x.user_id, x.display_name])),
        dx: (dx.data as unknown as { icd_code: string; icd10: { name: string } | null }[]).map(x => `${x.icd10?.name ?? ''} (${x.icd_code})`).join(', '),
      })
      if (rows.length) setMode('all')
      void supabase.rpc('log_patient_view', { p_patient: pid, p_context: 'print_pt_note' })
    })()
    return () => { live = false }
  }, [orderId, drugs, groups])

  return createPortal(
    <div className="certmodal" role="dialog" aria-modal="true" aria-label="Progress note กายภาพบำบัด">
      <style>{`@media print{@page{size:A4;margin:10mm}
        html,body{background:#fff!important}
        body>*:not(.certmodal){display:none!important}
        .certmodal{position:static!important;overflow:visible!important;padding:0!important;background:none!important}
        .certmodal>*:not(article){display:none!important}}`}</style>
      <div className="certbar pn-bar">
        <label>พิมพ์แบบ
          <select value={String(mode)} onChange={e => setMode(e.target.value === 'blank' || e.target.value === 'all' ? e.target.value : Number(e.target.value))}>
            <option value="blank">ใบเปล่าไว้เขียนมือ</option>
            {!!d?.rows.length && <option value="all">บันทึกในระบบ ทั้งคอร์ส ({d.rows.length} ครั้ง)</option>}
            {d?.rows.map(s => <option key={s.id} value={s.session_no}>บันทึกในระบบ เฉพาะครั้งที่ {s.session_no}</option>)}
          </select>
        </label>
        <span className="row">
          <button className="pri" disabled={!d} onClick={() => window.print()}><Printer size={18} aria-hidden="true" /> พิมพ์</button>
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
      </div>
      <Msg err={err} />
      {d && (mode === 'blank' ? <Blank d={d} /> : <Course d={d} rows={mode === 'all' ? d.rows : d.rows.filter(s => s.session_no === mode)} />)}
    </div>,
    document.body,
  )
}

function Head({ d, qr }: { d: Data; qr?: string }) {
  const { p, o } = d
  return (
    <header>
      <div>
        <div className="pn-top"><b>{d.clinic.name}</b><span>PHYSICAL THERAPY PROGRESS NOTE</span></div>
        <div><b className="pn-name">{p.full_name}</b> <b>HN {p.hn}</b> · {p.sex === 'M' ? 'ชาย' : 'หญิง'} {ageTh(p)} ปี</div>
        <div><b>คำสั่งแพทย์:</b> {o.item} · {o.sessions} ครั้ง · สั่งโดย {d.names[o.ordered_by] ?? '-'} {thDate(o.ordered_at.slice(0, 10))}</div>
        {d.dx && <div className="pt-1"><b>Dx:</b> {d.dx}</div>}
        {o.indication && <div className="pt-1"><b>ข้อบ่งชี้:</b> {o.indication}</div>}
        <div className="pn-al"><b>แพ้ยา:</b> {d.allergy}</div>
      </div>
      {qr && <div className="pn-code"><Qr text={qr} /><span>สแกนเพื่อส่งรูป</span></div>}
    </header>
  )
}

const Scale = ({ t }: { t: string }) => (
  <div className="pt-scale"><b>{t}</b>{Array.from({ length: 11 }, (_, i) => <i key={i}>{i}</i>)}</div>
)
const Box = ({ t }: { t: string }) => <span className="pt-box"><i />{t}</span>

function Blank({ d }: { d: Data }) {
  return (
    <article className="pn ptsheet">
      <Head d={d} qr={`${location.origin}/#/ptnote/${d.o.id}`} />
      <div className="pt-line">ครั้งที่ <u /> / {d.o.sessions} วันที่ <u className="w" /> เวลา <u /> – <u /> BP <u /> P <u /></div>
      <div className="pt-top">
        <div className="pn-figs"><Body /><Body back /></div>
        <div>
          <Scale t="ปวดก่อน" /><Scale t="ปวดหลัง" />
          <table>
            <thead><tr><th rowSpan={2}>ข้อ / กล้ามเนื้อ</th><th colSpan={2}>ROM</th><th colSpan={2}>MMT</th></tr><tr><th>Rt</th><th>Lt</th><th>Rt</th><th>Lt</th></tr></thead>
            <tbody>{Array.from({ length: 6 }, (_, i) => <tr key={i}><td /><td /><td /><td /><td /></tr>)}</tbody>
          </table>
          <div className="pt-tick"><b>ทรงตัวนั่ง</b><Box t="Good" /><Box t="Fair" /><Box t="Poor" /></div>
          <div className="pt-tick"><b>ทรงตัวยืน</b><Box t="Good" /><Box t="Fair" /><Box t="Poor" /></div>
          <div className="pt-tick"><b>เดิน</b><Box t="เอง" /><Box t="เฝ้า" /><Box t="Min" /><Box t="Mod" /><Box t="Max" /></div>
        </div>
      </div>
      <div className="pn-soap">
        {(['S', 'O', 'A'] as const).map(k => <section key={k} className={'pn-' + k}><Guide paper="dots" id={`pt${k}`} /><b>{k}</b></section>)}
        <div className="pt-tick pt-rx"><b>การรักษา</b>{TREATMENTS.map(t => <Box key={t} t={t} />)}<Box t="อื่น ๆ ............................" /></div>
        <section className="pn-P"><Guide paper="dots" id="ptP" /><b>P</b> <small>แผนและการบ้าน</small></section>
      </div>
      <footer>
        <span>นักกายภาพบำบัด ..................................................</span>
        <span>ใบอนุญาต กภ. ........................ เวลา ...............</span>
      </footer>
    </article>
  )
}

function Course({ d, rows }: { d: Data; rows: PtSession[] }) {
  const line = (k: string, t: string | null) => t && <p className="pt-soap"><b>{k}</b> {t}</p>
  return (
    <article className="pn ptcourse">
      <Head d={d} />
      {rows.map(s => (
        <section key={s.id}>
          <h2>ครั้งที่ {s.session_no}/{d.o.sessions} · {thDateTime(s.at)}{s.minutes ? ` · ${s.minutes} นาที` : ''}
            {(s.pain_before != null || s.pain_after != null) && ` · ปวด ${s.pain_before ?? '-'} → ${s.pain_after ?? '-'}`}</h2>
          {line('S', s.subjective)}{line('O', s.objective)}{line('A', s.assessment)}
          {line('การรักษา', s.treatment)}{line('P', s.plan)}{line('หมายเหตุ', s.note)}
          <p className="pt-sign">ลงชื่อ ........................................ ( {d.names[s.by] ?? '-'} ) ผู้ให้การรักษา</p>
        </section>
      ))}
      {d.o.result && rows.length === d.rows.length && <p className="pt-soap"><b>สรุปจบคอร์ส</b> {d.o.result}</p>}
    </article>
  )
}
