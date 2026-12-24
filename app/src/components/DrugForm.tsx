import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { errMsg } from '../lib/util'
import { Msg } from './common'
import type { Drug } from '../lib/types'

const UNITS = ['เม็ด', 'แคปซูล', 'ซอง', 'ขวด', 'หลอด', 'แอมพูล', 'ไวอัล', 'แผ่น', 'ชิ้น']

/** Add a drug, or edit one on the list. Drugs are retired, never deleted. */
export default function DrugForm({ d, stock = 0, onDone, onCancel }: { d?: Drug; stock?: number; onDone: (m: string) => void; onCancel: () => void }) {
  const { groups, drugs, reloadRefs } = useApp()
  const [f, setF] = useState({
    code: d?.code ?? '', name: d?.name ?? '', unit: d?.unit ?? 'เม็ด', grp: d?.grp ?? '',
    price: d ? String(d.price) : '', reorder: String(d?.reorder_level ?? 30), barcode: d?.barcode ?? '', active: d?.active ?? true,
  })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  // same medicine in another strength is fine; show it so a double entry is noticed
  const word = f.name.trim().toLowerCase().split(/\s+/)[0]
  const like = !d && word.length >= 4 ? drugs.filter(x => x.name.toLowerCase().startsWith(word)).slice(0, 5) : []

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const row = {
      name: f.name.trim(), unit: f.unit.trim(), grp: f.grp, price: Number(f.price), reorder_level: Number(f.reorder),
      barcode: f.barcode.trim() || null, active: f.active,
    }
    const { data, error } = d
      ? await supabase.from('drugs').update(row).eq('id', d.id).select('id')
      : await supabase.from('drugs').insert({ ...row, code: f.code.trim().toUpperCase() }).select('id')
    setBusy(false)
    if (error) { setErr(errMsg(error)); return }
    if (!data?.length) { setErr('บันทึกไม่ได้ แก้รายการยาได้เฉพาะเภสัชกรและผู้ดูแลระบบ'); return }
    await reloadRefs()
    onDone(d ? `บันทึก ${row.name} แล้ว` : `เพิ่ม ${row.name} แล้ว ขั้นต่อไปรับยาเข้าคลังพร้อมเลขล็อต`)
  }

  return (
    <form onSubmit={save} className="panel" style={{ marginTop: 12 }}>
      <b>{d ? `แก้ไข ${d.name}` : 'เพิ่มยาใหม่'}</b>
      <div className="g">
        <label>รหัสยา<input value={f.code} disabled={!!d} required maxLength={20} pattern="[A-Za-z0-9_]+" title="ใช้ A-Z 0-9 และ _ เท่านั้น"
          onChange={e => set('code', e.target.value.toUpperCase())} placeholder="เช่น LEV500" />
          {d && <span className="mut">รหัสเปลี่ยนไม่ได้</span>}</label>
        <label style={{ gridColumn: 'span 2' }}>ชื่อยาและความแรง<input value={f.name} required maxLength={120} onChange={e => set('name', e.target.value)} placeholder="เช่น Levetiracetam 500 mg" /></label>
        <label>หน่วย<input value={f.unit} required maxLength={20} list="drug-units" onChange={e => set('unit', e.target.value)} />
          <datalist id="drug-units">{UNITS.map(u => <option key={u} value={u} />)}</datalist></label>
        <label>ราคาขาย / หน่วย (บาท)<input type="number" inputMode="decimal" min="0" step="0.01" required value={f.price} onChange={e => set('price', e.target.value)} /></label>
        <label>เตือนเมื่อเหลือต่ำกว่า<input type="number" min="0" step="1" required value={f.reorder} onChange={e => set('reorder', e.target.value)} /></label>
        <label>บาร์โค้ด (ถ้ามี)<input value={f.barcode} maxLength={50} onChange={e => set('barcode', e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></label>
        <label style={{ gridColumn: '1 / -1' }}>กลุ่มยา
          <select value={f.grp} required onChange={e => set('grp', e.target.value)}>
            <option value="">— เลือก —</option>{groups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
          </select>
          <span className={f.grp === 'other' ? 'err' : 'mut'}>{f.grp === 'other'
            ? 'ยาที่ไม่จัดกลุ่มจะไม่ถูกตรวจแพ้ยาตามกลุ่มและยาซ้ำซ้อน เลือกกลุ่มที่ตรงถ้ามี'
            : 'ใช้ตรวจแพ้ยา ยาซ้ำซ้อน และยาตีกัน เลือกให้ตรง'}</span></label>
      </div>
      {like.length > 0 && <p className="mut">มีในรายการแล้ว: {like.map(x => x.name + (x.active ? '' : ' (เลิกใช้)')).join(', ')}</p>}
      {d && Number(f.price) !== Number(d.price) && <p className="mut">ราคาใหม่ใช้กับบิลที่ยังไม่ออกใบเสร็จทันที ใบเสร็จเดิมไม่เปลี่ยน</p>}
      {d && <label className="radio"><input type="checkbox" checked={!f.active} onChange={e => set('active', !e.target.checked)} />เลิกใช้ยานี้ (แพทย์จะสั่งไม่ได้ ประวัติเดิมยังอยู่)</label>}
      {d && !f.active && stock > 0 && <div className="alert soft">ยังมียาในคลัง {stock} {f.unit} ต้องแยกออกจากชั้นจ่าย</div>}
      <Msg err={err} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="pri" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        <button type="button" onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  )
}
