import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { baht, CAT_TH, errMsg } from '../lib/util'
import { Msg } from './common'
import type { Charge, Service } from '../lib/types'

export function useServices(all = false) {
  const [rows, setRows] = useState<Service[]>([])
  const [n, setN] = useState(0)
  useEffect(() => {
    let q = supabase.from('services').select('*').order('category').order('name')
    if (!all) q = q.eq('active', true)
    void q.then(({ data }) => setRows((data ?? []) as Service[]))
  }, [all, n])
  return { services: rows, reloadServices: () => setN(x => x + 1) }
}

// Services charged to a visit (procedures, lab, certificates…).
// The price comes from the price list in the database, not from here.
export function Charges({ visitId, onChange, title = 'ค่าบริการ / หัตถการ' }: { visitId: string; onChange?: () => void; title?: string }) {
  const { services } = useServices()
  const [rows, setRows] = useState<Charge[]>([])
  const [pick, setPick] = useState('')
  const [qty, setQty] = useState('1')
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('visit_charges').select('*').eq('visit_id', visitId).order('id')
    setRows((data ?? []) as Charge[])
  }, [visitId])
  useEffect(() => { void load() }, [load])

  const add = async () => {
    const s = services.find(x => String(x.id) === pick)
    if (!s) { setErr('เลือกรายการจากตารางราคา'); return }
    const q = Number(qty)
    if (!(q > 0)) { setErr('จำนวนต้องมากกว่า 0'); return }
    const { error } = await supabase.from('visit_charges').insert({ visit_id: visitId, service_id: s.id, qty: q, unit_price: s.price })
    if (error) { setErr(errMsg(error)); return }
    setErr(''); setPick(''); setQty('1'); void load(); onChange?.()
  }
  const del = async (id: number) => {
    const { error } = await supabase.from('visit_charges').delete().eq('id', id)
    if (error) { setErr(errMsg(error)); return }
    setErr(''); void load(); onChange?.()
  }

  return (
    <fieldset style={{ marginTop: 12 }}>
      <legend>{title}</legend>
      {rows.length > 0 && (
        <table>
          <tbody>{rows.map(r => {
            const s = services.find(x => x.id === r.service_id)
            return (
              <tr key={r.id}>
                <td>{s?.name ?? 'รายการ #' + r.service_id}</td>
                <td className="num">{r.qty}</td>
                <td className="num">{baht(r.qty * r.unit_price)}</td>
                <td className="num"><button className="link" onClick={() => void del(r.id)}>ลบ</button></td>
              </tr>
            )
          })}</tbody>
        </table>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <select aria-label="รายการค่าบริการ" value={pick} onChange={e => setPick(e.target.value)} style={{ flex: '1 1 220px' }}>
          <option value="">เลือกรายการ…</option>
          {services.map(s => <option key={s.id} value={s.id}>{s.name} · {CAT_TH[s.category]} · {baht(s.price)}</option>)}
        </select>
        <input aria-label="จำนวน" type="number" min="1" step="1" value={qty} onChange={e => setQty(e.target.value)} style={{ width: 80 }} />
        <button type="button" onClick={() => void add()} disabled={!pick}>เพิ่ม</button>
      </div>
      {!services.length && <p className="mut">ยังไม่มีตารางราคา ผู้ดูแลระบบตั้งได้ที่ "บัญชีการเงิน" &gt; "ตั้งค่า"</p>}
      <Msg err={err} />
    </fieldset>
  )
}
