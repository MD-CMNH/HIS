import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { baht, CLAIM_TH, errMsg, METHOD_TH, num, thDateTime } from '../lib/util'
import { Msg } from './common'
import type { Bill, BillItem, Clinic, Payer, Payment, PayMethod } from '../lib/types'

export interface PayRow { method: PayMethod; amount: string; tendered: string; ref: string }
export const newRow = (amount: number, method: PayMethod = 'cash'): PayRow =>
  ({ method, amount: amount > 0 ? String(amount) : '', tendered: '', ref: '' })
export const rowsTotal = (rows: PayRow[]) => rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)
export const rowsJson = (rows: PayRow[]) => rows.filter(r => Number(r.amount) > 0).map(r => ({
  method: r.method, amount: Number(r.amount),
  ...(r.method === 'cash' && r.tendered ? { tendered: Number(r.tendered) } : {}),
  ...(r.method !== 'cash' && r.ref.trim() ? { ref: r.ref.trim() } : {}),
}))

// Split payment: one row per method, cash shows change from the amount handed over
export function PaymentRows({ rows, onChange, due }: { rows: PayRow[]; onChange: (r: PayRow[]) => void; due: number }) {
  const set = (i: number, p: Partial<PayRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const left = Math.round((due - rowsTotal(rows)) * 100) / 100
  return (
    <fieldset>
      <legend>รับชำระ</legend>
      {rows.map((r, i) => {
        const change = r.method === 'cash' && r.tendered ? Number(r.tendered) - (Number(r.amount) || 0) : null
        return (
          <div key={i} className="row" style={{ marginBottom: 6 }}>
            <select aria-label="วิธีชำระ" style={{ width: 'auto' }} value={r.method} onChange={e => set(i, { method: e.target.value as PayMethod })}>
              {(Object.keys(METHOD_TH) as PayMethod[]).map(m => <option key={m} value={m}>{METHOD_TH[m]}</option>)}
            </select>
            <label className="row" style={{ gap: 4 }}>ยอดชำระ
              <input type="number" min="0" step="0.01" inputMode="decimal" value={r.amount} style={{ width: 120 }}
                onChange={e => set(i, { amount: e.target.value })} />
            </label>
            {r.method === 'cash'
              ? <label className="row" style={{ gap: 4 }}>รับเงินมา
                  <input type="number" min="0" step="0.01" inputMode="decimal" value={r.tendered} style={{ width: 120 }}
                    onChange={e => set(i, { tendered: e.target.value })} />
                </label>
              : <input aria-label="เลขอ้างอิง" placeholder="เลขอ้างอิง (ถ้ามี)" value={r.ref} maxLength={60} style={{ width: 170 }}
                  onChange={e => set(i, { ref: e.target.value })} />}
            {change !== null && (change >= 0
              ? <b>ทอน {baht(change)}</b>
              : <span className="err">รับเงินมาไม่พอ</span>)}
            {rows.length > 1 && <button type="button" className="link" onClick={() => onChange(rows.filter((_, j) => j !== i))}>ลบ</button>}
          </div>
        )
      })}
      <div className="row">
        {rows.length < 5 && (
          <button type="button" className="link"
            onClick={() => onChange([...rows, newRow(Math.max(left, 0), rows.some(r => r.method === 'cash') ? 'transfer' : 'cash')])}>
            + แบ่งจ่ายอีกวิธี
          </button>
        )}
        <span className={left < 0 ? 'err' : 'mut'}>
          {left > 0 ? `ยังขาด ${baht(left)} บาท` : left < 0 ? `เกินยอด ${baht(-left)} บาท` : 'ครบยอด'}
        </span>
      </div>
    </fieldset>
  )
}

interface Who { vn: string; queue_no: string; visit_date: string; patients: { hn: string; full_name: string } }

export function Receipt({ billId, copy, onClose, onChanged }: {
  billId: string; copy?: boolean; onClose: () => void; onChanged?: () => void
}) {
  const { can } = useApp()
  const [b, setB] = useState<Bill | null>(null)
  const [items, setItems] = useState<BillItem[]>([])
  const [pays, setPays] = useState<Payment[]>([])
  const [who, setWho] = useState<Who | null>(null)
  const [clinic, setClinic] = useState<Clinic | null>(null)
  const [payer, setPayer] = useState<Payer | null>(null)
  const [cashier, setCashier] = useState('')
  const [collect, setCollect] = useState<PayRow[] | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('bills').select('*').eq('id', billId).single()
    if (error) { setErr(errMsg(error)); return }
    const bill = data as Bill
    setB(bill)
    const [i, p, v, c, py, st] = await Promise.all([
      supabase.from('bill_items').select('*').eq('bill_id', billId).order('id'),
      supabase.from('payments').select('*').eq('bill_id', billId).order('at'),
      supabase.from('visits').select('vn, queue_no, visit_date, patients(hn, full_name)').eq('id', bill.visit_id).single(),
      supabase.from('clinics').select('*').single(),
      bill.payer_id ? supabase.from('payers').select('*').eq('id', bill.payer_id).single() : Promise.resolve({ data: null }),
      bill.by ? supabase.from('staff').select('display_name').eq('user_id', bill.by).maybeSingle() : Promise.resolve({ data: null }),
    ])
    setItems((i.data ?? []) as BillItem[])
    setPays((p.data ?? []) as Payment[])
    setWho(v.data as unknown as Who)
    setClinic(c.data as Clinic)
    setPayer(py.data as Payer | null)
    setCashier((st.data as { display_name: string } | null)?.display_name ?? '')
  }, [billId])
  useEffect(() => { void load() }, [load])

  if (!b) return err ? <Msg err={err} /> : <p className="mut">กำลังโหลด…</p>
  const balance = num(b.copay) - num(b.paid)
  const cashPay = pays.find(p => p.method === 'cash' && p.kind === 'pay' && p.tendered != null)

  const doCollect = async () => {
    if (!collect) return
    setBusy(true); setErr(''); setOk('')
    const { error } = await supabase.rpc('collect_payment', { p_bill: b.id, p_payments: rowsJson(collect) })
    setBusy(false)
    if (error) { setErr(errMsg(error)); return }
    setCollect(null); setOk('รับชำระยอดค้างแล้ว'); void load(); onChanged?.()
  }
  const doVoid = async () => {
    const why = prompt(`ยกเลิกใบเสร็จ ${b.receipt_no}\nเงินที่รับไว้จะบันทึกเป็นการคืนเงินในกะของคุณ และ visit จะกลับไปรอชำระเงิน\n\nเหตุผล:`, '')
    if (why === null) return
    setBusy(true); setErr(''); setOk('')
    const { error } = await supabase.rpc('void_bill', { p_bill: b.id, p_reason: why })
    setBusy(false)
    if (error) { setErr(errMsg(error)); return }
    setOk('ยกเลิกใบเสร็จแล้ว คืนเงินให้ผู้ป่วยตามยอดที่แสดง'); void load(); onChanged?.()
  }

  return (
    <>
      <div className={'receipt' + (b.voided_at ? ' void' : '')}>
        <div className="rhead">
          <h2>{clinic?.name || clinic?.legal_name}</h2>
          {clinic?.legal_name && clinic.legal_name !== clinic.name && <div><b>{clinic.legal_name}</b></div>}
          {clinic?.address && <div>{clinic.address}</div>}
          <div className="mut">
            {[clinic?.phone && 'โทร ' + clinic.phone, clinic?.license_no && 'ใบอนุญาตเลขที่ ' + clinic.license_no,
              clinic?.tax_id && 'เลขประจำตัวผู้เสียภาษี ' + clinic.tax_id].filter(Boolean).join(' · ')}
          </div>
        </div>
        <h3 style={{ textAlign: 'center', margin: '12px 0 4px' }}>
          ใบเสร็จรับเงิน{copy ? ' (สำเนา)' : ''}{b.voided_at ? ' · ยกเลิกแล้ว' : ''}
        </h3>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span>เลขที่ <b>{b.receipt_no}</b></span><span>{thDateTime(b.at)}</span>
        </div>
        {who && <div>{who.patients.full_name} · HN {who.patients.hn} · VN {who.vn}</div>}
        {payer && payer.kind !== 'self' && <div>สิทธิ/ผู้จ่าย: {payer.name}{b.payer_ref ? ' · อ้างอิง ' + b.payer_ref : ''}</div>}
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>รายการ</th><th className="num">จำนวน</th><th className="num">ราคา</th><th className="num">รวม</th></tr></thead>
          <tbody>{items.map(i => (
            <tr key={i.id}>
              <td>{i.description}</td><td className="num">{num(i.qty)}</td>
              <td className="num">{baht(num(i.unit_price))}</td><td className="num">{baht(num(i.qty) * num(i.unit_price))}</td>
            </tr>
          ))}</tbody>
          <tfoot>
            <tr><td colSpan={3}>รวมค่ารักษาพยาบาล</td><td className="num">{baht(num(b.total))}</td></tr>
            {num(b.covered) > 0 && <tr><td colSpan={3}>{payer?.name ?? 'สิทธิ'} รับผิดชอบ</td><td className="num">−{baht(num(b.covered))}</td></tr>}
            {num(b.discount) > 0 && <tr><td colSpan={3}>ส่วนลด ({b.discount_reason})</td><td className="num">−{baht(num(b.discount))}</td></tr>}
            <tr className="tot"><td colSpan={3}>ผู้ป่วยชำระ</td><td className="num">{baht(num(b.copay))}</td></tr>
            {pays.map(p => (
              <tr key={p.id} className="sub">
                <td colSpan={3}>
                  {p.kind === 'refund' ? 'คืนเงิน ' : 'รับ '}{METHOD_TH[p.method]}
                  {p.ref && p.kind === 'pay' ? ' · ' + p.ref : ''} <span className="mut">{thDateTime(p.at)}</span>
                </td>
                <td className="num">{baht(num(p.amount))}</td>
              </tr>
            ))}
            {cashPay && <tr className="sub"><td colSpan={3}>รับเงินสดมา {baht(num(cashPay.tendered))} · ทอน</td>
              <td className="num">{baht(num(cashPay.tendered) - num(cashPay.amount))}</td></tr>}
            {!b.voided_at && balance > 0 && <tr><td colSpan={3} className="err">ค้างชำระ ({b.debt_note})</td><td className="num err">{baht(balance)}</td></tr>}
          </tfoot>
        </table>
        {b.voided_at && <p className="err">ยกเลิกเมื่อ {thDateTime(b.voided_at)} · เหตุผล: {b.void_reason}</p>}
        <p className="mut" style={{ marginTop: 10 }}>
          ค่ารักษาพยาบาลได้รับยกเว้นภาษีมูลค่าเพิ่ม{clinic?.receipt_note ? ' · ' + clinic.receipt_note : ''}
          <br />ผู้รับเงิน {cashier}
        </p>
        {b.claim_state && <p className="mut noprint">เรียกเก็บผู้จ่าย: {CLAIM_TH[b.claim_state]}{b.claim_ref ? ' · ' + b.claim_ref : ''}</p>}
      </div>
      <Msg err={err} ok={ok} />
      {collect && (
        <div className="noprint" style={{ marginTop: 12, maxWidth: 560 }}>
          <PaymentRows rows={collect} onChange={setCollect} due={balance} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="pri" disabled={busy} onClick={() => void doCollect()}>บันทึกรับชำระยอดค้าง</button>
            <button onClick={() => setCollect(null)}>ยกเลิก</button>
          </div>
        </div>
      )}
      <div className="row noprint" style={{ marginTop: 12 }}>
        <button className="pri" onClick={() => print()}>พิมพ์</button>
        {can('cashier') && !b.voided_at && balance > 0 && !collect &&
          <button onClick={() => setCollect([newRow(balance)])}>รับชำระยอดค้าง {baht(balance)}</button>}
        {can('cashier') && !b.voided_at && <button className="danger" disabled={busy} onClick={() => void doVoid()}>ยกเลิกใบเสร็จ</button>}
        <button onClick={onClose}>ปิด</button>
      </div>
    </>
  )
}
