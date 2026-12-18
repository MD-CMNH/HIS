// Row shapes for the tables the app reads (from the live schema).
export type Role = 'admin' | 'reception' | 'nurse' | 'doctor' | 'pharmacist' | 'cashier'
export type VisitStatus = 'triage' | 'doctor' | 'pharmacy' | 'payment' | 'done' | 'cancelled'
export type Channel = 'A' | 'K' | 'L' | 'T'

export interface Staff {
  user_id: string
  clinic_id: string
  role: Role
  display_name: string
  active: boolean
  clinics: { name: string; consult_fee: number } | null
}

export interface Patient {
  id: string
  hn: string
  cid: string
  full_name: string
  dob: string
  sex: 'F' | 'M'
  phone: string | null
  rights: 'cash' | 'sso' | 'ucs' | 'ofc'
  allergy_status: 'none' | 'yes'
  line_name: string | null
  line_proxy: boolean
}

export interface Allergy { id: number; patient_id: string; agent: string; reaction: string }

export interface Visit {
  id: string
  patient_id: string
  visit_date: string
  vn: string
  queue_no: string
  channel: Channel
  status: VisitStatus
  status_at: string
  esi: number | null
  weight: number | null
  sys: number | null
  dia: number | null
  pulse: number | null
  temp: number | null
  rr: number | null
  spo2: number | null
  chief_complaint: string | null
  soap_s: string | null
  soap_o: string | null
  soap_a: string | null
  soap_p: string | null
  called_at: string | null
}

export interface QueueRow extends Visit {
  hn: string
  full_name: string
  has_line: boolean
  ahead: number
}

export interface Drug {
  id: number
  code: string
  name: string
  unit: string
  grp: string
  price: number
  reorder_level: number
}

export interface Lot { id: number; drug_id: number; lot: string; exp: string; qty: number }
export interface DrugGroup { code: string; name: string }
export interface Icd { code: string; name: string }

export interface Rx {
  id: number
  visit_id: string
  drug_id: number
  dose: number
  freq: 'OD' | 'BID' | 'TID' | 'QID' | 'PRN'
  days: number
  meal: 'pc' | 'ac' | 'hs' | 'any'
  qty: number
  override_reason: string | null
}

export interface Alert { level: 'hard' | 'soft' | 'info'; message: string }

export interface Bill {
  id: string
  visit_id: string
  receipt_no: string
  total: number
  covered: number
  copay: number
  method: string
  at: string
}

export interface BillItem { id: number; description: string; qty: number; unit_price: number }

export interface QueuePolicy {
  slot_min: number
  cap: number
  open_time: string
  close_time: string
  early_min: number
  grace_min: number
  near_n: number
  line_book_days: number
}

export interface Appointment {
  id: string
  patient_id: string
  appt_date: string
  appt_time: string
  via: Channel
  status: 'booked' | 'checked' | 'noshow' | 'cancelled'
  reason: string | null
  note: string | null
  confirmed_at: string | null
  cancel_reason: string | null
  rescheduled_to: string | null
  visit_id: string | null
}

export interface DaySlots {
  date: string
  closed: string | null
  cap: number
  slot_min: number
  slots: { time: string; used: number; cap: number; past: boolean }[]
}

export interface CalDay { day: string; closed: string | null; booked: number; capacity: number }
export interface Hours { id: number; dow: number; open_time: string; close_time: string }
export interface Closure { id: number; day: string; reason: string }
