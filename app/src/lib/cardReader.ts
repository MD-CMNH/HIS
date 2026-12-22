import { useSyncExternalStore } from 'react'
import { emptyDoc, type IdDoc } from './patientId'
import { cidOk } from './util'

// Thai ID card data from the "HIS Card Reader" program on this computer
// (source in /card-reader). It listens on 127.0.0.1 and answers this site only.
const URL = 'http://127.0.0.1:17980/v1/state'
export const READER_VERSION = '1.0.0'
export const READER_FILE = '/card-reader/HIS-Card-Reader.exe'
const KEY = 'his.cardReader' // '1' = this computer has a reader; others never ask for it

export interface ThaiCard {
  cid: string; prefix: string; first: string; middle: string; last: string
  dob: string; dob_year_only: boolean; sex: 'M' | 'F' | ''; expires: string
}
export interface ReaderState {
  /** off: not set up here; offline: the program does not answer */
  status: 'off' | 'connecting' | 'offline' | 'no_reader' | 'empty' | 'reading' | 'ready' | 'error'
  error?: string; version?: string; seq: number; card?: ThaiCard
}

const OFF: ReaderState = { status: 'off', seq: 0 }
let state: ReaderState = OFF
const subs = new Set<() => void>()
let timer: number | undefined
let handled = 0 // the card already used by a page; leaving it in the reader does nothing more

const put = (s: ReaderState) => {
  if (s.status === state.status && s.seq === state.seq && s.error === state.error) return
  state = s
  subs.forEach(f => f())
}

async function tick() {
  if (document.visibilityState === 'visible') {
    try {
      const r = await fetch(URL, { cache: 'no-store', credentials: 'omit' })
      const j = await r.json() as ReaderState & { app?: string }
      if (enabled() && subs.size) put(r.ok && j.app === 'his-card-reader' ? j : { status: 'offline', seq: 0 })
    } catch { if (enabled() && subs.size) put({ status: 'offline', seq: 0 }) }
  }
  timer = subs.size && enabled() ? window.setTimeout(() => void tick(), state.status === 'offline' ? 3000 : 700) : undefined
}
const enabled = () => localStorage.getItem(KEY) === '1'
const start = () => { if (timer === undefined && enabled() && subs.size) { timer = 0; put({ status: 'connecting', seq: 0 }); void tick() } }

export function setReader(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0')
  if (on) start(); else put(OFF)
}
export const readerOn = enabled

const subscribe = (f: () => void) => {
  subs.add(f); start()
  // no page is watching: forget the card data
  return () => { subs.delete(f); if (!subs.size) state = OFF }
}
export const useCardReader = () => useSyncExternalStore(subscribe, () => state)

/** True once for each inserted card */
export function takeCard(s: ReaderState): boolean {
  if ((s.status !== 'ready' && s.status !== 'error') || s.seq === handled) return false
  handled = s.seq
  return true
}

export const cardName = (c: ThaiCard) => [c.prefix + c.first, c.middle, c.last].filter(Boolean).join(' ')
/** The number comes from the chip, so a 0/6/7 number needs no confirmation by eye */
export const cardDoc = (c: ThaiCard): IdDoc => {
  const d = emptyDoc(c.cid)
  return { ...d, id_confirmed: d.id_type === 'pink' && !cidOk(c.cid) }
}
export const READER_ERR: Record<string, string> = {
  not_thai_id: 'บัตรนี้ไม่ใช่บัตรประชาชนไทย หรือเสียบกลับด้าน',
  read_failed: 'อ่านบัตรไม่สำเร็จ เช็ดชิปแล้วเสียบใหม่',
}

const plain = (s: string) => s.replace(/\s+/g, '')
/** What differs between the card and the record, for the clerk to check */
export function cardDiff(c: ThaiCard, p: { full_name: string; dob: string; dob_year_only: boolean }): string[] {
  const out: string[] = [], n = plain(p.full_name)
  if (!n.includes(plain(c.first)) || !n.includes(plain(c.last))) out.push(`ชื่อในบัตร ${cardName(c)}`)
  const yearOnly = c.dob_year_only || p.dob_year_only
  if (c.dob && (yearOnly ? c.dob.slice(0, 4) !== p.dob.slice(0, 4) : c.dob !== p.dob)) out.push('วันเกิดในบัตรไม่ตรงกับเวชระเบียน')
  else if (p.dob_year_only && c.dob && !c.dob_year_only) out.push('เวชระเบียนมีแค่ปีเกิด บัตรมีวันเกิดเต็ม')
  return out
}
