import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { errMsg } from './util'
import type { VisitStatus } from './types'

// What a queue screen may show: numbers and stations, never names.
export interface BoardRow { id: string; queue_no: string; status: VisitStatus; called_at: string | null; ahead: number }

export interface KioskResult {
  ok: boolean
  reason?: 'bad_cid' | 'not_found' | 'locked'
  queue_no?: string
  station?: string
  ahead?: number
  existing?: boolean
  appointment?: boolean
  at?: string
  clinic?: string
}

// Display devices cannot read visits (RLS), so they poll display_board()
// which returns queue numbers only.
export function useDisplayBoard(on: boolean): { rows: BoardRow[]; clinic: string; mins: Record<string, number>; err: string } {
  const [rows, setRows] = useState<BoardRow[]>([])
  const [mins, setMins] = useState<Record<string, number>>({})
  const [clinic, setClinic] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!on) return
    let live = true
    const load = async () => {
      const { data, error } = await supabase.rpc('display_board')
      if (!live) return
      if (error) { setErr(errMsg(error)); return }
      const d = data as { clinic: string; rows: BoardRow[]; mins?: Record<string, number> }
      setRows(d.rows); setClinic(d.clinic); setMins(d.mins ?? {}); setErr('')
    }
    void load()
    const t = setInterval(() => void load(), 3000)
    return () => { live = false; clearInterval(t) }
  }, [on])
  return { rows, clinic, mins, err }
}

export const SCREEN_KEY = 'his.screen'          // 'board' | 'kiosk' chosen on this device
export const KIOSK_PRINT_KEY = 'his.kioskPrint' // '0' turns ticket printing off
export const KIOSK_VOICE_KEY = 'his.kioskVoice' // '0' turns spoken guidance off
