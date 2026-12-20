import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { baht, bkkToday, CAT_TH, dayStart, errMsg, num, PAYER_KIND_TH, thDate, thTime } from '../lib/util'
import { Msg, PatientBanner, usePicked, VisitList } from '../components/common'
import { Charges } from '../components/Charges'
import { DEPT_TH, type Order } from '../components/Orders'
import { newRow, PaymentRows, Receipt, rowsJson, rowsTotal, type PayRow } from '../components/Receipt'
import type { Bill, Payer, Preview, QueueRow, ShiftSummary } from '../lib/types'

interface Target { id: string; patient_id: string; queue_no: string; visit_date: string; row?: QueueRow }
interface OlderRow { id: string; patient_id: string; queue_no: string; visit_date: string; patients: { hn: string; full_name: string } }

export default function Billing() {
  const { v, pick, clear } = usePicked('payment')
  const [older, setOlder] = useState<OlderRow[]>([])
  const [other, setOther] = useState<Target | null>(null)
  const [receipt, setReceipt] = useState<{ id: string; copy: boolean } | null>(null)
  const [n, setN] = useState(0)
  const bump = () => setN(x => x + 1)

  useEffect(() => {
    void supabase.from('visits').select('id, patient_id, queue_no, visit_date, patients(hn, full_name)')
      .eq('status', 'payment').lt('visit_date', bkkToday()).order('visit_date')
      .then(({ data }) => setOlder((data ?? []) as unknown as OlderRow[]))
  }, [n])

  const target: Target | null = v ? { id: v.id, patient_id: v.patient_id, queue_no: v.queue_no, visit_date: v.visit_date, row: v } : other
  const open = (id: string, copy: boolean) => { setReceipt({ id, copy }); clear(); setOther(null) }

  return (
    <>
      <ShiftBar n={n} onChange={bump} />
      <div className="two">
        <div>
          <h2>รอชำระเงิน</h2>
          <VisitList status="payment" selected={v?.id ?? null} onSelect={r => { pick(r); setOther(null); setReceipt(null) }} />
          {older.length > 0 && (
            <>
              <h3 style={{ marginTop: 16 }}>ค้างจากวันก่อน</h3>
              <div className="list">
                {older.map(o => (
                  <button key={o.id} className="item" aria-current={other?.id === o.id}
                    onClick={() => { clear(); setReceipt(null); setOther({ id: o.id, patient_id: o.patient_id, queue_no: o.queue_no, visit_date: o.visit_date }) }}>
                    <span className="q" style={{ fontSize: 15 }}>{o.queue_no}</span>
                    <span><b>{o.patients.full_name}</b></span>
                    <span className="mut">HN {o.patients.hn} · {thDate(o.visit_date)}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          <TodayBills n={n} onOpen={id => open(id, true)} />
        </div>
        <div>
          {receipt ? <Receipt key={receipt.id} billId={receipt.id} copy={receipt.copy} onClose={() => setReceipt(null)} onChanged={bump} />
            : target ? <Pay key={target.id + ':' + n} t={target} onPaid={id => { open(id, false); bump() }} onOpen={id => open(id, true)} />
            : <p className="mut">เลือกผู้ป่วยจากรายการ</p>}
        </div>
      </div>
    </>
  )
}

function ShiftBar({ n, onChange }: { n: number; onChange: () => void }) {
  const [s, setS] = useState<ShiftSummary | null | undefined>(undefined)
  const [float, setFloat] = useState('1000')
  const [closing, setClosing] = useState(false)
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('shift_summary')
    if (error) setErr(errMsg(error)); else setS(data as ShiftSummary | null)
  }, [])
  useEffect(() => { void load() }, [load, n])

  const openShift = async () => {
    setErr(''); setOk('')
    const { error } = await supabase.rpc('open_shift', { p_float: Number(float) })
    if (error) setErr(errMsg(error)); else { void load(); onChange() }
  }
  const closeShift = async () => {
    setErr(''); setOk('')
    const { data, error } = await supabase.rpc('close_shift', { p_counted: Number(counted), p_note: note || null })
    if (error) { setErr(errMsg(error)); return }
    const r = data as ShiftSummary
    const diff = num(r.shift.counted_cash) - num(r.shift.expected_cash)
    setOk(`ปิดกะแล้ว · เงินสดควรมี ${baht(num(r.shift.expected_cash))} นับได้ ${baht(num(r.shift.counted_cash))}` +
      (diff === 0 ? ' ตรงยอด' : diff > 0 ? ` เกิน ${baht(diff)}` : ` ขาด ${baht(-diff)}`))
    setClosing(false); setCounted(''); setNote(''); void load(); onChange()
  }

  if (s === undefined) return null
  return (
    <div className="panel noprint" style={{ marginBottom: 16 }}>
      {s === null ? (
        <div className="row">
          <b>ยังไม่ได้เปิดกะ</b><span className="mut">ต้องเปิดกะก่อนรับเงิน</span>
          <label className="row" style={{ gap: 4 }}>เงินทอนตั้งต้น
            <input type="number" min="0" step="1" value={float} onChange={e => setFloat(e.target.value)} style={{ width: 110 }} />
          </label>
          <button className="pri" onClick={() => void openShift()}>เปิดกะ</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>
              <b>กะเปิดอยู่</b> ตั้งแต่ {thTime(s.shift.opened_at)} น. · รับ {s.receipts} ใบ
              {s.refunds ? ` · คืนเงิน ${s.refunds} ใบ` : ''} · เงินสดในลิ้นชักควรมี <b>{baht(num(s.cash_expected))}</b> บาท
            </span>
            {!closing && <button onClick={() => setClosing(true)}>ปิดกะ / ส่งเงิน</button>}
          </div>
          {s.methods.length > 0 && (
            <div className="mut">{s.methods.map(m => `${m.method === 'cash' ? 'เงินสด' : m.method === 'transfer' ? 'โอน/QR' : 'บัตร'} ${baht(num(m.net))}`).join(' · ')}</div>
          )}
          {closing && (
            <div className="row" style={{ marginTop: 8 }}>
              <label className="row" style={{ gap: 4 }}>นับเงินสดได้
                <input type="number" min="0" step="0.01" value={counted} onChange={e => setCounted(e.target.value)} style={{ width: 130 }} autoFocus />
              </label>
              <input placeholder="หมายเหตุ (ต้องใส่ถ้าเงินขาด/เกิน)" value={note} onChange={e => setNote(e.target.value)} style={{ flex: '1 1 200px' }} />
              <button className="pri" disabled={counted === ''} onClick={() => void closeShift()}>ยืนยันปิดกะ</button>
              <button onClick={() => setClosing(false)}>ยกเลิก</button>
            </div>
          )}
        </>
      )}
      <Msg err={err} ok={ok} />
    </div>
  )
}

function Pay({ t, onPaid, onOpen }: { t: Target; onPaid: (id: string) => void; onOpen: (id: string) => void }) {
  const [payers, setPayers] = useState<Payer[]>([])
  const [payerId, setPayerId] = useState<number | null>(null)
  const [pv, setPv] = useState<Preview | null>(null)
  const [discount, setDiscount] = useState('')
  const [reason, setReason] = useState('')
  const [rows, setRows] = useState<PayRow[]>([])
  const [touched, setTouched] = useState(false)
  const [debtNote, setDebtNote] = useState('')
  const [payerRef, setPayerRef] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [k, setK] = useState(0)
  const [pending, setPending] = useState<Order[]>([])

  // physio / X-ray ordered but not done today: their fee is not on the bill yet
  useEffect(() => {
    void (async () => {
      const o = await supabase.from('service_orders').select('*').eq('patient_id', t.patient_id).in('status', ['ordered', 'in_progress'])
      const rows = (o.data ?? []) as Order[]
      const ids = rows.filter(x => x.dept === 'physio').map(x => x.id)
      const s = ids.length
        ? await supabase.from('pt_sessions').select('order_id').in('order_id', ids).gte('at', dayStart(bkkToday()))
        : { data: [] }
      const doneToday = new Set(((s.data ?? []) as { order_id: string }[]).map(x => x.order_id))
      setPending(rows.filter(x => !doneToday.has(x.id)))
    })()
  }, [t.patient_id])

  useEffect(() => {
    void supabase.from('payers').select('*').eq('active', true).order('kind').order('name').then(({ data }) => setPayers((data ?? []) as Payer[]))
  }, [])
  useEffect(() => {
    void supabase.rpc('bill_preview', { p_visit: t.id, p_payer: payerId }).then(({ data, error }) => {
      if (error) setErr(errMsg(error)); else { setPv(data as Preview); setErr('') }
    })
  }, [t.id, payerId, k])

  const d = Number(discount) || 0
  const toPay = pv ? Math.round((num(pv.due) - d) * 100) / 100 : 0
  useEffect(() => { if (!touched && pv) setRows([newRow(Math.max(toPay, 0))]) }, [toPay, touched, pv])

  if (!pv) return <><PatientBanner patientId={t.patient_id} context="billing" visit={t.row} /><Msg err={err} /></>
  const payer = payers.find(p => p.id === pv.payer_id)
  const got = Math.round(rowsTotal(rows) * 100) / 100
  const short = Math.round((toPay - got) * 100) / 100
  const cashShort = rows.some(r => r.method === 'cash' && r.tendered && Number(r.tendered) < (Number(r.amount) || 0))

  const hasDrug = pv.lines.some(l => l.category === 'drug')
  const backToDoctor = async () => {
    if (!confirm(`ส่ง ${t.queue_no} กลับให้แพทย์แก้ไข (เช่น เปลี่ยนยา)?`)) return
    const { error } = await supabase.from('visits').update({ status: 'doctor' }).eq('id', t.id)
    if (error) setErr(errMsg(error))
  }

  const pay = async () => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('pay_visit', {
      p_visit: t.id, p_payments: rowsJson(rows), p_payer: pv.payer_id, p_discount: d,
      p_discount_reason: d > 0 ? reason : null, p_debt_note: short > 0 ? debtNote : null,
      p_payer_ref: payer && payer.kind !== 'self' ? payerRef || null : null,
    })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onPaid((data as Bill).id)
  }

  return (
    <>
      <PatientBanner patientId={t.patient_id} context="billing" visit={t.row} />
      {t.visit_date !== bkkToday() && <div className="alert soft">visit วันที่ {thDate(t.visit_date)}</div>}
      {pending.length > 0 && t.visit_date === bkkToday() && (
        <div className="alert soft">
          <b>ผู้ป่วยยังมีคำสั่งที่ยังไม่ได้ทำวันนี้: {pending.map(x => `${DEPT_TH[x.dept]} (${x.item})`).join(', ')}</b>
          ถ้าจะทำวันนี้ ให้ไปทำก่อนแล้วค่อยชำระเงิน ค่าบริการจะเข้าบิลเอง (ออกใบเสร็จแล้วเพิ่มค่าบริการไม่ได้)
        </div>
      )}
      {pv.outstanding.length > 0 && (
        <div className="alert soft">
          <b>มียอดค้างชำระเดิม {baht(pv.outstanding.reduce((s, o) => s + num(o.balance), 0))} บาท</b>
          {pv.outstanding.map(o => (
            <button key={o.id} className="link" style={{ marginInlineEnd: 12 }} onClick={() => onOpen(o.id)}>
              {o.receipt_no} ({baht(num(o.balance))})
            </button>
          ))}
        </div>
      )}

      <label>สิทธิ / ผู้จ่าย
        <select value={pv.payer_id} onChange={e => { setPayerId(Number(e.target.value)); setTouched(false); setErr('') }}>
          {payers.map(p => (
            <option key={p.id} value={p.id}>{p.name}{p.kind !== 'self' ? ' · ' + PAYER_KIND_TH[p.kind] : ''}{p.id === pv.default_payer_id ? ' (ตามสิทธิผู้ป่วย)' : ''}</option>
          ))}
        </select>
      </label>
      {payer && payer.kind !== 'self' && (
        <label>เลขอ้างอิงสิทธิ / เลขอนุมัติ (ถ้ามี)
          <input value={payerRef} maxLength={60} onChange={e => setPayerRef(e.target.value)} />
        </label>
      )}

      <table style={{ marginTop: 12 }}>
        <thead><tr><th>รายการ</th><th className="num">จำนวน</th><th className="num">ราคา</th><th className="num">รวม</th>
          {num(pv.covered) > 0 && <th className="num">สิทธิจ่าย</th>}</tr></thead>
        <tbody>{pv.lines.map((l, i) => (
          <tr key={i}>
            <td>{l.description} <span className="mut">{CAT_TH[l.category]}</span></td>
            <td className="num">{num(l.qty)}</td><td className="num">{baht(num(l.unit_price))}</td><td className="num">{baht(num(l.amount))}</td>
            {num(pv.covered) > 0 && <td className="num">{num(l.covered) ? baht(num(l.covered)) : ''}</td>}
          </tr>
        ))}</tbody>
        <tfoot>
          <tr><td colSpan={3}>รวม</td><td className="num">{baht(num(pv.total))}</td></tr>
          {num(pv.covered) > 0 && <tr><td colSpan={3}>{payer?.name} รับผิดชอบ</td><td className="num">−{baht(num(pv.covered))}</td></tr>}
          {d > 0 && <tr><td colSpan={3}>ส่วนลด</td><td className="num">−{baht(d)}</td></tr>}
          <tr className="tot"><td colSpan={3}>ผู้ป่วยชำระ</td><td className="num">{baht(toPay)}</td></tr>
        </tfoot>
      </table>

      <Charges visitId={t.id} title="เพิ่มค่าบริการ (เช่น ใบรับรองแพทย์)" onChange={() => { setK(x => x + 1); setTouched(false) }} />

      <div className="row" style={{ marginTop: 12, alignItems: 'end' }}>
        <label style={{ width: 160 }}>ส่วนลด (สูงสุด {baht(num(pv.discount_max))})
          <input type="number" min="0" step="1" value={discount} onChange={e => { setDiscount(e.target.value); setTouched(false); setErr('') }} />
        </label>
        {d > 0 && <label style={{ flex: '1 1 220px' }}>เหตุผลส่วนลด
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder="เช่น ญาติพนักงาน, ผู้สูงอายุ" />
        </label>}
      </div>

      {toPay > 0 && (
        <div style={{ marginTop: 12 }}>
          {!pv.shift_id && <div className="alert soft">ยังไม่ได้เปิดกะ เปิดกะด้านบนก่อนรับเงิน</div>}
          <PaymentRows rows={rows} onChange={r => { setRows(r); setTouched(true) }} due={toPay} />
          {short > 0 && (
            <label style={{ marginTop: 8 }}>ค้างชำระ {baht(short)} บาท · หมายเหตุ (ต้องใส่)
              <input value={debtNote} onChange={e => setDebtNote(e.target.value)} placeholder="เช่น จ่ายส่วนที่เหลือนัดหน้า" />
            </label>
          )}
        </div>
      )}
      <Msg err={err} />
      {hasDrug && <p className="mut" style={{ marginTop: 12 }}>มีรายการยา — ออกใบเสร็จแล้วระบบส่งผู้ป่วยไปรับยาที่ห้องยา</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="pri" onClick={() => void pay()}
          disabled={busy || short < 0 || cashShort || (d > 0 && reason.trim().length < 3) || (short > 0 && debtNote.trim().length < 3)}>
          {toPay > 0 ? `รับชำระ ${baht(got)} บาท และออกใบเสร็จ` : 'ออกใบเสร็จ (ไม่มียอดชำระ)'}
        </button>
        {t.row && <button type="button" disabled={busy} onClick={() => void backToDoctor()}>ส่งกลับแพทย์</button>}
      </div>
    </>
  )
}

function TodayBills({ n, onOpen }: { n: number; onOpen: (id: string) => void }) {
  const { queue } = useApp()
  const [bills, setBills] = useState<Bill[]>([])
  const done = queue.filter(q => q.status === 'done').length
  useEffect(() => {
    void supabase.from('bills').select('*').gte('at', dayStart(bkkToday())).order('at', { ascending: false })
      .then(({ data }) => setBills((data ?? []) as Bill[]))
  }, [done, n])
  if (!bills.length) return null
  const live = bills.filter(b => !b.voided_at)
  return (
    <div style={{ marginTop: 20 }}>
      <h3>ใบเสร็จวันนี้ {live.length} ใบ · ยอดผู้ป่วยชำระ {baht(live.reduce((s, b) => s + num(b.copay), 0))} บาท</h3>
      <div className="list">
        {bills.map(b => (
          <button key={b.id} className="item" onClick={() => onOpen(b.id)}>
            <span className="q" style={{ fontSize: 15 }}>{thTime(b.at)}</span>
            <span>{b.receipt_no}{b.voided_at && <span className="chip bad" style={{ marginInlineStart: 6 }}>ยกเลิก</span>}</span>
            <span className="mut">{baht(num(b.copay))} บาท · {b.method}{num(b.copay) > num(b.paid) && !b.voided_at ? ' · ค้าง ' + baht(num(b.copay) - num(b.paid)) : ''}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
