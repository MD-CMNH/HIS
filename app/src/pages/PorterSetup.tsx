import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/util'
import { EQUIP_TH, KIND_TH, type Equip, type EquipKind, type Loc, type LocKind, type PorterData } from '../lib/porter'
import { Msg } from '../components/common'

// Admin: floors, places on each floor (grid position for the 3D map) and porter equipment
export default function PorterSetup({ data }: { data: PorterData }) {
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const done = async (p: PromiseLike<{ error: unknown }>, msg: string) => {
    const { error } = await p
    if (error) { setErr(errMsg(error)); setOk('') } else { setErr(''); setOk(msg); await data.reload() }
  }
  return (
    <div className="half">
      <Msg err={err} ok={ok} />
      <Floors data={data} done={done} />
      <Equipments data={data} done={done} />
      <div style={{ gridColumn: '1 / -1' }}><Places data={data} done={done} /></div>
    </div>
  )
}

type Done = (p: PromiseLike<{ error: unknown }>, msg: string) => Promise<void>

function Floors({ data, done }: { data: PorterData; done: Done }) {
  const [level, setLevel] = useState('')
  const [name, setName] = useState('')
  const add = (e: FormEvent) => {
    e.preventDefault()
    void done(supabase.from('porter_floors').insert({ level: Number(level), name: name.trim() }), 'เพิ่มชั้นแล้ว').then(() => { setLevel(''); setName('') })
  }
  return (
    <div className="panel">
      <h3>ชั้น</h3>
      <table>
        <thead><tr><th>ชั้น</th><th>ชื่อ</th><th>จุด</th><th /></tr></thead>
        <tbody>
          {data.floors.map(f => {
            const n = data.locs.filter(l => l.level === f.level).length
            return (
              <tr key={f.level}>
                <td className="num">{f.level}</td>
                <td><input defaultValue={f.name} aria-label={`ชื่อชั้น ${f.level}`}
                  onBlur={e => e.target.value.trim() && e.target.value !== f.name &&
                    void done(supabase.from('porter_floors').update({ name: e.target.value.trim() }).eq('level', f.level), 'บันทึกชื่อชั้นแล้ว')} /></td>
                <td className="num">{n}</td>
                <td>{n === 0 && <button className="link" onClick={() => void done(supabase.from('porter_floors').delete().eq('level', f.level), 'ลบชั้นแล้ว')}>ลบ</button>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <form className="row" onSubmit={add} style={{ marginTop: 8 }}>
        <input type="number" required min={-5} max={60} value={level} onChange={e => setLevel(e.target.value)} placeholder="ชั้น" style={{ width: 90 }} aria-label="เลขชั้น" />
        <input required value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="ชื่อ เช่น หอผู้ป่วย" style={{ flex: 1 }} aria-label="ชื่อชั้น" />
        <button>เพิ่มชั้น</button>
      </form>
    </div>
  )
}

function Equipments({ data, done }: { data: PorterData; done: Done }) {
  const [kind, setKind] = useState<Exclude<EquipKind, 'walk'>>('wheelchair')
  const [code, setCode] = useState('')
  const add = (e: FormEvent) => {
    e.preventDefault()
    void done(supabase.from('porter_equipment').insert({ kind, code: code.trim().toUpperCase() }), 'เพิ่มอุปกรณ์แล้ว').then(() => setCode(''))
  }
  const set = (e: Equip, patch: Partial<Equip>) => void done(supabase.from('porter_equipment').update(patch).eq('id', e.id), `บันทึก ${e.code} แล้ว`)
  return (
    <div className="panel">
      <h3>อุปกรณ์</h3>
      <table>
        <thead><tr><th>รหัส</th><th>ชนิด</th><th>สถานะ</th><th>ใช้งาน</th></tr></thead>
        <tbody>
          {data.equip.map(e => (
            <tr key={e.id} className={e.active ? '' : 'dim'}>
              <td>{e.code}</td>
              <td>{EQUIP_TH[e.kind]}</td>
              <td>
                {e.status === 'in_use' ? 'กำลังใช้' : (
                  <select value={e.status} onChange={x => set(e, { status: x.target.value as Equip['status'] })} aria-label={`สถานะ ${e.code}`}>
                    <option value="available">ว่าง</option><option value="maintenance">ส่งซ่อม</option>
                  </select>
                )}
              </td>
              <td><input type="checkbox" checked={e.active} onChange={x => set(e, { active: x.target.checked })} aria-label={`เปิดใช้ ${e.code}`} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="row" onSubmit={add} style={{ marginTop: 8 }}>
        <select value={kind} onChange={e => setKind(e.target.value as typeof kind)} aria-label="ชนิดอุปกรณ์">
          {(['wheelchair', 'stretcher', 'bed', 'incubator'] as const).map(k => <option key={k} value={k}>{EQUIP_TH[k]}</option>)}
        </select>
        <input required pattern="[A-Za-z0-9\-]{1,20}" value={code} onChange={e => setCode(e.target.value)} placeholder="รหัส เช่น WC-06" style={{ flex: 1 }} aria-label="รหัสอุปกรณ์" />
        <button>เพิ่ม</button>
      </form>
    </div>
  )
}

const blank = { level: '', name: '', kind: 'other' as LocKind, x: 0, y: 0, w: 3, d: 2, restricted: false }

function Places({ data, done }: { data: PorterData; done: Done }) {
  const [f, setF] = useState(blank)
  const add = (e: FormEvent) => {
    e.preventDefault()
    void done(supabase.from('porter_locations').insert({ ...f, level: Number(f.level), name: f.name.trim() }), 'เพิ่มจุดแล้ว').then(() => setF(blank))
  }
  const set = (l: Loc, patch: Partial<Loc>) => void done(supabase.from('porter_locations').update(patch).eq('id', l.id), `บันทึก ${l.name} แล้ว`)
  const n = (l: Loc, k: 'x' | 'y' | 'w' | 'd', max: number) => (
    <input type="number" min={k === 'x' || k === 'y' ? 0 : 1} max={max} defaultValue={l[k]} style={{ width: 64 }} aria-label={`${k} ของ ${l.name}`}
      onBlur={e => Number(e.target.value) !== l[k] && set(l, { [k]: Number(e.target.value) })} />
  )
  return (
    <div className="panel">
      <h3>จุดรับส่ง</h3>
      <p className="mut">ตำแหน่งบนตาราง 40×40 ช่อง (x, y) และขนาด (กว้าง w, ลึก d) ใช้วาดแผนที่ 3 มิติ จุดที่ปิดใช้งานจะไม่แสดงในฟอร์มขอเปล</p>
      <div className="scroll">
        <table>
          <thead><tr><th>ชั้น</th><th>ชื่อ</th><th>ประเภท</th><th>x</th><th>y</th><th>w</th><th>d</th><th>พื้นที่ควบคุม</th><th>ใช้งาน</th></tr></thead>
          <tbody>
            {data.locs.map(l => (
              <tr key={l.id} className={l.active ? '' : 'dim'}>
                <td className="num">{l.level}</td>
                <td><input defaultValue={l.name} aria-label="ชื่อจุด" onBlur={e => e.target.value.trim() && e.target.value !== l.name && set(l, { name: e.target.value.trim() })} /></td>
                <td>
                  <select value={l.kind} onChange={e => set(l, { kind: e.target.value as LocKind })} aria-label={`ประเภท ${l.name}`}>
                    {(Object.keys(KIND_TH) as LocKind[]).map(k => <option key={k} value={k}>{KIND_TH[k]}</option>)}
                  </select>
                </td>
                <td>{n(l, 'x', 39)}</td><td>{n(l, 'y', 39)}</td><td>{n(l, 'w', 20)}</td><td>{n(l, 'd', 20)}</td>
                <td><input type="checkbox" checked={l.restricted} onChange={e => set(l, { restricted: e.target.checked })} aria-label={`พื้นที่ควบคุม ${l.name}`} /></td>
                <td><input type="checkbox" checked={l.active} onChange={e => set(l, { active: e.target.checked })} aria-label={`เปิดใช้ ${l.name}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="row" onSubmit={add} style={{ marginTop: 8 }}>
        <select required value={f.level} onChange={e => setF({ ...f, level: e.target.value })} aria-label="ชั้นของจุดใหม่">
          <option value="">ชั้น</option>
          {data.floors.map(fl => <option key={fl.level} value={fl.level}>ชั้น {fl.level} {fl.name}</option>)}
        </select>
        <input required maxLength={60} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="ชื่อจุด" style={{ flex: 1 }} aria-label="ชื่อจุดใหม่" />
        <select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as LocKind })} aria-label="ประเภทจุดใหม่">
          {(Object.keys(KIND_TH) as LocKind[]).map(k => <option key={k} value={k}>{KIND_TH[k]}</option>)}
        </select>
        {(['x', 'y', 'w', 'd'] as const).map(k => (
          <input key={k} type="number" min={k === 'x' || k === 'y' ? 0 : 1} max={k === 'x' || k === 'y' ? 39 : 20} value={f[k]} style={{ width: 64 }}
            onChange={e => setF({ ...f, [k]: Number(e.target.value) })} aria-label={k} />
        ))}
        <button>เพิ่มจุด</button>
      </form>
    </div>
  )
}
