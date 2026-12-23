import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg, thDate } from '../lib/util'
import { Msg, PatientBanner } from '../components/common'
import { NoteFiles } from '../components/ProgressNote'
import { OrderFiles } from '../components/PatientRecord'

/** Opened from the QR on a printed note: photograph the sheet into the right visit */
export default function NoteScan({ visitId }: { visitId: string }) {
  const [v, setV] = useState<{ patient_id: string; vn: string; visit_date: string } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void supabase.from('visits').select('patient_id, vn, visit_date').eq('id', visitId).maybeSingle()
      .then(({ data, error }) => { if (error) setErr(errMsg(error)); else if (!data) setErr('ไม่พบครั้งที่มารับบริการนี้'); else setV(data) })
  }, [visitId])
  if (err) return <Msg err={err} />
  if (!v) return <p className="mut">กำลังโหลด…</p>
  return (
    <>
      <PatientBanner patientId={v.patient_id} context="note_upload" />
      <p>เทียบชื่อและ HN กับหัวกระดาษก่อนถ่าย · มาวันที่ <b>{thDate(v.visit_date)}</b> · VN {v.vn}</p>
      <NoteFiles visitId={visitId} patientId={v.patient_id} date={v.visit_date} />
    </>
  )
}

export function PtFiles({ orderId, patientId, visitId }: { orderId: string; patientId: string; visitId: string | null }) {
  return <OrderFiles patientId={patientId} orderId={orderId} visitId={visitId} kind="physio" canUpload
    camera="ถ่ายรูปใบที่เขียนแล้ว" hint="วางกระดาษให้เรียบ ถ่ายให้เห็นทั้งแผ่น หลายแผ่นถ่ายทีละแผ่นได้" />
}

/** Opened from the QR on a physiotherapist's sheet: photograph it into the right course */
export function PtNoteScan({ orderId }: { orderId: string }) {
  const [o, setO] = useState<{ patient_id: string; visit_id: string | null; item: string } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void supabase.from('service_orders').select('patient_id, visit_id, item').eq('id', orderId).eq('dept', 'physio').maybeSingle()
      .then(({ data, error }) => { if (error) setErr(errMsg(error)); else if (!data) setErr('ไม่พบคำสั่งกายภาพนี้'); else setO(data) })
  }, [orderId])
  if (err) return <Msg err={err} />
  if (!o) return <p className="mut">กำลังโหลด…</p>
  return (
    <>
      <PatientBanner patientId={o.patient_id} context="note_upload" />
      <p>เทียบชื่อและ HN กับหัวกระดาษก่อนถ่าย · <b>{o.item}</b></p>
      <PtFiles orderId={orderId} patientId={o.patient_id} visitId={o.visit_id} />
    </>
  )
}
