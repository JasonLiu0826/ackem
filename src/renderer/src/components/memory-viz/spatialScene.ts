// [memory-viz/spatialScene] — 记忆空间的 three.js 实现
//
// 视觉语言（与 docs/design 一致）：
//   · 事实 = 球。大小＝weight，离原点距离＝衰减后重要性 ranking，纬度＝半衰期
//   · 实体 = 环。位置＝来源事实质心外推，三元组连环，sourceFactIds 挂回事实
//   · 中心 = 一盏灯（不是球）。固定亮度，把靠近的记忆照亮
//   · 私密记忆 = 雾里的球。点开才散雾
//   · 全部边同一亮度：团块与桥由位置表达
//
// 该模块是命令式的：React 只负责挂载容器、传入数据、在数据变化时重建。

import * as THREE from 'three'
import { t } from '../../lib/i18n'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import {
  DOMAIN_KEYS,
  domainMeta,
  domainName,
  halfLifeOf,
  subLabel,
  privacyIsHidden,
  scenePalette,
  type VizMode
} from './tokens'

export type SpatialFact = {
  id: string
  domain: string
  subcategory: string
  summary: string
  weight: number
  confidence: number
  valence: number
  intensity: number
  privacyLevel?: string
  createdAt: string
  decayLambda: number
  selfRelevance: number
}

export type SpatialTriple = {
  id: string
  subject: string
  predicate: string
  object: string
  confidence: number
  sourceFactIds: string[]
}

export type SpatialAssoc = { a: string; b: string }

export type SpatialData = {
  facts: SpatialFact[]
  triples: SpatialTriple[]
  associations: SpatialAssoc[]
}

export type SpatialView = { position: THREE.Vector3; target: THREE.Vector3 }

/** 当前打开的是哪一条详情：事实浮卡或实体卡 */
export type SpatialSelection = { kind: 'fact'; id: string } | { kind: 'entity'; name: string }

export type SpatialOptions = {
  view?: SpatialView
  onRetire?: (factId: string) => Promise<boolean>
  /** 明暗模式。浅色走普通混合 + 关 bloom，深色走加色 + bloom */
  mode?: VizMode
  /** 重建后要恢复的详情（切主题时保住已打开的那一条） */
  selection?: SpatialSelection | null
}

export type SpatialHandle = {
  readView: () => SpatialView
  readSelection: () => SpatialSelection | null
  dispose: () => void
}

const DAY_MS = 86_400_000

type Node = SpatialFact & {
  lambda: number
  halfLife: number
  ageDays: number
  decayed: number
  pos: THREE.Vector3
  mesh?: THREE.Mesh
  halo?: THREE.Sprite
  fog?: THREE.Sprite
  baseOpacity?: number
  baseBright?: number
  baseHalo?: number
  baseHaloScale?: number
  baseScale?: number
  baseFogScale?: number
}

type Entity = {
  name: string
  degree: number
  sources: Set<string>
  pos: THREE.Vector3
  mesh?: THREE.Mesh
  mat?: THREE.MeshBasicMaterial
  baseOpacity?: number
}

/* ───────────────── 坐标 ───────────────── */

function stableJitter(key: string): number {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  return (hash >>> 0) / 4294967296
}

function buildNodes(facts: SpatialFact[], now: number): Node[] {
  const nodes: Node[] = facts
    .filter((f) => f && f.id && f.summary)
    .map((f) => {
      const lambda = f.decayLambda
      const createdAt = Date.parse(f.createdAt)
      const ageDays = Number.isFinite(createdAt) ? Math.max(0, (now - createdAt) / DAY_MS) : 0
      const decayed = f.weight * Math.exp(-lambda * ageDays) * f.selfRelevance
      return {
        ...f,
        lambda,
        ageDays,
        decayed,
        halfLife: halfLifeOf(lambda),
        pos: new THREE.Vector3()
      }
    })

  // 半径按重要性排名分布。若按数值线性映射，中段节点会全挤在中心，
  // 外面留一圈空的，整体塌成一条带。
  const byImportance = [...nodes].sort((a, b) => b.decayed - a.decayed)
  const rankOf = new Map(byImportance.map((n, i) => [n.id, i]))
  const rankMax = Math.max(1, nodes.length - 1)

  // 领域按节点数加权分配扇区宽度，节点多的域占更宽
  const domainIndex = (d: string) => {
    const i = DOMAIN_KEYS.indexOf(d as (typeof DOMAIN_KEYS)[number])
    return i >= 0 ? i : DOMAIN_KEYS.length
  }
  const keys = [...DOMAIN_KEYS, '__other__']
  const counts = keys.map((k) =>
    k === '__other__'
      ? nodes.filter((n) => domainIndex(n.domain) === DOMAIN_KEYS.length).length
      : nodes.filter((n) => n.domain === k).length
  )
  const total = counts.reduce((a, b) => a + b, 0) || 1
  const starts: number[] = []
  const widths: number[] = []
  let acc = 0
  for (let i = 0; i < counts.length; i++) {
    starts[i] = (acc / total) * Math.PI * 2
    widths[i] = (counts[i] / total) * Math.PI * 2
    acc += counts[i]
  }

  nodes.forEach((n) => {
    const k = (rankOf.get(n.id) ?? 0) / rankMax
    const r = 52 + Math.pow(k, 0.88) * 392
    const si = domainIndex(n.domain)
    // 只占扇区中间 62%，相邻领域不互相侵入
    const theta = starts[si] + widths[si] * (0.19 + 0.62 * stableJitter(n.id))
    // 半衰期 → 纬度：北半球＝刻在骨头上，南半球＝风一吹就散
    const t = isFinite(n.halfLife)
      ? Math.min(1, Math.max(0, (Math.log(n.halfLife) - Math.log(7)) / (Math.log(700) - Math.log(7))))
      : 1
    const phi = (t - 0.5) * 1.96 + (stableJitter(n.id + ':latitude') - 0.5) * 0.52
    const cp = Math.cos(phi)
    n.pos.set(cp * Math.cos(theta) * r, Math.sin(phi) * r, cp * Math.sin(theta) * r)
  })

  return nodes
}

function buildEntities(triples: SpatialTriple[], nodes: Node[]): Entity[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const map = new Map<string, Entity>()

  for (const t of triples) {
    for (const name of [t.subject, t.object]) {
      if (!name) continue
      if (!map.has(name)) map.set(name, { name, degree: 0, sources: new Set(), pos: new THREE.Vector3() })
      const e = map.get(name)!
      e.degree++
      for (const fid of t.sourceFactIds ?? []) if (byId.has(fid)) e.sources.add(fid)
    }
  }

  const entities = [...map.values()]
  let i = 0
  for (const e of entities) {
    const pts = [...e.sources].map((id) => byId.get(id)!.pos)
    const c = new THREE.Vector3()
    if (pts.length) {
      for (const p of pts) c.add(p)
      c.divideScalar(pts.length)
    }
    const dir = c.lengthSq() > 1 ? c.clone().normalize() : new THREE.Vector3(1, 0, 0)
    const ang = i * 2.399
    const bump = new THREE.Vector3(Math.cos(ang), Math.sin(ang) * 0.6, Math.sin(ang)).multiplyScalar(58)
    e.pos.copy(c.add(dir.multiplyScalar(44)).add(bump))
    i++
  }
  return entities
}

/* ───────────────── 贴图 ───────────────── */

function radialTexture(inner: string, mid: string, size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grd.addColorStop(0, inner)
  grd.addColorStop(0.32, mid)
  grd.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function fogTexture(size = 192): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size / 2)
  grd.addColorStop(0, 'rgba(176,184,206,0.62)')
  grd.addColorStop(0.42, 'rgba(150,158,184,0.34)')
  grd.addColorStop(1, 'rgba(96,104,128,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * Math.PI * 2
    const rr = Math.random() * size * 0.46
    const x = size / 2 + Math.cos(a) * rr
    const y = size / 2 + Math.sin(a) * rr
    const al = (1 - rr / (size * 0.46)) * 0.07 * Math.random()
    g.fillStyle = `rgba(200,206,225,${al})`
    g.beginPath()
    g.arc(x, y, 1.1, 0, Math.PI * 2)
    g.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * 文字贴图。按实际字形宽度裁掉空白——否则字只占纹理高度的四成多，
 * 远景缩放后再一缩，就彻底读不清了。
 */
function textSprite(
  text: string,
  ink: [number, number, number] = [198, 206, 224],
  alpha = 0.9
): { tex: THREE.CanvasTexture; aspect: number } {
  const fontPx = 72
  const pad = 10
  const font = `600 ${fontPx}px "Segoe UI","Microsoft YaHei",sans-serif`
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = font
  const width = Math.max(16, Math.ceil(measure.measureText(text).width))
  const c = document.createElement('canvas')
  c.width = width + pad * 2
  c.height = Math.ceil(fontPx * 1.4)
  const g = c.getContext('2d')!
  g.font = font
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = `rgba(${ink[0]},${ink[1]},${ink[2]},${alpha})`
  g.fillText(text, c.width / 2, c.height / 2)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return { tex, aspect: c.width / c.height }
}

/* ───────────────── 球体着色器 ───────────────── */

const ORB_VERT = `
varying vec3 vN; varying vec3 vV;
void main() {
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`

const ORB_FRAG = `
uniform vec3 uColor; uniform float uOpacity; uniform float uBright;
uniform float uAmbient; uniform float uRimDarken;
varying vec3 vN; varying vec3 vV;
void main() {
  vec3 L = normalize(vec3(0.42, 0.68, 0.60));
  float diff = max(0.0, dot(vN, L));
  float rim = pow(1.0 - max(0.0, dot(vN, vV)), 2.0);
  // 深色：亮边缘＝发光；浅色：暗边缘＝轮廓（白底上发亮等于消失）
  vec3 col = uColor * (uAmbient + 0.82 * diff) * (1.0 - uRimDarken * rim)
                   + uColor * rim * 1.10 * (1.0 - uRimDarken);
  gl_FragColor = vec4(col * uBright, uOpacity);
}`

function makeOrbMaterial(
  color: THREE.Color,
  opacity: number,
  bright: number,
  ambient: number,
  rimDarken: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uOpacity: { value: opacity },
      uBright: { value: bright },
      uAmbient: { value: ambient },
      uRimDarken: { value: rimDarken }
    },
    vertexShader: ORB_VERT,
    fragmentShader: ORB_FRAG,
    transparent: true
  })
}

/* ───────────────── 覆盖层样式 ───────────────── */

const OVERLAY_CSS = `
.mv-host {
  position: relative; overflow: hidden;
  --mv-bg: #05060a;
  --mv-ink: #cfd2da;
  --mv-ink-strong: #e8eaf0;
  --mv-ink-soft: #98a0b2;
  --mv-ink-muted: #6c7484;
  --mv-panel: rgba(10,12,17,.93);
  --mv-panel-alt: rgba(12,14,20,.86);
  --mv-border: rgba(140,150,175,.18);
  --mv-border-soft: rgba(120,130,150,.22);
  --mv-divider: rgba(120,130,150,.13);
  --mv-track: rgba(120,130,150,.16);
  --mv-hint: #7d869c;
  --mv-hint-strong: #a3abbd;
  --mv-accent: rgba(255,214,160,.72);
  --mv-accent-soft: rgba(255,226,186,.32);
  --mv-accent-fade: rgba(255,226,186,.05);
  --mv-accent-dot: rgba(255,232,200,.7);
  --mv-accent-glow: rgba(255,220,180,.75);
  --mv-action: #97a0b2;
  --mv-action-hover: #ecdfc8;
  --mv-shadow: rgba(0,0,0,.65);
  --mv-unlocked: rgba(180,150,120,.22);
  background: var(--mv-bg);
}
/* 浅色：近白纸面。发光语义换成品红语义，卡片回到白底黑字 */
.mv-host.mv-light {
  --mv-bg: #f7f6f3;
  --mv-ink: #2f2f2f;
  --mv-ink-strong: #141414;
  --mv-ink-soft: #5f5f5f;
  --mv-ink-muted: #6b6b6b;
  --mv-panel: rgba(255,255,255,.97);
  --mv-panel-alt: rgba(255,255,255,.94);
  --mv-border: rgba(0,0,0,.14);
  --mv-border-soft: rgba(0,0,0,.1);
  --mv-divider: rgba(0,0,0,.09);
  --mv-track: rgba(0,0,0,.09);
  --mv-hint: #6f6f6f;
  --mv-hint-strong: #333;
  --mv-accent: rgba(150,102,48,.9);
  --mv-accent-soft: rgba(150,102,48,.4);
  --mv-accent-fade: rgba(150,102,48,.06);
  --mv-accent-dot: rgba(150,102,48,.85);
  --mv-accent-glow: rgba(150,102,48,.28);
  --mv-action: #5f5f5f;
  --mv-action-hover: #96662f;
  --mv-shadow: rgba(20,18,12,.16);
  --mv-unlocked: rgba(150,102,48,.3);
}
.mv-host canvas { display: block; }
.mv-tip {
  position: absolute; transform: translate(-50%, -100%);
  padding: 7px 11px; font-size: 12px; line-height: 1.5; max-width: 360px;
  background: var(--mv-panel-alt); border: 1px solid var(--mv-border-soft);
  border-radius: 3px; color: var(--mv-ink); pointer-events: none; display: none;
  backdrop-filter: blur(6px); z-index: 4;
}
.mv-tip em { font-style: normal; color: var(--mv-ink-soft); }
.mv-link {
  position: absolute; height: 1px; display: none; pointer-events: none; z-index: 3;
  background: linear-gradient(to right, var(--mv-accent-soft), var(--mv-accent-fade));
}
.mv-link::before {
  content: ''; position: absolute; left: -2px; top: -2px; width: 5px; height: 5px;
  border-radius: 50%; background: var(--mv-accent-dot);
  box-shadow: 0 0 9px var(--mv-accent-glow);
}
.mv-card {
  max-width: calc(100% - 16px);
  max-height: calc(100% - 28px);
  overflow: auto;
  position: absolute; width: 324px; padding: 16px 18px 14px; display: none; z-index: 5;
  background: var(--mv-panel); border: 1px solid var(--mv-border); border-radius: 3px;
  box-shadow: 0 18px 60px var(--mv-shadow); backdrop-filter: blur(10px); color: var(--mv-ink);
}
.mv-card .mv-sum { font-size: 14px; line-height: 1.72; color: var(--mv-ink-strong); }
.mv-card .mv-dom {
  margin-top: 11px; display: flex; align-items: center; gap: 7px;
  font-size: 11px; color: var(--mv-ink-soft); letter-spacing: .05em;
}
.mv-card .mv-dot { width: 7px; height: 7px; border-radius: 50%; box-shadow: 0 0 8px currentColor; }
.mv-card .mv-bars { margin-top: 13px; display: grid; gap: 9px; }
.mv-card .mv-bar {
  display: grid; grid-template-columns: 30px 1fr 44px; align-items: center; gap: 10px;
  font-size: 10.5px; color: var(--mv-ink-muted);
}
.mv-card .mv-track { height: 3px; border-radius: 2px; background: var(--mv-track); overflow: hidden; }
.mv-card .mv-track i {
  display: block; height: 100%; border-radius: 2px;
  background: linear-gradient(90deg, var(--mv-accent-soft), var(--mv-accent));
}
.mv-card .mv-bar b {
  font-weight: 400; color: var(--mv-ink); text-align: right; font-variant-numeric: tabular-nums;
}
.mv-card .mv-spark { margin-top: 13px; padding-top: 10px; border-top: 1px solid var(--mv-divider); }
.mv-card .mv-spark svg { width: 100%; height: 36px; display: block; overflow: visible; }
.mv-card .mv-spark path.line { fill: none; stroke: var(--mv-accent); stroke-width: 1.3; }
.mv-card .mv-spark path.fill { fill: var(--mv-accent-fade); stroke: none; }
.mv-card .mv-spark-meta {
  margin-top: 6px; display: flex; justify-content: space-between;
  font-size: 10px; color: var(--mv-ink-muted); letter-spacing: .03em;
}
.mv-card .mv-spark-meta b { font-weight: 400; color: var(--mv-ink); }
.mv-card .mv-meta {
  margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--mv-divider);
  font-size: 10.5px; line-height: 1.85; color: var(--mv-ink-muted);
}
.mv-card .mv-acts {
  margin-top: 11px; padding-top: 9px; border-top: 1px solid var(--mv-divider);
  display: flex; gap: 15px; font-size: 11px; color: var(--mv-action); letter-spacing: .04em;
}
.mv-card .mv-acts button {
  font: inherit; background: none; border: 0; padding: 0; cursor: pointer;
  color: var(--mv-action); letter-spacing: .04em; transition: color .15s;
}
.mv-card .mv-acts button:hover { color: var(--mv-action-hover); }
.mv-hint {
  position: absolute; left: 22px; bottom: 16px; z-index: 2; pointer-events: none;
  font-size: 11px; line-height: 1.7; color: var(--mv-hint); letter-spacing: .02em;
}
.mv-hint b { color: var(--mv-hint-strong); font-weight: 500; }
.mv-unlocked {
  position: absolute; inset: 10px; border: 1px solid var(--mv-unlocked);
  border-radius: 4px; pointer-events: none; display: none; z-index: 2;
}
.mv-unlocked span {
  position: absolute; right: 14px; bottom: 10px; font-size: 10px;
  letter-spacing: .18em; color: var(--mv-unlocked);
}
`

let styleInjected = false
function ensureStyle(): void {
  if (styleInjected) return
  styleInjected = true
  const el = document.createElement('style')
  el.id = 'mv-overlay-style'
  el.textContent = OVERLAY_CSS
  document.head.appendChild(el)
}

/* ───────────────── 主挂载 ───────────────── */

export function mountSpatialScene(host: HTMLElement, data: SpatialData, opts: SpatialOptions = {}): SpatialHandle {
  ensureStyle()

  const mode: VizMode = opts.mode ?? 'dark'
  const pal = scenePalette(mode)
  const blend = pal.additive ? THREE.AdditiveBlending : THREE.NormalBlending

  const now = Date.now()
  const nodes = buildNodes(data.facts, now)
  const entities = buildEntities(data.triples ?? [], nodes)
  const byId = new Map(nodes.map((n) => [n.id, n]))

  /* 渲染器 */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(host.clientWidth || 800, host.clientHeight || 600)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = mode === 'light' ? 1 : 1.06
  host.classList.add('mv-host')
  host.classList.toggle('mv-light', mode === 'light')
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(pal.bg)
  scene.fog = new THREE.FogExp2(pal.bg, pal.fogDensity)

  const camera = new THREE.PerspectiveCamera(50, (host.clientWidth || 800) / (host.clientHeight || 600), 1, 3400)
  const DEFAULT_CAM = new THREE.Vector3(452, 352, 948)
  const DEFAULT_TGT = new THREE.Vector3(0, -18, 0)
  camera.position.copy(opts.view?.position ?? DEFAULT_CAM)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.copy(opts.view?.target ?? DEFAULT_TGT)
  controls.enableDamping = true
  controls.dampingFactor = 0.06
  controls.minDistance = 170
  controls.maxDistance = 1250
  controls.maxPolarAngle = Math.PI * 0.78
  controls.minPolarAngle = Math.PI * 0.16
  controls.enablePan = false

  /* 背景尘埃 */
  const dustGeo = new THREE.BufferGeometry()
  {
    const n = 1400
    const arr = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const r = 380 + Math.random() * 900
      const a = Math.random() * Math.PI * 2
      arr[i * 3] = Math.cos(a) * r
      arr[i * 3 + 1] = Math.sin(a) * r * 0.8
      arr[i * 3 + 2] = (Math.random() - 0.5) * 900
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3))
  }
  const dustMat = new THREE.PointsMaterial({
    color: pal.dustColor,
    size: 1.5,
    transparent: true,
    opacity: pal.dustOpacity,
    sizeAttenuation: true,
    depthWrite: false,
    blending: blend
  })
  scene.add(new THREE.Points(dustGeo, dustMat))

  /* 中心：一盏灯，不是一颗球 */
  const coreTex = radialTexture(pal.coreInner, pal.coreMid, 256)
  const coreMat = new THREE.SpriteMaterial({
    map: coreTex,
    blending: blend,
    depthWrite: false,
    transparent: true,
    opacity: 1
  })
  const coreSprite = new THREE.Sprite(coreMat)
  coreSprite.scale.setScalar(pal.coreScale)
  scene.add(coreSprite)
  let coreLevel = 1
  const CORE_BRIGHTNESS = 0.55
  const CORE_BREATH_SECONDS = 12

  const disposables: Array<{ dispose: () => void }> = [dustGeo, dustMat, coreTex, coreMat]

  /* 节点 */
  const fogTex = fogTexture()
  const sphereGeo = new THREE.SphereGeometry(1, 32, 24)
  const pickables: THREE.Object3D[] = []
  const labelSprites: THREE.Sprite[] = []
  // 标签按屏幕像素定尺：与相机距离无关，全景下也能读
  const labelItems: Array<{
    sprite: THREE.Sprite
    aspect: number
    pxHeight: number
    priority: number
    anchor: THREE.Vector3
    /** 上次选中的偏移，优先复用，避免标签在候选位之间来回跳 */
    lastOffset?: [number, number]
  }> = []
  const maxD = Math.max(...nodes.map((n) => n.decayed), 0.0001)
  const minD = Math.min(...nodes.map((n) => n.decayed), maxD)

  for (const n of nodes) {
    const dm = domainMeta(n.domain, mode)
    const hidden = privacyIsHidden(n.privacyLevel)
    const color = new THREE.Color().setHSL(dm.hue, dm.sat, dm.light)
    const t01 = (n.decayed - minD) / Math.max(1e-6, maxD - minD)
    // 离原点越近，被中心那盏灯照得越亮
    const lit = Math.max(0, 1 - n.pos.length() / 470)
    const brightness = (0.62 + 0.38 * t01) * (1 + 0.34 * lit)
    const radius = 3.4 + Math.min(3, n.weight ?? 1) * 2.8

    const haloOpacity = hidden ? 0.13 : (0.35 + 0.55 * brightness) * pal.haloAlpha
    const haloScale = radius * (hidden ? 4.0 : pal.haloScale)
    const haloMap = radialTexture(
      `rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},0.92)`,
      `rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},0.22)`
    )
    const haloMat = new THREE.SpriteMaterial({
      map: haloMap,
      blending: blend,
      depthWrite: false,
      transparent: true,
      opacity: haloOpacity
    })
    const halo = new THREE.Sprite(haloMat)
    halo.scale.setScalar(haloScale)
    halo.position.copy(n.pos)
    scene.add(halo)
    disposables.push(haloMap, haloMat)

    const baseOpacity = hidden ? 0.22 : 1
    const mesh = new THREE.Mesh(
      sphereGeo,
      makeOrbMaterial(color, baseOpacity, brightness, pal.sphereAmbient, pal.sphereRimDarken)
    )
    mesh.scale.setScalar(radius)
    mesh.position.copy(n.pos)
    mesh.userData.factId = n.id
    scene.add(mesh)
    pickables.push(mesh)

    n.mesh = mesh
    n.halo = halo
    n.baseOpacity = baseOpacity
    n.baseBright = brightness
    n.baseHalo = haloOpacity
    n.baseHaloScale = haloScale
    n.baseScale = radius
    n.baseFogScale = radius * 5.8

    if (hidden) {
      const fm = new THREE.SpriteMaterial({
        map: fogTex,
        blending: THREE.NormalBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.8
      })
      const fog = new THREE.Sprite(fm)
      fog.scale.setScalar(n.baseFogScale)
      fog.position.copy(n.pos)
      scene.add(fog)
      n.fog = fog
      disposables.push(fm)
    }
  }

  /* 领域方位标记：贴在各簇外侧 */
  for (const d of DOMAIN_KEYS) {
    const pts = nodes.filter((n) => n.domain === d).map((n) => n.pos)
    if (!pts.length) continue
    const c = new THREE.Vector3()
    for (const p of pts) c.add(p)
    c.divideScalar(pts.length)
    const dir = c.lengthSq() > 1 ? c.clone().normalize() : new THREE.Vector3(0, 0, 1)
    const lbl = textSprite(domainName(d), pal.labelInk, mode === 'light' ? 1 : 0.9)
    const mat = new THREE.SpriteMaterial({
      map: lbl.tex,
      transparent: true,
      opacity: pal.labelAlpha,
      depthWrite: false
    })
    const sp = new THREE.Sprite(mat)
    sp.scale.set(1, 1, 1)
    sp.position.copy(c.add(dir.multiplyScalar(76)))
    scene.add(sp)
    labelSprites.push(sp)
    // 领域名优先级最高：全景下先保住它们
    labelItems.push({
      sprite: sp,
      aspect: lbl.aspect,
      pxHeight: mode === 'light' ? 24 : 20,
      priority: 0,
      anchor: sp.position.clone()
    })
    disposables.push(lbl.tex, mat)
  }

  /* 实体环 */
  const ringGeo = new THREE.TorusGeometry(1, 0.17, 6, 28)
  const hitGeo = new THREE.SphereGeometry(1, 10, 8)
  disposables.push(ringGeo, hitGeo)
  const entityIndex = new Map(entities.map((e) => [e.name, e]))

  for (const e of entities) {
    const r = 3.4 + Math.min(9, e.degree) * 1.5
    // 环是冷白：深色底上发光，浅色底上要压暗成铅灰才看得见
    const color =
      mode === 'light'
        ? new THREE.Color().setHSL(0.585, 0.28, 0.34)
        : new THREE.Color().setHSL(0.585, 0.16, 0.88)
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: mode === 'light' ? 0.62 : 0.5,
      blending: blend,
      depthWrite: false
    })
    const ring = new THREE.Mesh(ringGeo, mat)
    ring.scale.setScalar(r)
    ring.position.copy(e.pos)
    scene.add(ring)
    e.mesh = ring
    e.mat = mat
    e.baseOpacity = mode === 'light' ? 0.62 : 0.5
    disposables.push(mat)

    // 环心是空的，射线会穿过去；用不可见球兜住点击
    const hitMat = new THREE.MeshBasicMaterial({ visible: false })
    const hit = new THREE.Mesh(hitGeo, hitMat)
    hit.scale.setScalar(r * 1.2)
    hit.position.copy(e.pos)
    hit.userData.entityName = e.name
    scene.add(hit)
    pickables.push(hit)
    disposables.push(hitMat)

    const lbl = textSprite(e.name, pal.labelInk, mode === 'light' ? 0.95 : 0.9)
    const lm = new THREE.SpriteMaterial({
      map: lbl.tex,
      transparent: true,
      opacity: mode === 'light' ? pal.labelAlpha * 0.85 : 0.26,
      depthWrite: false
    })
    const sp = new THREE.Sprite(lm)
    sp.scale.set(1, 1, 1)
    sp.position.copy(e.pos.clone().add(new THREE.Vector3(0, -r * 3.2, 0)))
    scene.add(sp)
    labelSprites.push(sp)
    // 度数越大越重要，重叠时优先保留
    labelItems.push({
      sprite: sp,
      aspect: lbl.aspect,
      pxHeight: mode === 'light' ? 17 : 14,
      priority: 10 - Math.min(9, e.degree),
      anchor: sp.position.clone()
    })
    disposables.push(lbl.tex, lm)
  }

  // 标签排序：领域名优先，实体按度数。只在构建时排一次。
  const orderedLabels = labelItems.slice().sort((a, b) => a.priority - b.priority)

  /* 边：全部同亮度 */
  const EDGE_COLOR = pal.edgeColor
  const EDGE_OPACITY = pal.edgeOpacity
  const edgeGroups: THREE.LineSegments[] = []

  const buildLines = (arr: number[], opacity: number): THREE.LineSegments | null => {
    if (arr.length < 6) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3))
    const m = new THREE.LineBasicMaterial({
      color: EDGE_COLOR,
      transparent: true,
      opacity,
      blending: blend,
      depthWrite: false
    })
    const o = new THREE.LineSegments(g, m)
    scene.add(o)
    edgeGroups.push(o)
    disposables.push(g, m)
    return o
  }

  const assocArr: number[] = []
  const linkPairs: Array<[Node, Node]> = []
  for (const a of data.associations ?? []) {
    const na = byId.get(a.a)
    const nb = byId.get(a.b)
    if (!na || !nb) continue
    linkPairs.push([na, nb])
    assocArr.push(na.pos.x, na.pos.y, na.pos.z, nb.pos.x, nb.pos.y, nb.pos.z)
  }
  buildLines(assocArr, EDGE_OPACITY)

  const entArr: number[] = []
  for (const t of data.triples ?? []) {
    const A = entityIndex.get(t.subject)
    const B = entityIndex.get(t.object)
    if (A && B) entArr.push(A.pos.x, A.pos.y, A.pos.z, B.pos.x, B.pos.y, B.pos.z)
    for (const fid of t.sourceFactIds ?? []) {
      const f = byId.get(fid)
      if (!f) continue
      if (A) entArr.push(A.pos.x, A.pos.y, A.pos.z, f.pos.x, f.pos.y, f.pos.z)
      if (B) entArr.push(B.pos.x, B.pos.y, B.pos.z, f.pos.x, f.pos.y, f.pos.z)
    }
  }
  buildLines(entArr, EDGE_OPACITY)

  /* 光点 */
  const particles: Array<{ a: Node; b: Node }> = []
  for (const [a, b] of linkPairs) particles.push({ a, b })
  const particleGeo = new THREE.BufferGeometry()
  particleGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(particles.length * 3), 3))
  const particleMat = new THREE.PointsMaterial({
    color: pal.particleColor,
    size: mode === 'light' ? 3.4 : 4.2,
    transparent: true,
    opacity: pal.particleOpacity,
    sizeAttenuation: true,
    depthWrite: false,
    blending: blend
  })
  scene.add(new THREE.Points(particleGeo, particleMat))
  disposables.push(particleGeo, particleMat)

  /* 后处理：辉光只属于深色。白底上 bloom 会把整片糊掉，所以浅色直接不用 composer */
  let composer: EffectComposer | null = null
  if (pal.bloom) {
    try {
      composer = new EffectComposer(renderer)
      composer.addPass(new RenderPass(scene, camera))
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(host.clientWidth || 800, host.clientHeight || 600),
        pal.bloom.strength,
        pal.bloom.radius,
        pal.bloom.threshold
      )
      composer.addPass(bloom)
      composer.addPass(new OutputPass())
    } catch {
      composer?.passes.forEach((pass) => pass.dispose())
      composer?.dispose()
      composer = null
    }
  }

  /* ───── 覆盖层 ───── */
  const tip = document.createElement('div')
  tip.className = 'mv-tip'
  const link = document.createElement('div')
  link.className = 'mv-link'
  const card = document.createElement('div')
  card.className = 'mv-card'
  const hint = document.createElement('div')
  hint.className = 'mv-hint'
  hint.textContent = t('viz.space.hint')
  const unlocked = document.createElement('div')
  unlocked.className = 'mv-unlocked'
  const unlockLabel = document.createElement('span')
  unlockLabel.textContent = t('viz.space.unlocked')
  unlocked.append(unlockLabel)
  host.append(tip, link, card, hint, unlocked)

  /* ───── 状态 ───── */
  let focusNode: Node | null = null
  let focusEntity: Entity | null = null
  let labelsSuppressed = false
  let hoveredNode: Node | null = null
  let focusEdges: THREE.LineSegments | null = null
  let focusEdgeGeo: THREE.BufferGeometry | null = null
  let focusEdgeMat: THREE.LineBasicMaterial | null = null
  let tween: { from: THREE.Vector3; to: THREE.Vector3; tfrom: THREE.Vector3; tto: THREE.Vector3; t0: number; ms: number } | null = null
  let downPt: { x: number; y: number } | null = null
  let alive = true

  const projectVec = (p: THREE.Vector3): { x: number; y: number } => {
    camera.updateMatrixWorld(true)
    const v = p.clone().project(camera)
    return {
      x: (v.x * 0.5 + 0.5) * (host.clientWidth || 1),
      y: (-v.y * 0.5 + 0.5) * (host.clientHeight || 1)
    }
  }

  const setDim = (keep: Node | null, factor: number): void => {
    for (const n of nodes) {
      const k = n === keep ? 1 : factor
      const s = n === keep ? 1 : 0.62
      if (!n.mesh || !n.halo) continue
      const om = n.mesh.material as THREE.ShaderMaterial
      om.uniforms.uOpacity.value = (n.baseOpacity ?? 1) * k
      n.halo.material.opacity = (n.baseHalo ?? 0.5) * k
      n.mesh.scale.setScalar((n.baseScale ?? 5) * s)
      n.halo.scale.setScalar((n.baseHaloScale ?? 20) * s)
      if (n.fog) n.fog.scale.setScalar((n.baseFogScale ?? 30) * s)
    }
    for (const e of entities) {
      if (e.mat) e.mat.opacity = (e.baseOpacity ?? 0.5) * 0.32
    }
  }

  const resetStyles = (): void => {
    for (const n of nodes) {
      if (!n.mesh || !n.halo) continue
      const om = n.mesh.material as THREE.ShaderMaterial
      om.uniforms.uOpacity.value = n.baseOpacity ?? 1
      om.uniforms.uBright.value = n.baseBright ?? 1
      n.mesh.scale.setScalar(n.baseScale ?? 5)
      n.halo.material.opacity = n.baseHalo ?? 0.5
      n.halo.scale.setScalar(n.baseHaloScale ?? 20)
      if (n.fog) {
        n.fog.visible = true
        n.fog.material.opacity = 0.8
        n.fog.scale.setScalar(n.baseFogScale ?? 30)
      }
    }
    for (const e of entities) {
      if (e.mat) e.mat.opacity = e.baseOpacity ?? 0.5
    }
    coreLevel = 1
  }

  const setEdgeOpacity = (v: number): void => {
    for (const g of edgeGroups) (g.material as THREE.LineBasicMaterial).opacity = v
  }

  const clearFocusEdges = (): void => {
    if (!focusEdges) return
    scene.remove(focusEdges)
    focusEdgeGeo?.dispose()
    focusEdgeMat?.dispose()
    focusEdges = null
    focusEdgeGeo = null
    focusEdgeMat = null
  }

  const buildFocusEdges = (n: Node): void => {
    clearFocusEdges()
    const arr: number[] = []
    for (const [a, b] of linkPairs) {
      if (a !== n && b !== n) continue
      arr.push(a.pos.x, a.pos.y, a.pos.z, b.pos.x, b.pos.y, b.pos.z)
    }
    if (!arr.length) return
    focusEdgeGeo = new THREE.BufferGeometry()
    focusEdgeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3))
    focusEdgeMat = new THREE.LineBasicMaterial({
      color: pal.focusEdgeColor,
      transparent: true,
      opacity: mode === 'light' ? 0.72 : 0.55,
      blending: blend,
      depthWrite: false
    })
    focusEdges = new THREE.LineSegments(focusEdgeGeo, focusEdgeMat)
    scene.add(focusEdges)
  }

  const neighborsOf = (n: Node): Set<Node> => {
    const set = new Set<Node>()
    for (const [a, b] of linkPairs) {
      if (a === n) set.add(b)
      else if (b === n) set.add(a)
    }
    return set
  }

  const sparkSvg = (n: Node): { svg: string; half: string; remain: string } => {
    const W = 236
    const H = 36
    const N = 36
    const maxW = Math.max(0.001, n.weight ?? 1)
    const pts: string[] = []
    for (let i = 0; i <= N; i++) {
      const daysSince = n.ageDays * (i / N)
      const v = (n.weight ?? 1) * Math.exp(-n.lambda * daysSince)
      const x = (i / N) * W
      const y = H - 3 - (v / maxW) * (H - 8)
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
    }
    const d = pts.join(' ')
    const remain = Math.exp(-n.lambda * n.ageDays) * 100
    return {
      svg: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path class="fill" d="${d} L ${W} ${H} L 0 ${H} Z"/><path class="line" d="${d}"/></svg>`,
      half: isFinite(n.halfLife) ? t('viz.halfLifeDays', { days: Math.round(n.halfLife) }) : t('viz.space.noDecay'),
      remain: `${Math.round(remain)}%`
    }
  }

  const esc = (s: string): string =>
    String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

  const showFactCard = (n: Node): void => {
    const dm = domainMeta(n.domain)
    const dot = `hsl(${Math.round(dm.hue * 360)} ${Math.round(dm.sat * 100)}% ${Math.min(78, Math.round(dm.light * 100) + 8)}%)`
    const sp = sparkSvg(n)
    const wPct = Math.min(100, ((n.weight ?? 1) / 3) * 100)
    const cPct = (n.confidence ?? 0) * 100
    const lvl = n.privacyLevel ?? 'normal'
    card.innerHTML = `
      <div class="mv-sum">${esc(n.summary)}</div>
      <div class="mv-dom"><span class="mv-dot" style="color:${dot};background:${dot}"></span>${esc(domainName(n.domain))} · ${esc(subLabel(n.subcategory))}</div>
      <div class="mv-bars">
        <div class="mv-bar"><span>${esc(t('viz.weight'))}</span><div class="mv-track"><i style="width:${wPct}%"></i></div><b>${(n.weight ?? 1).toFixed(1)}</b></div>
        <div class="mv-bar"><span>${esc(t('viz.confidence'))}</span><div class="mv-track"><i style="width:${cPct}%"></i></div><b>${cPct.toFixed(0)}%</b></div>
      </div>
      <div class="mv-spark">${sp.svg}
        <div class="mv-spark-meta"><span>${esc(t('viz.halfLife'))} <b>${sp.half}</b></span><span>${esc(t('viz.space.remain'))} <b>${sp.remain}</b></span></div>
      </div>
      <div class="mv-meta">
        ${esc(t('viz.emotionValues', { valence: n.valence.toFixed(2), intensity: n.intensity.toFixed(2) }))}<br>
        ${esc(t('viz.space.recorded', { days: Math.round(n.ageDays) }))} · ${esc(t('viz.privacy.' + lvl))}
      </div>
      <div class="mv-acts"><button type="button" data-act="retire">${esc(t('viz.space.retire'))}</button></div>`
    card.style.display = 'block'

    const btn = card.querySelector<HTMLButtonElement>('button[data-act="retire"]')
    btn?.addEventListener('click', async (ev) => {
      ev.stopPropagation()
      btn.disabled = true
      const retired = await opts.onRetire?.(n.id).catch(() => false)
      if (!retired && alive && btn.isConnected) {
        btn.disabled = false
        btn.textContent = t('viz.space.retireRetry')
      }
    })
  }

  const placeCard = (n: Node): void => {
    const { x, y } = projectVec(n.pos)
    const cw = card.offsetWidth || 324
    const ch = card.offsetHeight || 260
    const left = Math.max(8, Math.min(host.clientWidth - cw - 8, x + 104))
    card.style.left = `${left}px`
    card.style.top = `${Math.max(20, Math.min((host.clientHeight || 0) - ch - 24, y - ch * 0.38))}px`

    const lx = x + 12
    const w = Math.max(0, left - lx - 6)
    if (w > 6) {
      link.style.display = 'block'
      link.style.left = `${lx}px`
      link.style.top = `${y}px`
      link.style.width = `${w}px`
    } else {
      link.style.display = 'none'
    }
  }

  // 位置与内容分开：内容只在打开时写一次，位置每帧重算（跟随拖动/缩放/改窗口）
  const placeEntityCard = (e: Entity): void => {
    const { x, y } = projectVec(e.pos)
    const cw = card.offsetWidth || 324
    const ch = card.offsetHeight || 150
    card.style.left = `${Math.max(8, Math.min((host.clientWidth || 0) - cw - 8, x + 44))}px`
    card.style.top = `${Math.max(20, Math.min((host.clientHeight || 0) - ch - 24, y - ch / 2))}px`
    link.style.display = 'none'
  }

  const showEntityCard = (e: Entity): void => {
    card.innerHTML = `
      <div class="mv-sum">${esc(e.name)}</div>
      <div class="mv-dom"><span class="mv-dot" style="color:#c7d2e6;background:#c7d2e6"></span>${esc(t('viz.space.entity'))}</div>
      <div class="mv-bars">
        <div class="mv-bar"><span>${esc(t('viz.space.degree'))}</span><div class="mv-track"><i style="width:${Math.min(100, e.degree * 14)}%"></i></div><b>${e.degree}</b></div>
      </div>
      <div class="mv-meta">${esc(t('viz.space.sources', { count: e.sources.size }))}</div>`
    card.style.display = 'block'
    placeEntityCard(e)
    tip.style.display = 'none'
  }

  const hideCard = (): void => {
    card.style.display = 'none'
    link.style.display = 'none'
    unlocked.style.display = 'none'
  }

  const hoverNone = (): void => {
    resetStyles()
    hoveredNode = null
    tip.style.display = 'none'
  }

  const hoverFact = (n: Node): void => {
    resetStyles()
    hoveredNode = n
    setDim(n, 0.36)
    if (n.mesh) (n.mesh.material as THREE.ShaderMaterial).uniforms.uBright.value = (n.baseBright ?? 1) * 1.08
    if (n.halo) {
      n.halo.material.opacity = Math.max(n.baseHalo ?? 0.5, 0.55)
      n.halo.scale.setScalar((n.baseHaloScale ?? 20) * 1.12)
    }
    if (n.fog) n.fog.material.opacity = 0.4
    coreLevel = 0.62
    tip.innerHTML = privacyIsHidden(n.privacyLevel) ? esc(t('viz.space.private')) : esc(n.summary)
    const { x, y } = projectVec(n.pos)
    tip.style.display = 'block'
    tip.style.left = `${x}px`
    tip.style.top = `${y - 26}px`
  }

  const focusPose = (n: Node): { pos: THREE.Vector3; target: THREE.Vector3 } => {
    const pos = n.pos.clone().add(new THREE.Vector3(244, 156, 566))
    const d = pos.distanceTo(n.pos)
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * d
    const halfW = halfH * camera.aspect
    const shift = halfW * ((host.clientWidth || 0) < 980 ? 0.16 : 0.3)
    const dir = new THREE.Vector3().subVectors(n.pos, pos).normalize()
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize()
    return { pos, target: n.pos.clone().add(right.multiplyScalar(shift)) }
  }

  const focusOn = (n: Node, options: { snap?: boolean } = {}): void => {
    resetStyles()
    focusEntity = null
    const neighbors = neighborsOf(n)
    setDim(n, 0.12)
    // 邻居留在亮区：一条记忆该连着它的上下文，而不是孤零零
    for (const m of neighbors) {
      if (m.mesh) (m.mesh.material as THREE.ShaderMaterial).uniforms.uBright.value = (m.baseBright ?? 1) * 1.14
      if (m.halo) m.halo.material.opacity = Math.max(m.halo.material.opacity, (m.baseHalo ?? 0.5) * 0.72)
    }
    if (n.mesh) {
      const om = n.mesh.material as THREE.ShaderMaterial
      om.uniforms.uOpacity.value = 1
      om.uniforms.uBright.value = (n.baseBright ?? 1) * 1.05
    }
    if (n.halo) {
      n.halo.material.opacity = Math.max(n.baseHalo ?? 0.5, 0.6)
      n.halo.scale.setScalar((n.baseHaloScale ?? 20) * 1.28)
    }
    if (n.fog) n.fog.visible = false
    coreLevel = 0.16
    setEdgeOpacity(pal.edgeDimOpacity)
    particleMat.opacity = pal.particleOpacity * 0.06
    buildFocusEdges(n)
    labelsSuppressed = true

    hoveredNode = null
    focusNode = n
    tip.style.display = 'none'
    unlocked.style.display = privacyIsHidden(n.privacyLevel) ? 'block' : 'none'
    showFactCard(n)
    // snap：切主题重建时沿用当前视角，不要飞过去
    if (options.snap) return
    const pose = focusPose(n)
    tween = {
      from: camera.position.clone(),
      to: pose.pos,
      tfrom: controls.target.clone(),
      tto: pose.target,
      t0: performance.now(),
      ms: 780
    }
  }

  const clearFocus = (): void => {
    focusNode = null
    focusEntity = null
    hoveredNode = null
    resetStyles()
    setEdgeOpacity(pal.edgeOpacity)
    particleMat.opacity = pal.particleOpacity
    clearFocusEdges()
    labelsSuppressed = false
    hideCard()
    tip.style.display = 'none'
    tween = {
      from: camera.position.clone(),
      to: DEFAULT_CAM.clone(),
      tfrom: controls.target.clone(),
      tto: DEFAULT_TGT.clone(),
      t0: performance.now(),
      ms: 780
    }
  }

  /* ───── 拾取 ───── */
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()

  type Hit = { kind: 'fact'; node: Node } | { kind: 'entity'; entity: Entity }

  const pick = (ev: PointerEvent): Hit | null => {
    const rect = renderer.domElement.getBoundingClientRect()
    ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1
    ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(ndc, camera)
    const hits = raycaster.intersectObjects(pickables, false)
    const obj = hits[0]?.object
    if (!obj) return null
    if (obj.userData.factId) {
      const node = byId.get(obj.userData.factId as string)
      return node ? { kind: 'fact', node } : null
    }
    if (obj.userData.entityName) {
      const entity = entityIndex.get(obj.userData.entityName as string)
      return entity ? { kind: 'entity', entity } : null
    }
    return null
  }

  const onPointerDown = (ev: PointerEvent): void => {
    downPt = { x: ev.clientX, y: ev.clientY }
  }

  const onPointerUp = (ev: PointerEvent): void => {
    if (!downPt) return
    const moved = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y)
    downPt = null
    if (moved > 6) return // 拖动旋转，不算点击
    const hit = pick(ev)
    if (!hit) {
      clearFocus()
      return
    }
    if (hit.kind === 'fact') {
      focusOn(hit.node)
    } else {
      if (focusNode) clearFocus()
      focusEntity = hit.entity
      showEntityCard(hit.entity)
    }
  }

  const onPointerMove = (ev: PointerEvent): void => {
    if (downPt || focusNode) return
    const hit = pick(ev)
    renderer.domElement.style.cursor = hit ? 'pointer' : 'grab'
    if (hit?.kind === 'entity') {
      if (hoveredNode) hoverNone()
      return
    }
    const n = hit?.kind === 'fact' ? hit.node : null
    if (n === hoveredNode) return
    if (n) hoverFact(n)
    else hoverNone()
  }

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') clearFocus()
  }

  const clearPointer = (): void => {
    downPt = null
    if (!focusNode && hoveredNode) hoverNone()
  }

  renderer.domElement.style.cursor = 'grab'
  renderer.domElement.addEventListener('pointerdown', onPointerDown)
  renderer.domElement.addEventListener('pointerup', onPointerUp)
  renderer.domElement.addEventListener('pointermove', onPointerMove)
  renderer.domElement.addEventListener('pointerleave', clearPointer)
  renderer.domElement.addEventListener('pointercancel', clearPointer)
  window.addEventListener('keydown', onKeyDown)

  /* ───── resize ───── */
  const resize = (): void => {
    const w = host.clientWidth || 800
    const h = host.clientHeight || 600
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    composer?.setSize(w, h)
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)

  /* ───── 渲染循环 ───── */
  const clock = new THREE.Clock()
  let raf = 0

  const animate = (): void => {
    if (!alive || document.hidden) return
    raf = requestAnimationFrame(animate)
    clock.getDelta()
    const elapsed = clock.elapsedTime

    // 中心那盏灯：固定亮度，12 秒一次极轻的呼吸
    const breath = 1 + 0.03 * Math.sin(elapsed * ((Math.PI * 2) / CORE_BREATH_SECONDS))
    coreMat.opacity = CORE_BRIGHTNESS * 1.1 * coreLevel * breath

    // 光点沿边缓慢漂移
    const arr = particleGeo.attributes.position.array as Float32Array
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i]
      const phase = (elapsed * 0.12 + i * 0.37) % 1
      const tt = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2) * 0.42
      arr[i * 3] = p.a.pos.x + (p.b.pos.x - p.a.pos.x) * tt
      arr[i * 3 + 1] = p.a.pos.y + (p.b.pos.y - p.a.pos.y) * tt
      arr[i * 3 + 2] = p.a.pos.z + (p.b.pos.z - p.a.pos.z) * tt
    }
    if (particles.length) particleGeo.attributes.position.needsUpdate = true

    if (tween) {
      const t = Math.min(1, (performance.now() - tween.t0) / tween.ms)
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      camera.position.lerpVectors(tween.from, tween.to, e)
      controls.target.lerpVectors(tween.tfrom, tween.tto, e)
      camera.lookAt(controls.target)
      if (t >= 1) tween = null
    } else {
      controls.update()
    }

    // 标签：屏幕像素定尺 + 双向避让（躲球、躲其他标签）。
    // 纯隐藏会在密集区域把名字全抹掉，所以先试着挪位置，挪不开才隐藏。
    if (orderedLabels.length) {
      const vw = host.clientWidth || 800
      const vh = host.clientHeight || 600
      const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      // 屏幕尺寸取决于「相机视线方向的深度」，不是欧氏距离。
      // 用欧氏距离会在画面边缘把尺寸估大，避让就算错了。
      camera.updateMatrixWorld()
      const invView = camera.matrixWorldInverse
      const viewTmp = new THREE.Vector3()
      const depthOf = (p: THREE.Vector3): number => {
        viewTmp.copy(p).applyMatrix4(invView)
        return -viewTmp.z
      }
      const worldPerPxAt = (depth: number): number => (2 * tanHalf * Math.max(1, depth)) / vh
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
      const tmp = new THREE.Vector3()

      // 球体的屏幕圆，用于判断「字被球挡」
      const balls: Array<{ x: number; y: number; r: number; depth: number }> = []
      for (const n of nodes) {
        if (!n.mesh) continue
        const depth = depthOf(n.pos)
        if (depth <= 1) continue
        const p = tmp.copy(n.pos).project(camera)
        if (p.z > 1) continue
        const r = (n.baseScale ?? 5) / worldPerPxAt(depth)
        if (r < 0.8) continue
        balls.push({
          x: (p.x * 0.5 + 0.5) * vw,
          y: (-p.y * 0.5 + 0.5) * vh,
          r,
          depth
        })
      }

      const placed: Array<{ x: number; y: number; w: number; h: number }> = []

      for (const it of orderedLabels) {
        if (labelsSuppressed) {
          it.sprite.visible = false
          continue
        }
        const anchor = it.anchor
        const depth = depthOf(anchor)
        if (depth <= 1) {
          it.sprite.visible = false
          continue
        }
        const wpp = worldPerPxAt(depth)
        const pxH = it.pxHeight
        const pxW = pxH * it.aspect
        it.sprite.scale.set(pxW * wpp, pxH * wpp, 1)

        const v = tmp.copy(anchor).project(camera)
        if (v.z > 1) {
          it.sprite.visible = false
          continue
        }
        const ax = (v.x * 0.5 + 0.5) * vw
        const ay = (-v.y * 0.5 + 0.5) * vh

        // 候选位置：上次的位置优先，其次原位 → 上 → 下 → 右 → 左 → 右上 → 左上
        const gap = 8
        const base: Array<[number, number]> = [
          [0, 0],
          [0, -(pxH + gap)],
          [0, pxH + gap],
          [pxW / 2 + gap, 0],
          [-(pxW / 2 + gap), 0],
          [pxW / 2 + gap, -(pxH + gap)],
          [-(pxW / 2 + gap), -(pxH + gap)]
        ]
        const candidates: Array<[number, number]> = it.lastOffset
          ? [it.lastOffset, ...base.filter(([x, y]) => x !== it.lastOffset![0] || y !== it.lastOffset![1])]
          : base

        // 预筛窗口按候选中心的极限偏移 + 标签半宽算：
        // 左右候选会伸出 pxW/2+gap，长名字用固定 48px 必然漏球
        const reachX = pxW + gap
        const reachY = pxH * 1.5 + gap
        const nearBalls = balls.filter(
          (b) =>
            b.depth < depth &&
            Math.abs(b.x - ax) < reachX + b.r &&
            Math.abs(b.y - ay) < reachY + b.r
        )

        let chosen: [number, number] | null = null
        for (const [dx, dy] of candidates) {
          const cx = ax + dx
          const cy = ay + dy
          if (cx < -pxW || cx > vw + pxW || cy < -pxH || cy > vh + pxH) continue
          // 圆 vs 矩形：取矩形上离球心最近的点，比较真实距离
          const hitBall = nearBalls.some((b) => {
            const nx = Math.max(cx - pxW / 2, Math.min(b.x, cx + pxW / 2))
            const ny = Math.max(cy - pxH / 2, Math.min(b.y, cy + pxH / 2))
            const ddx = b.x - nx
            const ddy = b.y - ny
            return ddx * ddx + ddy * ddy < b.r * b.r
          })
          if (hitBall) continue
          const hitLabel = placed.some(
            (r) => Math.abs(r.x - cx) < (r.w + pxW) / 2 && Math.abs(r.y - cy) < (r.h + pxH) / 2
          )
          if (hitLabel) continue
          chosen = [dx, dy]
          break
        }

        if (!chosen) {
          it.sprite.visible = false
          continue
        }
        const [dx, dy] = chosen
        it.lastOffset = chosen
        it.sprite.position
          .copy(anchor)
          .addScaledVector(right, dx * wpp)
          .addScaledVector(up, dy * wpp)
        it.sprite.visible = true
        placed.push({ x: ax + dx, y: ay + dy, w: pxW, h: pxH })
      }
    }

    if (focusNode) placeCard(focusNode)
    else if (focusEntity) placeEntityCard(focusEntity)

    if (composer) composer.render()
    else renderer.render(scene, camera)
  }

  const syncVisibility = (): void => {
    cancelAnimationFrame(raf)
    if (!document.hidden) animate()
  }
  document.addEventListener('visibilitychange', syncVisibility)
  resize()
  syncVisibility()

  // 切主题会重建场景：把原本打开的那条详情继续显示出来，
  // 相机沿用传入的 view，不重新飞过去。
  if (opts.selection) {
    if (opts.selection.kind === 'fact') {
      const restore = byId.get(opts.selection.id)
      if (restore) focusOn(restore, { snap: true })
    } else {
      const entity = entityIndex.get(opts.selection.name)
      if (entity) {
        focusEntity = entity
        showEntityCard(entity)
      }
    }
  }

  /* ───── 销毁 ───── */
  const dispose = (): void => {
    if (!alive) return
    alive = false
    cancelAnimationFrame(raf)
    document.removeEventListener('visibilitychange', syncVisibility)
    controls.dispose()
    ro.disconnect()
    renderer.domElement.removeEventListener('pointerdown', onPointerDown)
    renderer.domElement.removeEventListener('pointerup', onPointerUp)
    renderer.domElement.removeEventListener('pointermove', onPointerMove)
    renderer.domElement.removeEventListener('pointerleave', clearPointer)
    renderer.domElement.removeEventListener('pointercancel', clearPointer)
    window.removeEventListener('keydown', onKeyDown)
    clearFocusEdges()
    for (const d of disposables) {
      try {
        d.dispose()
      } catch {
        /* 某些贴图可能已被释放 */
      }
    }
    for (const n of nodes) {
      if (n.mesh) (n.mesh.material as THREE.Material).dispose()
    }
    sphereGeo.dispose()
    fogTex.dispose()
    composer?.passes.forEach((pass) => pass.dispose())
    composer?.dispose()
    renderer.forceContextLoss()
    renderer.dispose()
    renderer.domElement.remove()
    tip.remove()
    link.remove()
    card.remove()
    hint.remove()
    unlocked.remove()
    host.classList.remove('mv-host', 'mv-light')
  }

  return {
    readView: () => ({ position: camera.position.clone(), target: controls.target.clone() }),
    readSelection: () =>
      focusNode
        ? ({ kind: 'fact', id: focusNode.id } as SpatialSelection)
        : focusEntity
          ? ({ kind: 'entity', name: focusEntity.name } as SpatialSelection)
          : null,
    dispose
  }
}
