import { supabase } from './supabase'
import { bkkToday } from './util'

export const BUCKET = 'patient-docs'

const MAX_SIDE = 2400 // px; handwriting stays legible, files stay small

// Phone photos are large: scale them down and save as JPEG. PDFs and small
// images are kept as they are.
async function prepare(f: File): Promise<{ blob: Blob; mime: string; ext: string }> {
  if (f.type === 'application/pdf') return { blob: f, mime: f.type, ext: 'pdf' }
  if (!f.type.startsWith('image/')) throw new Error(`${f.name}: รองรับเฉพาะรูปภาพและ PDF`)
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(f) } catch { throw new Error(`${f.name}: เปิดไฟล์รูปนี้ไม่ได้ (ลองถ่ายใหม่เป็น JPEG)`) }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  if (scale === 1 && f.size < 1.5e6 && ['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
    bmp.close()
    return { blob: f, mime: f.type, ext: f.type.split('/')[1].replace('jpeg', 'jpg') }
  }
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error(`${f.name}: แปลงรูปไม่สำเร็จ`)
  return { blob, mime: 'image/jpeg', ext: 'jpg' }
}

/** Store one file in the private bucket and file it under the patient */
export async function uploadDoc(f: File, row: {
  clinic_id: string; patient_id: string; visit_id: string | null; order_id?: string | null; kind: string; title?: string | null; doc_date?: string
}): Promise<void> {
  const { blob, mime, ext } = await prepare(f)
  if (blob.size > 20 * 1024 * 1024) throw new Error(`${f.name}: ไฟล์ใหญ่เกิน 20 MB`)
  const path = `${row.clinic_id}/${row.patient_id}/${crypto.randomUUID()}.${ext}`
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false })
  if (up.error) throw up.error
  const { error } = await supabase.from('patient_documents').insert({ ...row, doc_date: row.doc_date ?? bkkToday(), path, mime, size_bytes: blob.size })
  if (error) throw error
}
