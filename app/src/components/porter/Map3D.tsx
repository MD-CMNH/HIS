// 3D building map for porter dispatch: stacked floors, places from the
// admin grid (x, y, w, d), live jobs as pins and routes. Lazy-loaded.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { jobCode, OPEN, PRIORITY_TH, STATUS_TH, type Job, type Loc, type LocKind, type PorterData, type Priority } from '../../lib/porter'

const GRID = 40          // admin grid is 40 x 40 cells
const GAP = 9            // vertical distance between floors
const PRIO_COLOR: Record<Priority, number> = { stat: 0xdc2626, urgent: 0xd97706, normal: 0x0e7490, scheduled: 0x7c3aed }
const KIND_COLOR: Partial<Record<LocKind, number>> = {
  er: 0xfca5a5, opd: 0x99f6e4, ward: 0xbfdbfe, icu: 0xfbcfe8, or: 0xfde68a, imaging: 0xc7d2fe,
  lab: 0xd9f99d, pharmacy: 0xa7f3d0, exit: 0xe5e7eb, lift: 0xd1d5db,
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const HOME = new THREE.Vector3(38, 34, 46)

interface World {
  renderer: THREE.WebGLRenderer; labels: CSS2DRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera
  controls: OrbitControls; layout: THREE.Group; jobs: THREE.Group; movers: { dot: THREE.Object3D; curve: THREE.Curve<THREE.Vector3>; t0: number }[]
}

function dispose(g: THREE.Object3D) {
  g.traverse(o => {
    const m = o as THREE.Mesh
    m.geometry?.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mat)) mat.forEach(x => x.dispose()); else mat?.dispose()
    if (o instanceof CSS2DObject) o.element.remove()
  })
  g.clear()
}

function label(text: string, cls: string): CSS2DObject {
  const el = document.createElement('div')
  el.className = 'm3-label ' + cls
  el.textContent = text
  return new CSS2DObject(el)
}

export default function Map3D({ data, selected, onSelect, now }: {
  data: PorterData; selected: number | null; onSelect: (id: number) => void; now: number
}) {
  const host = useRef<HTMLDivElement>(null)
  const world = useRef<World | null>(null)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const [floor, setFloor] = useState<number | 'all'>('all')
  const [glErr, setGlErr] = useState(false)
  const levels = data.floors.map(f => f.level)
  const base = levels.length ? Math.min(...levels) : 0
  const yOf = (level: number) => (level - base) * GAP
  // fit the slabs to the places actually drawn (the admin grid is 40 x 40)
  const act = data.locs.filter(l => l.active)
  const bx0 = act.length ? Math.min(...act.map(l => l.x)) : 0, bx1 = act.length ? Math.max(...act.map(l => l.x + l.w)) : GRID
  const bz0 = act.length ? Math.min(...act.map(l => l.y)) : 0, bz1 = act.length ? Math.max(...act.map(l => l.y + l.d)) : GRID
  const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2, sw = bx1 - bx0 + 4, sd = bz1 - bz0 + 4
  const center = (l: Loc) => new THREE.Vector3(l.x + l.w / 2 - cx, yOf(l.level) + 1.6, l.y + l.d / 2 - cz)

  // renderer, camera, controls and the animation loop: once
  useEffect(() => {
    const el = host.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { setGlErr(true); return }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    renderer.domElement.setAttribute('role', 'img')
    renderer.domElement.setAttribute('aria-label', 'แผนที่ 3 มิติของอาคาร แสดงจุดรับส่งและงานเปลที่กำลังดำเนินการ รายการเดียวกันอยู่ในมุมมองรายการงาน')
    const labels = new CSS2DRenderer()
    labels.domElement.className = 'm3-labels'
    el.appendChild(labels.domElement)

    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2))
    const sun = new THREE.DirectionalLight(0xffffff, 1.4)
    sun.position.set(30, 60, 20)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 600)
    camera.position.copy(HOME)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI * 0.49
    controls.minDistance = 12
    controls.maxDistance = 160
    const layout = new THREE.Group(), jobs = new THREE.Group()
    scene.add(layout, jobs)
    const w: World = { renderer, labels, scene, camera, controls, layout, jobs, movers: [] }
    world.current = w

    const size = () => {
      const { width, height } = el.getBoundingClientRect()
      renderer.setSize(width, height)
      labels.setSize(width, height)
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)

    // click a pin to open the job
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2()
    let down = { x: 0, y: 0 }
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return // was a drag
      const r = renderer.domElement.getBoundingClientRect()
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ptr, camera)
      const hit = ray.intersectObjects(jobs.children, true).find(h => h.object.userData.job)
      if (hit) onSelectRef.current(hit.object.userData.job as number)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    let raf = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      controls.update()
      if (!reduced()) for (const m of w.movers) m.dot.position.copy(m.curve.getPoint(((t - m.t0) / 3000) % 1))
      renderer.render(scene, camera)
      labels.render(scene, camera)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      dispose(layout); dispose(jobs)
      controls.dispose()
      renderer.dispose()
      el.replaceChildren()
      world.current = null
    }
  }, [])

  // floors and places
  useEffect(() => {
    const w = world.current
    if (!w) return
    dispose(w.layout)
    for (const f of data.floors) {
      const show = floor === 'all' || floor === f.level
      const y = yOf(f.level)
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(sw, 0.4, sd),
        new THREE.MeshStandardMaterial({ color: 0x0e7490, transparent: true, opacity: show ? 0.14 : 0.04, depthWrite: false }),
      )
      slab.position.set(0, y, 0)
      w.layout.add(slab)
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: 0x0e7490, transparent: true, opacity: show ? 0.6 : 0.15 }))
      edge.position.copy(slab.position)
      w.layout.add(edge)
      const fl = label(`ชั้น ${f.level} · ${f.name}`, 'floor' + (show ? '' : ' dim'))
      fl.position.set(-sw / 2, y + 0.5, sd / 2)
      w.layout.add(fl)
      if (!show) continue
      for (const l of data.locs.filter(x => x.level === f.level && x.active)) {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(l.w - 0.3, 1.2, l.d - 0.3),
          new THREE.MeshStandardMaterial({ color: l.restricted ? 0xfecaca : KIND_COLOR[l.kind] ?? 0xe2e8f0, roughness: 0.8 }),
        )
        box.position.set(l.x + l.w / 2 - cx, y + 0.8, l.y + l.d / 2 - cz)
        w.layout.add(box)
        if (l.restricted) {
          const e = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0xdc2626 }))
          e.position.copy(box.position)
          w.layout.add(e)
        }
        const lb = label(l.name + (l.restricted ? ' ⛔' : ''), 'place' + (l.restricted ? ' restricted' : ''))
        lb.position.set(box.position.x, y + 1.6, box.position.z)
        w.layout.add(lb)
      }
    }
  }, [data.floors, data.locs, floor]) // eslint-disable-line react-hooks/exhaustive-deps

  // live jobs: a pin where the patient is now, a route line while moving
  useEffect(() => {
    const w = world.current
    if (!w) return
    dispose(w.jobs)
    w.movers = []
    const loc = (id: number) => data.locs.find(l => l.id === id)
    const visible = (l: Loc) => floor === 'all' || l.level === floor
    for (const j of data.jobs.filter((x: Job) => OPEN.includes(x.status))) {
      const a = loc(j.from_id), b = loc(j.to_id)
      if (!a || !b) continue
      const color = PRIO_COLOR[j.priority]
      const pa = center(a), pb = center(b)
      const at = j.status === 'delivered' ? b : a
      const sel = j.id === selected

      if (['assigned', 'at_pickup', 'in_transit', 'delivered'].includes(j.status) && (visible(a) || visible(b))) {
        const mid = pa.clone().lerp(pb, 0.5)
        mid.y = Math.max(pa.y, pb.y) + 4
        const curve = new THREE.QuadraticBezierCurve3(pa, mid, pb)
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, sel ? 0.22 : 0.12, 6),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: j.status === 'in_transit' ? 0.9 : 0.4 }))
        tube.userData.job = j.id
        w.jobs.add(tube)
        if (j.status === 'in_transit') {
          const dot = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), new THREE.MeshBasicMaterial({ color }))
          dot.position.copy(curve.getPoint(0.5))
          dot.userData.job = j.id
          w.jobs.add(dot)
          w.movers.push({ dot, curve, t0: performance.now() - (j.id % 7) * 400 })
          continue
        }
      }
      if (!visible(at)) continue
      const p = center(at)
      const pin = new THREE.Group()
      const head = new THREE.Mesh(new THREE.SphereGeometry(sel ? 1 : 0.75, 20, 14), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35 }))
      head.position.y = 2.6
      head.userData.job = j.id
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.2), new THREE.MeshBasicMaterial({ color }))
      stem.position.y = 1.2
      stem.userData.job = j.id
      pin.add(head, stem)
      pin.position.copy(p)
      const tag = label(`${jobCode(j.job_no)} ${j.status === 'requested' ? PRIORITY_TH[j.priority] : STATUS_TH[j.status]}`, 'job ' + j.priority + (sel ? ' sel' : ''))
      tag.position.set(0, 4, 0)
      pin.add(tag)
      w.jobs.add(pin)
    }
  }, [data.jobs, data.locs, data.floors, floor, selected, now]) // eslint-disable-line react-hooks/exhaustive-deps

  const zoom = (k: number) => {
    const w = world.current
    if (!w) return
    const d = w.camera.position.clone().sub(w.controls.target).multiplyScalar(k)
    if (d.length() < 12 || d.length() > 160) return
    w.camera.position.copy(w.controls.target).add(d)
  }
  const reset = () => {
    const w = world.current
    if (!w) return
    const top = levels.length ? yOf(Math.max(...levels)) : 0
    w.controls.target.set(0, top / 2, 0)
    const k = Math.max(0.45, Math.max(sw, sd, top + 8) / 44)
    w.camera.position.copy(HOME).multiplyScalar(k).add(new THREE.Vector3(0, top / 2, 0))
  }
  useEffect(reset, [data.floors.length, sw, sd]) // eslint-disable-line react-hooks/exhaustive-deps

  if (glErr) return <div className="alert soft">อุปกรณ์นี้แสดงภาพ 3 มิติไม่ได้ ใช้มุมมองรายการงานแทน</div>
  return (
    <div className="panel m3">
      <div className="row m3-bar">
        <div className="seg" role="group" aria-label="เลือกชั้น">
          <button aria-pressed={floor === 'all'} onClick={() => setFloor('all')}>ทุกชั้น</button>
          {data.floors.map(f => <button key={f.level} aria-pressed={floor === f.level} onClick={() => setFloor(f.level)}>ชั้น {f.level}</button>)}
        </div>
        <span style={{ flex: 1 }} />
        <button onClick={() => zoom(0.8)} aria-label="ซูมเข้า"><Plus size={18} /></button>
        <button onClick={() => zoom(1.25)} aria-label="ซูมออก"><Minus size={18} /></button>
        <button onClick={reset}><RotateCcw size={18} aria-hidden="true" /> มุมเริ่มต้น</button>
      </div>
      <div ref={host} className="m3-view" />
      <div className="row m3-legend" aria-label="คำอธิบายสี">
        {(Object.keys(PRIORITY_TH) as Priority[]).map(p => <span key={p}><i className={'prio-dot ' + p} />{PRIORITY_TH[p]}</span>)}
        <span><i className="prio-dot restricted" />พื้นที่ควบคุม</span>
        <span className="mut">ลากเพื่อหมุน · เลื่อนเพื่อซูม · คลิกหมุดเพื่อดูงาน</span>
      </div>
    </div>
  )
}
