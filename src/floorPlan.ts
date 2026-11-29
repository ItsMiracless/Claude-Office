/**
 * floorPlan.ts - the main office as an isometric floor plan drawn in code.
 *
 * The office used to be one painted picture with its desks placed by hand.
 * It is now a grid of rooms and division pods described here as data
 * (FLOOR_PLAN) and turned into everything the rest of the office needs by
 * one pure function (buildOfficeLayout): the desk spots and who owns each,
 * the furniture sprites, the walking graph, the walkable floor, the door to
 * the corridor, and the shapes src/components/OfficeFloor.tsx draws.
 *
 * Adding a pod (for example the Website Properti Pontianak team) is one entry
 * in FLOOR_PLAN.pods: an id, its label, a floor colour from FLOOR_TONES and
 * the agentType of the subagent at each desk. The grid grows by itself: pods
 * fill rows of FLOOR_PLAN.columns, a new row is added when a row is full, and
 * every coordinate (desks, chairs, walking routes, labels) follows.
 *
 * Who sits where:
 *   BOSS   the owner's desk (spot-1; the boss is drawn by App.tsx)
 *   CLAUDE the session's Claude (spot-2)
 *   GUEST  a hot desk for any agent that is not resident staff (spot-3, ...)
 *   any other string: the agentType of the resident staff member whose desk it is
 *
 * Desk spots keep the old numbering for the boss, the Claude and the guest
 * desks so the reducer's "first free desk" (src/officeReducer.ts pickSpot)
 * lands a visitor on a hot desk; a staff member's desk is `desk-<agentType>`
 * and comes after them, so it is only lent out when every hot desk is taken.
 *
 * Geometry: the floor is a grid in (u, v) floor units seen in the 2:1 pixel
 * isometric of the sprites, projected onto the 1508 x 1126 stage (the same
 * box as the old picture), and every position handed out is a percentage of
 * that stage like the rest of src/rooms.ts.
 */

import type { AgentSpot, FurnitureItem, Waypoint, SpriteFacing } from './rooms'
import { ASSETS } from './assets'
import { deskChairs } from './deskChairs'

// ---------------------------------------------------------------------------
// The plan (data)
// ---------------------------------------------------------------------------

export const BOSS = '@boss'
export const CLAUDE = '@claude'
export const GUEST = '@guest'

/** The floor colours a zone can take; OfficeFloor.tsx turns each into a day, night and Dunder Mifflin tone */
export type FloorTone = 'sand' | 'teal' | 'walnut' | 'sage' | 'peach' | 'sky' | 'butter' | 'stone' | 'rose' | 'mint'

/** What stands in a room besides its desks */
export type ZoneProp = 'sofa' | 'coffee' | 'water' | 'board' | 'filing' | 'printer' | 'shelf' | 'rug' | 'tv' | 'plant' | 'stairs'

export interface FloorZone {
  /** Unique id; also the key the zone is drawn and tested by */
  id: string
  /** The name on its chip, set in capitals */
  label: string
  tone: FloorTone
  /** One entry per desk: BOSS, CLAUDE, GUEST or a staff agentType. At most 8 */
  desks: string[]
  props?: ZoneProp[]
  /** A pod with low glass walls and a doorway in front, like the rooms along the back */
  walled?: boolean
  /** Where its name chip hangs: 'front' (default) on its front edge, 'side' on its left-hand edge when a pod's desks stand behind the front one */
  chip?: 'front' | 'side'
}

export interface FloorPlanConfig {
  /** The header line over the plan */
  title: string
  subtitle: string
  /** Pods per row */
  columns: number
  /** The row along the back wall, left to right on screen: walled rooms */
  rooms: FloorZone[]
  /** Open pods, filled left to right, row by row */
  pods: FloorZone[]
}

export const FLOOR_PLAN: FloorPlanConfig = {
  title: 'KANTOR AI',
  subtitle: 'Irvin & tim',
  columns: 3,
  rooms: [
    // Its chip on the side: on the front edge it lay over the Pajak pod's first desk
    { id: 'lounge', label: 'Lounge', tone: 'sand', desks: [], props: ['sofa', 'rug', 'coffee', 'water', 'plant'], chip: 'side' },
    { id: 'manager', label: 'Manager · Elaine', tone: 'teal', desks: [CLAUDE, 'elaine'], props: ['board', 'filing', 'printer'] },
    { id: 'owner', label: 'Ruang Irvin', tone: 'walnut', desks: [BOSS], props: ['rug', 'shelf', 'tv', 'plant'] },
  ],
  pods: [
    { id: 'pajak', label: 'Pajak', tone: 'sage', desks: ['pajak-analis-data', 'pajak-riset-regulasi', 'pajak-sp2dk-pemeriksaan', 'penerjemah-pajak'] },
    { id: 'airbnb', label: 'AirBNB', tone: 'peach', desks: ['airbnb-analis', 'penerjemah-airbnb'], props: ['plant'] },
    { id: 'website', label: 'Website', tone: 'sky', desks: ['website-maintainer', 'ui-ux-designer', 'backend-senior-engineer', 'qa-security-reviewer'] },
    { id: 'tools', label: 'Tools & Riset', tone: 'butter', desks: ['researcher', 'tools-officer', 'properti-riset-pasar'], props: ['shelf'] },
    { id: 'tamu', label: 'Tamu · Hot desk', tone: 'stone', desks: [GUEST, GUEST, GUEST, GUEST] },
    // The dedicated TM Property team (Nadia, Kevin, Mira): a glass-walled room of its own
    { id: 'tm-property', label: 'TM Property', tone: 'mint', desks: ['properti-designer', 'properti-engineer', 'properti-konten'], walled: true, props: ['plant'] },
  ],
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** The stage the plan is drawn on (the old picture's pixels) */
export const STAGE_W = 1508
export const STAGE_H = 1126

/** How big the pixel sprites (characters, desks, chairs) are drawn on the plan, 1 = their size in the painted office */
export const SPRITE_SCALE = 0.6

// Floor units. Why these: a pod of four desks needs about nine units each way
// at SPRITE_SCALE, so 11.5 leaves air round the island; an aisle near four
// lets two people pass with room to spare (Irvin: lega, tidak sesak)
const MARGIN = 2.2
const AISLE = 3.8
const POD = 11.5
const ROOM_DEPTH = 11.5
/**
 * How far forward (floor units, towards its front edge) a row of desks sits in a
 * glass-walled pod. Why 1.64: the first desk needs about 1.6 to stand 5 units clear of
 * the back glass, and past 1.66 the last desk reaches within 1 unit of the front glass
 */
const WALLED_FORWARD = 1.64
/** Room the slab leaves at the bottom of the stage, and how wide the plan may be (stage units) */
const BOTTOM = 30
const PLAN_WIDTH = 1488
/** How high the back walls stand (stage units) */
export const WALL_H = 128
/** The corridor door's leaf: half its width in floor units, and its height (stage units) */
export const DOOR_HALF = 1.9
export const DOOR_HEIGHT = 100
/** The door's click target is at least this wide (% of the stage): 46 px of the 754 px stage */
export const DOOR_MIN_W = 6.2
/** How far along the wall the bell and the extinguisher hang from the door (floor units), clear of its click target */
export const DOOR_SIDE = 7.2

export interface Cell {
  zone: FloorZone
  kind: 'room' | 'pod' | 'spare'
  row: number
  col: number
  /** Its floor rectangle in floor units */
  u0: number; u1: number; v0: number; v1: number
}

export interface Projection {
  a: number
  x0: number
  y0: number
  U: number
  V: number
}

/** Stage units of a floor point */
export function toStage(p: Projection, u: number, v: number): { x: number; y: number } {
  return { x: p.x0 + 2 * p.a * (u - v), y: p.y0 + p.a * (u + v) }
}

/** Stage percentages of a floor point, rounded to a tenth like the hand-placed rooms */
function pct(p: Projection, u: number, v: number): { x: number; y: number } {
  const s = toStage(p, u, v)
  return { x: round1((s.x / STAGE_W) * 100), y: round1((s.y / STAGE_H) * 100) }
}

const round1 = (n: number) => Math.round(n * 10) / 10

// One desk island, measured on the painted office's four-desk island (its
// desks, and the spot beside each), as offsets in stage percent from the
// island's centre at sprite size 1. A desk "slot" is one desk and its sitter.
interface Slot {
  sprite: string
  desk: [number, number]
  seat: [number, number]
  facing: SpriteFacing
  /** In front of its desk (back to us) or behind it (facing us) */
  front: boolean
}
const SLOTS: Record<'a' | 'b' | 'c' | 'd', Slot> = {
  a: { sprite: 'desk-standing-left-rear', desk: [-1.9, -1.2], seat: [-5.7, -8.1], facing: 'front-left', front: false },
  b: { sprite: 'desk-standing-left-front', desk: [1.7, 1.1], seat: [5.0, 0.9], facing: 'rear-right', front: true },
  c: { sprite: 'desk-standing-right-front', desk: [-5.5, 3.8], seat: [-8.2, 3.9], facing: 'rear-left', front: true },
  d: { sprite: 'desk-standing-right-rear', desk: [5.7, -3.8], seat: [7.8, -8.7], facing: 'front-right', front: false },
}
/** Which slots a zone with n desks uses: the two facing us first in a walled room, the two showing their monitors first in a pod */
function slotOrder(kind: Cell['kind'], n: number): (keyof typeof SLOTS)[] {
  if (kind === 'room') return n === 1 ? ['d'] : ['a', 'd', 'c', 'b']
  return n <= 2 ? ['c', 'b'] : ['c', 'b', 'a', 'd']
}

// ---------------------------------------------------------------------------
// The layout
// ---------------------------------------------------------------------------

export interface DeskPlace {
  spotId: string
  /** BOSS, CLAUDE, GUEST or a staff agentType */
  owner: string
  zoneId: string
  deskId: string
}

export interface OfficeLayout {
  projection: Projection
  cells: Cell[]
  agentSpots: AgentSpot[]
  furniture: FurnitureItem[]
  waypoints: Waypoint[]
  walkableArea: { x: number; y: number }[]
  entryPoint: { x: number; y: number }
  /** The door to the corridor: where it is walked through, and its leaf on the stage (%) */
  door: { position: { x: number; y: number }; rect: { x: number; y: number; w: number; h: number }; u: number }
  desks: DeskPlace[]
  /** Which desk (furniture id) each desk spot works at (src/screens.ts) */
  spotDesk: Record<string, string>
  /** Where the task board hangs (src/taskBoard.ts BOARD_RECT's shape) */
  board: { left: number; top: number; width: number; height: number; skewDeg: number }
  /** How big the pixel sprites are drawn on this plan (SPRITE_SCALE, smaller on a bigger plan) */
  spriteScale: number
  /** Where the boss stands for each clickable thing, by furniture id */
  errands: Record<string, { x: number; y: number }>
  /** Where Prod Is Down's fixtures go (src/components/IncidentLayer.tsx) */
  incident: { daysSign: { x: number; y: number }; beacon: { x: number; y: number }; tv: { x: number; y: number }; counter: { x: number; y: number } }
  /** Where the advent calendar hangs: on the lounge's back wall, skewed about its top-left corner */
  advent: { left: number; top: number; width: number; height: number; skewDeg: number }
  /** Each named zone's chip: its box in stage units, placed clear of every sprite (placeChips) */
  chips: ChipPlace[]
}

/** A zone's name chip as drawn (stage units): its box and the floor point it hangs from */
export interface ChipPlace {
  zoneId: string
  x: number; y: number; w: number; h: number
  anchor: { u: number; v: number }
  /** False when no point was found clear of every sprite: the one covering least is used */
  clear: boolean
}

function rowDepths(plan: FloorPlanConfig): number[] {
  const podRows = Math.max(1, Math.ceil(plan.pods.length / plan.columns))
  return [ROOM_DEPTH, ...Array(podRows).fill(POD)]
}

/** The u coordinate where row r starts */
function rowStart(depths: number[], r: number): number {
  return MARGIN + depths.slice(0, r).reduce((n, d) => n + d + AISLE, 0)
}

/**
 * Lay a floor plan out.
 * @param plan the rooms and pods (FLOOR_PLAN by default)
 * @returns every position the office needs, in stage percent
 */
export function buildOfficeLayout(plan: FloorPlanConfig = FLOOR_PLAN): OfficeLayout {
  const cols = Math.max(plan.columns, plan.rooms.length)
  const depths = rowDepths(plan)
  const U = rowStart(depths, depths.length) - AISLE + MARGIN
  const V = 2 * MARGIN + cols * POD + (cols - 1) * AISLE
  const a = PLAN_WIDTH / (2 * (U + V))
  const projection: Projection = { a, U, V, x0: STAGE_W / 2 - a * (U - V), y0: STAGE_H - BOTTOM - a * (U + V) }
  const P = projection
  // Why scaled with the plan: a plan with more rows or columns draws every floor
  // unit smaller, so the sprites shrink with it to keep an island inside its pod
  const refU = 2 * MARGIN + ROOM_DEPTH + 2 * POD + 2 * AISLE
  const refV = 2 * MARGIN + 3 * POD + 2 * AISLE
  const spriteScale = Math.min(SPRITE_SCALE, SPRITE_SCALE * (a / (PLAN_WIDTH / (2 * (refU + refV)))))

  // Column c (0 = leftmost on screen) spans v from colV0(c) to colV0(c) + POD;
  // v grows towards the left corner, so the leftmost column has the largest v
  const colV0 = (c: number) => V - MARGIN - (c + 1) * POD - c * AISLE

  const cells: Cell[] = []
  plan.rooms.forEach((zone, c) => {
    const u0 = rowStart(depths, 0)
    cells.push({ zone, kind: 'room', row: 0, col: c, u0, u1: u0 + depths[0], v0: colV0(c), v1: colV0(c) + POD })
  })
  plan.pods.forEach((zone, i) => {
    const row = 1 + Math.floor(i / plan.columns)
    const col = i % plan.columns
    const u0 = rowStart(depths, row)
    cells.push({ zone, kind: 'pod', row, col, u0, u1: u0 + depths[row], v0: colV0(col), v1: colV0(col) + POD })
  })
  // The rest of the last row: a free slot kept for the next team (a dashed outline, a plant)
  for (let i = plan.pods.length; i % plan.columns !== 0; i++) {
    const row = 1 + Math.floor(i / plan.columns)
    const col = i % plan.columns
    const u0 = rowStart(depths, row)
    cells.push({ zone: { id: `spare-${col}`, label: '', tone: 'stone', desks: [], props: ['plant'] }, kind: 'spare', row, col, u0, u1: u0 + depths[row], v0: colV0(col), v1: colV0(col) + POD })
  }

  // ----- desks -----
  const desks: DeskPlace[] = []
  const agentSpots: AgentSpot[] = []
  const furniture: FurnitureItem[] = []
  const spotDesk: Record<string, string> = {}
  const deskSpots: { spot: AgentSpot; cell: Cell; owner: string }[] = []
  let guestNo = 3
  for (const cell of cells) {
    const n = cell.zone.desks.length
    if (n === 0) continue
    // Each desk: a slot of the measured island, shifted. A pod of up to four
    // seats everyone in front of a desk, back to us (Sasha: the two behind an
    // island's monitors could not be seen): pairs of front desks set side by
    // side, each pair one island-pair further along. A walled room and a pod
    // of more than four keep the island: two facing us, two with their backs.
    // Why 19.2 across: the next pair's first sitter lands a full seat clear of
    // this pair's second (5 % to 11 %), so neither sitters nor name tags overlap
    // and level (0 down): a row across the screen fits the diamond of a pod
    const PAIR_STEP: [number, number] = [19.2, 0]
    const rowed = cell.kind !== 'room' && n <= 4
    const order = slotOrder(cell.kind, n)
    const placed = cell.zone.desks.map((_, i) => rowed
      ? { slot: SLOTS[i % 2 === 0 ? 'c' : 'b'], shift: [Math.floor(i / 2) * PAIR_STEP[0], Math.floor(i / 2) * PAIR_STEP[1]] as [number, number] }
      : { slot: SLOTS[order[i % 4] ?? 'a'], shift: [Math.floor(i / 4) * 9 / spriteScale, Math.floor(i / 4) * -6 / spriteScale] as [number, number] })
    // Centre what is used (the seats and desk feet) on the cell's floor: the
    // measured island is not symmetric, and a pair or a row uses it differently
    const add2 = (a: [number, number], b: [number, number]): [number, number] => [a[0] + b[0], a[1] + b[1]]
    const used = placed.flatMap(p => [add2(p.slot.seat, p.shift), add2(p.slot.desk, p.shift)])
    const uvOf = ([dx, dy]: [number, number]) => {
      const X = (dx * spriteScale * STAGE_W) / 100, Y = (dy * spriteScale * STAGE_H) / 100
      return { u: (Y / P.a + X / (2 * P.a)) / 2, v: (Y / P.a - X / (2 * P.a)) / 2 }
    }
    const uvs = used.map(uvOf)
    const span = (k: 'u' | 'v') => (Math.min(...uvs.map(o => o[k])) + Math.max(...uvs.map(o => o[k]))) / 2
    // Why 0.6 forward: the desks rise from their feet towards the back, so the
    // drawn island sits a little behind its feet. A row in a glass-walled pod
    // goes further forward (WALLED_FORWARD): its outer desk stood through the
    // pod's back glass (Irvin: Nadia's desk in TM Property)
    const forward = rowed && cell.zone.walled ? WALLED_FORWARD : 0.6
    const centreUV = { u: (cell.u0 + cell.u1) / 2 - span('u') + forward, v: (cell.v0 + cell.v1) / 2 - span('v') }
    const centreStage = toStage(P, centreUV.u, centreUV.v)
    const centre = { x: (centreStage.x / STAGE_W) * 100, y: (centreStage.y / STAGE_H) * 100 }
    cell.zone.desks.forEach((owner, i) => {
      const { slot, shift } = placed[i]
      const ox = centre.x + shift[0] * spriteScale
      const oy = centre.y + shift[1] * spriteScale
      const spotId = owner === BOSS ? 'spot-1' : owner === CLAUDE ? 'spot-2' : owner === GUEST ? `spot-${guestNo++}` : `desk-${owner}`
      const deskId = `desk-${spotId.replace(/^spot-/, 'n')}`
      const z = Math.round(oy)
      furniture.push({ id: deskId, type: 'desk-standing', sprite: slot.sprite, x: round1(ox + slot.desk[0] * spriteScale), y: round1(oy + slot.desk[1] * spriteScale), zIndex: z })
      const spot: AgentSpot = {
        id: spotId, type: 'desk',
        x: round1(ox + slot.seat[0] * spriteScale), y: round1(oy + slot.seat[1] * spriteScale),
        facing: 'down', spriteFacing: slot.facing, zIndex: slot.front ? z + 12 : z - 12,
      }
      deskSpots.push({ spot, cell, owner })
      spotDesk[spotId] = deskId
      desks.push({ spotId, owner, zoneId: cell.zone.id, deskId })
    })
  }
  // The boss, the Claude and the hot desks first, so "the first free desk" is a hot desk
  const rank = (owner: string) => owner === BOSS ? 0 : owner === CLAUDE ? 1 : owner === GUEST ? 2 : 3
  deskSpots.sort((x, y) => rank(x.owner) - rank(y.owner) || (rank(x.owner) === 2 ? Number(x.spot.id.slice(5)) - Number(y.spot.id.slice(5)) : 0))
  agentSpots.push(...deskSpots.map(d => d.spot))

  // ----- the door to the corridor: in the right-hand back wall, at the aisle behind the rooms -----
  const doorU = rowStart(depths, 1) - AISLE / 2
  // The leaf as drawn (OfficeFloor.tsx DOOR_HALF either side of doorU, DOOR_HEIGHT
  // tall) and the click target round it, never narrower than a 44 px tap at
  // the 754 px stage (DOOR_MIN_W %) so the door is easy to hit
  const leafTop = toStage(P, doorU - DOOR_HALF, 0)
  const leafBottom = toStage(P, doorU + DOOR_HALF, 0)
  const leftPct = (leafTop.x / STAGE_W) * 100
  const widthPct = ((leafBottom.x - leafTop.x) / STAGE_W) * 100
  const w = Math.max(widthPct, DOOR_MIN_W)
  const doorRect = {
    x: round1(leftPct - (w - widthPct) / 2),
    y: round1(((leafTop.y - DOOR_HEIGHT - 6) / STAGE_H) * 100),
    w: round1(w),
    h: round1(((leafBottom.y - leafTop.y + DOOR_HEIGHT + 6) / STAGE_H) * 100),
  }

  // ----- walking graph -----
  // Lines along the aisles: across (constant u) behind each row of pods and
  // along the front edge, and lengthwise (constant v) at each column gap
  const acrossU = depths.map((_, r) => r < depths.length - 1 ? rowStart(depths, r + 1) - AISLE / 2 : U - MARGIN / 2)
  const alongV = [MARGIN / 2, ...Array.from({ length: cols - 1 }, (_, c) => colV0(c) - AISLE / 2), V - MARGIN / 2].sort((x, y) => x - y)
  const waypoints: Waypoint[] = []
  const byId = new Map<string, Waypoint>()
  const add = (id: string, u: number, v: number): Waypoint => {
    const at = pct(P, u, v)
    const w: Waypoint = { id, x: at.x, y: at.y, connections: [] }
    waypoints.push(w); byId.set(id, w)
    return w
  }
  const link = (x: Waypoint, y: Waypoint) => {
    if (!x.connections.includes(y.id)) x.connections.push(y.id)
    if (!y.connections.includes(x.id)) y.connections.push(x.id)
  }
  // Each across line: its junctions plus a stop in the middle of every cell edge on it
  const lineStops: { v: number; w: Waypoint }[][] = acrossU.map((u, k) => alongV.map((v, j) => ({ v, w: add(`W-a${k}-${j}`, u, v) })))
  const edgeStop = new Map<string, Waypoint>()
  for (const cell of cells) {
    const mid = (cell.v0 + cell.v1) / 2
    const front = acrossU[cell.row]
    lineStops[cell.row].push({ v: mid, w: add(`W-${cell.zone.id}-front`, front, mid) })
    edgeStop.set(`${cell.zone.id}-front`, byId.get(`W-${cell.zone.id}-front`)!)
    if (cell.kind !== 'room') {
      lineStops[cell.row - 1].push({ v: mid, w: add(`W-${cell.zone.id}-back`, acrossU[cell.row - 1], mid) })
      edgeStop.set(`${cell.zone.id}-back`, byId.get(`W-${cell.zone.id}-back`)!)
    }
  }
  for (const stops of lineStops) {
    stops.sort((x, y) => x.v - y.v)
    for (let i = 1; i < stops.length; i++) link(stops[i - 1].w, stops[i].w)
  }
  // Lengthwise between consecutive across lines (not through the rooms' row: walled)
  for (let k = 1; k < acrossU.length; k++) {
    alongV.forEach((_, j) => link(byId.get(`W-a${k - 1}-${j}`)!, byId.get(`W-a${k}-${j}`)!))
  }

  // The door and its two waiting places
  const doorWp = add('W-door', doorU, 0.35)
  link(doorWp, byId.get('W-a0-0')!)
  const doorSpots: AgentSpot[] = [
    { id: 'spot-door-2', type: 'door', ...pct(P, doorU - 1.4, 1.2), facing: 'down', spriteFacing: 'rear-right' },
    { id: 'spot-door-3', type: 'door', ...pct(P, doorU + 1.4, 1.2), facing: 'down', spriteFacing: 'front-right' },
  ]

  // Each desk spot is a stop of its own, reached from the nearer edge of its cell
  const connectSpot = (spot: AgentSpot, cell: Cell) => {
    const w = add(`W-${spot.id}`, 0, 0)
    w.x = spot.x; w.y = spot.y
    const front = edgeStop.get(`${cell.zone.id}-front`)!
    // A walled room is entered only by its doorway in front
    const back = cell.kind === 'room' || cell.zone.walled ? undefined : edgeStop.get(`${cell.zone.id}-back`)
    const d = (o: Waypoint) => Math.hypot(o.x - spot.x, o.y - spot.y)
    link(w, back && d(back) < d(front) ? back : front)
  }
  for (const d of deskSpots) connectSpot(d.spot, d.cell)
  for (const s of doorSpots) { const w = add(`W-${s.id}`, 0, 0); w.x = s.x; w.y = s.y; link(w, doorWp) }

  // ----- the rooms' things -----
  const cellOf = (zoneId: string) => cells.find(c => c.zone.id === zoneId)
  const has = (cell: Cell | undefined, p: ZoneProp) => !!cell?.zone.props?.includes(p)
  const activitySpots: AgentSpot[] = []
  const stand = (id: string, type: AgentSpot['type'], cell: Cell, u: number, v: number, facing: SpriteFacing) => {
    const s: AgentSpot = { id, type, ...pct(P, u, v), facing: 'down', spriteFacing: facing }
    activitySpots.push(s)
    connectSpot(s, cell)
    return s
  }
  // The lounge (or failing that the first room): the coffee machine and the water cooler on its back counter
  const lounge = cells.find(c => has(c, 'coffee')) ?? cells[0]
  const mgr = cells.find(c => has(c, 'board')) ?? cells[Math.min(1, cells.length - 1)]
  {
    const c = lounge
    const coffee = pct(P, c.u0 + 1.4, c.v0 + 2.2)
    furniture.push({ id: 'coffee', type: 'coffee-machine', sprite: 'coffee-off', ...coffee, interactive: true, state: 'off', label: 'Coffee Machine' })
    stand('spot-coffee-1', 'coffee', c, c.u0 + 3.6, c.v0 + 2.0, 'front-right')
    stand('spot-coffee-2', 'coffee', c, c.u0 + 3.6, c.v0 + 4.0, 'front-left')
    const cooler = pct(P, c.u0 + 1.3, c.v0 + 6.2)
    furniture.push({ id: 'water-cooler', type: 'water-cooler', sprite: 'water-cooler', ...cooler, interactive: true, label: 'Water Cooler' })
    stand('spot-water-1', 'water', c, c.u0 + 3.4, c.v0 + 6.2, 'front-right')
    stand('spot-water-2', 'water', c, c.u0 + 3.6, c.v0 + 8.0, 'front-left')
  }
  {
    const c = mgr
    const filing = pct(P, c.u0 + 1.2, c.v1 - 1.4)
    furniture.push({ id: 'filing-1', type: 'filing-cabinet', sprite: 'filing-closed', ...filing, state: 'closed', label: 'Filing Cabinet' })
    stand('spot-filing', 'filing', c, c.u0 + 3.2, c.v1 - 1.6, 'front-left')
    const printer = pct(P, c.u1 - 1.4, c.v1 - 1.0)
    furniture.push({ id: 'printer-1', type: 'printer', sprite: 'printer-working', ...printer, state: 'working', label: 'Printer' })
    stand('spot-printer', 'printer', c, c.u1 - 1.6, c.v1 - 3.2, 'front-left')
  }

  // Plants: interactive ones keep the ids the boss can water (src/interactions.ts plant-1..5).
  // A zone's plant stands in its front-left corner unless it is in the way of the
  // zone's name chip: then it tries the back-left, front-right and back-right corners
  const PLANT_CORNERS = [
    (c: Cell) => ({ u: c.u1 - 0.8, v: c.v1 - 0.6 }),
    (c: Cell) => ({ u: c.u0 + 0.8, v: c.v1 - 0.6 }),
    (c: Cell) => ({ u: c.u1 - 0.8, v: c.v0 + 0.6 }),
    (c: Cell) => ({ u: c.u0 + 0.8, v: c.v0 + 0.6 }),
  ]
  const plantCorner = new Map<string, number>()
  const plantSpotsFor = () => {
    const spots: { u: number; v: number; sprite: string }[] = []
    for (const c of cells) {
      if (!has(c, 'plant')) continue
      spots.push({ ...PLANT_CORNERS[plantCorner.get(c.zone.id) ?? 0](c), sprite: spots.length % 2 ? 'plant-snake' : 'plant-monstera' })
      if (c.kind === 'spare') spots.push({ u: c.u1 - 0.8, v: c.v0 + 0.8, sprite: 'plant-money' })
    }
    // Corners of the floor get the rest, so there are always five
    const corners = [{ u: U - 0.9, v: V - 0.9 }, { u: U - 0.9, v: 0.9 }, { u: rowStart(depths, 1) + 0.6, v: V - 0.7 }, { u: U - 0.9, v: V / 2 }]
    for (const k of corners) if (spots.length < 5) spots.push({ ...k, sprite: spots.length % 2 ? 'plant-money' : 'plant-monstera' })
    return spots.slice(0, 5).map((p, i) => ({ p, item: { id: `plant-${i + 1}`, type: p.sprite, sprite: p.sprite, ...pct(P, p.u, p.v) } as FurnitureItem }))
  }
  let plants = plantSpotsFor()
  let chips = placeChips(P, cells, [...furniture, ...plants.map(x => x.item)], agentSpots, spriteScale)
  for (let round = 0; round < PLANT_CORNERS.length - 1 && chips.some(c => !c.clear); round++) {
    let moved = false
    for (const c of chips) {
      const cell = cells.find(x => x.zone.id === c.zoneId)!
      const k = plantCorner.get(c.zoneId) ?? 0
      if (!c.clear && has(cell, 'plant') && k < PLANT_CORNERS.length - 1) { plantCorner.set(c.zoneId, k + 1); moved = true }
    }
    if (!moved) break
    plants = plantSpotsFor()
    chips = placeChips(P, cells, [...furniture, ...plants.map(x => x.item)], agentSpots, spriteScale)
  }
  // Where the boss stands to see to each thing he can click (src/interactions.ts)
  const errands: Record<string, { x: number; y: number }> = {}
  plants.forEach(({ p, item }, i) => {
    furniture.push(item)
    errands[`plant-${i + 1}`] = pct(P, p.u - 1.3, p.v - 1.3)
  })

  // The bell by the door
  furniture.push({ id: 'bell', type: 'hotspot', sprite: 'hotspot', ...offsetPct(pct(P, doorU + DOOR_SIDE, 0), 0, -8), interactive: true, label: 'Bell' })

  // The task board on the manager's back wall: along the left-hand back wall (u = 0)
  const boardV1 = mgr.v0 + 1.6
  const boardV0 = mgr.v1 - 1.6
  const bTop = toStage(P, 0, boardV0)
  const bEnd = toStage(P, 0, boardV1)
  const boardH = 86
  // Why the middle of the wall: the board is skewed about its centre (TaskBoard's skewY)
  const midY = (bTop.y + bEnd.y) / 2
  const board = {
    left: round1((bTop.x / STAGE_W) * 100),
    top: round1(((midY - WALL_H + 24) / STAGE_H) * 100),
    width: round1(((bEnd.x - bTop.x) / STAGE_W) * 100),
    height: round1((boardH / STAGE_H) * 100),
    skewDeg: round1((Math.atan2(bEnd.y - bTop.y, bEnd.x - bTop.x) * 180) / Math.PI),
  }
  furniture.push({ id: 'kanban-board', type: 'hotspot', sprite: 'hotspot', x: round1(board.left + board.width / 2), y: round1(board.top + board.height / 2), interactive: true, label: 'Kanban Board' })

  // The wall things drawn by OfficeFloor.tsx, clickable over the drawing
  const owner = cells.find(c => has(c, 'tv')) ?? cells[cells.length - 1]
  const tvAt = wallPoint(P, owner, 'tv')
  furniture.push({ id: 'tv-monitor', type: 'hotspot', sprite: 'hotspot', ...tvAt, interactive: true, label: 'Dashboard' })
  furniture.push({ id: 'ship-it-poster', type: 'hotspot', sprite: 'hotspot', ...wallPoint(P, lounge, 'poster'), interactive: true, label: 'Ship It Poster' })
  furniture.push({ id: 'fire-extinguisher', type: 'hotspot', sprite: 'hotspot', ...offsetPct(pct(P, doorU - DOOR_SIDE, 0), 0, -4), interactive: true, label: 'Fire Extinguisher' })

  agentSpots.push(...activitySpots, ...doorSpots)

  const spotAt = (id: string) => { const sp = activitySpots.find(x => x.id === id)!; return { x: sp.x, y: sp.y } }
  errands['coffee'] = spotAt('spot-coffee-1')
  errands['water-cooler'] = spotAt('spot-water-1')
  errands['filing-1'] = spotAt('spot-filing')
  errands['printer-1'] = spotAt('spot-printer')
  errands['kanban-board'] = pct(P, mgr.u0 + 2.4, (mgr.v0 + mgr.v1) / 2)
  errands['tv-monitor'] = pct(P, owner.u0 + 2.6, owner.v0 + 3.2)
  errands['ship-it-poster'] = pct(P, lounge.u0 + 2.8, lounge.v1 - 2.6)
  errands['bell'] = pct(P, doorU + DOOR_SIDE, 1.6)
  errands['fire-extinguisher'] = pct(P, doorU - DOOR_SIDE, 1.6)

  // The advent calendar: beside the poster on the lounge's back wall
  const aL = toStage(P, 0, lounge.v1 - 5.0)
  const aR = toStage(P, 0, lounge.v1 - 6.6)
  const advent = {
    left: round1((aL.x / STAGE_W) * 100),
    top: round1(((aL.y - WALL_H + 30) / STAGE_H) * 100),
    width: round1(((aR.x - aL.x) / STAGE_W) * 100),
    height: round1((74 / STAGE_H) * 100),
    skewDeg: round1((Math.atan2(aR.y - aL.y, aR.x - aL.x) * 180) / Math.PI),
  }

  const corner = (u: number, v: number) => pct(P, u, v)
  const walkableArea = [corner(0.3, 0.3), corner(U - 0.3, 0.3), corner(U - 0.3, V - 0.3), corner(0.3, V - 0.3)]

  return {
    projection: P,
    cells,
    agentSpots,
    chips,
    furniture,
    waypoints,
    walkableArea,
    entryPoint: { x: doorWp.x, y: doorWp.y },
    door: { position: { x: doorWp.x, y: doorWp.y }, rect: doorRect, u: doorU },
    desks,
    spotDesk,
    board,
    advent,
    errands,
    spriteScale,
    incident: {
      daysSign: offsetPct(pct(P, doorU + DOOR_SIDE + 5, 0), 0, -10),
      beacon: offsetPct(pct(P, doorU, 0), 0, -11),
      tv: tvAt,
      counter: { x: furniture.find(f => f.id === 'coffee')!.x, y: furniture.find(f => f.id === 'coffee')!.y },
    },
  }
}

function offsetPct(p: { x: number; y: number }, dx: number, dy: number) {
  return { x: round1(p.x + dx), y: round1(p.y + dy) }
}

// ---------------------------------------------------------------------------
// Name chips
// ---------------------------------------------------------------------------

/** The stage is drawn 754 px wide in the desktop window: stage units per CSS px there */
export const STAGE_PX = STAGE_W / 754
/** A chip's height, and its width for a label (stage units). Why measured by hand: an SVG cannot size a box to its text before layout; 13.2 units a capital at this size and spacing */
export const CHIP_H = 34
export const chipWidth = (label: string) => label.toUpperCase().length * 13.2 + 46
/** How far a chip keeps from any sprite, and from the next chip (stage units, about 3 px) */
export const CHIP_CLEAR = 6

export interface Box { x0: number; y0: number; x1: number; y1: number }
const overlapArea = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
const grow = (b: Box, d: number): Box => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d })

/**
 * What a chip must not cover, in stage units: every furniture sprite (desks, chairs,
 * plants, the printer...) as FurnitureRenderer stands it (feet on its point, scaled
 * by the sprite scale), and the name tag under each desk's sitter.
 */
export function spriteBoxes(furniture: FurnitureItem[], spots: AgentSpot[], spriteScale: number): Box[] {
  const boxes: Box[] = []
  const stand = (sprite: string, xPct: number, yPct: number) => {
    const a = ASSETS[sprite]
    if (!a) return
    const x = (xPct / 100) * STAGE_W, y = (yPct / 100) * STAGE_H
    const w = a.width * spriteScale * STAGE_PX, h = a.height * spriteScale * STAGE_PX
    boxes.push({ x0: x - w / 2, x1: x + w / 2, y0: y - h, y1: y })
  }
  for (const f of furniture) if (f.type !== 'hotspot') stand(f.sprite, f.x, f.y)
  for (const c of deskChairs(spots)) stand(c.sprite, c.x, c.y)
  // The sitter (about 24 x 47 px) and the name tag under their feet at its own size
  // (office-floor.css; the longest, Researcher, is 55 x 11 px from 2 px above the feet)
  for (const s of spots) if (s.type === 'desk') {
    const x = (s.x / 100) * STAGE_W, y = (s.y / 100) * STAGE_H
    boxes.push({ x0: x - 12 * STAGE_PX, x1: x + 12 * STAGE_PX, y0: y - 47 * STAGE_PX, y1: y })
    boxes.push({ x0: x - 28 * STAGE_PX, x1: x + 28 * STAGE_PX, y0: y - 2 * STAGE_PX, y1: y + 10 * STAGE_PX })
  }
  return boxes
}

/** A chip's box (stage units) hung from a floor point: its top edge centred 6 units under it */
export function chipBox(P: Projection, label: string, anchor: { u: number; v: number }): Box {
  const c = toStage(P, anchor.u, anchor.v)
  const w = chipWidth(label)
  return { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y + 6, y1: c.y + 6 + CHIP_H }
}

/**
 * Hang every named zone's chip where it covers nothing. Each chip tries its
 * preferred point first (chipAnchor) and then points over the zone and the aisles
 * round it, nearest first, and takes the first whose box keeps CHIP_CLEAR (or, in a tight spot, a little less)
 * from every sprite and every chip already hung. Why searched and not set by hand:
 * the desks of the row in front rise over a pod's front edge, and which edge is
 * free changes with every pod added (QA: four chips lay over desks).
 */
export function placeChips(P: Projection, cells: Cell[], furniture: FurnitureItem[], spots: AgentSpot[], spriteScale: number): ChipPlace[] {
  const boxes = spriteBoxes(furniture, spots, spriteScale)
  const placed: ChipPlace[] = []
  const slab: Box = { x0: 8, x1: STAGE_W - 8, y0: 0, y1: STAGE_H - 4 }
  for (const cell of cells) {
    const label = cell.zone.label
    if (!label) continue
    const pref = chipAnchor(cell)
    // Candidates: a grid over the zone and the aisle in front of it and beside it,
    // costed by how far they stray from the preferred point
    const cands: { u: number; v: number; cost: number }[] = []
    for (let u = cell.u0 + 0.5; u <= cell.u1 + 3.6; u += 0.25) for (let v = Math.max(1.5, cell.v0 - 1.2); v <= cell.v1 + 1.2; v += 0.25) {
      cands.push({ u, v, cost: Math.hypot(u - pref.u, (v - pref.v) * 0.8) })
    }
    cands.sort((a, b) => a.cost - b.cost)
    const fits = (b: Box, clr: number) => b.x0 >= slab.x0 && b.x1 <= slab.x1 && b.y1 <= slab.y1
      && boxes.every(o => overlapArea(grow(b, clr), o) === 0)
      && placed.every(o => overlapArea(grow(b, clr), { x0: o.x, y0: o.y, x1: o.x + o.w, y1: o.y + o.h }) === 0)
    // The full clearance first; a tight spot (the manager's room) may settle for less, never for an overlap
    let found: { u: number; v: number } | undefined
    for (const clr of [CHIP_CLEAR, 4, 2, 1]) { found = cands.find(c => fits(chipBox(P, label, c), clr)); if (found) break }
    let best = found ?? pref
    if (!found) {
      // Nothing clear: the point whose box covers the least
      const covered = (c: { u: number; v: number }) => boxes.reduce((n, o) => n + overlapArea(chipBox(P, label, c), o), 0)
      best = cands.reduce((m, c) => covered(c) < covered(m) ? c : m, pref)
    }
    const b = chipBox(P, label, best)
    placed.push({ zoneId: cell.zone.id, x: b.x0, y: b.y0, w: b.x1 - b.x0, h: CHIP_H, anchor: { u: best.u, v: best.v }, clear: !!found })
  }
  return placed
}

/**
 * Where a zone's name chip hangs: the floor point its top edge is centred under.
 * 'front' is the middle of its front edge (u1); 'side' is on its left-hand edge
 * (v1), set back from the middle so the chip clears the plant in the front corner.
 */
export function chipAnchor(cell: Cell): { u: number; v: number } {
  if (cell.zone.chip === 'side') return { u: (cell.u0 + cell.u1) / 2 - 1.5, v: cell.v1 }
  return { u: cell.u1, v: (cell.v0 + cell.v1) / 2 }
}

/** Where a thing hung on the back wall behind a room is, in stage percent (its middle) */
export function wallPoint(P: Projection, cell: Cell, what: 'tv' | 'poster'): { x: number; y: number } {
  const v = what === 'tv' ? cell.v0 + 3.2 : cell.v1 - 2.6
  const s = toStage(P, 0, v)
  return { x: round1((s.x / STAGE_W) * 100), y: round1(((s.y - WALL_H * 0.55) / STAGE_H) * 100) }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/** The office as laid out today */
export const OFFICE_LAYOUT: OfficeLayout = buildOfficeLayout()

/**
 * The desk spot of a resident staff member.
 * @param agentType the subagent type
 * @returns its spot id, or undefined when the plan gives it no desk
 */
export function staffDeskSpotId(agentType: string | undefined, layout: OfficeLayout = OFFICE_LAYOUT): string | undefined {
  if (!agentType) return undefined
  return layout.desks.find(d => d.owner === agentType)?.spotId
}

/** The zone (pod or room) a subagent type belongs to, or the guest pod for anyone else */
export function zoneOfAgentType(agentType: string | undefined, layout: OfficeLayout = OFFICE_LAYOUT): string | undefined {
  const own = agentType ? layout.desks.find(d => d.owner === agentType) : undefined
  return own?.zoneId ?? layout.desks.find(d => d.owner === GUEST)?.zoneId
}

/** Spot ids that belong to somebody (the boss, the Claude, a staff member): not hot desks */
export function reservedDeskIds(layout: OfficeLayout = OFFICE_LAYOUT): Set<string> {
  return new Set(layout.desks.filter(d => d.owner !== GUEST).map(d => d.spotId))
}
