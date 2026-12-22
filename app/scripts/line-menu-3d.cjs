// Renders the LINE rich menu images with 3D icons (three.js in headless Chromium):
//   node scripts/line-menu-3d.cjs            -> public/line/richmenu.jpg, porter-menu.jpg
// Card positions must match the tap areas in supabase/functions/line-richmenu/menu.ts.
const { chromium } = require('playwright')
const fs = require('fs'), path = require('path')
const APP = path.join(__dirname, '..'), OUT = process.argv[2] || path.join(APP, 'public/line')
const THREE_DIR = path.join(APP, 'node_modules/three'), FONT = path.join(APP, 'node_modules/@fontsource/noto-sans-thai')

const scene = `
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
const S = 900
const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
r.setSize(S, S); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05
r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap
const env = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture
const M = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: .32, clearcoat: .7, clearcoatRoughness: .25, ...o })
const teal = M('#0a7a72'), deep = M('#07524d'), gold = M('#e9b23c', { metalness: .35, roughness: .25 }), white = M('#fffdf8'), pale = M('#a9d8d2'), red = M('#d9503f'), steel = M('#c3d0d2', { metalness: .8, roughness: .25 })
const add = (g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = m.receiveShadow = true; g.add(m); return m }
const box = (w, h, d, c = .12) => new RoundedBoxGeometry(w, h, d, 6, Math.min(c, w / 2.01, h / 2.01, d / 2.01))
const cyl = (a, h, n = 64) => new THREE.CylinderGeometry(a, a, h, n)
const ext = (s, depth, b = .05) => { const e = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 5, curveSegments: 40 }); e.translate(0, 0, -depth / 2); return e }
const line = (g, pts, z, w, mat) => { for (let i = 1; i < pts.length; i++) bar(g, ...pts[i - 1], ...pts[i], z, w, mat) }
const bar = (g, x1, y1, x2, y2, z, w, mat) => { const l = Math.hypot(x2 - x1, y2 - y1); const m = add(g, new THREE.CapsuleGeometry(w, l, 8, 24), mat, (x1 + x2) / 2, (y1 + y2) / 2, z); m.rotation.z = Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2 }
const check = (g, z, k, mat, x = 0, y = 0) => { bar(g, x - .3 * k, y, x - .08 * k, y - .22 * k, z, .075 * k, mat); bar(g, x - .08 * k, y - .22 * k, x + .32 * k, y + .24 * k, z, .075 * k, mat) }

function calendar(kind) {
  const g = new THREE.Group()
  add(g, box(2.5, 2.4, .5, .22), white)
  add(g, box(2.54, .72, .56, .2), kind === 'plus' ? gold : teal, 0, .86, 0)
  for (const x of [-.65, .65]) add(g, new THREE.TorusGeometry(.2, .065, 20, 48), kind === 'plus' ? teal : gold, x, 1.25, 0, 0, Math.PI / 2)
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) add(g, box(.34, .28, .14, .06), (i + j) % 4 === 1 ? gold : pale, -.8 + i * .53, .2 - j * .44, .27)
  const c = { plus: teal, check: teal, sync: gold, x: red }[kind], z = .52, b = new THREE.Group()
  add(b, cyl(.7, .26), c, 0, 0, 0, Math.PI / 2)
  add(b, new THREE.TorusGeometry(.68, .07, 20, 72), white, 0, 0, .08)
  if (kind === 'plus') { bar(b, -.3, 0, .3, 0, .2, .085, white); bar(b, 0, -.3, 0, .3, .2, .085, white) }
  if (kind === 'x') { bar(b, -.23, -.23, .23, .23, .2, .085, white); bar(b, -.23, .23, .23, -.23, .2, .085, white) }
  if (kind === 'check') check(b, .2, 1.05, white)
  if (kind === 'sync') for (const a of [0, Math.PI]) {
    const h = new THREE.Group(); h.rotation.z = a
    add(h, new THREE.TorusGeometry(.32, .065, 16, 48, Math.PI * .72), deep, 0, 0, .2)
    add(h, new THREE.ConeGeometry(.17, .27, 32), deep, .33, -.04, .2, 0, 0, Math.PI)
    b.add(h)
  }
  b.position.set(.98, -.92, z - .1); g.add(b)
  return g
}
function ticket() {
  const g = new THREE.Group(), w = 1.65, h = .95, n = .27, s = new THREE.Shape()
  s.moveTo(-w, -h); s.lineTo(w, -h); s.lineTo(w, -n); s.absarc(w, 0, n, -Math.PI / 2, Math.PI / 2, true); s.lineTo(w, h); s.lineTo(-w, h); s.lineTo(-w, n); s.absarc(-w, 0, n, Math.PI / 2, -Math.PI / 2, true); s.lineTo(-w, -h)
  add(g, ext(s, .2, .06), gold, .16, .2, -.42, 0, 0, .16)
  add(g, ext(s, .2, .06), white)
  line(g, [[-1.22, -.22], [-.95, .5], [-.68, -.22]], .2, .075, teal); bar(g, -1.08, .02, -.82, .02, .2, .065, teal)
  line(g, [[-.42, .34], [-.22, .5], [-.22, -.22]], .2, .075, teal)
  const two = Array.from({ length: 13 }, (_, i) => { const a = Math.PI * (1 - i / 10); return [.32 + Math.cos(a) * .22, .28 + Math.sin(a) * .22] })
  line(g, [...two, [.1, -.22], [.56, -.22]], .2, .075, teal)
  add(g, box(1.5, .13, .06, .03), gold, -.3, -.52, .17)
  for (let i = 0; i < 5; i++) add(g, new THREE.SphereGeometry(.065, 24, 24), teal, .95, .66 - i * .33, .17)
  return g
}
function pin() {
  const g = new THREE.Group(), pts = []
  const R = 1, s = new THREE.Shape(); s.absarc(0, .55, R, -.52, Math.PI + .52, false); s.quadraticCurveTo(-.5, -.75, 0, -1.4); s.quadraticCurveTo(.5, -.75, Math.cos(-.52) * R, .55 + Math.sin(-.52) * R)
  add(g, ext(s, .5, .14), teal)
  add(g, cyl(.68, .2), white, 0, .55, .4, Math.PI / 2)
  check(g, .55, 1.2, gold, 0, .57)
  add(g, new THREE.CylinderGeometry(.95, 1.02, .16, 72), white, 0, -1.62, 0)
  add(g, new THREE.TorusGeometry(.62, .06, 16, 72), gold, 0, -1.52, 0, Math.PI / 2)
  return g
}
function help() {
  const g = new THREE.Group(), s = new THREE.Shape(), w = 1.35, h = 1.05, c = .5
  s.moveTo(-w + c, -h); s.lineTo(-.75, -h); s.lineTo(-.85, -h - .6); s.lineTo(-.1, -h); s.lineTo(w - c, -h); s.quadraticCurveTo(w, -h, w, -h + c); s.lineTo(w, h - c); s.quadraticCurveTo(w, h, w - c, h); s.lineTo(-w + c, h); s.quadraticCurveTo(-w, h, -w, h - c); s.lineTo(-w, -h + c); s.quadraticCurveTo(-w, -h, -w + c, -h)
  add(g, ext(s, .42, .12), teal, 0, .2, 0)
  const q = Array.from({ length: 22 }, (_, i) => { const a = Math.PI * (1.05 - i / 21 * 1.45); return [Math.cos(a) * .36, .53 + Math.sin(a) * .36] })
  line(g, [...q, [0, .08], [0, -.12]], .42, .11, white)
  add(g, new THREE.SphereGeometry(.14, 32, 32), white, 0, -.45, .42)
  add(g, new THREE.SphereGeometry(.26, 48, 48), gold, 1.3, 1.2, .25)
  return g
}
function phone() {
  const g = new THREE.Group()
  add(g, box(1.7, 3.1, .34, .16), deep); add(g, box(1.5, 2.82, .06, .03), white, 0, 0, .17)
  add(g, box(.5, .1, .05, .02), deep, 0, 1.24, .21)
  add(g, box(1.22, .4, .12, .06), teal, 0, .72, .23)
  for (let i = 0; i < 2; i++) add(g, box(1.22, .24, .1, .05), pale, 0, .2 - i * .36, .22)
  const p = pin(); p.scale.setScalar(.5); p.position.set(.55, -.75, .62); g.add(p)
  return g
}
function wheelchair() {
  const g = new THREE.Group()
  for (const z of [-.72, .72]) {
    add(g, new THREE.TorusGeometry(.95, .1, 24, 96), white, -.25, -.45, z)
    add(g, new THREE.TorusGeometry(.76, .035, 16, 96), gold, -.25, -.45, z + .12 * Math.sign(z))
    for (let i = 0; i < 6; i++) add(g, cyl(.025, 1.8, 12), steel, -.25, -.45, z, 0, 0, i * Math.PI / 6)
    add(g, cyl(.15, .2), gold, -.25, -.45, z, Math.PI / 2)
    add(g, new THREE.TorusGeometry(.24, .08, 20, 48), white, 1.2, -1.16, z * .8)
    bar(g, -.72, -.1, -.95, 1.45, z * .82, .06, steel); bar(g, -.95, 1.45, -1.3, 1.5, z * .82, .08, gold)
    bar(g, -.65, .55, .55, .55, z * .82, .09, gold); bar(g, .55, .5, .72, -.1, z * .82, .055, steel); bar(g, .72, -.1, 1.2, -1.05, z * .8, .055, steel)
  }
  add(g, box(1.55, .26, 1.12, .12), pale, .02, -.05, 0)
  add(g, box(.26, 1.4, 1.12, .12), pale, -.84, .72, 0, 0, 0, .13)
  add(g, box(.6, .1, .95, .05), gold, 1.42, -.98, 0, 0, 0, -.12)
  return g
}
const defs = { ticket: [ticket, -.1, -.42, 4.5], pin: [pin, .16, -.4, 4.95], plus: [() => calendar('plus'), .14, -.45, 4.4], check: [() => calendar('check'), .14, -.4, 4.2], sync: [() => calendar('sync'), .14, -.4, 4.2], x: [() => calendar('x'), .14, -.4, 4.2], help: [help, .08, -.38, 4.2], phone: [phone, .1, -.45, 4.3], wheelchair: [wheelchair, .16, -.5, 4.4] }
window.render3d = (name) => {
  const [make, rx, ry, span] = defs[name], sc = new THREE.Scene(); sc.environment = env; sc.environmentIntensity = .65
  const g = make(); g.rotation.set(rx, ry, 0); sc.add(g)
  const key = new THREE.DirectionalLight('#fff6e6', 2.1); key.position.set(-3.5, 6, 6); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 6; key.shadow.bias = -.0004; key.shadow.normalBias = .02
  for (const k of ['left', 'bottom']) key.shadow.camera[k] = -4; for (const k of ['right', 'top']) key.shadow.camera[k] = 4
  sc.add(key); const rim = new THREE.DirectionalLight('#bff4ee', 1.2); rim.position.set(5, 1, -2); sc.add(rim)
  const fov = 24, cam = new THREE.PerspectiveCamera(fov, 1, .1, 60)
  const c = new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3())
  cam.position.set(c.x, c.y, c.z + span / 2 / Math.tan(fov * Math.PI / 360)); cam.lookAt(c)
  r.setClearColor(0, 0); r.render(sc, cam); return r.domElement.toDataURL('image/png')
}
window.ready = true
`
// [label, sub, icon, style, x, y, w, h] in tap-area coordinates
const MENUS = {
  'richmenu.jpg': { H: 1686, items: [
    ['คิวของฉัน', 'ดูคิววันนี้ และนัดถัดไป', 'ticket', 'dark', 0, 0, 833, 960], ['เช็คอิน', 'มาถึงคลินิกตามนัดแล้ว', 'pin', 'gold', 833, 0, 834, 960], ['จองนัด', 'เลือกวันและเวลาได้เอง', 'plus', 'dark', 1667, 0, 833, 960],
    ['ยืนยันนัด', '', 'check', 'light', 0, 960, 625, 726], ['เลื่อนนัด', '', 'sync', 'light', 625, 960, 625, 726], ['ยกเลิกนัด', '', 'x', 'light', 1250, 960, 625, 726], ['ช่วยเหลือ', '', 'help', 'light', 1875, 960, 625, 726]] },
  'porter-menu.jpg': { H: 843, items: [
    ['งานเปล', 'งานของฉัน และงานรอรับ', 'wheelchair', 'dark wide', 0, 0, 1250, 843], ['เปิดแอป', 'ดูแผนที่ และงาน', 'phone', 'gold mid', 1250, 0, 625, 843], ['ช่วยเหลือ', '', 'help', 'light mid', 1875, 0, 625, 843]] },
}
const css = [500, 700].flatMap(w => ['thai', 'latin'].map(s => `@font-face{font-family:N;font-weight:${w};src:url(/font/files/noto-sans-thai-${s}-${w}-normal.woff2);unicode-range:${s === 'thai' ? 'U+0E00-0E7F' : 'U+0000-00FF'}}`)).join('') + `
*{margin:0;box-sizing:border-box}body{width:2500px;position:relative;overflow:hidden;font-family:N;background:linear-gradient(160deg,#dff1ee,#fbf7ee 55%,#f3e7cd)}
.c{position:absolute;border-radius:70px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.dark{background:radial-gradient(90% 70% at 30% 12%,#35b5aa,#148278 55%,#0b5e59);color:#fff;box-shadow:inset 0 8px 0 #ffffff55,inset 0 -10px 24px #04383555,0 22px 0 #07443f,0 44px 50px #0b5e5955}
.gold{background:radial-gradient(90% 70% at 30% 12%,#fff0c4,#f0cf83 55%,#dcb25a);color:#0b3b39;box-shadow:inset 0 8px 0 #ffffffaa,inset 0 -10px 24px #9a6b1a44,0 22px 0 #ad8232,0 44px 50px #ad823255}
.light{background:linear-gradient(170deg,#fff,#eaf5f3);color:#0b3b39;box-shadow:inset 0 8px 0 #fff,0 20px 0 #bcd8d4,0 38px 44px #0b3b3933}
img{width:560px;height:560px;margin:-30px 0 -34px;filter:drop-shadow(0 26px 22px #0227248c)}
.light img{width:430px;height:430px;margin:-20px 0 -14px;filter:drop-shadow(0 20px 18px #0b3b3955)}
.l{font-size:136px;font-weight:700;line-height:1.3}.light .l,.mid .l{font-size:102px}.s{font-size:58px;font-weight:500;line-height:1.4}
.wide{flex-direction:row;gap:20px;text-align:left}.wide img{width:600px;height:600px;margin:0 -30px 0 -20px}.wide .s{font-size:52px}.mid img{width:470px;height:470px;margin:-10px 0 -20px}.mid .s{font-size:54px}`

;(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const p = await b.newPage({ viewport: { width: 2500, height: 1686 } })
  p.on('pageerror', e => { console.error(e); process.exitCode = 1 })
  await p.route('http://menu.local/**', r => {
    const u = new URL(r.request().url()).pathname
    if (u === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset=utf-8><style>${css}</style><script type=importmap>{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><body><script type=module>${scene}</script>` })
    const f = u.startsWith('/three/') ? path.join(THREE_DIR, u.slice(7)) : path.join(FONT, u.slice(6))
    return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' })
  })
  await p.goto('http://menu.local/'); await p.waitForFunction(() => window.ready, null, { timeout: 15000 })
  for (const [file, m] of Object.entries(MENUS)) {
    await p.setViewportSize({ width: 2500, height: m.H })
    await p.evaluate(async ({ items, H }) => {
      document.body.style.height = H + 'px'
      document.querySelectorAll('.c').forEach(e => e.remove())
      for (const [l, s, icon, cls, x, y, w, h] of items) {
        const d = document.createElement('div'); d.className = 'c ' + cls
        Object.assign(d.style, { left: x + 20 + 'px', top: y + 20 + 'px', width: w - 40 + 'px', height: h - 62 + 'px' })
        d.innerHTML = `<img src="${window.render3d(icon)}"><div><div class=l>${l}</div>${s ? `<div class=s>${s}</div>` : ''}</div>`
        document.body.append(d)
      }
      await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode()))
    }, m)
    await p.waitForTimeout(300)
    let q = 90, buf
    do { buf = await p.screenshot({ type: 'jpeg', quality: q }); q -= 5 } while (buf.length > 950_000) // LINE's limit is 1 MB
    fs.writeFileSync(path.join(OUT, file), buf); console.log(file, buf.length)
  }
  await b.close()
})()
