import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PenLine, Printer, X } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { ageTh } from '../lib/patientId'
import { errMsg, thDate } from '../lib/util'
import { Msg } from './common'
import { Brain, Spine } from './NoteFigures'
import { OrderFiles } from './PatientRecord'
import type { Patient } from '../lib/types'

// A4 sheet for doctors who write and draw by hand. The patient's details are
// printed on it, and its QR opens the upload page of the same visit.

const LAYOUT_TH = { free: 'โล่ง วาดได้เต็มที่', body: 'มีรูปประกอบ', soap: 'แบ่งช่อง S O A P' } as const
const PAPER_TH = { dots: 'จุดจาง ๆ', lines: 'เส้นบรรทัด', none: 'ไม่มีลาย' } as const
const FIG_TH = { body: 'ร่างกาย', head: 'ศีรษะ / Reflex', spine: 'กระดูกสันหลัง', brain: 'สมอง' } as const
type Fig = keyof typeof FIG_TH
type Layout = keyof typeof LAYOUT_TH
type Paper = keyof typeof PAPER_TH
const ALL_FIGS = Object.keys(FIG_TH) as Fig[]
const KEY = 'his.noteForm' // this device's last choice

interface Data {
  p: Patient; allergy: string; clinic: string
  v: { vn: string; visit_date: string; queue_no: string; chief_complaint: string | null; sys: number | null; dia: number | null; pulse: number | null; temp: number | null; rr: number | null; spo2: number | null; weight: number | null }
}

export function NotePrintButton({ visitId }: { visitId: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => setOpen(true)}><Printer size={18} aria-hidden="true" /> พิมพ์ใบ Progress note</button>
    {open && <NotePrint visitId={visitId} onClose={() => setOpen(false)} />}
  </>
}

export function NoteFiles({ visitId, patientId, date }: { visitId: string; patientId: string; date?: string }) {
  return <OrderFiles patientId={patientId} orderId={null} visitId={visitId} kind="handwritten" canUpload docDate={date}
    camera="ถ่ายรูปใบที่เขียนแล้ว" hint="วางกระดาษให้เรียบ ถ่ายให้เห็นทั้งแผ่น หลายแผ่นถ่ายทีละแผ่นได้" />
}

/** On the exam page: print the sheet, then file its photo */
export function NoteSection({ visitId, patientId }: { visitId: string; patientId: string }) {
  return (
    <details className="panel hist">
      <summary><PenLine size={16} aria-hidden="true" /> เขียนมือ / วาดรูป (Progress note)</summary>
      <div className="row" style={{ margin: '10px 0' }}>
        <NotePrintButton visitId={visitId} />
        <span className="mut">เขียนเสร็จ สแกน QR บนกระดาษด้วยมือถือ หรือถ่ายรูปที่นี่</span>
      </div>
      <NoteFiles visitId={visitId} patientId={patientId} />
      <p className="mut">รหัสโรค ยา และนัด ยังต้องลงในระบบ เพื่อให้ห้องยาและการเงินทำงานต่อได้</p>
    </details>
  )
}

function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M')
  q.addData(text); q.make()
  const n = q.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
  return <svg className="pn-qr" viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="QR สำหรับอัปโหลดใบนี้" shapeRendering="crispEdges"><path d={d} fill="#000" /></svg>
}

/** Faint guide drawn as SVG, so it prints even with "background graphics" off */
function Guide({ paper, id }: { paper: Paper; id: string }) {
  if (paper === 'none') return null
  return (
    <svg className="pn-guide" aria-hidden="true">
      <defs>
        {paper === 'dots'
          ? <pattern id={id} width="5mm" height="5mm" patternUnits="userSpaceOnUse"><circle cx="2.5mm" cy="2.5mm" r="0.22mm" fill="#999" /></pattern>
          : <pattern id={id} width="8mm" height="8mm" patternUnits="userSpaceOnUse"><rect y="7.8mm" width="8mm" height="0.2mm" fill="#c4c4c4" /></pattern>}
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}

const HALF = 'M108 55L109 68C122 74 140 76 146 90C152 108 154 130 158 152C162 172 166 190 170 205C174 212 175 222 171 230C167 234 162 230 160 222C156 208 150 190 146 172C142 156 138 140 134 124C132 140 131 150 131 160C132 180 138 195 138 215C138 250 130 280 128 300C129 325 126 350 121 380C123 388 130 394 132 400C126 405 114 404 109 400C108 385 110 350 107 325C106 300 104 260 100 232'

function Body({ back }: { back?: boolean }) {
  return (
    <figure>
      <svg viewBox="15 0 170 412" aria-hidden="true">
        <g fill="none" stroke="#555" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="100" cy="32" rx="19" ry="25" />
          <path d={HALF} /><path d={HALF} transform="translate(200 0) scale(-1 1)" />
          {back
            ? <path d="M100 70V196M84 92C88 104 90 112 88 122M116 92C112 104 110 112 112 122M82 226C88 234 96 234 100 228C104 234 112 234 118 226" stroke="#999" />
            : <path d="M92 29h3M105 29h3M100 31v7M95 45q5 3 10 0M85 78Q93 82 97 80M115 78Q107 82 103 80M99 176h2" stroke="#999" />}
        </g>
        <text x="26" y="150">{back ? 'L' : 'R'}</text><text x="166" y="150">{back ? 'R' : 'L'}</text>
      </svg>
      <figcaption>{back ? 'ด้านหลัง' : 'ด้านหน้า'}</figcaption>
    </figure>
  )
}
function HeadTop() {
  return (
    <figure className="pn-small">
      <svg viewBox="0 0 120 142" aria-hidden="true">
        <g fill="none" stroke="#555" strokeWidth="1.4" strokeLinejoin="round">
          <ellipse cx="60" cy="74" rx="42" ry="56" /><path d="M54 18.5L60 9l6 9.5" /><path d="M18 66q-7 8 0 16M102 66q7 8 0 16" />
          <path d="M60 18V130" stroke="#999" strokeDasharray="3 3" />
        </g>
        <text x="3" y="30">L</text><text x="108" y="30">R</text>
      </svg>
      <figcaption>ศีรษะ มองจากด้านบน</figcaption>
    </figure>
  )
}
function Reflex() {
  const spots = [[31, 62], [89, 62], [18, 88], [102, 88], [44, 124], [76, 124], [40, 160], [80, 160]]
  return (
    <figure className="pn-small">
      <svg viewBox="0 0 120 184" aria-hidden="true">
        <g fill="none" stroke="#555" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="60" cy="16" r="11" /><path d="M60 27V94M60 38L31 62L18 88M60 38L89 62L102 88M60 94L44 124L40 160L28 170M60 94L76 124L80 160L92 170" />
        </g>
        {spots.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="7" fill="#fff" stroke="#555" strokeWidth="1" />)}
        <text x="4" y="40">R</text><text x="108" y="40">L</text>
      </svg>
      <figcaption>Reflex</figcaption>
    </figure>
  )
}

function Sheet({ d, layout, figs, paper, n, of, url }: { d: Data; layout: Layout; figs: Fig[]; paper: Paper; n: number; of: number; url: string }) {
  const { p, v } = d
  const x = (t: number | null) => t ?? '....'
  return (
    <article className="pn">
      <header>
        <div>
          <div className="pn-top"><b>{d.clinic}</b><span>PROGRESS NOTE{of > 1 ? ` · แผ่น ${n}/${of}` : ''}</span></div>
          <div><b className="pn-name">{p.full_name}</b> <b>HN {p.hn}</b> · {p.sex === 'M' ? 'ชาย' : 'หญิง'} {ageTh(p)} ปี</div>
          <div>วันที่ {thDate(v.visit_date)} · VN {v.vn} · คิว {v.queue_no}</div>
          <div className="pn-al"><b>แพ้ยา:</b> {d.allergy}</div>
        </div>
        <div className="pn-code"><Qr text={url} /><span>สแกนเพื่อส่งรูป</span></div>
      </header>
      {n === 1 && <div className="pn-vs">
        <div>BP {x(v.sys)}/{x(v.dia)} · P {x(v.pulse)} · T {x(v.temp)} · RR {x(v.rr)} · SpO₂ {x(v.spo2)}% · BW {x(v.weight)} กก.</div>
        <div className="pn-cc"><b>CC:</b> {v.chief_complaint}</div>
      </div>}
      {layout === 'soap' && n === 1
        ? <div className="pn-soap">{['S', 'O', 'A', 'P'].map(k => <section key={k} className={'pn-' + k}><Guide paper={paper} id={`g${k}`} /><b>{k}</b></section>)}</div>
        : <div className="pn-area"><Guide paper={paper} id={`g${n}`} />
            {layout === 'body' && n === 1 && <>
              <div className="pn-figs">
                {figs.includes('body') && <><Body /><Body back /></>}
                {figs.includes('head') && <div><HeadTop /><Reflex /></div>}
                {figs.includes('spine') && <Spine />}
              </div>
              {figs.includes('brain') && <Brain />}
            </>}
          </div>}
      <footer>
        <span>Dx ...............................................................................</span>
        <span>แพทย์ ............................................ เวลา ...............</span>
      </footer>
    </article>
  )
}

function NotePrint({ visitId, onClose }: { visitId: string; onClose: () => void }) {
  const { drugs, groups } = useApp()
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [o, setO] = useState<{ layout: Layout; paper: Paper; sheets: number; figs: Fig[] }>(() => {
    try {
      const x = JSON.parse(localStorage.getItem(KEY) ?? '{}')
      return { layout: x.layout in LAYOUT_TH ? x.layout : 'free', paper: x.paper in PAPER_TH ? x.paper : 'dots', sheets: 1, figs: Array.isArray(x.figs) ? x.figs : ALL_FIGS }
    } catch { return { layout: 'free', paper: 'dots', sheets: 1, figs: ALL_FIGS } }
  })
  const set = (x: Partial<typeof o>) => { const n = { ...o, ...x }; localStorage.setItem(KEY, JSON.stringify(n)); setO(n) }

  useEffect(() => {
    let live = true
    void (async () => {
      const { data: v, error } = await supabase.from('visits')
        .select('patient_id, vn, visit_date, queue_no, chief_complaint, sys, dia, pulse, temp, rr, spo2, weight').eq('id', visitId).single()
      if (error) { if (live) setErr(errMsg(error)); return }
      const [p, al, c] = await Promise.all([
        supabase.from('patients').select('*').eq('id', v.patient_id).single(),
        supabase.from('patient_allergies').select('agent, reaction').eq('patient_id', v.patient_id),
        supabase.from('clinics').select('name').single(),
      ])
      if (!live) return
      // never print a sheet whose allergy line could be wrong
      const e = p.error ?? al.error ?? c.error
      if (e) { setErr(errMsg(e)); return }
      const pt = p.data as Patient
      const name = (a: string) => (a.startsWith('g:') ? groups.find(g => g.code === a.slice(2))?.name : drugs.find(x => x.code === a.slice(2))?.name) ?? a
      const allergy = pt.allergy_status === 'none' ? 'ไม่มีประวัติแพ้ยา (ซักแล้ว)'
        : al.data?.length ? al.data.map(a => `${name(a.agent)}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ') : 'มีประวัติแพ้ยา แต่ยังไม่ได้ระบุยา'
      setD({ p: pt, v, allergy, clinic: c.data!.name })
      void supabase.rpc('log_patient_view', { p_patient: v.patient_id, p_context: 'print_note' })
    })()
    return () => { live = false }
  }, [visitId, drugs, groups])

  const url = `${location.origin}/#/note/${visitId}`
  return createPortal(
    <div className="certmodal" role="dialog" aria-modal="true" aria-label="ใบ Progress note">
      <style>{`@media print{@page{size:A4;margin:10mm}
        html,body{background:#fff!important}
        body>*:not(.certmodal){display:none!important}
        .certmodal{position:static!important;overflow:visible!important;padding:0!important;background:none!important}
        .certmodal>*:not(.pn){display:none!important}}`}</style>
      <div className="certbar pn-bar">
        <label>แบบ<select value={o.layout} onChange={e => set({ layout: e.target.value as Layout })}>{Object.entries(LAYOUT_TH).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>ลายกระดาษ<select value={o.paper} onChange={e => set({ paper: e.target.value as Paper })}>{Object.entries(PAPER_TH).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>จำนวนแผ่น<select value={o.sheets} onChange={e => set({ sheets: Number(e.target.value) })}>{[1, 2, 3].map(n => <option key={n}>{n}</option>)}</select></label>
        {o.layout === 'body' && <div className="row pn-pick" role="group" aria-label="รูปที่จะพิมพ์">
          {ALL_FIGS.map(k => <label key={k} className="radio"><input type="checkbox" checked={o.figs.includes(k)}
            onChange={e => set({ figs: ALL_FIGS.filter(x => x === k ? e.target.checked : o.figs.includes(x)) })} />{FIG_TH[k]}</label>)}
        </div>}
        <span className="row">
          <button className="pri" disabled={!d} onClick={() => window.print()}><Printer size={18} aria-hidden="true" /> พิมพ์</button>
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
      </div>
      <Msg err={err} />
      {d && Array.from({ length: o.sheets }, (_, i) => <Sheet key={i} d={d} layout={o.layout} figs={o.figs} paper={o.paper} n={i + 1} of={o.sheets} url={url} />)}
    </div>,
    document.body,
  )
}
