import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkToday, rxLabel, thDate } from '../lib/util'
import type { Clinic, QueueRow, Rx } from '../lib/types'

// label roll in the pharmacy's printer: [width, height] in mm, remembered on this computer
const SIZES = ['80x50', '80x60', '100x75'] as const
type Size = typeof SIZES[number]
const KEY = 'his.labelSize'
const saved = () => SIZES.find(s => s === localStorage.getItem(KEY)) ?? '80x50'

/** Medicine labels on screen, printed one sticker per medicine. */
export default function DrugLabels({ v, rx }: { v: QueueRow; rx: Rx[] }) {
  const { drugs } = useApp()
  const [clinic, setClinic] = useState<Clinic | null>(null)
  const [size, setSize] = useState<Size>(saved)
  const [job, setJob] = useState<Rx[] | null>(null)
  useEffect(() => { void supabase.from('clinics').select('*').single().then(({ data }) => setClinic(data as Clinic | null)) }, [])
  useEffect(() => {
    if (!job) return
    window.print()
    setJob(null)
  }, [job])

  if (!rx.length) return null
  const drug = (r: Rx) => drugs.find(x => x.id === r.drug_id)
  const [w, h] = size.split('x')
  // never print a sticker without its medicine name
  const ready = !!clinic && rx.every(r => drug(r))
  return (
    <>
      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>ฉลากยา</h3>
        <span className="row">
          <label className="row" style={{ gap: 6 }}>ขนาดสติกเกอร์
            <select value={size} style={{ width: 'auto' }} onChange={e => { setSize(e.target.value as Size); localStorage.setItem(KEY, e.target.value) }}>
              {SIZES.map(s => <option key={s} value={s}>{s.replace('x', ' × ')} มม.</option>)}
            </select>
          </label>
          <button type="button" disabled={!ready} onClick={() => setJob(rx)}>
            <Printer size={18} aria-hidden="true" /> พิมพ์ฉลากทั้งหมด ({rx.length})
          </button>
        </span>
      </div>
      <div className="half">
        {rx.map(r => (
          <div key={r.id} className="label">
            <b>{drug(r)?.name}</b> · {r.qty} {drug(r)?.unit}<br />{rxLabel(r, drug(r)?.unit ?? '')}<br />
            <span className="mut">{v.full_name} · HN {v.hn}</span>
            {rx.length > 1 && <> <button type="button" className="link" disabled={!ready} aria-label={`พิมพ์ฉลาก ${drug(r)?.name}`} onClick={() => setJob([r])}>พิมพ์ใบนี้</button></>}
          </div>
        ))}
      </div>
      {job && createPortal(
        // outside the app root, so that the page behind takes no sticker
        <div className="rxlabels" aria-hidden="true">
          <style>{`@media print{@page{size:${w}mm ${h}mm;margin:0}
            html,body{background:#fff!important;margin:0!important;padding:0!important}
            body>*:not(.rxlabels){display:none!important}
            body>.rxlabels{display:block!important}
            .rxl{width:${w}mm;height:${h}mm}}`}</style>
          {job.map(r => (
            <section key={r.id} className="rxl">
              <div className="rxl-clinic"><b>{clinic?.name}</b>{clinic?.phone && <span>โทร {clinic.phone}</span>}</div>
              <div className="rxl-pt"><b>{v.full_name}</b><span>HN {v.hn} · {thDate(bkkToday())}</span></div>
              <div className="rxl-drug"><b>{drug(r)?.name}</b><span>{r.qty} {drug(r)?.unit}</span></div>
              <div className="rxl-use">{rxLabel(r, drug(r)?.unit ?? '')}</div>
            </section>
          ))}
        </div>, document.body)}
    </>
  )
}
