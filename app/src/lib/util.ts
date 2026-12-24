import type { Category, ClaimState, PayerKind, PayMethod, Role, VisitStatus, Rx, Patient } from './types'

export const ROLE_TH: Record<Role, string> = {
  admin: 'ผู้ดูแลระบบ', reception: 'เวชระเบียน', nurse: 'พยาบาล',
  doctor: 'แพทย์', pharmacist: 'เภสัชกร', cashier: 'การเงิน', porter: 'เวรเปล', display: 'จอแสดงผล',
  physio: 'นักกายภาพบำบัด', radiology: 'เอกซเรย์',
}

export const STATUS_TH: Record<VisitStatus, string> = {
  triage: 'รอซักประวัติ', doctor: 'รอพบแพทย์', pharmacy: 'รอรับยา',
  payment: 'รอชำระเงิน', done: 'เสร็จสิ้น', cancelled: 'ยกเลิก',
}

export const STATION_TH: Record<string, string> = {
  triage: 'จุดซักประวัติ', doctor: 'ห้องตรวจ', pharmacy: 'ห้องยา', payment: 'การเงิน',
}

export const RIGHTS_TH: Record<Patient['rights'], string> = {
  cash: 'เงินสด', sso: 'ประกันสังคม', ucs: 'บัตรทอง (UC)', ofc: 'ข้าราชการ',
}

export const CHANNEL_TH = { A: 'Walk-in', K: 'Kiosk', L: 'LINE', T: 'โทรศัพท์' } as const

export const FREQ_TH: Record<Rx['freq'], string> = {
  OD: 'วันละ 1 ครั้ง', BID: 'วันละ 2 ครั้ง', TID: 'วันละ 3 ครั้ง', QID: 'วันละ 4 ครั้ง', PRN: 'เมื่อมีอาการ',
}
export const FREQ_PER_DAY: Record<Rx['freq'], number> = { OD: 1, BID: 2, TID: 3, QID: 4, PRN: 3 }
export const MEAL_TH: Record<Rx['meal'], string> = { pc: 'หลังอาหาร', ac: 'ก่อนอาหาร', hs: 'ก่อนนอน', any: '' }

export const ESI_TH: Record<number, string> = {
  1: '1 วิกฤต ต้องช่วยชีวิตทันที',
  2: '2 เสี่ยงสูง / สัญญาณชีพผิดปกติ',
  3: '3 ต้องใช้ทรัพยากรหลายอย่าง',
  4: '4 ใช้ทรัพยากร 1 อย่าง',
  5: '5 ไม่เร่งด่วน',
}

// Turn database errors into something staff can act on
export function errMsg(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e)
  if (m.includes('cid_check')) return 'เลขบัตรประชาชนไม่ถูกต้อง'
  if (m.includes('patients_clinic_id_cid_key')) return 'มีผู้ป่วยเลขบัตรนี้ในระบบแล้ว ให้ค้นหาแทนการลงทะเบียนใหม่'
  if (m.includes('patients_passport_key')) return 'มีผู้ป่วยพาสปอร์ตเลขนี้ในระบบแล้ว ให้ค้นหาแทนการลงทะเบียนใหม่'
  if (m.includes('patients_passport_check')) return 'เลขพาสปอร์ตหรือประเทศไม่ถูกต้อง'
  if (m.includes('no_id_reason_check')) return 'เลือกเหตุผลที่ไม่มีเอกสาร'
  if (m.includes('appointments_one_booked_per_day')) return 'ผู้ป่วยมีนัดในวันนั้นแล้ว'
  if (m.includes('drugs_clinic_id_code_key')) return 'มีรหัสยานี้แล้ว'
  if (m.includes('drugs_name_key')) return 'มียาชื่อนี้ในรายการแล้ว (รวมยาที่เลิกใช้)'
  if (m.includes('drugs_barcode_key')) return 'บาร์โค้ดนี้ใช้กับยาอื่นแล้ว'
  if (m.includes('drugs_code_check')) return 'รหัสยาใช้ได้เฉพาะ A-Z 0-9 และ _'
  if (m.includes('visits_one_open_per_day')) return 'ผู้ป่วยมีคิวที่ยังไม่เสร็จในวันนี้แล้ว'
  if (m.includes('Invalid login credentials')) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
  if (m.includes('Failed to fetch')) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ต'
  return m.replace(/^(HARD_STOP|NEED_REASON|DUPLICATE): /, '')
}

// Thai national ID checksum (same rule as private.cid_ok in the database)
export function cidOk(cid: string): boolean {
  if (!/^\d{13}$/.test(cid)) return false
  let s = 0
  for (let i = 0; i < 12; i++) s += Number(cid[i]) * (13 - i)
  return (11 - (s % 11)) % 10 === Number(cid[12])
}

export function age(dob: string): number {
  const d = new Date(dob), n = new Date()
  let a = n.getFullYear() - d.getFullYear()
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--
  return a
}

export const thDate = (s: string) =>
  new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })
export const thTime = (s: string) =>
  new Date(s).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })
export const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Clinic calendar runs on Bangkok time regardless of the device clock zone
export function bkkToday(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d)
}
export function bkkNowMinutes(): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(new Date()).split(':').map(Number)
  return h * 60 + m
}

export const minsSince = (s: string) => Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000))

export function rxLabel(r: Pick<Rx, 'dose' | 'freq' | 'meal'>, unit: string): string {
  const per = r.freq === 'PRN' ? 'เมื่อมีอาการ ทุก 4-6 ชั่วโมง' : FREQ_TH[r.freq]
  return `ครั้งละ ${r.dose} ${unit} ${per} ${MEAL_TH[r.meal]}`.trim()
}

// yyyy-mm-dd arithmetic without time-zone drift
export function addDays(d: string, n: number): string {
  const x = new Date(d + 'T00:00:00Z')
  x.setUTCDate(x.getUTCDate() + n)
  return x.toISOString().slice(0, 10)
}
export const dowOf = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay()
export const DOW_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
export const thDay = (d: string) =>
  new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' })

export const APPT_STATUS_TH = { booked: 'รอมา', checked: 'มาแล้ว', noshow: 'ไม่มาตามนัด', cancelled: 'ยกเลิก' } as const
export const PAPER_TH = { dots: 'จุดจาง ๆ', lines: 'เส้นบรรทัด', none: 'ไม่มีลาย' } as const

/** What the patient does before coming; printed on the appointment slip */
export const APPT_PREP = ['งดน้ำงดอาหารหลังเที่ยงคืน', 'เจาะเลือดก่อนพบแพทย์', 'นำยาที่ใช้อยู่มาด้วยทั้งหมด', 'นำผลตรวจ / ฟิล์มเดิมมาด้วย', 'พาญาติหรือผู้ดูแลมาด้วย', 'ไม่ควรขับรถมาเอง', 'สระผมให้สะอาดและแห้ง ไม่ใส่น้ำมันหรือเจล (ตรวจ EEG)', 'สวมเสื้อผ้าหลวมสบาย (กายภาพ)']
export const APPT_REASONS = ['ติดตามอาการ', 'ฟังผลตรวจ', 'ติดตามโรคเรื้อรัง', 'ฉีดยา / วัคซีน', 'ทำแผล', 'ตรวจสุขภาพ', 'รับยาต่อเนื่อง']

export const CAT_TH: Record<Category, string> = {
  consult: 'ค่าบริการแพทย์', drug: 'ยา', procedure: 'หัตถการ', lab: 'ตรวจทางห้องปฏิบัติการ',
  xray: 'เอกซเรย์', physio: 'กายภาพบำบัด', supply: 'เวชภัณฑ์', cert: 'ใบรับรอง/เอกสาร', other: 'อื่น ๆ',
}
export const SERVICE_CATS = ['procedure', 'lab', 'xray', 'physio', 'supply', 'cert', 'other'] as const
export const METHOD_TH: Record<PayMethod, string> = { cash: 'เงินสด', transfer: 'โอน / QR พร้อมเพย์', card: 'บัตร' }
export const PAYER_KIND_TH: Record<PayerKind, string> = {
  self: 'ชำระเอง', sso: 'ประกันสังคม', ucs: 'บัตรทอง (UC)', ofc: 'ข้าราชการ', company: 'บริษัทคู่สัญญา', insurer: 'ประกันเอกชน',
}
export const CLAIM_TH: Record<ClaimState, string> = { pending: 'รอส่งเรียกเก็บ', submitted: 'ส่งแล้ว รอจ่าย', paid: 'ได้รับเงินแล้ว', rejected: 'ถูกปฏิเสธ' }

export const num = (x: unknown) => Number(x ?? 0)
export const thDateTime = (s: string) =>
  new Date(s).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
// Bangkok calendar day of a timestamp
export const bkkDay = (s: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(s))
export const dayStart = (d: string) => d + 'T00:00:00+07:00'

// Spreadsheet-safe CSV (BOM for Thai in Excel; cells starting with = + - @ are quoted as text)
export function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    let s = v == null ? '' : String(v)
    if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
