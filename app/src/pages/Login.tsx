import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/util'
import { Msg } from '../components/common'

export default function Login() {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw })
    setBusy(false)
    if (error) setErr(errMsg(error))
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="panel">
        <img className="login-logo" src="/icon-192.png" alt="" aria-hidden="true" />
        <h1>HIS คลินิก</h1>
        <p className="mut">เข้าสู่ระบบสำหรับเจ้าหน้าที่</p>
        <label>อีเมล<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
        <label>รหัสผ่าน<input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /></label>
        <Msg err={err} />
        <button className="pri" disabled={busy}>{busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}</button>
        <p className="mut">ยังไม่มีบัญชีหรือลืมรหัสผ่าน ติดต่อผู้ดูแลระบบของคลินิก (ไม่เปิดให้สมัครเอง)</p>
      </form>
    </div>
  )
}
