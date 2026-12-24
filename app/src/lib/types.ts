// Row shapes for the tables the app reads (from the live schema).
export type Role = 'admin' | 'reception' | 'nurse' | 'doctor' | 'pharmacist' | 'cashier' | 'porter' | 'display' | 'physio' | 'radiology'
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

export type IdType = 'thai' | 'pink' | 'passport' | 'none'
export type NoIdReason = 'forgot' | 'lost' | 'child' | 'stateless' | 'emergency' | 'other'

export interface Patient {
  id: string
  hn: string
  id_type: IdType
  cid: string | null
  id_confirmed: boolean
  passport_no: string | null
  passport_country: string | null
  no_id_reason: NoIdReason | null
  full_name: string
  dob: string
  dob_year_only: boolean
  sex: 'F' | 'M'
  phone: string | null
  rights: 'cash' | 'sso' | 'ucs' | 'ofc'
  allergy_status: 'none' | 'yes'
  line_name: string | null
  line_proxy: boolean
  address: string | null
  contact_name: string | null
  contact_relation: string | null
  contact_phone: string | null
}

// Document of a patient before it was changed
export interface IdHistory extends Pick<Patient, 'id_type' | 'cid' | 'passport_no' | 'passport_country' | 'no_id_reason' | 'dob' | 'dob_year_only'> {
  id: number
  full_name: string | null
  changed_by: string | null
  changed_at: string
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
  barcode: string | null
  active: boolean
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
  clinic_id: string
  visit_id: string
  receipt_no: string
  total: number
  covered: number
  discount: number
  discount_reason: string | null
  copay: number
  paid: number
  debt_note: string | null
  method: string
  payer_id: number | null
  payer_ref: string | null
  by: string | null
  at: string
  voided_at: string | null
  void_reason: string | null
  claim_state: ClaimState | null
  claim_ref: string | null
  claim_at: string | null
}

export type Category = 'consult' | 'drug' | 'procedure' | 'lab' | 'xray' | 'physio' | 'supply' | 'cert' | 'other'
export type PayMethod = 'cash' | 'transfer' | 'card'
export type ClaimState = 'pending' | 'submitted' | 'paid' | 'rejected'
export type PayerKind = 'self' | 'sso' | 'ucs' | 'ofc' | 'company' | 'insurer'

export interface BillItem { id: number; description: string; qty: number; unit_price: number; category: Category; covered: number }

export interface Payment {
  id: number
  bill_id: string
  shift_id: number | null
  method: PayMethod
  kind: 'pay' | 'refund'
  amount: number
  tendered: number | null
  ref: string | null
  at: string
}

export interface Service { id: number; code: string; name: string; category: Exclude<Category, 'consult' | 'drug'>; price: number; active: boolean }
export interface Payer { id: number; name: string; kind: PayerKind; copay_fixed: number; visit_cap: number | null; active: boolean }
export interface Coverage { payer_id: number; category: Category; pct: number }
export interface Charge { id: number; visit_id: string; service_id: number; qty: number; unit_price: number }

export interface Clinic {
  id: string
  name: string
  consult_fee: number
  legal_name: string | null
  address: string | null
  phone: string | null
  tax_id: string | null
  license_no: string | null
  receipt_note: string | null
  discount_max_pct: number
}

export interface PreviewLine { ord: number; category: Category; description: string; qty: number; unit_price: number; amount: number; covered: number; ref: number | null }
export interface Preview {
  visit_id: string
  status: VisitStatus
  payer_id: number
  default_payer_id: number
  lines: PreviewLine[]
  total: number
  covered: number
  due: number
  discount_max: number
  shift_id: number | null
  outstanding: { id: string; receipt_no: string; at: string; balance: number }[]
}

export interface Shift {
  id: number
  opened_by: string
  opened_at: string
  opening_float: number
  closed_at: string | null
  counted_cash: number | null
  expected_cash: number | null
  close_note: string | null
}
export interface ShiftSummary {
  shift: Shift
  opened_by_name: string | null
  methods: { method: PayMethod; pay: number; refund: number; net: number }[]
  receipts: number
  refunds: number
  cash_expected: number
}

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
  prep: string | null
  created_by: string | null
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
