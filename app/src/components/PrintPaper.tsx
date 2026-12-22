import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/util'
import { Msg } from './common'
import type { Clinic } from '../lib/types'

export const longDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })

/** A4 document with the clinic's letterhead. Each print is counted on the server; from the second on the paper says "สำเนา". */
export function PrintPaper({ title, no: docNo, printed, voided, ready, count, onClose, children }: {
  title: string; no: string; printed: number; voided: boolean; ready: boolean
  count: () => PromiseLike<{ data: unknown; error: { message: string } | null }>; onClose: () => void; children: ReactNode
}) {
  const [clinic, setClinic] = useState<Clinic | null>(null)
  const [err, setErr] = useState('')
  const [no, setNo] = useState(printed + 1) // number the next print will carry
  const [go, setGo] = useState(false)
  useEffect(() => { void supabase.from('clinics').select('*').single().then(({ data }) => setClinic(data as Clinic)) }, [])

  const doPrint = async () => {
    const { data, error } = await count()
    if (error) { setErr(errMsg(error)); return }
    setNo(data as number); setGo(true) // render with the right number, then print
  }
  useEffect(() => {
    if (!go) return
    window.print()
    setGo(false); setNo(n => n + 1)
  }, [go])
  const copy = no > 1

  // outside the app root, so that printing can drop the page behind it
  return createPortal(
    <div className="certmodal" role="dialog" aria-modal="true" aria-label={`${title} ${docNo}`}>
      <style>{`@media print{@page{size:A4;margin:14mm}
        html,body{background:#fff!important}
        body>*:not(.certmodal){display:none!important}
        .certmodal{position:static!important;overflow:visible!important;padding:0!important;background:none!important}
        .certmodal>*:not(.certpaper){display:none!important}
        .certpaper{max-width:none!important;min-height:0!important;margin:0!important;padding:0!important;box-shadow:none!important}
        .cert-void{position:fixed!important}}`}</style>
      <div className="certbar">
        <b>{title} {docNo}</b>
        <span className="row">
          {!voided && <button className="pri" onClick={() => void doPrint()} disabled={!ready || !clinic}><Printer size={18} aria-hidden="true" /> พิมพ์{copy ? ' (สำเนา)' : ''}</button>}
          <button onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </span>
      </div>
      <Msg err={err} />
      {ready && (
        <article className="certpaper">
          {voided && <div className="cert-void">ยกเลิก</div>}
          <header className="cert-head">
            <div>
              <b className="cert-clinic">{clinic?.name}</b>
              {clinic?.legal_name && clinic.legal_name !== clinic.name && <div>{clinic.legal_name}</div>}
              {clinic?.address && <div>{clinic.address}</div>}
              <div>{[clinic?.phone && 'โทร ' + clinic.phone, clinic?.license_no && 'ใบอนุญาตสถานพยาบาลเลขที่ ' + clinic.license_no].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="cert-no">เลขที่ {docNo}{copy && <div className="cert-copy">สำเนา</div>}</div>
          </header>
          {children}
          {copy && <p className="cert-foot">สำเนา · พิมพ์ครั้งที่ {no}</p>}
        </article>
      )}
    </div>,
    document.body,
  )
}
