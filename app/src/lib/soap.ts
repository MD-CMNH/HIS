// Quick picks for the doctor's SOAP note. Nothing is preselected: a tap records
// something the doctor asked, found or decided. Each group is one line of the
// note ("Motor: Rt UE weakness, Rt LE weakness"), and the chips read their state
// from that line, so typing by hand and tapping can be mixed freely.
// Items must not contain ", ", which separates them.
import { SYMPTOMS } from './complaint'

export interface Group { label: string; items: string[]; normal?: string; single?: boolean }

const lineOf = (text: string, label: string) => text.split('\n').findIndex(l => l.startsWith(label + ': '))
export function lineItems(text: string, label: string): string[] {
  const i = lineOf(text, label)
  return i < 0 ? [] : text.split('\n')[i].slice(label.length + 2).split(', ').map(x => x.trim()).filter(Boolean)
}
/** Replace one line's items; an empty line goes away, a new one is added at the end */
export function setItems(text: string, label: string, items: string[]): string {
  const rows = text.split('\n'), i = lineOf(text, label), row = `${label}: ${items.join(', ')}`
  if (i >= 0) { if (items.length) rows[i] = row; else rows.splice(i, 1); return rows.join('\n') }
  if (!items.length) return text
  const t = text.trimEnd()
  return t ? `${t}\n${row}` : row
}
/** A normal finding and abnormal ones never stand together */
export function toggleItem(text: string, g: Group, item: string): string {
  const now = lineItems(text, g.label)
  if (now.includes(item)) return setItems(text, g.label, now.filter(x => x !== item))
  return setItems(text, g.label, g.single || item === g.normal ? [item] : [...now.filter(x => x !== g.normal), item])
}
export const HAS = 'มีอาการร่วม', DENY = 'ปฏิเสธ'
/** An associated symptom is present or denied, not both */
export function toggleAssoc(text: string, label: typeof HAS | typeof DENY, item: string): string {
  const other = label === HAS ? DENY : HAS
  return toggleItem(setItems(text, other, lineItems(text, other).filter(x => x !== item)), { label, items: [] }, item)
}

const sides = (s: string) => [`Lt ${s}`, `Rt ${s}`]
export const SYSTEMS = {
  ga: { label: 'GA', normal: 'alert and cooperative', items: ['drowsy', 'confused', 'agitated', 'pale', 'dyspnea'] },
  heart: { label: 'Heart', normal: 'regular rhythm no murmur', items: ['irregular rhythm', 'murmur'] },
  lung: { label: 'Lungs', normal: 'clear', items: ['crepitation', 'wheezing'] },
  abd: { label: 'Abdomen', normal: 'soft not tender', items: ['tender', 'distended'] },
  gcs: { label: 'Consciousness', normal: 'E4V5M6 oriented', items: ['disoriented', 'drowsy', 'stupor'] },
  cog: { label: 'Cognition', normal: 'grossly intact', items: ['impaired recall', 'disoriented to time', 'disoriented to place', 'poor attention'] },
  speech: { label: 'Speech', normal: 'fluent no dysarthria', items: ['dysarthria', 'expressive aphasia', 'comprehension impaired'] },
  pupil: { label: 'Pupils', normal: 'equal and reactive to light', items: ['anisocoria', 'sluggish', 'RAPD'] },
  cn: { label: 'CN', normal: 'grossly intact', items: [...sides('facial palsy UMN'), ...sides('facial palsy LMN'), 'nystagmus', 'ophthalmoplegia', 'ptosis', 'visual field defect'] },
  motor: { label: 'Motor', normal: 'grade 5/5 all extremities', items: [...sides('UE weakness'), ...sides('LE weakness'), 'increased tone', 'muscle atrophy'] },
  sens: { label: 'Sensory', normal: 'intact to light touch and pinprick', items: [...sides('face decreased'), ...sides('UE decreased'), ...sides('LE decreased'), 'stocking-glove decreased'] },
  reflex: { label: 'Reflex', normal: 'DTR 2+ all and no Babinski sign', items: ['hyperreflexia', 'hyporeflexia', ...sides('Babinski sign'), 'clonus'] },
  cbl: { label: 'Cerebellar', normal: 'finger-to-nose intact', items: [...sides('dysmetria'), 'dysdiadochokinesia'] },
  gait: { label: 'Gait', normal: 'normal', items: ['ataxic', 'hemiparetic', 'parkinsonian', 'Romberg positive', 'cannot walk'] },
  move: { label: 'Movement', normal: 'no tremor no rigidity', items: ['rest tremor', 'postural tremor', 'rigidity', 'bradykinesia', 'dystonia'] },
  neck: { label: 'Meningeal signs', normal: 'negative', items: ['stiff neck', 'Kernig positive'] },
  dix: { label: 'Dix-Hallpike', normal: 'negative both sides', items: sides('positive') },
  hand: { label: 'Tinel / Phalen', normal: 'negative both sides', items: [...sides('Tinel positive'), ...sides('Phalen positive'), 'thenar atrophy'] },
  cspine: { label: 'C-spine', normal: 'full ROM and Spurling negative', items: ['limited ROM', 'paraspinal tenderness', ...sides('Spurling positive')] },
  lspine: { label: 'L-spine', normal: 'SLRT negative both sides', items: [...sides('SLRT positive'), 'limited ROM', 'paraspinal tenderness', 'decreased anal tone'] },
  shoulder: { label: 'Shoulder', normal: 'full ROM not tender', items: [...sides('limited abduction'), ...sides('tenderness'), 'impingement sign positive'] },
  knee: { label: 'Knee', normal: 'full ROM no effusion', items: [...sides('effusion'), ...sides('joint line tenderness'), 'crepitus', 'limited ROM'] },
  hip: { label: 'Hip', normal: 'full ROM not tender', items: [...sides('tenderness'), 'pain on motion', 'leg shortening'] },
  head: { label: 'Head', normal: 'no external wound', items: ['scalp hematoma', 'laceration', 'raccoon eyes', 'Battle sign'] },
} satisfies Record<string, Group>
export type Sys = keyof typeof SYSTEMS
export const ALL_SYS = Object.keys(SYSTEMS) as Sys[]
const BASIC: Sys[] = ['ga', 'heart', 'lung']

interface Guide { ask: string[]; sys: Sys[]; dx: string[]; ix: string[]; back: string[] }
const STROKE_BACK = ['แขนขาอ่อนแรง', 'หน้าเบี้ยว พูดไม่ชัด', 'ซึมลง']
const STROKE_IX = ['CT brain', 'MRI brain', 'EKG', 'CBC', 'DTX / FBS', 'Lipid profile', 'BUN Cr Electrolyte']
const g = (ask: string, sys: string, dx: string, ix: string[], back: string[]): Guide =>
  ({ ask: ask.split('|').filter(Boolean), sys: sys.split(' ').filter(Boolean) as Sys[], dx: dx.split(' ').filter(Boolean), ix, back })

/** For each triage symptom: what to ask, examine, consider and warn about */
export const GUIDE: Record<string, Guide> = {
  'ปวดศีรษะ': g('ไข้|คลื่นไส้อาเจียน|แพ้แสงแพ้เสียง|เห็นแสงวาบ|ตามัว|แขนขาอ่อนแรง|ปวดจนตื่นกลางดึก|ใช้ยาแก้ปวดบ่อย', 'gcs pupil cn motor neck',
    'G43.0 G43.1 G44.2 G44.4 G44.0 R51', ['CT brain', 'MRI brain', 'ESR'], ['ปวดศีรษะรุนแรงทันที', 'ไข้ คอแข็ง', ...STROKE_BACK]),
  'เวียนศีรษะ': g('บ้านหมุน|คลื่นไส้อาเจียน|หูอื้อ|ได้ยินลดลง|เห็นภาพซ้อน|พูดไม่ชัด|แขนขาอ่อนแรง|เดินเซ', 'cn dix cbl gait motor',
    'H81.1 H81.2 H81.0 R42 I63.9', ['MRI brain', 'EKG', 'CBC', 'DTX / FBS'], ['เห็นภาพซ้อน', 'เดินไม่ได้', ...STROKE_BACK]),
  'ชา': g('แขนขาอ่อนแรง|ปวดคอ|ปวดหลัง|ชาตอนกลางคืน|หน้าเบี้ยว|พูดไม่ชัด', 'motor sens reflex hand cspine',
    'R20.2 G56.0 G62.9 G56.2 M50.1 I63.9', ['NCS / EMG', 'MRI C-spine', 'DTX / FBS', 'HbA1c', 'Vitamin B12', 'TSH'], STROKE_BACK),
  'อ่อนแรง': g('ชา|หน้าเบี้ยว|พูดไม่ชัด|ปวดศีรษะ|เห็นภาพซ้อน|กลืนลำบาก|หนังตาตก|อ่อนแรงมากขึ้นช่วงเย็น', 'gcs speech cn motor sens reflex',
    'I63.9 G45.9 I61.9 I69.3 G81.9 G70.0 G61.0', [...STROKE_IX, 'NCS / EMG'], ['อ่อนแรงมากขึ้น', 'หายใจลำบาก', 'กลืนลำบาก', 'ซึมลง']),
  'หน้าเบี้ยว': g('แขนขาอ่อนแรง|พูดไม่ชัด|หลับตาไม่สนิท|ปวดหลังหู|ผื่นหรือตุ่มน้ำที่หู|รสชาติเปลี่ยน', 'cn speech motor',
    'G51.0 G51.3 I63.9 G45.9', ['CT brain', 'MRI brain'], ['ปวดตา ตาแดง', ...STROKE_BACK]),
  'พูดไม่ชัด': g('แขนขาอ่อนแรง|หน้าเบี้ยว|ชา|กลืนลำบาก|เห็นภาพซ้อน|ปวดศีรษะ', 'gcs speech cn motor',
    'I63.9 G45.9 R47.1 R47.0 G70.0', STROKE_IX, STROKE_BACK),
  'ตามัว / เห็นภาพซ้อน': g('ปวดตา|หนังตาตก|ปวดศีรษะ|แขนขาอ่อนแรง|เดินเซ|เป็นมากขึ้นช่วงเย็น', 'pupil cn motor',
    'H53.2 G70.0 I63.9 G45.9', ['MRI brain', 'CT brain', 'DTX / FBS'], ['ตามองไม่เห็นทันที', ...STROKE_BACK]),
  'ชัก': g('หมดสติ|กัดลิ้น|ปัสสาวะราด|สับสนหลังชัก|อาการเตือนก่อนชัก|ไข้|ขาดยากันชัก|อดนอน|ดื่มสุรา', 'gcs cn motor neck head',
    'G40.9 G40.3 G40.2 R56.8 G41.9', ['EEG', 'CT brain', 'MRI brain', 'DTX / FBS', 'BUN Cr Electrolyte', 'Calcium Magnesium', 'ระดับยากันชัก'], ['ชักนานเกิน 5 นาที', 'ชักซ้ำ', 'หลังชักไม่รู้ตัว']),
  'มือสั่น': g('เคลื่อนไหวช้า|เดินลำบาก|ล้มบ่อย|ใจสั่น|น้ำหนักลด|คนในครอบครัวมือสั่น', 'move gait cbl',
    'G20 G25.0 R25.1 G24.9', ['TSH', 'MRI brain'], ['ล้ม', 'กลืนลำบาก', 'เห็นภาพหลอน']),
  'หลงลืม': g('หลงทาง|นอนไม่หลับ|อารมณ์ซึมเศร้า|เห็นภาพหลอน|เดินผิดปกติ|กลั้นปัสสาวะไม่ได้|ทำกิจวัตรเองไม่ได้', 'cog motor gait move',
    'F06.7 F03 G30.9 F01.9 R41.3 F32.9', ['MMSE / TMSE / MoCA', 'CT brain', 'MRI brain', 'TSH', 'Vitamin B12', 'VDRL'], ['สับสนเฉียบพลัน', 'ซึมลง', 'ล้มศีรษะกระแทก']),
  'นอนไม่หลับ': g('เครียดหรือวิตกกังวล|อารมณ์ซึมเศร้า|ความคิดทำร้ายตนเอง|นอนกรน|ง่วงกลางวัน|ดื่มกาแฟ|ดื่มสุรา', 'cog',
    'G47.0 F41.9 F32.9 G47.3', ['TSH', 'Sleep test'], ['มีความคิดทำร้ายตนเอง']),
  'หมดสติ / วูบ': g('หน้ามืดก่อนวูบ|ใจสั่น|เจ็บหน้าอก|เกร็งกระตุก|กัดลิ้น|ปัสสาวะราด|เป็นตอนลุกยืน|ศีรษะกระแทก', 'gcs cn motor head',
    'R55 I48.9 G40.9 G45.9', ['EKG', 'BP ท่านอนและท่ายืน', 'DTX / FBS', 'CBC', 'CT brain', 'EEG'], ['วูบซ้ำ', 'เจ็บหน้าอก ใจสั่น', 'ชัก']),
  'ปวดคอ บ่า': g('ร้าวลงแขน|ชามือ|แขนอ่อนแรง|เดินลำบาก|ไข้|อุบัติเหตุ|กลั้นปัสสาวะไม่ได้', 'cspine motor sens reflex',
    'M54.2 M50.1 M47.2 M79.1', ['X-ray C-spine', 'MRI C-spine', 'NCS / EMG'], ['แขนขาอ่อนแรง', 'กลั้นปัสสาวะอุจจาระไม่ได้', 'เดินลำบาก']),
  'ปวดหลัง': g('ร้าวลงขา|ชาขา|ขาอ่อนแรง|กลั้นปัสสาวะอุจจาระไม่ได้|ชารอบก้น|ไข้|น้ำหนักลด|อุบัติเหตุ', 'lspine motor sens reflex',
    'M54.5 M54.4 M51.1 M48.0 M79.1', ['X-ray L-spine', 'MRI L-spine', 'NCS / EMG'], ['ขาอ่อนแรง', 'กลั้นปัสสาวะอุจจาระไม่ได้', 'ชารอบก้น']),
  'ปวดไหล่': g('ยกแขนไม่ขึ้น|ปวดกลางคืน|ร้าวลงแขน|ชามือ|อุบัติเหตุ', 'shoulder cspine motor',
    'M75.0 M54.2 M79.1', ['X-ray ไหล่', 'Ultrasound ไหล่'], ['แขนอ่อนแรง', 'ไข้ ไหล่บวมแดง']),
  'ปวดเข่า': g('เข่าบวม|ไข้|ข้อฝืดตอนเช้า|เข่าทรุด|อุบัติเหตุ', 'knee gait',
    'M17.9', ['X-ray เข่า', 'Uric acid'], ['เข่าบวมแดงร้อน', 'ไข้', 'ลงน้ำหนักไม่ได้']),
  'หกล้ม': g('หมดสติ|จำเหตุการณ์ไม่ได้|ปวดศีรษะ|อาเจียน|กินยาละลายลิ่มเลือด|ปวดคอ|ปวดสะโพก|แขนขาอ่อนแรง', 'gcs head pupil motor hip',
    'S09.9 S06.0 S06.5', ['CT brain', 'X-ray C-spine', 'X-ray สะโพก', 'CBC', 'PT INR'], ['ปวดศีรษะมากขึ้น', 'อาเจียนพุ่ง', 'ซึมลง', 'ชัก', 'แขนขาอ่อนแรง']),
  'มาตรวจตามนัด': g('ผลข้างเคียงจากยา|ขาดยา|อาการใหม่', '', '', [], []),
  'รับยาต่อเนื่อง': g('ผลข้างเคียงจากยา|ขาดยา|อาการใหม่', '', 'Z76.0', [], []),
  'ฟังผลตรวจ': g('อาการใหม่', '', '', [], []),
  'ทำกายภาพ': g('ปวดมากขึ้น|อาการใหม่', 'motor gait', 'Z50.1', [], []),
  'ขอใบรับรองแพทย์': g('โรคประจำตัว|กินยาประจำ', '', 'Z02.7 Z00.0', [], []),
}
export const TOPICS = SYMPTOMS.map(x => ({ group: x.group, names: x.items.map(i => i.name).filter(n => GUIDE[n]) }))

/** Triage symptoms found at the start of a phrase, so "ชา" does not match "ชาย" inside a sentence */
export function topicsOf(cc: string | null): string[] {
  const parts = (cc ?? '').split(/[,\n:]/).map(s => s.trim())
  return Object.keys(GUIDE).filter(n => parts.some(p => p === n || p.startsWith(n + ' ')))
}
export function guideFor(topics: string[]): Guide {
  const all = topics.map(t => GUIDE[t]).filter(Boolean)
  const u = <T,>(f: (x: Guide) => T[]) => [...new Set(all.flatMap(f))]
  return { ask: u(x => x.ask).filter(a => !topics.includes(a)), sys: [...new Set([...BASIC, ...u(x => x.sys)])], dx: u(x => x.dx), ix: u(x => x.ix), back: u(x => x.back) }
}

export const DX = 'Dx', IX = 'ส่งตรวจ', BACK = 'กลับมาก่อนนัดเมื่อ', LAST = 'จากครั้งก่อน'
export const COURSE: Group = { label: 'การดำเนินโรค', single: true, items: ['ดีขึ้น', 'คงที่', 'แย่ลง'] }
export const PLAN: Group = { label: 'แผน', items: ['ให้ยาตามใบสั่งยา', 'ยาเดิมต่อเนื่อง', 'ปรับยา', 'กายภาพบำบัด', 'นัดติดตามอาการ', 'ส่งต่อโรงพยาบาล'] }
export const ADVICE: Group = { label: 'คำแนะนำ', items: ['อธิบายโรคและแผนการรักษา', 'กินยาสม่ำเสมอ', 'พักผ่อนให้เพียงพอ', 'ปรับท่าทางการทำงาน', 'บริหารกล้ามเนื้อ', 'ระวังพลัดตกหกล้ม', 'งดขับรถ', 'คุมความดันและเบาหวาน', 'งดบุหรี่และสุรา'] }

/** "Tension-type headache (G44.2)": the English name without commas */
export const dxItem = (code: string, name = '') => {
  const n = name.split(' (')[0].replace(/,? unspecified$/, '').replace(/,/g, '')
  return n ? `${n} (${code})` : code
}
/** Last visit's text as one dated line, without what it had itself copied */
export function lastLine(date: string, text: string | null): string {
  const t = (text ?? '').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith(LAST)).join(' · ')
  return t && `${LAST} (${date}): ${t}`
}
export const addLine = (text: string, line: string) => text.trim() ? `${text.trimEnd()}\n${line}` : line
