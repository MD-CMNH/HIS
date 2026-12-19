import { code128 } from '../lib/barcode'

/** Code 128 as crisp SVG bars; `module` is the narrowest bar in px. */
export function Barcode({ value, height = 48, module = 2 }: { value: string; height?: number; module?: number }) {
  const widths = code128(value)
  const quiet = 10
  let x = quiet
  const bars: { x: number; w: number }[] = []
  widths.forEach((w, i) => { if (i % 2 === 0) bars.push({ x, w }); x += w })
  const total = x + quiet
  return (
    <svg className="barcode" role="img" aria-label={`บาร์โค้ด ${value}`}
      width={total * module} height={height} viewBox={`0 0 ${total} ${height}`} preserveAspectRatio="none" shapeRendering="crispEdges">
      <rect width={total} height={height} fill="#fff" />
      {bars.map(b => <rect key={b.x} x={b.x} y={0} width={b.w} height={height} fill="#000" />)}
    </svg>
  )
}
