// Quick picks for the physiotherapist's progress note. Same rules as the
// doctor's SOAP picks (lib/soap.ts): nothing is preselected, each group is one
// line of the text, and items must not contain ", ".
import type { Group } from './soap'

export type PtSoap = Record<'s' | 'o' | 'a' | 'p', string>
export const PT_LABEL = { s: 'S อาการวันนี้', o: 'O ตรวจประเมิน', a: 'A ผลการรักษา', p: 'P แผนและการบ้าน' } as const

const ASSIST = ['ทำได้เอง', 'ต้องเฝ้าระวัง', 'ช่วยเล็กน้อย (Min)', 'ช่วยปานกลาง (Mod)', 'ช่วยมาก (Max)', 'ทำไม่ได้']
const sides = (x: string) => [`${x} Rt`, `${x} Lt`]
export const PT_PICKS: Record<keyof PtSoap, Group[]> = {
  s: [
    { label: 'เทียบกับครั้งก่อน', single: true, items: ['ดีขึ้น', 'เท่าเดิม', 'แย่ลง', 'มาครั้งแรก'] },
    { label: 'ปวดที่', items: ['คอ', 'บ่า', ...sides('ไหล่'), ...sides('แขน'), 'หลังส่วนบน', 'หลังส่วนล่าง', ...sides('สะโพก'), ...sides('เข่า'), ...sides('ข้อเท้า')] },
    { label: 'อาการอื่น', items: ['ร้าวลงแขน', 'ร้าวลงขา', 'ชา', 'ตึงกล้ามเนื้อ', 'อ่อนแรง', 'เดินไม่มั่นคง', 'หกล้มตั้งแต่ครั้งก่อน'] },
    { label: 'การบ้านครั้งก่อน', single: true, items: ['ทำสม่ำเสมอ', 'ทำบ้าง', 'ไม่ได้ทำ'] },
  ],
  o: [
    { label: 'ROM', normal: 'เต็มช่วง', items: ['คอจำกัด', 'หลังจำกัด', ...sides('ไหล่จำกัด'), ...sides('สะโพกจำกัด'), ...sides('เข่าจำกัด'), ...sides('ข้อเท้าจำกัด')] },
    { label: 'กำลังแขนขา Rt', single: true, items: ['0/5', '1/5', '2/5', '3/5', '4/5', '5/5'] },
    { label: 'กำลังแขนขา Lt', single: true, items: ['0/5', '1/5', '2/5', '3/5', '4/5', '5/5'] },
    { label: 'กล้ามเนื้อ', items: ['กดเจ็บ', 'เกร็งตัว (spasm)', 'Trigger point', 'ลีบ'] },
    { label: 'Tone (MAS)', single: true, items: ['0', '1', '1+', '2', '3', '4', 'อ่อนปวกเปียก'] },
    { label: 'ทรงตัวนั่ง', single: true, items: ['Good', 'Fair', 'Poor'] },
    { label: 'ทรงตัวยืน', single: true, items: ['Good', 'Fair', 'Poor'] },
    { label: 'ลุกย้ายตัว', single: true, items: ASSIST },
    { label: 'เดิน', single: true, items: ASSIST },
    { label: 'อุปกรณ์ช่วยเดิน', items: ['ไม่ใช้', 'ไม้เท้า', 'ไม้เท้าสามขา', 'Walker', 'รถเข็น'] },
  ],
  a: [
    { label: 'ผลการรักษา', single: true, items: ['ดีขึ้นตามเป้า', 'ดีขึ้นช้ากว่าที่คาด', 'คงที่', 'แย่ลง'] },
    { label: 'ปัญหาที่เหลือ', items: ['ปวด', 'ข้อติด', 'กล้ามเนื้ออ่อนแรง', 'ทรงตัวไม่ดี', 'เสี่ยงหกล้ม', 'ทำกิจวัตรลำบาก'] },
    { label: 'ระหว่างทำ', normal: 'ทนได้ดี', items: ['เหนื่อยต้องพัก', 'เวียนศีรษะ', 'ปวดเพิ่ม', 'ผิวแดงหลังวางเครื่อง'] },
  ],
  p: [
    { label: 'แผนครั้งหน้า', items: ['ทำต่อตามเดิม', 'เพิ่มความหนัก', 'ลดความหนัก', 'ปรับท่าฝึก', 'ส่งแพทย์ประเมินซ้ำ', 'เตรียมจบคอร์ส'] },
    { label: 'การบ้าน', items: ['ยืดกล้ามเนื้อคอบ่า', 'ยืดกล้ามเนื้อหลัง', 'ฝึกแกนกลางลำตัว', 'เกร็งเหยียดเข่า', 'ฝึกลุกนั่ง', 'ฝึกเดิน', 'ฝึกมือและแขน', 'ประคบอุ่น'] },
    { label: 'คำแนะนำ', items: ['ปรับท่านั่งทำงาน', 'เลี่ยงยกของหนัก', 'ระวังหกล้ม', 'มีคนดูแลตอนเดิน', 'หยุดฝึกถ้าปวดมากขึ้น'] },
  ],
}

export const TREATMENTS = ['Hot pack', 'Cold pack', 'Ultrasound', 'TENS', 'Electrical stimulation', 'Laser', 'Shockwave', 'Cervical traction', 'Lumbar traction',
  'Manual therapy', 'Stretching', 'Strengthening', 'Balance training', 'Gait training', 'Transfer training', 'Passive exercise', 'Hand function']
const parts = (t: string) => t.split(',').map(x => x.trim()).filter(Boolean)
const same = (x: string, item: string) => x.toLowerCase().startsWith(item.toLowerCase()) // "Hot pack 15 นาที" is Hot pack
export const treatmentOn = (t: string, item: string) => parts(t).some(x => same(x, item))
export const toggleTreatment = (t: string, item: string) =>
  (treatmentOn(t, item) ? parts(t).filter(x => !same(x, item)) : [...parts(t), item]).join(', ')
