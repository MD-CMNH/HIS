import { useCallback, useEffect, useRef, useState } from 'react'
import { BellRing } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { errMsg, minsSince } from '../lib/util'
import { chime } from '../lib/speak'

interface Call { id: number; device: string; called_at: string }

const WINDOW_MIN = 30 // older unanswered calls are no longer shown


/** Banner for front-desk staff when a kiosk patient presses "call staff". */
export default function KioskCalls() {
  const [calls, setCalls] = useState<Call[]>([])
  const [err, setErr] = useState('')
  const [, tick] = useState(0)
  const seen = useRef<Set<number> | null>(null)

  const load = useCallback(async () => {
    const since = new Date(Date.now() - WINDOW_MIN * 60000).toISOString()
    const { data, error } = await supabase.from('kiosk_calls').select('id, device, called_at')
      .is('done_at', null).gte('called_at', since).order('called_at', { ascending: false })
    if (error) { setErr(errMsg(error)); return }
    const list = data as Call[]
    // chime for calls that arrived after this screen opened
    if (seen.current && list.some(c => !seen.current!.has(c.id))) chime()
    seen.current = new Set(list.map(c => c.id))
    setCalls(list); setErr('')
  }, [])

  useEffect(() => {
    void load()
    const ch = supabase.channel('kiosk-calls')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kiosk_calls' }, () => void load())
      .subscribe()
    const t = setInterval(() => { void load(); tick(x => x + 1) }, 30000) // safety net + "x นาที" refresh
    return () => { void supabase.removeChannel(ch); clearInterval(t) }
  }, [load])

  const done = async (id: number) => {
    const { error } = await supabase.rpc('kiosk_call_done', { p_id: id })
    if (error) setErr(errMsg(error)); else void load()
  }

  if (!calls.length) return null
  const c = calls[0]
  return (
    <div className="kcall" role="alert">
      <BellRing size={24} aria-hidden="true" />
      <span><b>{c.device}</b> เรียกเจ้าหน้าที่ · {minsSince(c.called_at) || 'เมื่อสักครู่'}{minsSince(c.called_at) ? ' นาทีที่แล้ว' : ''}
        {calls.length > 1 && ` (และอีก ${calls.length - 1} ครั้ง)`}{err && ` · ${err}`}</span>
      <button onClick={() => void Promise.all(calls.map(x => done(x.id)))}>รับทราบ ไปช่วยแล้ว</button>
    </div>
  )
}
