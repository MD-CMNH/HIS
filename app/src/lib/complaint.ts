// Quick picks for the chief complaint. Nothing is preselected: the nurse taps
// what the patient says, and the text stays editable.
export type Unit = 'นาที' | 'ชั่วโมง' | 'วัน' | 'สัปดาห์' | 'เดือน' | 'ปี'
export const UNITS: Unit[] = ['นาที', 'ชั่วโมง', 'วัน', 'สัปดาห์', 'เดือน', 'ปี']

export interface Symptom {
  name: string
  opts: string[]
  /** sudden onset may be a stroke */
  stroke?: boolean
  /** details that need the doctor now: option -> warning */
  red?: Record<string, string>
}

const LIMBS = ['แขนซ้าย', 'แขนขวา', 'ขาซ้าย', 'ขาขวา']
const LIMB_PAIN = ['ร้าวลงแขนซ้าย', 'ร้าวลงแขนขวา']
const SIDES = ['ข้างซ้าย', 'ข้างขวา', 'สองข้าง']

export const SYMPTOMS: { group: string; items: Symptom[] }[] = [
  { group: 'ระบบประสาท', items: [
    { name: 'ปวดศีรษะ', opts: ['ข้างซ้าย', 'ข้างขวา', 'ทั้งศีรษะ', 'ท้ายทอย', 'ปวดตุบๆ', 'ปวดบีบรัด', 'คลื่นไส้อาเจียน', 'แพ้แสง', 'ปวดรุนแรงทันที', 'มีไข้ คอแข็ง'],
      red: { 'ปวดรุนแรงทันที': 'ปวดศีรษะรุนแรงทันที', 'มีไข้ คอแข็ง': 'ปวดศีรษะร่วมกับไข้และคอแข็ง' } },
    { name: 'เวียนศีรษะ', stroke: true, opts: ['บ้านหมุน', 'โคลงเคลง', 'หน้ามืด', 'เดินเซ', 'คลื่นไส้อาเจียน', 'หูอื้อ', 'เป็นตอนเปลี่ยนท่า'] },
    { name: 'ชา', stroke: true, opts: [...LIMBS, 'ใบหน้า', 'ปลายมือปลายเท้า'] },
    { name: 'อ่อนแรง', stroke: true, opts: LIMBS },
    { name: 'หน้าเบี้ยว', stroke: true, opts: ['ข้างซ้าย', 'ข้างขวา', 'หลับตาไม่สนิท'] },
    { name: 'พูดไม่ชัด', stroke: true, opts: ['ลิ้นแข็ง', 'นึกคำไม่ออก', 'กลืนลำบาก'] },
    { name: 'ตามัว / เห็นภาพซ้อน', stroke: true, opts: SIDES },
    { name: 'ชัก', opts: ['เกร็งกระตุกทั้งตัว', 'กระตุกบางส่วน', 'เหม่อลอย', 'ครั้งแรก', 'ยังไม่รู้ตัวดี'],
      red: { 'ครั้งแรก': 'ชักครั้งแรก', 'ยังไม่รู้ตัวดี': 'หลังชักยังไม่รู้ตัวดี' } },
    { name: 'มือสั่น', opts: [...SIDES, 'ขณะพัก', 'ขณะใช้งาน'] },
    { name: 'หลงลืม', opts: ['ถามซ้ำ', 'หลงทาง', 'พฤติกรรมเปลี่ยน', 'สับสนเฉียบพลัน'], red: { 'สับสนเฉียบพลัน': 'สับสนเฉียบพลัน' } },
    { name: 'นอนไม่หลับ', opts: ['หลับยาก', 'ตื่นกลางดึก', 'ตื่นเช้ากว่าปกติ', 'เครียด'] },
    { name: 'หมดสติ / วูบ', opts: ['วูบแล้วรู้ตัวเอง', 'หมดสติ', 'ใจสั่น', 'เจ็บหน้าอก'], red: { 'หมดสติ': 'หมดสติ', 'เจ็บหน้าอก': 'วูบร่วมกับเจ็บหน้าอก' } },
  ] },
  { group: 'กระดูกและกล้ามเนื้อ', items: [
    { name: 'ปวดคอ บ่า', opts: [...SIDES, ...LIMB_PAIN, 'ชามือ'] },
    { name: 'ปวดหลัง', opts: ['ร้าวลงขาซ้าย', 'ร้าวลงขาขวา', 'ชาขา', 'ยกของหนัก', 'กลั้นปัสสาวะอุจจาระไม่ได้'],
      red: { 'กลั้นปัสสาวะอุจจาระไม่ได้': 'ปวดหลังร่วมกับกลั้นปัสสาวะอุจจาระไม่ได้' } },
    { name: 'ปวดไหล่', opts: [...SIDES, 'ยกแขนไม่ขึ้น'] },
    { name: 'ปวดเข่า', opts: [...SIDES, 'บวม', 'เดินลำบาก'] },
    { name: 'หกล้ม', opts: ['ศีรษะกระแทก', 'กินยาละลายลิ่มเลือด', 'ปวดสะโพก', 'ลงน้ำหนักไม่ได้'],
      red: { 'ศีรษะกระแทก': 'หกล้มศีรษะกระแทก', 'กินยาละลายลิ่มเลือด': 'หกล้มขณะกินยาละลายลิ่มเลือด', 'ลงน้ำหนักไม่ได้': 'หกล้มแล้วลงน้ำหนักไม่ได้' } },
  ] },
  { group: 'มาตามนัด / อื่น ๆ', items: [
    { name: 'มาตรวจตามนัด', opts: ['อาการดีขึ้น', 'อาการเท่าเดิม', 'อาการแย่ลง', 'ไม่มีอาการผิดปกติ'] },
    { name: 'รับยาต่อเนื่อง', opts: ['ยาหมด', 'กินยาสม่ำเสมอ', 'ขาดยา', 'มีผลข้างเคียงจากยา'] },
    { name: 'ฟังผลตรวจ', opts: ['ผลเลือด', 'ผลเอกซเรย์', 'ผล CT / MRI'] },
    { name: 'ทำกายภาพ', opts: [] },
    { name: 'ขอใบรับรองแพทย์', opts: [] },
  ] },
]

const ALL = SYMPTOMS.flatMap(g => g.items)
export const findSymptom = (name: string) => ALL.find(s => s.name === name)

export interface Picks {
  list: { name: string; opts: string[] }[]; n: string; unit: Unit
  /** warnings kept after the generated words were edited by hand */
  held: string[]
}
export const noPicks: Picks = { list: [], n: '', unit: 'วัน', held: [] }

/** "ปวดศีรษะ ข้างขวา ปวดตุบๆ, ชา แขนขวา เป็นมา 3 วัน" */
export const picksText = (p: Picks) => !p.list.length ? ''
  : p.list.map(x => [x.name, ...x.opts].join(' ')).join(', ') + (Number(p.n) > 0 ? ` เป็นมา ${Number(p.n)} ${p.unit}` : '')

/** Swap the generated part of the note, keeping whatever the nurse typed around it */
export function mergeText(text: string, old: string, next: string): string {
  if (old && text.includes(old)) return text.replace(old, () => next).trim()
  return [text.trim(), next].filter(Boolean).join(' ')
}

/** Last visit's complaint without its old duration or an earlier follow-up prefix */
export const pastComplaint = (t: string) =>
  t.replace(/^.*ติดตามอาการเดิม:\s*/s, '').replace(/\s*เป็นมา \d+ (นาที|ชั่วโมง|วัน|สัปดาห์|เดือน|ปี)/g, '').trim()

const HOURS: Record<Unit, number> = { 'นาที': 1 / 60, 'ชั่วโมง': 1, 'วัน': 24, 'สัปดาห์': 168, 'เดือน': 720, 'ปี': 8760 }

/** Warnings from the picks only; typed text is not interpreted */
export function complaintFlags(p: Picks): { red: string[]; askOnset: boolean } {
  const red = [...p.held]
  const stroke = p.list.filter(x => findSymptom(x.name)?.stroke).map(x => x.name)
  const known = Number(p.n) > 0
  if (stroke.length && known && Number(p.n) * HOURS[p.unit] <= 24) red.push(`อาจเป็นโรคหลอดเลือดสมอง (${stroke.join(', ')} ภายใน 24 ชั่วโมง)`)
  for (const x of p.list) for (const o of x.opts) {
    const r = findSymptom(x.name)?.red?.[o]
    if (r) red.push(r)
  }
  return { red: [...new Set(red)], askOnset: stroke.length > 0 && !known }
}
