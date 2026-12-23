import { Fragment, useEffect, useState, type ReactElement } from 'react'
import {
  Accessibility, Activity, Banknote, Calendar, ClipboardList, FileText, HeartPulse, LogOut, MessageCircle, Monitor,
  IdCard, Package, Pill, ScanLine, ShieldCheck, Stethoscope, Users, type LucideIcon,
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
import DeptPage from './pages/Dept'
import Kiosk from './pages/Kiosk'
import KioskSetup from './pages/KioskSetup'
import Screens from './pages/Screens'
import NoteScan, { PtNoteScan } from './pages/NoteScan'
import KioskCalls from './components/KioskCalls'

interface Tab { id: string; label: string; icon: LucideIcon; roles: Role[]; group: Group; count?: VisitStatus; el: () => ReactElement }
type Group = 'care' | 'support' | 'screens' | 'admin'
const GROUP_TH: Record<Group, string> = { care: 'งานบริการผู้ป่วย', support: 'งานสนับสนุน', screens: 'จอและตู้', admin: 'ผู้ดูแลระบบ' }

const TABS: Tab[] = [
  { id: 'queue', label: 'คิววันนี้', icon: ClipboardList, roles: ['reception', 'nurse', 'doctor', 'pharmacist', 'cashier'], group: 'care', el: () => <Queue /> },
  { id: 'patients', label: 'เวชระเบียน', icon: Users, roles: ['reception', 'nurse', 'doctor'], group: 'care', el: () => <Patients /> },
  { id: 'appts', label: 'นัดหมาย', icon: Calendar, roles: ['reception', 'nurse', 'doctor'], group: 'care', el: () => <Appointments /> },
  { id: 'triage', label: 'ซักประวัติ', icon: HeartPulse, roles: ['nurse', 'doctor'], group: 'care', count: 'triage', el: () => <Triage /> },
  { id: 'exam', label: 'ห้องตรวจ', icon: Stethoscope, roles: ['doctor'], group: 'care', count: 'doctor', el: () => <Exam /> },
  { id: 'physio', label: 'กายภาพบำบัด', icon: Activity, roles: ['physio', 'doctor'], group: 'care', el: () => <DeptPage key="physio" dept="physio" /> },
  { id: 'xray', label: 'เอกซเรย์', icon: ScanLine, roles: ['radiology', 'doctor'], group: 'care', el: () => <DeptPage key="xray" dept="xray" /> },
  { id: 'pharmacy', label: 'ห้องยา', icon: Pill, roles: ['pharmacist'], group: 'care', count: 'pharmacy', el: () => <Pharmacy /> },
  { id: 'billing', label: 'การเงิน', icon: Banknote, roles: ['cashier'], group: 'care', count: 'payment', el: () => <Billing /> },
  { id: 'finance', label: 'บัญชีการเงิน', icon: FileText, roles: ['cashier'], group: 'support', el: () => <Finance /> },
  { id: 'stock', label: 'คลังยา', icon: Package, roles: ['pharmacist', 'doctor', 'nurse'], group: 'support', el: () => <Stock /> },
  { id: 'porter', label: 'เวรเปล', icon: Accessibility, roles: ['reception', 'nurse', 'doctor', 'porter'], group: 'support', el: () => <Porter /> },
  { id: 'line', label: 'LINE', icon: MessageCircle, roles: ['reception', 'nurse', 'doctor'], group: 'support', el: () => <LineInbox /> },
  { id: 'audit', label: 'Audit', icon: ShieldCheck, roles: [], group: 'admin', el: () => <Audit /> },
  { id: 'kiosk', label: 'ตู้ Kiosk', icon: IdCard, roles: ['reception'], group: 'screens', el: () => <KioskSetup /> },
  { id: 'board', label: 'จอเรียกคิว', icon: Monitor, roles: ['reception', 'nurse', 'doctor', 'pharmacist', 'cashier'], group: 'screens', el: () => <Board /> },
]

const GROUPS: Group[] = ['care', 'support', 'screens', 'admin']
// first page after sign-in, per role
const HOME: Partial<Record<Role, string>> = {
  reception: 'queue', nurse: 'triage', doctor: 'exam', pharmacist: 'pharmacy', cashier: 'billing', porter: 'porter', physio: 'physio', radiology: 'xray', admin: 'queue',
}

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
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group))
  const [hash, go] = useHash()
  // no page in the URL: open the role's own work list
  const cur = tabs.find(t => t.id === hash) ?? tabs.find(t => t.id === HOME[staff.role]) ?? tabs[0]

  // F2 from any page: open patient search with the cursor in the box
  const canFind = tabs.some(t => t.id === 'patients')
  useEffect(() => {
    if (!canFind) return
    const f = (e: KeyboardEvent) => {
      if (e.key !== 'F2') return
      e.preventDefault()
      if (location.hash === '#/patients') dispatchEvent(new Event('his:find'))
      else location.hash = '/patients' // the page autofocuses its search box
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [canFind])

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
    return <Board full onExit={() => go(HOME[staff.role] ?? tabs[0].id)} />
  }
  if (hash === 'kiosk-run' && can('reception')) {
    return <Kiosk clinic={staff.clinics?.name} onHold={() => go('kiosk')} />
  }

  // the QR on a printed progress note opens this page for its visit
  const note = can('reception', 'nurse', 'doctor') ? /^note\/([0-9a-f-]{36})$/.exec(hash)?.[1] : undefined

  // and the one on a physiotherapist's sheet, for its order
  const ptNote = can('physio', 'doctor') ? /^ptnote\/([0-9a-f-]{36})$/.exec(hash)?.[1] : undefined

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <img className="logo" src="/icon-192.png" alt="" aria-hidden="true" />
          <div>
            <b>{staff.clinics?.name ?? 'คลินิก'}</b>
            <small>{staff.display_name} · {ROLE_TH[staff.role]}</small>
          </div>
        </div>
        <nav aria-label="เมนูหลัก">
          {tabs.map((t, i) => {
            const head = new Set(tabs.map(x => x.group)).size > 1 && t.group !== tabs[i - 1]?.group
            const n = t.count ? queue.filter(q => q.status === t.count).length : 0
            const Icon = t.icon
            return (
              <Fragment key={t.id}>
              {head && <div className="grp" role="presentation">{GROUP_TH[t.group]}</div>}
              <button aria-current={!note && !ptNote && t.id === cur.id} onClick={() => go(t.id)}>
                <Icon size={18} aria-hidden="true" />
                <span>{t.label}</span>
                {n > 0 && <span className="n" aria-label={`${n} ราย`}>{n}</span>}
              </button>
              </Fragment>
            )
          })}
        </nav>
        <button className="out" onClick={() => void supabase.auth.signOut()}>
          <LogOut size={18} aria-hidden="true" /><span>ออกจากระบบ</span>
        </button>
      </aside>
      <main className="shell">
        <h1 className="pagetitle">{note ? 'เก็บใบ Progress note' : ptNote ? 'เก็บใบบันทึกกายภาพ' : cur.label}</h1>
        {queueErr && <div className="alert hard">โหลดคิวไม่ได้: {queueErr}</div>}
        {can('reception', 'nurse') && <KioskCalls />}
        {note ? <NoteScan key={note} visitId={note} /> : ptNote ? <PtNoteScan key={ptNote} orderId={ptNote} /> : cur.el()}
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
