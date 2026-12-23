// Pieces of the printed handwriting sheets: QR, paper guide, body, brain and spine.
import qrcode from 'qrcode-generator'
import { type PAPER_TH } from '../lib/util'

export type Paper = keyof typeof PAPER_TH
const INK = { fill: 'none', stroke: '#555', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const FAINT = '#999'

function Lateral({ right }: { right?: boolean }) {
  return (
    <figure>
      <svg viewBox="0 0 160 124" aria-hidden="true">
        <g {...INK} transform={right ? 'translate(160 0) scale(-1 1)' : undefined}>
          <path d="M14 66C10 48 20 28 42 18C66 7 100 8 122 22C142 34 152 54 148 72C146 82 138 86 128 84C116 84 106 88 96 90C82 96 62 98 48 92C40 88 38 82 40 76C30 78 18 76 14 66Z" />
          <path d="M104 88C112 85 128 84 138 84C142 94 134 106 120 106C108 106 101 98 104 88Z" />
          <path d="M86 94C88 102 92 110 94 120M101 97C103 104 104 111 105 120" />
          <path d="M40 76C56 70 74 64 98 54M86 11C82 22 90 32 82 42C80 50 78 56 76 61" />
          <path stroke={FAINT} strokeWidth="0.9" d="M72 13C68 24 76 34 68 44C66 52 65 58 64 65M100 11C95 22 103 32 95 42C93 48 92 52 91 56M24 40C36 36 46 40 60 34M22 56C34 50 46 56 60 50M108 34C116 38 126 36 134 32M112 56C122 54 128 60 146 58M54 82C70 78 86 76 108 68M58 90C74 86 92 84 118 78M108 92C118 90 128 90 138 90M107 97C118 95 128 96 135 97M112 102C118 101 124 102 129 102" />
        </g>
      </svg>
      <figcaption>สมองซีก{right ? 'ขวา (Rt)' : 'ซ้าย (Lt)'}</figcaption>
    </figure>
  )
}

function Slice({ low }: { low?: boolean }) {
  return (
    <figure>
      <svg viewBox="0 0 128 124" aria-hidden="true">
        <g {...INK}>
          <ellipse cx="64" cy="62" rx="44" ry="57" /><ellipse cx="64" cy="62" rx="40" ry="53" stroke={FAINT} />
          {low ? <>
            <path d="M64 9V34M26 45C34 54 44 52 52 48M102 45C94 54 84 52 76 48M27 78C38 70 46 66 52 64M101 78C90 70 82 66 76 64" />
            <path d="M52 50C56 45 72 45 76 50C79 56 78 62 74 66H54C50 62 49 56 52 50Z" />
            <path d="M59 69Q64 74 69 69L64 78Z" />
            <path d="M54 66C40 70 32 80 36 94C44 106 58 106 64 98C70 106 84 106 92 94C96 80 88 70 74 66" />
            <path stroke={FAINT} strokeWidth="0.9" d="M42 82C48 80 52 82 56 86M40 90C46 88 52 90 57 94M86 82C80 80 76 82 72 86M88 90C82 88 76 90 71 94" />
          </> : <>
            <path d="M64 9V36M64 88V115" />
            <path d="M61 40C52 32 48 36 52 44C55 50 58 53 61 54ZM67 40C76 32 80 36 76 44C73 50 70 53 67 54Z" />
            <path d="M57 76C50 80 44 88 42 98C49 95 57 88 60 80ZM71 76C78 80 84 88 86 98C79 95 71 88 68 80Z" />
            <path d="M64 56V72" />
            <path stroke={FAINT} strokeWidth="0.9" d="M60 58C52 58 49 66 54 74C59 75 61 71 61 66ZM68 58C76 58 79 66 74 74C69 75 67 71 67 66ZM50 46C42 50 39 60 45 68C48 62 50 54 50 46ZM78 46C86 50 89 60 83 68C80 62 78 54 78 46ZM24 58C32 60 36 62 37 68M104 58C96 60 92 62 91 68" />
          </>}
        </g>
        <text x="3" y="16">R</text><text x="116" y="16">L</text>
      </svg>
      <figcaption>{low ? 'ระดับก้านสมอง' : 'ระดับ ventricle'} (แบบ CT)</figcaption>
    </figure>
  )
}
export const Brain = () => <div className="pn-figs pn-brain"><Lateral /><Lateral right /><Slice /><Slice low /></div>

// C1..L5 from top to bottom with growing height and width
const VERT = (() => {
  let y = 6
  const row = (r: string, n: number, h: number, w0: number, w1: number) => Array.from({ length: n }, (_, i) => {
    const v = { name: `${r}${i + 1}`, y, h, w: w0 + (w1 - w0) * i / n }
    y += h
    return v
  })
  return { list: [...row('C', 7, 10.5, 15, 19), ...row('T', 12, 13, 19, 25), ...row('L', 5, 18, 26, 32)], end: y }
})()
/** Side view, front of the body on the left: neck and low back curve forward, chest backward */
const curve = (y: number) => {
  const pts = [[6, 46], [45, 40], [80, 46], [155, 62], [225, 50], [285, 38], [327, 47]]
  const i = Math.max(1, pts.findIndex(p => p[0] >= y)), a = pts[i - 1], b = pts[i]
  const t = (1 - Math.cos(Math.PI * (y - a[0]) / (b[0] - a[0]))) / 2
  return a[1] + (b[1] - a[1]) * t
}

function SpineBack() {
  const c = 62, e = VERT.end
  return (
    <figure>
      <svg viewBox="12 0 92 400" aria-hidden="true">
        <g {...INK} strokeWidth="1.1">
          {VERT.list.map(v => {
            const half = v.w / 2, m = v.y + v.h / 2, wing = v.name[0] === 'C' ? 4 : v.name[0] === 'T' ? 7 : 9
            return <g key={v.name}>
              <rect x={c - half} y={v.y + 0.8} width={v.w} height={v.h - 1.6} rx="2.5" />
              <path d={`M${c - half} ${m - 2}l-${wing} ${1}v2l${wing} 1M${c + half} ${m - 2}l${wing} ${1}v2l-${wing} 1`} />
              <path stroke={FAINT} d={`M${c} ${m - v.h * 0.2}v${v.h * 0.45}`} />
            </g>
          })}
          <path d={`M${c - 24} ${e + 1}H${c + 24}C${c + 22} ${e + 20} ${c + 12} ${e + 36} ${c + 6} ${e + 46}H${c - 6}C${c - 12} ${e + 36} ${c - 22} ${e + 20} ${c - 24} ${e + 1}Z`} />
          <path d={`M${c - 5} ${e + 48}H${c + 5}L${c} ${e + 62}Z`} />
          {[0, 1, 2, 3].map(i => <g key={i} stroke={FAINT}><circle cx={c - 12 + i * 2} cy={e + 9 + i * 9} r="1.6" /><circle cx={c + 12 - i * 2} cy={e + 9 + i * 9} r="1.6" /></g>)}
        </g>
        {VERT.list.map(v => <text key={v.name} className="pn-lv" x="14" y={v.y + v.h / 2 + 3}>{v.name}</text>)}
        <text className="pn-lv" x="14" y={e + 14}>S1</text>
        <text x="28" y={e + 44}>L</text><text x="88" y={e + 44}>R</text>
      </svg>
      <figcaption>กระดูกสันหลัง<br />มองจากด้านหลัง</figcaption>
    </figure>
  )
}
function SpineSide() {
  const e = VERT.end
  return (
    <figure>
      <svg viewBox="8 0 100 400" aria-hidden="true">
        <g {...INK} strokeWidth="1.1">
          {VERT.list.map(v => {
            const m = v.y + v.h / 2, x = curve(m), w = v.w * 0.82, k = v.name[0]
            const tilt = -Math.atan((curve(Math.min(m + 4, 327)) - curve(Math.max(m - 4, 6))) / 8) * 180 / Math.PI
            const len = k === 'C' ? 11 : k === 'T' ? 15 : 14, drop = k === 'T' ? 9 : 3
            return <g key={v.name} transform={`rotate(${tilt.toFixed(1)} ${x.toFixed(1)} ${m})`}>
              <rect x={x - w / 2} y={v.y + 1.2} width={w} height={v.h - 2.4} rx="2" />
              <path stroke={FAINT} d={`M${x + w / 2} ${m - 2.5}l${len} ${drop}v3.5l-${len} -${drop - 1.5}`} />
            </g>
          })}
          <path d={`M35 ${e + 2}L61 ${e - 1}C70 ${e + 14} 76 ${e + 28} 74 ${e + 46}L66 ${e + 46}C62 ${e + 28} 50 ${e + 16} 35 ${e + 2}Z`} />
          <path d={`M66 ${e + 48}L74 ${e + 48}C73 ${e + 54} 70 ${e + 59} 64 ${e + 63}Z`} />
        </g>
        <text x="10" y="106" className="pn-lv">หน้า</text><text x="86" y="106" className="pn-lv">หลัง</text>
      </svg>
      <figcaption>กระดูกสันหลัง<br />ด้านข้าง</figcaption>
    </figure>
  )
}
export const Spine = () => <><SpineBack /><SpineSide /></>

export function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M')
  q.addData(text); q.make()
  const n = q.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
  return <svg className="pn-qr" viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="QR สำหรับอัปโหลดใบนี้" shapeRendering="crispEdges"><path d={d} fill="#000" /></svg>
}

/** Faint guide drawn as SVG, so it prints even with "background graphics" off */
export function Guide({ paper, id }: { paper: Paper; id: string }) {
  if (paper === 'none') return null
  return (
    <svg className="pn-guide" aria-hidden="true">
      <defs>
        {paper === 'dots'
          ? <pattern id={id} width="5mm" height="5mm" patternUnits="userSpaceOnUse"><circle cx="2.5mm" cy="2.5mm" r="0.22mm" fill="#999" /></pattern>
          : <pattern id={id} width="8mm" height="8mm" patternUnits="userSpaceOnUse"><rect y="7.8mm" width="8mm" height="0.2mm" fill="#c4c4c4" /></pattern>}
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}

const HALF = 'M108 55L109 68C122 74 140 76 146 90C152 108 154 130 158 152C162 172 166 190 170 205C174 212 175 222 171 230C167 234 162 230 160 222C156 208 150 190 146 172C142 156 138 140 134 124C132 140 131 150 131 160C132 180 138 195 138 215C138 250 130 280 128 300C129 325 126 350 121 380C123 388 130 394 132 400C126 405 114 404 109 400C108 385 110 350 107 325C106 300 104 260 100 232'

export function Body({ back }: { back?: boolean }) {
  return (
    <figure>
      <svg viewBox="15 0 170 412" aria-hidden="true">
        <g fill="none" stroke="#555" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="100" cy="32" rx="19" ry="25" />
          <path d={HALF} /><path d={HALF} transform="translate(200 0) scale(-1 1)" />
          {back
            ? <path d="M100 70V196M84 92C88 104 90 112 88 122M116 92C112 104 110 112 112 122M82 226C88 234 96 234 100 228C104 234 112 234 118 226" stroke="#999" />
            : <path d="M92 29h3M105 29h3M100 31v7M95 45q5 3 10 0M85 78Q93 82 97 80M115 78Q107 82 103 80M99 176h2" stroke="#999" />}
        </g>
        <text x="26" y="150">{back ? 'L' : 'R'}</text><text x="166" y="150">{back ? 'R' : 'L'}</text>
      </svg>
      <figcaption>{back ? 'ด้านหลัง' : 'ด้านหน้า'}</figcaption>
    </figure>
  )
}
