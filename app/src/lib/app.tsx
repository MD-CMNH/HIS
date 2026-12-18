import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import { errMsg } from './util'
import type { Drug, DrugGroup, Icd, QueuePolicy, QueueRow, Role, Staff } from './types'

interface Ctx {
  staff: Staff
  can: (...roles: Role[]) => boolean
  drugs: Drug[]
  groups: DrugGroup[]
  icd: Icd[]
  policy: QueuePolicy | null
  queue: QueueRow[]
  queueErr: string
  reloadQueue: () => Promise<void>
  reloadRefs: () => Promise<void>
}

const AppCtx = createContext<Ctx | null>(null)

export function useApp(): Ctx {
  const c = useContext(AppCtx)
  if (!c) throw new Error('useApp outside provider')
  return c
}

export function AppProvider({ staff, children }: { staff: Staff; children: ReactNode }) {
  const [drugs, setDrugs] = useState<Drug[]>([])
  const [groups, setGroups] = useState<DrugGroup[]>([])
  const [icd, setIcd] = useState<Icd[]>([])
  const [policy, setPolicy] = useState<QueuePolicy | null>(null)
  const [queue, setQueue] = useState<QueueRow[]>([])
  const [queueErr, setQueueErr] = useState('')

  const can = useCallback((...roles: Role[]) => staff.role === 'admin' || roles.includes(staff.role), [staff.role])

  const reloadRefs = useCallback(async () => {
    const [d, g, i, p] = await Promise.all([
      supabase.from('drugs').select('*').order('name'),
      supabase.from('drug_groups').select('*').order('name'),
      supabase.from('icd10').select('*').order('code'),
      supabase.from('queue_policy').select('*').maybeSingle(),
    ])
    if (d.data) setDrugs(d.data as Drug[])
    if (g.data) setGroups(g.data as DrugGroup[])
    if (i.data) setIcd(i.data as Icd[])
    setPolicy((p.data as QueuePolicy) ?? null)
  }, [])

  const reloadQueue = useCallback(async () => {
    const { data, error } = await supabase.from('queue_today').select('*').order('status_at')
    if (error) setQueueErr(errMsg(error))
    else { setQueue(data as QueueRow[]); setQueueErr('') }
  }, [])

  useEffect(() => {
    if (staff.role === 'porter' || staff.role === 'display') return // no clinical data for these roles (RLS blocks it anyway)
    void reloadRefs()
    void reloadQueue()
    // Realtime pushes every visit change (RLS limits it to this clinic);
    // the interval is a safety net if the socket drops.
    const ch = supabase.channel('visits-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'visits' }, () => void reloadQueue())
      .subscribe()
    const t = setInterval(() => void reloadQueue(), 30000)
    return () => { void supabase.removeChannel(ch); clearInterval(t) }
  }, [reloadRefs, reloadQueue, staff.role])

  return (
    <AppCtx.Provider value={{ staff, can, drugs, groups, icd, policy, queue, queueErr, reloadQueue, reloadRefs }}>
      {children}
    </AppCtx.Provider>
  )
}
