import { age, cidOk } from './util'
import type { Drug, DrugGroup, IdType, NoIdReason, Patient } from './types'

export const ID_TYPE_TH: Record<IdType, string> = {
  thai: 'บัตรประชาชนไทย', pink: 'บัตรหัว 0 / บัตรชมพู', passport: 'พาสปอร์ต', none: 'ไม่มีเอกสาร',
}
export const NO_ID_TH: Record<NoIdReason, string> = {
  forgot: 'ลืมนำบัตรมา', lost: 'บัตรหาย / กำลังทำใหม่', child: 'เด็ก ยังไม่ทราบเลข',
  stateless: 'ไม่มีสถานะทางทะเบียน', emergency: 'ฉุกเฉิน ยังสอบถามไม่ได้', other: 'อื่น ๆ',
}

export interface IdDoc {
  id_type: IdType; cid: string; id_confirmed: boolean
  passport_no: string; passport_country: string; no_id_reason: NoIdReason | ''
}
export const emptyDoc = (cid = ''): IdDoc =>
  ({ id_type: isNonThai(cid) ? 'pink' : 'thai', cid, id_confirmed: false, passport_no: '', passport_country: '', no_id_reason: '' })

// numbers starting with 0, 6 or 7 belong to people without Thai nationality
export function isNonThai(cid: string) { return /^[067]/.test(cid) }
/** 13 digits that may be a real ID: checksum, or a 0/6/7 number that staff can confirm from the card */
export const cidUsable = (cid: string) => cidOk(cid) || /^[067]\d{12}$/.test(cid)

export function docError(d: IdDoc): string {
  if (d.id_type === 'thai') return cidOk(d.cid) ? '' : 'เลขบัตรประชาชนไม่ถูกต้อง'
  if (d.id_type === 'pink') {
    if (cidOk(d.cid)) return ''
    if (!cidUsable(d.cid)) return 'เลขบัตรไม่ถูกต้อง'
    return d.id_confirmed ? '' : 'เลขไม่ตรงสูตรตรวจสอบ เทียบกับบัตรจริงแล้วติ๊กยืนยันก่อนบันทึก'
  }
  if (d.id_type === 'passport') {
    if (!/^[A-Z0-9]{5,20}$/.test(d.passport_no.replace(/[\s-]/g, ''))) return 'เลขพาสปอร์ตต้องเป็นตัวอักษรอังกฤษหรือตัวเลข 5-20 ตัว'
    return d.passport_country ? '' : 'เลือกประเทศที่ออกพาสปอร์ต'
  }
  return d.no_id_reason ? '' : 'เลือกเหตุผลที่ไม่มีเอกสาร'
}

/** Arguments for register_patient / set_patient_id_doc: only the fields of the chosen type */
export const docArgs = (d: IdDoc) => ({
  p_id_type: d.id_type,
  p_cid: d.id_type === 'thai' || d.id_type === 'pink' ? d.cid : null,
  p_id_confirmed: d.id_type === 'pink' && !cidOk(d.cid) && d.id_confirmed,
  p_passport_no: d.id_type === 'passport' ? d.passport_no : null,
  p_passport_country: d.id_type === 'passport' ? d.passport_country : null,
  p_no_id_reason: d.id_type === 'none' ? d.no_id_reason : null,
})

const REGION = new Intl.DisplayNames(['th'], { type: 'region' })
export const countryTh = (c: string) => { try { return REGION.of(c) ?? c } catch { return c } }
export const COUNTRIES_TOP = ['MM', 'LA', 'KH', 'CN', 'JP', 'KR', 'US', 'GB', 'DE', 'FR', 'AU']
const ISO = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW'
export const COUNTRIES = ISO.split(' ').filter(c => !COUNTRIES_TOP.includes(c))
  .map(c => ({ c, th: countryTh(c) })).sort((a, b) => a.th.localeCompare(b.th, 'th'))

type DocOf = Pick<Patient, 'id_type' | 'cid' | 'passport_no' | 'passport_country' | 'no_id_reason'>
/** "บัตรประชาชนไทย 3500…" for staff screens */
export function docText(p: DocOf): string {
  if (p.id_type === 'passport') return `พาสปอร์ต ${p.passport_no} (${countryTh(p.passport_country ?? '')})`
  if (p.id_type === 'none') return `ไม่มีเอกสาร: ${p.no_id_reason ? NO_ID_TH[p.no_id_reason] : '-'}`
  return `${ID_TYPE_TH[p.id_type]} ${p.cid}`
}
/** Label and number to print on a certificate; no document -> HN */
export function docForCert(p: DocOf & { hn: string }): [string, string] {
  if (p.id_type === 'passport') return ['หนังสือเดินทางเลขที่', `${p.passport_no} (${countryTh(p.passport_country ?? '')})`]
  if (p.id_type === 'pink') return ['เลขประจำตัว 13 หลัก', p.cid ?? '']
  if (p.id_type === 'none') return ['เลขประจำตัวผู้ป่วย (HN)', p.hn]
  return ['เลขประจำตัวประชาชน', p.cid ?? '']
}
/** Badge for patients without a document; stateless people have none to wait for */
export const docBadge = (p: DocOf) => p.id_type !== 'none' ? '' : p.no_id_reason === 'stateless' ? 'ไม่มีเอกสาร' : 'รอเอกสาร'

export const ageTh = (p: { dob: string; dob_year_only?: boolean }) => (p.dob_year_only ? 'ประมาณ ' : '') + age(p.dob)

/** Search filter shared by every patient search box: HN, ID card, passport, name, phone */
export function patientFilter(q: string): string {
  const s = q.trim().replace(/[%,()"\\]/g, '')
  if (!s) return ''
  const code = s.replace(/[\s-]/g, '')
  const or = [`full_name.ilike.%${s}%`, `phone.eq.${s}`]
  if (/^\d+$/.test(code)) or.push(`hn.eq.${code.padStart(6, '0')}`, `cid.eq.${code}`)
  if (/^[A-Za-z0-9]{5,20}$/.test(code)) or.push(`passport_no.eq.${code.toUpperCase()}`)
  return or.join(',')
}

/** Name of an allergy code: g:<group>, d:<drug code>, t:<typed by hand> */
export const agentName = (a: string, drugs: Drug[], groups: DrugGroup[]) =>
  a.startsWith('t:') ? a.slice(2)
    : (a.startsWith('g:') ? groups.find(g => g.code === a.slice(2))?.name : drugs.find(x => x.code === a.slice(2))?.name) ?? a

/** The allergy line of a printed sheet */
export function allergyText(p: Pick<Patient, 'allergy_status'>, rows: { agent: string; reaction: string | null }[], drugs: Drug[], groups: DrugGroup[]): string {
  return p.allergy_status === 'none' ? 'ไม่มีประวัติแพ้ยา (ซักแล้ว)'
    : rows.length ? rows.map(a => `${agentName(a.agent, drugs, groups)}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ') : 'มีประวัติแพ้ยา แต่ยังไม่ได้ระบุยา'
}
