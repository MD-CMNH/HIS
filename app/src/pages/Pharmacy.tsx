import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../lib/app'
import { bkkToday, errMsg, rxLabel, thDate } from '../lib/util'
import { CallButton, Msg, PatientBanner, usePicked, VisitList } from '../components/common'
import type { Lot, QueueRow, Rx } from '../lib/types'

export default function Pharmacy() {
  const { v, pick } = usePicked('pharmacy')
  const [done, setDone] = useState('')
  return (
    <div className="two">
      <div><h2>รอรับยา</h2><VisitList status="pharmacy" selected={v?.id ?? null} onSelect={r => { pick(r); setDone('') }} /></div>
      <div>{v ? <Dispense key={v.id} v={v} onDone={setDone} /> : done ? <Msg ok={done} /> : <p className="mut">เลือกผู้ป่วยจากรายการ</p>}</div>
    </div>
  )
}

function Dispense({ v, onDone }: { v: QueueRow; onDone: (m: string) => void }) {
  const { drugs } = useApp()
  const [rx, setRx] = useState<Rx[]>([])
  const [lots, setLots] = useState<Lot[]>([])
  const [hn, setHn] = useState('')
  const [by, setBy] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('prescriptions').select('*').eq('visit_id', v.id).order('id')
    const list = (data ?? []) as Rx[]
    setRx(list)
    if (list.length) {
      const l = await supabase.from('drug_lots').select('*').in('drug_id', list.map(r => r.drug_id))
        .gt('qty', 0).gte('exp', bkkToday()).order('exp')
      setLots((l.data ?? []) as Lot[])
    }
  }, [v.id])
  useEffect(() => { void load() }, [load])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('dispense_visit', { p_visit: v.id, p_hn: hn.trim().padStart(6, '0'), p_birth_year_be: Number(by) })
    setBusy(false)
    if (error) setErr(errMsg(error))
    else if (data === false) setErr('HN หรือปีเกิดไม่ตรงกับผู้ป่วยคิวนี้ ยังไม่ได้จ่ายยา ระบบบันทึกเป็นเหตุการณ์เกือบพลาด (near miss) แล้ว ตรวจสอบตัวผู้ป่วยอีกครั้ง')
    else onDone(`จ่ายยา ${v.queue_no} แล้ว ตัดสต๊อกตามล็อตที่หมดอายุก่อน ส่งชำระเงินแล้ว`)
  }

  const backToDoctor = async () => {
    if (!confirm('ส่งกลับให้แพทย์แก้ใบสั่งยา?')) return
    const { error } = await supabase.from('visits').update({ status: 'doctor' }).eq('id', v.id)
    if (error) setErr(errMsg(error)); else onDone(`ส่ง ${v.queue_no} กลับแพทย์แล้ว`)
  }

  return (
    <>
      <PatientBanner patientId={v.patient_id} context="pharmacy" visit={v} />
      <CallButton v={v} />
      <div className="scroll" style={{ marginTop: 12 }}><table>
        <thead><tr><th>ยา</th><th>วิธีใช้</th><th className="num">จ่าย</th><th className="num">คงคลัง</th><th>ล็อตที่จะตัด</th></tr></thead>
        <tbody>{rx.map(r => {
          const d = drugs.find(x => x.id === r.drug_id)
          const ls = lots.filter(l => l.drug_id === r.drug_id)
          const stock = ls.reduce((s, l) => s + l.qty, 0)
          return (
            <tr key={r.id}>
              <td><b>{d?.name}</b>{r.override_reason && <div className="mut">แพทย์ยืนยัน: {r.override_reason}</div>}</td>
              <td>{rxLabel(r, d?.unit ?? '')}</td>
              <td className="num">{r.qty} {d?.unit}</td>
              <td className={'num' + (stock < r.qty ? ' err' : '')}>{stock}</td>
              <td className="mut">{ls[0] ? `${ls[0].lot} หมด ${thDate(ls[0].exp)}` : 'ไม่มีสต๊อก'}</td>
            </tr>
          )
        })}</tbody>
      </table></div>

      <h3 style={{ marginTop: 16 }}>ฉลากยา</h3>
      <div className="half">
        {rx.map(r => {
          const d = drugs.find(x => x.id === r.drug_id)
          return (
            <div key={r.id} className="label">
              <b>{d?.name}</b> · {r.qty} {d?.unit}<br />{rxLabel(r, d?.unit ?? '')}<br />
              <span className="mut">{v.full_name} · HN {v.hn}</span>
            </div>
          )
        })}
      </div>

      <form onSubmit={submit} className="panel" style={{ marginTop: 16 }}>
        <b>ยืนยันตัวผู้ป่วย 2 อย่างก่อนส่งมอบยา</b>
        <p className="mut">ถามผู้ป่วยหรือดูบัตร ห้ามอ่านจากหน้าจอให้ผู้ป่วยฟัง</p>
        <div className="g">
          <label>HN<input inputMode="numeric" value={hn} onChange={e => setHn(e.target.value)} required /></label>
          <label>ปีเกิด (พ.ศ.)<input inputMode="numeric" maxLength={4} value={by} onChange={e => setBy(e.target.value.replace(/\D/g, ''))} required /></label>
        </div>
        <Msg err={err} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="pri" disabled={busy || by.length !== 4}>ยืนยันและจ่ายยา</button>
          <button type="button" onClick={backToDoctor}>ส่งกลับแพทย์</button>
        </div>
      </form>
    </>
  )
}
