// Thai speech through the browser. Uses a Thai voice when the device has
// one (Windows: Microsoft Pattara/Niwat, Android/ChromeOS: Google ไทย);
// otherwise the browser picks one for lang th-TH.
const DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า']
const LETTER: Record<string, string> = { A: 'เอ', K: 'เค', L: 'แอล', T: 'ที' }

/** "K002" → "เค ศูนย์ ศูนย์ สอง": read one character at a time, as callers do. */
export const spellQueue = (q: string) =>
  [...q].map(c => (/\d/.test(c) ? DIGIT[+c] : LETTER[c] ?? c)).join(' ')

export function say(text: string) {
  if (!('speechSynthesis' in window)) return
  const s = window.speechSynthesis
  s.cancel() // a new screen replaces what was being said
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'th-TH'
  u.rate = 0.95
  const th = s.getVoices().find(v => v.lang.toLowerCase().startsWith('th'))
  if (th) u.voice = th
  s.speak(u)
}

export const hush = () => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }

// Two short tones, so a call is noticed at a busy counter.
export function chime() {
  try {
    const ctx = new AudioContext()
    ;[0, 0.22].forEach((at, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = i ? 660 : 880
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at)
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + at + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.2)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.22)
    })
    setTimeout(() => void ctx.close(), 800)
  } catch { /* no audio device */ }
}
