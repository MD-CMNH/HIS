import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import {
  addDays, baht, bkkDay, bkkToday, CAT_TH, CLAIM_TH, dayStart, downloadCsv, errMsg, METHOD_TH, num,
  PAYER_KIND_TH, SERVICE_CATS, thDate, thDateTime,
} from '../lib/util'
import { Msg } from '../components/common'
import { useServices } from '../components/Charges'
import { Receipt } from '../components/Receipt'
import type { Bill, Category, ClaimState, Clinic, Coverage, Payer, PayerKind, PayMethod, Service, Shift, ShiftSummary } from '../lib/types'

type Sub = 'report' | 'debt' | 'claims' | 'shifts' | 'settings'
type BillRow = Bill & { visits: { vn: string; visit_date: string; patients: { hn: string; full_name: string } } | null; payers: { name: string; kind: PayerKind } | null }
const BILL_SELECT = '*, visits(vn, visit_date, patients(hn, full_name)), payers(name, kind)'

export default function Finance() {
  const { can } = useApp()
  const [sub, setSub] = useState<Sub>('report')
  const [open, setOpen] = useState<string | null>(null)
  const [n, setN] = useState(0)
  const tabs: [Sub, string][] = [['report', 'สรุปรายได้'], ['debt', 'ค้างชำระ'], ['claims', 'เรียกเก็บผู้จ่าย'], ['shifts', 'กะการเงิน']]
  if (can('admin')) tabs.push(['settings', 'ตั้งค่าราคา / สิทธิ'])

  if (open) return <Receipt billId={open} copy onClose={() => setOpen(null)} onChanged={() => setN(x => x + 1)} />
  return (
    <>
      <div className="row noprint" style={{ marginBottom: 16 }}>
        {tabs.map(([id, label]) => <button key={id} aria-pressed={sub === id} onClick={() => setSub(id)}>{label}</button>)}
      </div>
      {sub === 'report' && <Report key={n} onOpen={setOpen} />}
      {sub === 'debt' && <Debts key={n} onOpen={setOpen} />}
      {sub === 'claims' && <Claims onOpen={setOpen} />}
      {sub === 'shifts' && <Shifts />}
      {sub === 'settings' && <Settings />}
    </>
  )
}

// ---------------------------------------------------------------- report
interface Report {
  bills: number; total: number; covered: number; discount: number; due: number; unpaid: number; collected: number
  voided: { n: number; total: number }
  by_method: { method: PayMethod; pay: number; refund: number; net: number }[]
  by_category: { category: Category; amount: number; covered: number }[]
  by_payer: { payer: string; kind: PayerKind | null; n: number; total: number; covered: number }[]
  daily: { day: string; bills: number; total: number; covered: number; discount: number; due: number; collected: number }[]
  outstanding: { n: number; amount: number }
}

function monthStart(d: string) { return d.slice(0, 8) + '01' }

function Range({ from, to, set }: { from: string; to: string; set: (f: string, t: string) => void }) {
  const today = bkkToday()
  const m0 = monthStart(today)
  const pm0 = monthStart(addDays(m0, -1))
  return (
    <div className="row noprint" style={{ marginBottom: 12 }}>
      <button aria-pressed={from === today && to === today} onClick={() => set(today, today)}>วันนี้</button>
      <button aria-pressed={from === addDays(today, -1) && to === addDays(today, -1)} onClick={() => set(addDays(today, -1), addDays(today, -1))}>เมื่อวาน</button>
      <button aria-pressed={from === m0 && to === today} onClick={() => set(m0, today)}>เดือนนี้</button>
      <button aria-pressed={from === pm0 && to === addDays(m0, -1)} onClick={() => set(pm0, addDays(m0, -1))}>เดือนก่อน</button>
      <label className="row" style={{ gap: 4 }}>จาก <input type="date" value={from} onChange={e => e.target.value && set(e.target.value, to)} /></label>
      <label className="row" style={{ gap: 4 }}>ถึง <input type="date" value={to} onChange={e => e.target.value && set(from, e.target.value)} /></label>
    </div>
  )
}

function Report({ onOpen }: { onOpen: (id: string) => void }) {
  const today = bkkToday()
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [r, setR] = useState<Report | null>(null)
  const [bills, setBills] = useState<BillRow[]>([])
  const [err, setErr] = useState('')

  useEffect(() => {
    void Promise.all([
      supabase.rpc('finance_report', { p_from: from, p_to: to }),
      supabase.from('bills').select(BILL_SELECT).gte('at', dayStart(from)).lt('at', dayStart(addDays(to, 1))).order('at').limit(2000),
    ]).then(([a, b]) => {
      if (a.error) { setErr(errMsg(a.error)); return }
      setErr(''); setR(a.data as Report); setBills((b.data ?? []) as unknown as BillRow[])
    })
  }, [from, to])

  const csv = () => downloadCsv(`receipts_${from}_${to}.csv`, [
    ['วันที่', 'เวลา', 'เลขที่ใบเสร็จ', 'HN', 'ชื่อผู้ป่วย', 'VN', 'ผู้จ่าย', 'ค่ารักษารวม', 'สิทธิรับผิดชอบ', 'ส่วนลด', 'ผู้ป่วยชำระ', 'รับแล้ว', 'ค้าง', 'วิธีชำระ', 'สถานะ'],
    ...bills.map(b => [bkkDay(b.at), new Date(b.at).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }),
      b.receipt_no, b.visits?.patients.hn ?? '', b.visits?.patients.full_name ?? '', b.visits?.vn ?? '', b.payers?.name ?? '',
      num(b.total), num(b.covered), num(b.discount), num(b.copay), num(b.paid), b.voided_at ? 0 : num(b.copay) - num(b.paid), b.method,
      b.voided_at ? 'ยกเลิก: ' + (b.void_reason ?? '') : 'ปกติ']),
  ])

  return (
    <>
      <Range from={from} to={to} set={(f, t) => { setFrom(f); setTo(t < f ? f : t) }} />
      <Msg err={err} />
      {r && (
        <>
          <h2 className="printonly">รายงานการเงิน {thDate(from)}{from !== to ? ' – ' + thDate(to) : ''}</h2>
          <div className="kpi">
            <div className="hi"><span>รับเงินจริง</span><b>{baht(num(r.collected))}</b><span className="mut">หักเงินคืนแล้ว</span></div>
            <div><span>ค่ารักษารวม</span><b>{baht(num(r.total))}</b><span className="mut">{r.bills} ใบเสร็จ</span></div>
            <div><span>สิทธิ / ผู้จ่ายรับผิดชอบ</span><b>{baht(num(r.covered))}</b><span className="mut">ต้องเรียกเก็บ</span></div>
            <div><span>ส่วนลด</span><b>{baht(num(r.discount))}</b></div>
            <div><span>ค้างชำระ (ทั้งหมด)</span><b>{baht(num(r.outstanding.amount))}</b><span className="mut">{r.outstanding.n} ใบ</span></div>
          </div>
          {r.voided.n > 0 && <p className="mut">ยกเลิกใบเสร็จ {r.voided.n} ใบ (ยอด {baht(num(r.voided.total))} บาท) ไม่นับรวมในยอดด้านบน</p>}
          <div className="g" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))', alignItems: 'start' }}>
            <table>
              <thead><tr><th>วิธีชำระ</th><th className="num">รับ</th><th className="num">คืน</th><th className="num">สุทธิ</th></tr></thead>
              <tbody>{r.by_method.map(m => (
                <tr key={m.method}><td>{METHOD_TH[m.method]}</td><td className="num">{baht(num(m.pay))}</td>
                  <td className="num">{num(m.refund) ? baht(num(m.refund)) : ''}</td><td className="num">{baht(num(m.net))}</td></tr>
              ))}</tbody>
            </table>
            <table>
              <thead><tr><th>หมวด</th><th className="num">ยอด</th><th className="num">สิทธิจ่าย</th></tr></thead>
              <tbody>{r.by_category.map(c => (
                <tr key={c.category}><td>{CAT_TH[c.category]}</td><td className="num">{baht(num(c.amount))}</td><td className="num">{num(c.covered) ? baht(num(c.covered)) : ''}</td></tr>
              ))}</tbody>
            </table>
            <table>
              <thead><tr><th>ผู้จ่าย</th><th className="num">ใบ</th><th className="num">ยอด</th><th className="num">ผู้จ่ายรับผิดชอบ</th></tr></thead>
              <tbody>{r.by_payer.map(p => (
                <tr key={p.payer}><td>{p.payer}</td><td className="num">{p.n}</td><td className="num">{baht(num(p.total))}</td><td className="num">{num(p.covered) ? baht(num(p.covered)) : ''}</td></tr>
              ))}</tbody>
            </table>
          </div>
          {r.daily.length > 1 && (
            <>
              <h3 style={{ marginTop: 20 }}>รายวัน</h3>
              <div className="scroll"><table>
                <thead><tr><th>วันที่</th><th className="num">ใบเสร็จ</th><th className="num">ค่ารักษา</th><th className="num">สิทธิ</th><th className="num">ส่วนลด</th><th className="num">ผู้ป่วยชำระ</th><th className="num">รับเงินจริง</th></tr></thead>
                <tbody>{r.daily.filter(d => d.bills || num(d.collected)).map(d => (
                  <tr key={d.day}><td>{thDate(d.day)}</td><td className="num">{d.bills}</td><td className="num">{baht(num(d.total))}</td>
                    <td className="num">{baht(num(d.covered))}</td><td className="num">{baht(num(d.discount))}</td><td className="num">{baht(num(d.due))}</td><td className="num">{baht(num(d.collected))}</td></tr>
                ))}</tbody>
              </table></div>
            </>
          )}
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 20 }}>
            <h3>ทะเบียนใบเสร็จ ({bills.length})</h3>
            <div className="row noprint">
              <button onClick={csv} disabled={!bills.length}>ดาวน์โหลด CSV</button>
              <button onClick={() => print()}>พิมพ์รายงาน</button>
            </div>
          </div>
          <div className="scroll"><table>
            <thead><tr><th>เวลา</th><th>เลขที่</th><th>ผู้ป่วย</th><th>ผู้จ่าย</th><th className="num">รวม</th><th className="num">ผู้ป่วยชำระ</th><th>วิธี</th></tr></thead>
            <tbody>{bills.map(b => (
              <tr key={b.id} className={b.voided_at ? 'dim' : ''}>
                <td>{thDateTime(b.at)}</td>
                <td><button className="link" onClick={() => onOpen(b.id)}>{b.receipt_no}</button>{b.voided_at && ' (ยกเลิก)'}</td>
                <td>{b.visits?.patients.full_name} <span className="mut">HN {b.visits?.patients.hn}</span></td>
                <td>{b.payers?.name ?? ''}</td>
                <td className="num">{baht(num(b.total))}</td><td className="num">{baht(num(b.copay))}</td>
                <td>{b.method}{!b.voided_at && num(b.copay) > num(b.paid) ? ' · ค้าง ' + baht(num(b.copay) - num(b.paid)) : ''}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------- outstanding
function Debts({ onOpen }: { onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<BillRow[]>([])
  useEffect(() => {
    void supabase.from('bills').select(BILL_SELECT).is('voided_at', null).not('debt_note', 'is', null).order('at')
      .then(({ data }) => setRows(((data ?? []) as unknown as BillRow[]).filter(b => num(b.copay) > num(b.paid))))
  }, [])
  const sum = rows.reduce((s, b) => s + num(b.copay) - num(b.paid), 0)
  return (
    <>
      <h2>ค้างชำระ {rows.length} ราย · {baht(sum)} บาท</h2>
      {!rows.length ? <p className="mut">ไม่มียอดค้างชำระ</p> : (
        <div className="scroll"><table>
          <thead><tr><th>วันที่</th><th>ใบเสร็จ</th><th>ผู้ป่วย</th><th className="num">ยอด</th><th className="num">ค้าง</th><th>หมายเหตุ</th></tr></thead>
          <tbody>{rows.map(b => (
            <tr key={b.id}>
              <td>{thDate(bkkDay(b.at))}</td>
              <td><button className="link" onClick={() => onOpen(b.id)}>{b.receipt_no}</button></td>
              <td>{b.visits?.patients.full_name} <span className="mut">HN {b.visits?.patients.hn}</span></td>
              <td className="num">{baht(num(b.copay))}</td><td className="num err">{baht(num(b.copay) - num(b.paid))}</td>
              <td>{b.debt_note}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="note">กดเลขใบเสร็จเพื่อรับชำระยอดค้าง (ต้องเปิดกะที่หน้า "การเงิน" ก่อน)</p>
    </>
  )
}

// ---------------------------------------------------------------- claims
function Claims({ onOpen }: { onOpen: (id: string) => void }) {
  const today = bkkToday()
  const [from, setFrom] = useState(monthStart(today))
  const [to, setTo] = useState(today)
  const [payers, setPayers] = useState<Payer[]>([])
  const [payer, setPayer] = useState('')
  const [state, setState] = useState<ClaimState | ''>('pending')
  const [rows, setRows] = useState<BillRow[]>([])
  const [sel, setSel] = useState<string[]>([])
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [n, setN] = useState(0)

  useEffect(() => {
    void supabase.from('payers').select('*').neq('kind', 'self').order('name').then(({ data }) => setPayers((data ?? []) as Payer[]))
  }, [])
  useEffect(() => {
    let q = supabase.from('bills').select(BILL_SELECT).is('voided_at', null).gt('covered', 0)
      .gte('at', dayStart(from)).lt('at', dayStart(addDays(to, 1))).order('at')
    if (payer) q = q.eq('payer_id', Number(payer))
    if (state) q = q.eq('claim_state', state)
    void q.then(({ data, error }) => {
      if (error) setErr(errMsg(error)); else { setRows((data ?? []) as unknown as BillRow[]); setSel([]) }
    })
  }, [from, to, payer, state, n])

  const move = async (to: ClaimState, label: string) => {
    let ref: string | null = null
    if (to === 'submitted') {
      ref = prompt(`ส่งเรียกเก็บ ${sel.length} รายการ\nเลขที่หนังสือ / ใบแจ้งหนี้ (ไม่บังคับ):`, '')
      if (ref === null) return
    } else if (!confirm(`เปลี่ยน ${sel.length} รายการเป็น "${label}"?`)) return
    setErr(''); setOk('')
    const { error } = await supabase.rpc('set_claim_state', { p_bills: sel, p_state: to, p_ref: ref })
    if (error) setErr(errMsg(error)); else { setOk(`เปลี่ยน ${sel.length} รายการเป็น "${label}" แล้ว`); setN(x => x + 1) }
  }
  const total = rows.reduce((s, b) => s + num(b.covered), 0)
  const csv = () => downloadCsv(`claims_${from}_${to}.csv`, [
    ['วันที่รับบริการ', 'เลขที่ใบเสร็จ', 'VN', 'HN', 'ชื่อผู้ป่วย', 'ผู้จ่าย', 'เลขอ้างอิงสิทธิ', 'ค่ารักษารวม', 'ยอดเรียกเก็บ', 'สถานะ', 'เลขที่หนังสือเรียกเก็บ'],
    ...rows.map(b => [b.visits?.visit_date ?? '', b.receipt_no, b.visits?.vn ?? '', b.visits?.patients.hn ?? '', b.visits?.patients.full_name ?? '',
      b.payers?.name ?? '', b.payer_ref ?? '', num(b.total), num(b.covered), b.claim_state ? CLAIM_TH[b.claim_state] : '', b.claim_ref ?? '']),
  ])

  return (
    <>
      <Range from={from} to={to} set={(f, t) => { setFrom(f); setTo(t < f ? f : t) }} />
      <div className="row">
        <select aria-label="ผู้จ่าย" value={payer} onChange={e => setPayer(e.target.value)}>
          <option value="">ทุกผู้จ่าย</option>
          {payers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="สถานะ" value={state} onChange={e => setState(e.target.value as ClaimState | '')}>
          <option value="">ทุกสถานะ</option>
          {(Object.keys(CLAIM_TH) as ClaimState[]).map(s => <option key={s} value={s}>{CLAIM_TH[s]}</option>)}
        </select>
        <button onClick={csv} disabled={!rows.length}>ดาวน์โหลด CSV</button>
      </div>
      <h3 style={{ marginTop: 12 }}>{rows.length} รายการ · ยอดเรียกเก็บ {baht(total)} บาท</h3>
      {!payers.length && <p className="mut">ยังไม่มีผู้จ่ายอื่นนอกจาก "ชำระเอง" ผู้ดูแลระบบเพิ่มได้ที่ "ตั้งค่าราคา / สิทธิ"</p>}
      {sel.length > 0 && (
        <div className="row panel" style={{ margin: '8px 0' }}>
          <b>เลือก {sel.length}</b>
          <button onClick={() => void move('submitted', CLAIM_TH.submitted)}>ส่งเรียกเก็บแล้ว</button>
          <button onClick={() => void move('paid', CLAIM_TH.paid)}>ได้รับเงินแล้ว</button>
          <button onClick={() => void move('rejected', CLAIM_TH.rejected)}>ถูกปฏิเสธ</button>
          <button onClick={() => void move('pending', CLAIM_TH.pending)}>กลับเป็นรอส่ง</button>
        </div>
      )}
      <Msg err={err} ok={ok} />
      {rows.length > 0 && (
        <div className="scroll"><table>
          <thead><tr>
            <th><input type="checkbox" aria-label="เลือกทั้งหมด" checked={sel.length === rows.length}
              onChange={e => setSel(e.target.checked ? rows.map(r => r.id) : [])} /></th>
            <th>วันที่</th><th>ใบเสร็จ</th><th>ผู้ป่วย</th><th>ผู้จ่าย</th><th className="num">เรียกเก็บ</th><th>สถานะ</th>
          </tr></thead>
          <tbody>{rows.map(b => (
            <tr key={b.id}>
              <td><input type="checkbox" aria-label={'เลือก ' + b.receipt_no} checked={sel.includes(b.id)}
                onChange={e => setSel(e.target.checked ? [...sel, b.id] : sel.filter(x => x !== b.id))} /></td>
              <td>{b.visits ? thDate(b.visits.visit_date) : ''}</td>
              <td><button className="link" onClick={() => onOpen(b.id)}>{b.receipt_no}</button></td>
              <td>{b.visits?.patients.full_name} <span className="mut">HN {b.visits?.patients.hn}</span></td>
              <td>{b.payers?.name}{b.payer_ref ? <span className="mut"> · {b.payer_ref}</span> : ''}</td>
              <td className="num">{baht(num(b.covered))}</td>
              <td>{b.claim_state ? CLAIM_TH[b.claim_state] : ''}{b.claim_ref ? <span className="mut"> · {b.claim_ref}</span> : ''}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- shifts
function Shifts() {
  const [rows, setRows] = useState<Shift[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [detail, setDetail] = useState<ShiftSummary | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void Promise.all([
      supabase.from('cash_shifts').select('*').order('opened_at', { ascending: false }).limit(60),
      supabase.from('staff').select('user_id, display_name'),
    ]).then(([a, b]) => {
      setRows((a.data ?? []) as Shift[])
      setNames(Object.fromEntries((b.data ?? []).map(s => [s.user_id as string, s.display_name as string])))
    })
  }, [])
  const show = async (id: number) => {
    const { data, error } = await supabase.rpc('shift_summary', { p_shift: id })
    if (error) setErr(errMsg(error)); else { setErr(''); setDetail(data as ShiftSummary) }
  }
  return (
    <>
      <h2>กะการเงิน</h2>
      <Msg err={err} />
      {detail && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <b>กะของ {detail.opened_by_name} · {thDateTime(detail.shift.opened_at)}</b>
          <div>รับ {detail.receipts} ใบ{detail.refunds ? ` · คืนเงิน ${detail.refunds} ใบ` : ''} · เงินทอนตั้งต้น {baht(num(detail.shift.opening_float))}</div>
          <div>{detail.methods.map(m => `${METHOD_TH[m.method]} ${baht(num(m.net))}`).join(' · ') || 'ไม่มีการรับเงิน'}</div>
          <button className="link" onClick={() => setDetail(null)}>ปิด</button>
        </div>
      )}
      {!rows.length ? <p className="mut">ยังไม่มีกะ</p> : (
        <div className="scroll"><table>
          <thead><tr><th>เปิด</th><th>ปิด</th><th>ผู้รับเงิน</th><th className="num">ตั้งต้น</th><th className="num">เงินสดควรมี</th><th className="num">นับได้</th><th className="num">ขาด/เกิน</th><th>หมายเหตุ</th></tr></thead>
          <tbody>{rows.map(s => {
            const diff = s.closed_at ? num(s.counted_cash) - num(s.expected_cash) : null
            return (
              <tr key={s.id}>
                <td><button className="link" onClick={() => void show(s.id)}>{thDateTime(s.opened_at)}</button></td>
                <td>{s.closed_at ? thDateTime(s.closed_at) : <span className="chip warn">เปิดอยู่</span>}</td>
                <td>{names[s.opened_by] ?? ''}</td>
                <td className="num">{baht(num(s.opening_float))}</td>
                <td className="num">{s.closed_at ? baht(num(s.expected_cash)) : ''}</td>
                <td className="num">{s.closed_at ? baht(num(s.counted_cash)) : ''}</td>
                <td className={'num' + (diff ? ' err' : '')}>{diff === null ? '' : diff === 0 ? 'ตรง' : (diff > 0 ? '+' : '') + baht(diff)}</td>
                <td>{s.close_note}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- settings (admin)
function Settings() {
  return (
    <>
      <ClinicForm />
      <PriceList />
      <Payers />
    </>
  )
}

function ClinicForm() {
  const { staff, reloadRefs } = useApp()
  const [c, setC] = useState<Clinic | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  useEffect(() => { void supabase.from('clinics').select('*').single().then(({ data }) => setC(data as Clinic)) }, [])
  if (!c) return null
  const f = (k: keyof Clinic) => ({
    value: (c[k] ?? '') as string | number,
    onChange: (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value }),
  })
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setOk('')
    const t = (s: string | null) => (s ?? '').toString().trim() || null
    const { error } = await supabase.from('clinics').update({
      legal_name: t(c.legal_name), address: t(c.address), phone: t(c.phone), tax_id: t(c.tax_id), license_no: t(c.license_no),
      receipt_note: t(c.receipt_note), consult_fee: Number(c.consult_fee), discount_max_pct: Number(c.discount_max_pct),
    }).eq('id', staff.clinic_id)
    if (error) setErr(errMsg(error).includes('tax_id') ? 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก' : errMsg(error))
    else { setOk('บันทึกแล้ว'); void reloadRefs() }
  }
  return (
    <form onSubmit={save} className="panel" style={{ marginBottom: 20 }}>
      <h2>หัวใบเสร็จและค่าบริการ</h2>
      <div className="g" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,260px),1fr))' }}>
        <label>ชื่อสถานพยาบาลตามใบอนุญาต<input {...f('legal_name')} maxLength={200} placeholder={c.name} /></label>
        <label>เลขที่ใบอนุญาตประกอบกิจการ<input {...f('license_no')} maxLength={60} /></label>
        <label>เลขประจำตัวผู้เสียภาษี (ถ้ามี)<input {...f('tax_id')} inputMode="numeric" maxLength={13} /></label>
        <label>โทรศัพท์<input {...f('phone')} maxLength={40} /></label>
      </div>
      <label>ที่อยู่<input {...f('address')} maxLength={300} /></label>
      <label>ข้อความท้ายใบเสร็จ<input {...f('receipt_note')} maxLength={300} /></label>
      <div className="row">
        <label style={{ width: 200 }}>ค่าบริการทางการแพทย์ (บาท/ครั้ง)<input type="number" min="0" step="1" {...f('consult_fee')} /></label>
        <label style={{ width: 240 }}>การเงินให้ส่วนลดได้ไม่เกิน (%)<input type="number" min="0" max="100" step="1" {...f('discount_max_pct')} /></label>
      </div>
      <Msg err={err} ok={ok} />
      <button className="pri" style={{ marginTop: 8 }}>บันทึก</button>
    </form>
  )
}

function PriceList() {
  const { services, reloadServices } = useServices(true)
  const [edit, setEdit] = useState<Record<number, { name: string; price: string }>>({})
  const [nw, setNw] = useState({ code: '', name: '', category: 'procedure', price: '' })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const run = async (p: PromiseLike<{ error: unknown }>, msg: string) => {
    setErr(''); setOk('')
    const { error } = await p
    if (error) { setErr(errMsg(error)); return false }
    setOk(msg); reloadServices(); return true
  }
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await run(supabase.from('services').insert({ code: nw.code.trim().toUpperCase(), name: nw.name.trim(), category: nw.category, price: Number(nw.price) }),
      'เพิ่มรายการแล้ว')) setNw({ code: '', name: '', category: nw.category, price: '' })
  }
  const save = async (s: Service) => {
    const x = edit[s.id]
    if (await run(supabase.from('services').update({ name: x.name.trim(), price: Number(x.price) }).eq('id', s.id), 'บันทึกราคาแล้ว (มีผลกับรายการที่เพิ่มหลังจากนี้)')) {
      const { [s.id]: _, ...rest } = edit
      void _
      setEdit(rest)
    }
  }
  return (
    <div className="panel" style={{ marginBottom: 20 }}>
      <h2>ตารางราคาค่าบริการ</h2>
      <p className="mut">ค่ายาใช้ราคาจากคลังยา · ค่าบริการทางการแพทย์ตั้งด้านบน · เปลี่ยนราคาแล้วไม่กระทบรายการที่คิดไปแล้ว</p>
      <div className="scroll"><table>
        <thead><tr><th>รหัส</th><th>รายการ</th><th>หมวด</th><th className="num">ราคา</th><th></th></tr></thead>
        <tbody>{services.map(s => {
          const x = edit[s.id]
          return (
            <tr key={s.id} className={s.active ? '' : 'dim'}>
              <td>{s.code}</td>
              <td>{x ? <input aria-label="ชื่อรายการ" value={x.name} onChange={e => setEdit({ ...edit, [s.id]: { ...x, name: e.target.value } })} /> : s.name}</td>
              <td>{CAT_TH[s.category]}</td>
              <td className="num">{x
                ? <input aria-label="ราคา" type="number" min="0" step="1" value={x.price} style={{ width: 110 }} onChange={e => setEdit({ ...edit, [s.id]: { ...x, price: e.target.value } })} />
                : baht(num(s.price))}</td>
              <td className="num">
                {x ? <><button className="link" onClick={() => void save(s)}>บันทึก</button>{' '}
                  <button className="link" onClick={() => { const { [s.id]: _, ...r } = edit; void _; setEdit(r) }}>ยกเลิก</button></>
                  : <><button className="link" onClick={() => setEdit({ ...edit, [s.id]: { name: s.name, price: String(s.price) } })}>แก้ไข</button>{' '}
                    <button className="link" onClick={() => void run(supabase.from('services').update({ active: !s.active }).eq('id', s.id), s.active ? 'ปิดใช้งานแล้ว' : 'เปิดใช้งานแล้ว')}>
                      {s.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}</button></>}
              </td>
            </tr>
          )
        })}</tbody>
      </table></div>
      <form onSubmit={add} className="row" style={{ marginTop: 10, alignItems: 'end' }}>
        <label style={{ width: 120 }}>รหัส<input value={nw.code} required pattern="[A-Za-z0-9_\-]{1,20}" title="A-Z 0-9 _ - ไม่เกิน 20 ตัว"
          onChange={e => setNw({ ...nw, code: e.target.value })} /></label>
        <label style={{ flex: '1 1 200px' }}>รายการ<input value={nw.name} required maxLength={120} onChange={e => setNw({ ...nw, name: e.target.value })} /></label>
        <label>หมวด<select value={nw.category} onChange={e => setNw({ ...nw, category: e.target.value })}>
          {SERVICE_CATS.map(c => <option key={c} value={c}>{CAT_TH[c]}</option>)}
        </select></label>
        <label style={{ width: 120 }}>ราคา<input type="number" min="0" step="1" required value={nw.price} onChange={e => setNw({ ...nw, price: e.target.value })} /></label>
        <button className="pri">เพิ่ม</button>
      </form>
      <Msg err={err} ok={ok} />
    </div>
  )
}

const ALL_CATS: Category[] = ['consult', 'drug', 'procedure', 'lab', 'xray', 'physio', 'supply', 'cert', 'other']

function Payers() {
  const [payers, setPayers] = useState<Payer[]>([])
  const [cov, setCov] = useState<Coverage[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [nw, setNw] = useState({ name: '', kind: 'company' as PayerKind })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('payers').select('*').order('kind').order('name'),
      supabase.from('payer_coverage').select('*'),
    ])
    setPayers((a.data ?? []) as Payer[]); setCov((b.data ?? []) as Coverage[])
  }, [])
  useEffect(() => { void load() }, [load])

  const add = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setOk('')
    const { data, error } = await supabase.from('payers').insert({ name: nw.name.trim(), kind: nw.kind }).select().single()
    if (error) { setErr(errMsg(error).includes('payers_clinic_id_name_key') ? 'มีชื่อผู้จ่ายนี้แล้ว' : errMsg(error)); return }
    setNw({ name: '', kind: nw.kind }); setEditing((data as Payer).id); void load()
  }
  const describe = (p: Payer) => {
    if (p.kind === 'self') return 'ผู้ป่วยจ่ายเองทั้งหมด'
    const c = cov.filter(x => x.payer_id === p.id && num(x.pct) > 0)
    if (!c.length) return 'ยังไม่ได้ตั้งความครอบคลุม (ผู้ป่วยจ่ายเองทั้งหมด)'
    return c.map(x => `${CAT_TH[x.category]} ${num(x.pct)}%`).join(', ') +
      (p.visit_cap != null ? ` · เพดาน ${baht(num(p.visit_cap))}/ครั้ง` : '') +
      (num(p.copay_fixed) > 0 ? ` · ผู้ป่วยจ่ายอย่างน้อย ${baht(num(p.copay_fixed))}/ครั้ง` : '')
  }

  return (
    <div className="panel">
      <h2>สิทธิการรักษา / ผู้จ่าย</h2>
      <p className="mut">
        ผู้ป่วยที่ไม่มีผู้จ่ายตรงสิทธิจะชำระเองทั้งหมด · เพิ่มประกันสังคมหรือบัตรทองเฉพาะเมื่อคลินิกเป็นหน่วยบริการคู่สัญญา
        และตั้งอัตราตามสัญญาจริง · บริษัทคู่สัญญาและประกันเอกชนให้การเงินเลือกที่หน้าชำระเงิน
      </p>
      <table>
        <thead><tr><th>ผู้จ่าย</th><th>ประเภท</th><th>ครอบคลุม</th><th></th></tr></thead>
        <tbody>{payers.map(p => (
          <tr key={p.id} className={p.active ? '' : 'dim'}>
            <td>{p.name}</td><td>{PAYER_KIND_TH[p.kind]}</td><td>{describe(p)}</td>
            <td className="num">{p.kind !== 'self' && <button className="link" onClick={() => setEditing(editing === p.id ? null : p.id)}>{editing === p.id ? 'ปิด' : 'ตั้งค่า'}</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      {editing && payers.find(p => p.id === editing) && (
        <PayerEdit key={editing} p={payers.find(p => p.id === editing)!} cov={cov.filter(c => c.payer_id === editing)}
          onSaved={m => { setOk(m); setErr(''); void load() }} onErr={setErr} />
      )}
      <form onSubmit={add} className="row" style={{ marginTop: 12, alignItems: 'end' }}>
        <label style={{ flex: '1 1 220px' }}>เพิ่มผู้จ่าย<input value={nw.name} required maxLength={80} placeholder="เช่น บริษัท ก จำกัด, ประกันสังคม"
          onChange={e => setNw({ ...nw, name: e.target.value })} /></label>
        <label>ประเภท<select value={nw.kind} onChange={e => setNw({ ...nw, kind: e.target.value as PayerKind })}>
          {(['company', 'insurer', 'sso', 'ucs', 'ofc'] as PayerKind[]).map(k => <option key={k} value={k}>{PAYER_KIND_TH[k]}</option>)}
        </select></label>
        <button className="pri">เพิ่ม</button>
      </form>
      <Msg err={err} ok={ok} />
    </div>
  )
}

function PayerEdit({ p, cov, onSaved, onErr }: { p: Payer; cov: Coverage[]; onSaved: (m: string) => void; onErr: (e: string) => void }) {
  const [f, setF] = useState({ name: p.name, copay: String(p.copay_fixed ?? 0), cap: p.visit_cap == null ? '' : String(p.visit_cap), active: p.active })
  const [pct, setPct] = useState<Record<string, string>>(() =>
    Object.fromEntries(ALL_CATS.map(c => [c, String(num(cov.find(x => x.category === c)?.pct ?? 0))])))
  const save = async () => {
    const vals = ALL_CATS.map(c => ({ c, v: Number(pct[c]) }))
    if (vals.some(x => !(x.v >= 0 && x.v <= 100))) { onErr('เปอร์เซ็นต์ต้องอยู่ระหว่าง 0–100'); return }
    const a = await supabase.from('payers').update({
      name: f.name.trim(), copay_fixed: Number(f.copay) || 0, visit_cap: f.cap === '' ? null : Number(f.cap), active: f.active,
    }).eq('id', p.id)
    if (a.error) { onErr(errMsg(a.error)); return }
    const up = vals.filter(x => x.v > 0).map(x => ({ payer_id: p.id, category: x.c, pct: x.v }))
    const del = vals.filter(x => x.v === 0).map(x => x.c)
    if (up.length) {
      const b = await supabase.from('payer_coverage').upsert(up, { onConflict: 'payer_id,category' })
      if (b.error) { onErr(errMsg(b.error)); return }
    }
    if (del.length) {
      const c = await supabase.from('payer_coverage').delete().eq('payer_id', p.id).in('category', del)
      if (c.error) { onErr(errMsg(c.error)); return }
    }
    onSaved('บันทึกผู้จ่าย ' + f.name + ' แล้ว (มีผลกับใบเสร็จที่ออกหลังจากนี้)')
  }
  return (
    <div className="card" style={{ margin: '10px 0' }}>
      <div className="row" style={{ alignItems: 'end' }}>
        <label style={{ flex: '1 1 200px' }}>ชื่อ<input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label style={{ width: 170 }}>ผู้ป่วยจ่ายอย่างน้อย/ครั้ง<input type="number" min="0" step="1" value={f.copay} onChange={e => setF({ ...f, copay: e.target.value })} /></label>
        <label style={{ width: 170 }}>เพดานผู้จ่าย/ครั้ง<input type="number" min="0" step="1" value={f.cap} placeholder="ไม่จำกัด" onChange={e => setF({ ...f, cap: e.target.value })} /></label>
        <label className="radio"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} /> ใช้งาน</label>
      </div>
      <p className="mut" style={{ margin: '8px 0 4px' }}>ผู้จ่ายรับผิดชอบกี่ % ของแต่ละหมวด</p>
      <div className="g">
        {ALL_CATS.map(c => (
          <label key={c}>{CAT_TH[c]}
            <input type="number" min="0" max="100" step="1" value={pct[c]} onChange={e => setPct({ ...pct, [c]: e.target.value })} />
          </label>
        ))}
      </div>
      <button className="pri" style={{ marginTop: 8 }} onClick={() => void save()}>บันทึก</button>
    </div>
  )
}
