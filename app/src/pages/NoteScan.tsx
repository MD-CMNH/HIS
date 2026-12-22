import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg, thDate } from '../lib/util'
import { Msg, PatientBanner } from '../components/common'
import { NoteFiles } from '../components/ProgressNote'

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
