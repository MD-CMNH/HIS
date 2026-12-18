import type { Role, VisitStatus, Rx, Patient } from './types'

export const ROLE_TH: Record<Role, string> = {
  admin: 'ผู้ดูแลระบบ', reception: 'เวชระเบียน', nurse: 'พยาบาล',
  doctor: 'แพทย์', pharmacist: 'เภสัชกร', cashier: 'การเงิน',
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
  if (m.includes('appointments_one_booked_per_day')) return 'ผู้ป่วยมีนัดในวันนั้นแล้ว'
  if (m.includes('visits_one_open_per_day')) return 'ผู้ป่วยมีคิวที่ยังไม่เสร็จในวันนี้แล้ว'
  if (m.includes('Invalid login credentials')) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
  if (m.includes('Failed to fetch')) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ต'
  return m.replace(/^(HARD_STOP|NEED_REASON): /, '')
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
export const APPT_REASONS = ['ติดตามอาการ', 'ฟังผลตรวจ', 'ติดตามโรคเรื้อรัง', 'ฉีดยา / วัคซีน', 'ทำแผล', 'ตรวจสุขภาพ', 'รับยาต่อเนื่อง']
