import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { baht, bkkToday, errMsg, RIGHTS_TH, thTime } from '../lib/util'
import { Msg, PatientBanner, usePicked, VisitList } from '../components/common'
import type { Bill, BillItem, Patient, QueueRow, Rx } from '../lib/types'

export default function Billing() {
  const { v, pick } = usePicked('payment')
  const [receipt, setReceipt] = useState<Bill | null>(null)
  return (
    <div className="two">
      <div>
        <h2>รอชำระเงิน</h2>
        <VisitList status="payment" selected={v?.id ?? null} onSelect={r => { pick(r); setReceipt(null) }} />
        <TodayBills onOpen={setReceipt} />
      </div>
      <div>
        {receipt ? <Receipt bill={receipt} onClose={() => setReceipt(null)} />
          : v ? <Pay key={v.id} v={v} onPaid={setReceipt} />
          : <p className="mut">เลือกผู้ป่วยจากรายการ</p>}
      </div>
    </div>
  )
}

function Pay({ v, onPaid }: { v: QueueRow; onPaid: (b: Bill) => void }) {
  const { drugs, staff } = useApp()
  const [rx, setRx] = useState<Rx[]>([])
  const [p, setP] = useState<Patient | null>(null)
  const [method, setMethod] = useState('เงินสด')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void Promise.all([
      supabase.from('prescriptions').select('*').eq('visit_id', v.id),
      supabase.from('patients').select('*').eq('id', v.patient_id).single(),
    ]).then(([a, b]) => { setRx((a.data ?? []) as Rx[]); setP(b.data as Patient) })
  }, [v.id, v.patient_id])

  const fee = Number(staff.clinics?.consult_fee ?? 0)
  const lines = [{ k: 'fee', d: 'ค่าบริการทางการแพทย์', q: 1, u: fee },
    ...rx.map(r => { const d = drugs.find(x => x.id === r.drug_id); return { k: String(r.id), d: d?.name ?? '', q: r.qty, u: Number(d?.price ?? 0) } })]
  const total = lines.reduce((s, l) => s + l.q * l.u, 0)
  const covered = p && p.rights !== 'cash' ? total : 0 // preview only; the database computes the real bill

  const pay = async () => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('pay_visit', { p_visit: v.id, p_method: method })
    setBusy(false)
    if (error) setErr(errMsg(error)); else onPaid(data as Bill)
  }

  return (
    <>
      <PatientBanner patientId={v.patient_id} context="billing" visit={v} />
      <table>
        <thead><tr><th>รายการ</th><th className="num">จำนวน</th><th className="num">ราคา</th><th className="num">รวม</th></tr></thead>
        <tbody>{lines.map(l => (
          <tr key={l.k}><td>{l.d}</td><td className="num">{l.q}</td><td className="num">{baht(l.u)}</td><td className="num">{baht(l.q * l.u)}</td></tr>
        ))}</tbody>
        <tfoot>
          <tr><td colSpan={3}>รวม</td><td className="num">{baht(total)}</td></tr>
          <tr><td colSpan={3}>สิทธิ{p ? RIGHTS_TH[p.rights] : ''} ครอบคลุม</td><td className="num">−{baht(covered)}</td></tr>
          <tr className="tot"><td colSpan={3}>ผู้ป่วยชำระ</td><td className="num">{baht(total - covered)}</td></tr>
        </tfoot>
      </table>
      <p className="mut">กติกาสิทธิการรักษายังเป็นตัวอย่าง (เงินสดจ่ายเต็ม สิทธิอื่นเบิกได้ทั้งหมด) ต้องปรับก่อนใช้งานจริง</p>
      <label>วิธีชำระ
        <select value={method} onChange={e => setMethod(e.target.value)}>
          <option>เงินสด</option><option>โอน / QR พร้อมเพย์</option><option>บัตรเครดิต</option><option>เบิกตามสิทธิ</option>
        </select>
      </label>
      <Msg err={err} />
      <button className="pri" style={{ marginTop: 12 }} onClick={pay} disabled={busy}>รับชำระและออกใบเสร็จ</button>
    </>
  )
}

function Receipt({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const { staff } = useApp()
  const [items, setItems] = useState<BillItem[]>([])
  const [who, setWho] = useState<{ hn: string; full_name: string; queue_no: string } | null>(null)
  useEffect(() => {
    void supabase.from('bill_items').select('*').eq('bill_id', bill.id).order('id').then(({ data }) => setItems((data ?? []) as BillItem[]))
    void supabase.from('visits').select('queue_no, patients(hn, full_name)').eq('id', bill.visit_id).single()
      .then(({ data }) => {
        const d = data as unknown as { queue_no: string; patients: { hn: string; full_name: string } } | null
        if (d) setWho({ queue_no: d.queue_no, ...d.patients })
      })
  }, [bill.id, bill.visit_id])

  return (
    <div className="receipt">
      <h2>{staff.clinics?.name}</h2>
      <p>ใบเสร็จรับเงิน เลขที่ {bill.receipt_no}<br />{new Date(bill.at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}</p>
      {who && <p>{who.full_name} · HN {who.hn} · คิว {who.queue_no}</p>}
      <table>
        <tbody>{items.map(i => (
          <tr key={i.id}><td>{i.description}</td><td className="num">{i.qty}</td><td className="num">{baht(i.qty * i.unit_price)}</td></tr>
        ))}</tbody>
        <tfoot>
          <tr><td colSpan={2}>รวม</td><td className="num">{baht(bill.total)}</td></tr>
          <tr><td colSpan={2}>สิทธิครอบคลุม</td><td className="num">−{baht(bill.covered)}</td></tr>
          <tr className="tot"><td colSpan={2}>ชำระ ({bill.method})</td><td className="num">{baht(bill.copay)}</td></tr>
        </tfoot>
      </table>
      <div className="row noprint" style={{ marginTop: 12 }}>
        <button className="pri" onClick={() => print()}>พิมพ์</button>
        <button onClick={onClose}>ปิด</button>
      </div>
    </div>
  )
}

function TodayBills({ onOpen }: { onOpen: (b: Bill) => void }) {
  const { queue } = useApp()
  const [bills, setBills] = useState<Bill[]>([])
  const load = useCallback(async () => {
    const { data } = await supabase.from('bills').select('*').gte('at', bkkToday() + 'T00:00:00+07:00').order('at', { ascending: false })
    setBills((data ?? []) as Bill[])
  }, [])
  const done = queue.filter(q => q.status === 'done').length
  useEffect(() => { void load() }, [load, done])
  if (!bills.length) return null
  const sum = bills.reduce((s, b) => s + Number(b.copay), 0)
  return (
    <div style={{ marginTop: 20 }}>
      <h3>ใบเสร็จวันนี้ · รับเงิน {baht(sum)} บาท</h3>
      <div className="list">
        {bills.map(b => (
          <button key={b.id} className="item" onClick={() => onOpen(b)}>
            <span className="q" style={{ fontSize: 15 }}>{thTime(b.at)}</span>
            <span>{b.receipt_no}</span>
            <span className="mut">{baht(b.copay)} บาท · {b.method}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
