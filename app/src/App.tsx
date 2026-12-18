import { useEffect, useState, type ReactElement } from 'react'
import {
  Accessibility, Banknote, Calendar, ClipboardList, FileText, HeartPulse, LogOut, MessageCircle, Monitor,
  IdCard, Package, Pill, ShieldCheck, Stethoscope, Users, type LucideIcon,
} from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { configured, supabase } from './lib/supabase'
import { AppProvider, useApp } from './lib/app'
import { ROLE_TH, errMsg } from './lib/util'
import type { Role, Staff, VisitStatus } from './lib/types'
import Login from './pages/Login'
import Queue from './pages/Queue'
import Patients from './pages/Patients'
import Triage from './pages/Triage'
import Exam from './pages/Exam'
import Pharmacy from './pages/Pharmacy'
import Billing from './pages/Billing'
import Stock from './pages/Stock'
import Audit from './pages/Audit'
import Board from './pages/Board'
import LineInbox from './pages/LineInbox'
import Appointments from './pages/Appointments'
import Finance from './pages/Finance'
import Porter from './pages/Porter'
import Kiosk from './pages/Kiosk'
import KioskSetup from './pages/KioskSetup'
import Screens from './pages/Screens'

interface Tab { id: string; label: string; icon: LucideIcon; roles: Role[]; count?: VisitStatus; el: () => ReactElement }

const TABS: Tab[] = [
  { id: 'queue', label: 'คิววันนี้', icon: ClipboardList, roles: ['reception', 'nurse', 'doctor', 'pharmacist', 'cashier'], el: () => <Queue /> },
  { id: 'patients', label: 'เวชระเบียน', icon: Users, roles: ['reception', 'nurse', 'doctor'], el: () => <Patients /> },
  { id: 'appts', label: 'นัดหมาย', icon: Calendar, roles: ['reception', 'nurse', 'doctor'], el: () => <Appointments /> },
  { id: 'triage', label: 'ซักประวัติ', icon: HeartPulse, roles: ['nurse', 'doctor'], count: 'triage', el: () => <Triage /> },
  { id: 'exam', label: 'ห้องตรวจ', icon: Stethoscope, roles: ['doctor'], count: 'doctor', el: () => <Exam /> },
  { id: 'pharmacy', label: 'ห้องยา', icon: Pill, roles: ['pharmacist'], count: 'pharmacy', el: () => <Pharmacy /> },
  { id: 'billing', label: 'การเงิน', icon: Banknote, roles: ['cashier'], count: 'payment', el: () => <Billing /> },
  { id: 'finance', label: 'บัญชีการเงิน', icon: FileText, roles: ['cashier'], el: () => <Finance /> },
  { id: 'stock', label: 'คลังยา', icon: Package, roles: ['pharmacist', 'doctor', 'nurse'], el: () => <Stock /> },
  { id: 'porter', label: 'เวรเปล', icon: Accessibility, roles: ['reception', 'nurse', 'doctor', 'porter'], el: () => <Porter /> },
  { id: 'line', label: 'LINE', icon: MessageCircle, roles: ['reception', 'nurse', 'doctor'], el: () => <LineInbox /> },
  { id: 'audit', label: 'Audit', icon: ShieldCheck, roles: [], el: () => <Audit /> },
  { id: 'kiosk', label: 'ตู้ Kiosk', icon: IdCard, roles: ['reception'], el: () => <KioskSetup /> },
  { id: 'board', label: 'จอเรียกคิว', icon: Monitor, roles: ['reception', 'nurse', 'doctor', 'pharmacist', 'cashier'], el: () => <Board /> },
]

const IDLE_MS = 15 * 60 * 1000 // shared counter PCs: sign out after 15 min idle

function useHash(): [string, (h: string) => void] {
  const [h, setH] = useState(() => location.hash.slice(2))
  useEffect(() => {
    const f = () => setH(location.hash.slice(2))
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return [h, (x: string) => { location.hash = '/' + x }]
}

function Shell() {
  const { staff, can, queue, queueErr } = useApp()
  const tabs = TABS.filter(t => can(...t.roles))
  const [hash, go] = useHash()
  const cur = tabs.find(t => t.id === hash) ?? tabs[0]

  useEffect(() => {
    let last = Date.now()
    const bump = () => { last = Date.now() }
    const evs = ['pointerdown', 'keydown'] as const
    evs.forEach(e => addEventListener(e, bump))
    const t = setInterval(() => {
      if (Date.now() - last > IDLE_MS && location.hash !== '#/board' && location.hash !== '#/kiosk-run') void supabase.auth.signOut()
    }, 30000)
    return () => { evs.forEach(e => removeEventListener(e, bump)); clearInterval(t) }
  }, [])

  if (cur.id === 'board' && hash === 'board') {
    return <Board full onExit={() => go(tabs[0].id)} />
  }
  if (hash === 'kiosk-run' && can('reception')) {
    return <Kiosk clinic={staff.clinics?.name} onHold={() => go('kiosk')} />
  }

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="logo" aria-hidden="true"><Stethoscope size={20} /></span>
          <div>
            <b>{staff.clinics?.name ?? 'คลินิก'}</b>
            <small>{staff.display_name} · {ROLE_TH[staff.role]}</small>
          </div>
        </div>
        <nav aria-label="เมนูหลัก">
          {tabs.map(t => {
            const n = t.count ? queue.filter(q => q.status === t.count).length : 0
            const Icon = t.icon
            return (
              <button key={t.id} aria-current={t.id === cur.id} onClick={() => go(t.id)}>
                <Icon size={18} aria-hidden="true" />
                <span>{t.label}</span>
                {n > 0 && <span className="n" aria-label={`${n} ราย`}>{n}</span>}
              </button>
            )
          })}
        </nav>
        <button className="out" onClick={() => void supabase.auth.signOut()}>
          <LogOut size={18} aria-hidden="true" /><span>ออกจากระบบ</span>
        </button>
      </aside>
      <main className="shell">
        <h1 className="pagetitle">{cur.label}</h1>
        {queueErr && <div className="alert hard">โหลดคิวไม่ได้: {queueErr}</div>}
        {cur.el()}
      </main>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [staff, setStaff] = useState<Staff | null | undefined>(undefined)
  const [err, setErr] = useState('')

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  useEffect(() => {
    if (!uid) { setStaff(undefined); return }
    void supabase.from('staff').select('*, clinics(name, consult_fee)').eq('user_id', uid).maybeSingle()
      .then(({ data, error }) => {
        if (error) setErr(errMsg(error))
        setStaff((data as Staff | null) ?? null)
      })
  }, [uid])

  if (!configured) {
    return <main><div className="alert hard">ยังไม่ได้ตั้งค่า VITE_SUPABASE_URL และ VITE_SUPABASE_PUBLISHABLE_KEY (ดู app/.env.example)</div></main>
  }
  if (session === undefined) return <main className="mut">กำลังโหลด…</main>
  if (!session) return <Login />
  if (staff === undefined) return <main className="mut">กำลังโหลดข้อมูลผู้ใช้…</main>
  if (!staff || !staff.active) {
    return (
      <main>
        <div className="alert hard">{err || 'บัญชีนี้ยังไม่ได้ผูกกับคลินิก หรือถูกปิดการใช้งาน ติดต่อผู้ดูแลระบบ'}</div>
        <button onClick={() => void supabase.auth.signOut()}>ออกจากระบบ</button>
      </main>
    )
  }
  return <AppProvider key={staff.user_id} staff={staff}>{staff.role === 'display' ? <Screens /> : <Shell />}</AppProvider>
}
