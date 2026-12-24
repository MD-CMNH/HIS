import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { baht, bkkToday, errMsg, thDate } from '../lib/util'
import DrugForm from '../components/DrugForm'
import { Msg } from '../components/common'
import type { Drug, Lot } from '../lib/types'

export default function Stock() {
  const { drugs, groups, can } = useApp()
  const [lots, setLots] = useState<Lot[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'low' | 'exp' | 'off'>('all')
  const [q, setQ] = useState('')
  const [form, setForm] = useState<Drug | 'new' | null>(null)
  const [ok, setOk] = useState('')
  const edit = can('pharmacist')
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
  }).filter(r => filter === 'off' ? !r.d.active : filter === 'exp' ? r.expiring || r.expired : r.d.active && (filter === 'all' || r.low))
    .filter(r => { const s = q.trim().toLowerCase(); return !s || r.d.name.toLowerCase().includes(s) || r.d.code.toLowerCase().includes(s) || r.d.barcode === s })
  const start = (d: Drug | 'new') => { setOk(''); setForm(d); scrollTo({ top: 0, behavior: 'smooth' }) }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row" role="group" aria-label="กรอง">
          {([['all', 'ทั้งหมด'], ['low', 'ต่ำกว่าจุดสั่งซื้อ'], ['exp', 'ใกล้หมดอายุ / หมดอายุ'], ['off', 'เลิกใช้แล้ว']] as const).map(([k, l]) => (
            <button key={k} className={filter === k ? 'pri' : ''} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        {edit && <button onClick={() => start('new')}>+ เพิ่มยาใหม่</button>}
      </div>
      <Msg err={err} ok={ok} />
      {form && <DrugForm key={form === 'new' ? 'new' : form.id} d={form === 'new' ? undefined : form}
        stock={form === 'new' ? 0 : lots.filter(l => l.drug_id === form.id).reduce((s, l) => s + l.qty, 0)}
        onDone={m => { setForm(null); setOk(m) }} onCancel={() => setForm(null)} />}
      {edit && !form && <Receive onDone={load} />}
      <label style={{ marginTop: 12 }}>ค้นหายา<input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ชื่อ รหัส หรือบาร์โค้ด" /></label>
      {!rows.length && <p className="mut">ไม่พบยา</p>}
      <div className="scroll" style={{ marginTop: 12 }}><table>
        <thead><tr><th>รหัส</th><th>ยา</th><th>กลุ่ม</th><th className="num">ราคา</th><th className="num">คงคลัง</th><th>หมดอายุก่อนสุด</th><th>สถานะ</th>{edit && <th></th>}</tr></thead>
        <tbody>{rows.map(r => (
          <Fragment key={r.d.id}>
            <tr onClick={() => setOpen(open === r.d.id ? null : r.d.id)} style={{ cursor: 'pointer' }}>
              <td>{r.d.code}</td><td>{r.d.name}</td>
              <td className="mut">{groups.find(g => g.code === r.d.grp)?.name}</td>
              <td className="num">{baht(r.d.price)}</td>
              <td className="num">{r.qty} {r.d.unit}</td>
              <td>{r.next ? thDate(r.next) : '-'}</td>
              <td><div className="chips" style={{ margin: 0 }}>
                {r.d.active && r.low && <span className="chip bad">ต่ำกว่า {r.d.reorder_level}</span>}
                {r.expiring && <span className="chip warn">ใกล้หมดอายุ</span>}
                {r.expired && <span className="chip bad">มีล็อตหมดอายุ ต้องแยกออก</span>}
                {!r.d.active && <span className="chip">เลิกใช้</span>}
              </div></td>
              {edit && <td><button className="link" aria-label={`แก้ไข ${r.d.name}`} onClick={e => { e.stopPropagation(); start(r.d) }}>แก้ไข</button></td>}
            </tr>
            {open === r.d.id && r.ls.map(l => (
              <tr key={'l' + l.id} className="sub">
                <td></td><td colSpan={3}>ล็อต {l.lot}</td>
                <td className="num">{l.qty}</td>
                <td className={l.exp < today ? 'err' : ''}>{thDate(l.exp)}</td><td colSpan={edit ? 2 : 1}></td>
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
          <option value="">— เลือก —</option>{drugs.filter(d => d.active).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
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
