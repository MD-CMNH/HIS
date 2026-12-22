import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { baht, bkkToday, errMsg, thDate } from '../lib/util'
import { Msg } from '../components/common'
import type { Lot } from '../lib/types'

export default function Stock() {
  const { drugs, groups, can } = useApp()
  const [lots, setLots] = useState<Lot[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'low' | 'exp'>('all')
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('drug_lots').select('*').gt('qty', 0).order('exp')
    if (error) setErr(errMsg(error)); else { setErr(''); setLots((data ?? []) as Lot[]) }
  }, [])
  useEffect(() => { void load() }, [load])

  const today = bkkToday(), soon = bkkToday(60)
  const rows = drugs.map(d => {
    const ls = lots.filter(l => l.drug_id === d.id)
    const good = ls.filter(l => l.exp >= today)
    const qty = good.reduce((s, l) => s + l.qty, 0)
    return {
      d, ls, qty,
      low: qty < d.reorder_level,
      expiring: good.some(l => l.exp <= soon),
      expired: ls.some(l => l.exp < today),
      next: good[0]?.exp,
    }
  }).filter(r => filter === 'all' || (filter === 'low' ? r.low : r.expiring || r.expired))

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row" role="group" aria-label="กรอง">
          {([['all', 'ทั้งหมด'], ['low', 'ต่ำกว่าจุดสั่งซื้อ'], ['exp', 'ใกล้หมดอายุ / หมดอายุ']] as const).map(([k, l]) => (
            <button key={k} className={filter === k ? 'pri' : ''} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </div>
      <Msg err={err} />
      {can('pharmacist') && <Receive onDone={load} />}
      <div className="scroll" style={{ marginTop: 12 }}><table>
        <thead><tr><th>รหัส</th><th>ยา</th><th>กลุ่ม</th><th className="num">ราคา</th><th className="num">คงคลัง</th><th>หมดอายุก่อนสุด</th><th>สถานะ</th></tr></thead>
        <tbody>{rows.map(r => (
          <Fragment key={r.d.id}>
            <tr onClick={() => setOpen(open === r.d.id ? null : r.d.id)} style={{ cursor: 'pointer' }}>
              <td>{r.d.code}</td><td>{r.d.name}</td>
              <td className="mut">{groups.find(g => g.code === r.d.grp)?.name}</td>
              <td className="num">{baht(r.d.price)}</td>
              <td className="num">{r.qty} {r.d.unit}</td>
              <td>{r.next ? thDate(r.next) : '-'}</td>
              <td><div className="chips" style={{ margin: 0 }}>
                {r.low && <span className="chip bad">ต่ำกว่า {r.d.reorder_level}</span>}
                {r.expiring && <span className="chip warn">ใกล้หมดอายุ</span>}
                {r.expired && <span className="chip bad">มีล็อตหมดอายุ ต้องแยกออก</span>}
              </div></td>
            </tr>
            {open === r.d.id && r.ls.map(l => (
              <tr key={'l' + l.id} className="sub">
                <td></td><td colSpan={3}>ล็อต {l.lot}</td>
                <td className="num">{l.qty}</td>
                <td className={l.exp < today ? 'err' : ''}>{thDate(l.exp)}</td><td></td>
              </tr>
            ))}
          </Fragment>
        ))}</tbody>
      </table></div>
    </>
  )
}

function Receive({ onDone }: { onDone: () => void }) {
  const { drugs } = useApp()
  const [f, setF] = useState({ drug: '', lot: '', exp: '', qty: '' })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr(''); setOk('')
    const { error } = await supabase.rpc('receive_stock', { p_drug: Number(f.drug), p_lot: f.lot, p_exp: f.exp, p_qty: Number(f.qty) })
    if (error) { setErr(errMsg(error)); return }
    setOk(`รับเข้า ${drugs.find(d => String(d.id) === f.drug)?.name} ล็อต ${f.lot} จำนวน ${f.qty} แล้ว`)
    setF({ drug: '', lot: '', exp: '', qty: '' }); onDone()
  }
  return (
    <form onSubmit={submit} className="panel" style={{ marginTop: 12 }}>
      <b>รับยาเข้าคลัง</b>
      <div className="g">
        <label>ยา<select value={f.drug} onChange={e => setF({ ...f, drug: e.target.value })} required>
          <option value="">— เลือก —</option>{drugs.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label>เลขล็อต<input value={f.lot} onChange={e => setF({ ...f, lot: e.target.value })} required /></label>
        <label>วันหมดอายุ<input type="date" min={bkkToday(1)} value={f.exp} onChange={e => setF({ ...f, exp: e.target.value })} required /></label>
        <label>จำนวน<input type="number" min="1" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} required /></label>
      </div>
      <Msg err={err} ok={ok} />
      <button className="pri" style={{ marginTop: 8 }}>รับเข้า</button>
    </form>
  )
}
