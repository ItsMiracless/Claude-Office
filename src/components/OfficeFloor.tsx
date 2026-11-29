/**
 * OfficeFloor - the main office drawn in code: an isometric floor plan of
 * walled rooms along the back and open division pods in front (src/floorPlan.ts).
 *
 * Everything here is the ground the pixel sprites stand on: the slab, the
 * two back walls with their glass onto the city and the door to the corridor, each
 * pod's pastel floor and name chip, the rooms' low glass walls, and the
 * things that are not sprites (sofas, rugs, shelves, stairs, the task
 * board's whiteboard, the TV, the poster, the extinguisher). Desks, chairs,
 * plants, the coffee machine and the people are sprites drawn on top by
 * App.tsx, at the positions the same layout gives them.
 *
 * Day and night: one drawing whose palette is blended from a light look (day)
 * to a dark one (night) by `night` (0 day ... 1 night), with a night wash, the
 * city's windows lit by the same value, and the pendant lamps, a dawn glow and a
 * sunset glow from `light` (src/officeLight.ts: the local clock, or the title
 * bar's DAY / NIGHT lock). The Dunder
 * Mifflin theme swaps the palette (beige walls, worn carpet). A season adds
 * its garland along the top of the back walls.
 */

import React, { useMemo } from 'react'
import {
  OFFICE_LAYOUT, FLOOR_PLAN, STAGE_W, STAGE_H, WALL_H, DOOR_HALF, DOOR_HEIGHT, DOOR_SIDE, toStage,
  type Cell, type ChipPlace, type FloorTone, type OfficeLayout, type Projection,
} from '../floorPlan'
import type { TvMode } from '../roomLife'
import type { OfficeLight } from '../officeLight'
import type { DayPhase } from '../daylight'
import '../styles/office-floor.css'

interface OfficeFloorProps {
  /** 0 day ... 1 night */
  night: number
  /** The sky's dawn and sunset glow and the pendant lamps (src/officeLight.ts); without it they follow `night` */
  light?: Pick<OfficeLight, 'dawn' | 'dusk' | 'lamps'> & { phase?: DayPhase }
  /** The time the wall clock shows (App's light clock, so ?clock= moves it too); now by default */
  clock?: Date
  /** 'office' is the Dunder Mifflin theme */
  theme: 'default' | 'office'
  /** The holiday or quarter in force (src/season.ts), or null for none */
  season?: string | null
  layout?: OfficeLayout
  /** What the owner's wall TV shows (src/roomLife.ts tvMode) */
  tv?: TvMode
  /** Goes up each time the bell is rung (a click, a shouted prompt): the bell swings */
  bellKey?: number
  /** 'labels' draws only the zones' name chips, as a layer of its own above the sprites */
  layer?: 'floor' | 'labels'
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/** Each zone's floor by day, pastel and light. Why no violet: kept off the plan so no pod reads as an error or a selection */
const TONES: Record<FloorTone, string> = {
  sand: '#F4E3C8', teal: '#CDE7E2', walnut: '#E9D2B4', sage: '#D4E8D1', peach: '#F9D9C4',
  sky: '#D3E5F8', butter: '#F5E7B2', stone: '#E7E3DB', rose: '#F5D6D1', mint: '#CBEFE0',
}
interface Palette {
  ground: [string, string]
  slabTop: string
  slabLeft: string
  slabRight: string
  wallFace: string
  wallSide: string
  wallCap: string
  glass: string
  pane: string
  paneFrame: string
  door: string
  tone: (t: FloorTone) => string
}

function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
  const [x, y] = [p(a), p(b)]
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}

// Two looks, blended by the light (src/officeLight.ts): bright by day (Irvin:
// mode terang benar-benar terang: a pale floor and walls, the pods in clear
// pastels) and dark by night (nyaman di mata, tidak menyilaukan: a charcoal-navy
// building, the pods' colours deep and muted, the warmth left to the lamps)
const DARK_BASE = '#1A1F2B'

const LIGHT: Palette = {
  // The void round the building stays navy by day too, as round the Lunch room's picture: the room
  // is what turns light, and the header always reads on a dark ground (Sasha: 2:1 at dusk)
  ground: ['#1C2434', '#232C3E'],
  slabTop: '#E6E9EE',
  slabLeft: '#B7BFCB',
  slabRight: '#A3ACB9',
  wallFace: '#F1F3F6',
  wallSide: '#E2E6EC',
  wallCap: '#C2C9D3',
  glass: 'rgba(120,160,205,0.16)',
  pane: '#8FB2D6',
  paneFrame: '#9AA5B4',
  door: '#8C6646',
  tone: t => mix(TONES[t], '#FFFFFF', 0.12),
}

const DARK: Palette = {
  ground: ['#12151C', '#191E28'],
  slabTop: '#242B38',
  slabLeft: '#1A1F29',
  slabRight: '#141821',
  wallFace: '#2A3240',
  wallSide: '#232A36',
  wallCap: '#3A4352',
  glass: 'rgba(140,170,205,0.10)',
  pane: '#3B5675',
  paneFrame: '#4A5566',
  door: '#6E5038',
  tone: t => mix(TONES[t], DARK_BASE, 0.6),
}

// Dunder Mifflin by day: beige walls and a grey carpet under the fluorescent tubes
const DM_LIGHT: Palette = {
  ground: ['#211D17', '#29241C'],
  slabTop: '#BFC1BE',
  slabLeft: '#9C9E9B',
  slabRight: '#8B8D8A',
  wallFace: '#D9CDB4',
  wallSide: '#CDBFA4',
  wallCap: '#B3A386',
  glass: 'rgba(230,214,180,0.14)',
  pane: '#9DB3BE',
  paneFrame: '#A89A80',
  door: '#7A5B3E',
  tone: t => mix(TONES[t], '#BFC1BE', 0.35),
}

// Dunder Mifflin, after dark: brown-beige walls and a worn grey carpet
const DM: Palette = {
  ground: ['#17140F', '#1F1B15'],
  slabTop: '#3A3D3F',
  slabLeft: '#2C2E30',
  slabRight: '#232527',
  wallFace: '#4A4134',
  wallSide: '#40382D',
  wallCap: '#5B5040',
  glass: 'rgba(230,214,180,0.08)',
  pane: '#4E6470',
  paneFrame: '#5F5646',
  door: '#5E4630',
  tone: t => mix(TONES[t], '#3A3D3F', 0.68),
}

/** The palette at a night level: every colour mixed from the light look to the dark one */
function blendPalette(day: Palette, dark: Palette, night: number): Palette {
  const t = Math.max(0, Math.min(1, night))
  if (t === 0) return day
  if (t === 1) return dark
  return {
    ground: [mix(day.ground[0], dark.ground[0], t), mix(day.ground[1], dark.ground[1], t)],
    slabTop: mix(day.slabTop, dark.slabTop, t),
    slabLeft: mix(day.slabLeft, dark.slabLeft, t),
    slabRight: mix(day.slabRight, dark.slabRight, t),
    wallFace: mix(day.wallFace, dark.wallFace, t),
    wallSide: mix(day.wallSide, dark.wallSide, t),
    wallCap: mix(day.wallCap, dark.wallCap, t),
    glass: t < 0.5 ? day.glass : dark.glass,
    pane: mix(day.pane, dark.pane, t),
    paneFrame: mix(day.paneFrame, dark.paneFrame, t),
    door: mix(day.door, dark.door, t),
    tone: tone => mix(day.tone(tone), dark.tone(tone), t),
  }
}

/** The day sky through the glass: blue at noon, peach at dawn, orange at sunset (top, bottom) */
function daySky(theme: 'default' | 'office', dawn: number, dusk: number): [string, string] {
  let top = theme === 'office' ? '#8FA3AE' : '#78AEE3'
  let bottom = theme === 'office' ? '#C7CFC9' : '#CFE6F8'
  top = mix(top, '#9FB0D8', dawn); bottom = mix(bottom, '#F7C9A6', dawn)
  top = mix(top, '#7C6BB0', dusk); bottom = mix(bottom, '#FF9A4A', dusk)
  return [top, bottom]
}

/** WCAG relative luminance of a #rrggbb colour */
function luminance(hex: string): number {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

/** The room's colour wash for each part of the day (office.css .day-overlay), as colour and strength */
const DAY_OVERLAY: Record<DayPhase, [string, number]> = {
  dawn: ['#FFB464', 0.06], morning: ['#FFDC96', 0.02], afternoon: ['#000000', 0],
  evening: ['#FF8C32', 0.06], dusk: ['#B4501E', 0.1], night: ['#00001E', 0.18],
}

/**
 * The header's colours, picked from the ground they actually sit on: the ground
 * gradient near its top, under the night ground and the day overlay. Why
 * computed: at dusk and dawn the ground passes through mid-grey, where a fixed
 * light or dark title fell to 2:1 (Sasha). The title takes whichever of near-white
 * and near-black reads better (at least 4.6:1 by the maths); the subtitle is the
 * same ink softened toward the ground only as far as 7:1 allows (thin 19-unit
 * capitals measure lower on screen than the maths, so the margin is wide).
 */
function headerInk(ground: string, night: number, phase: DayPhase | undefined): { title: string; subtitle: string } {
  let bg = mix(ground, '#05070C', Math.max(0, Math.min(1, night)) * 0.6)
  if (phase) { const [c, a] = DAY_OVERLAY[phase]; bg = mix(bg, c, a) }
  const light = '#F4F6FA', dark = '#10151F'
  const title = contrast(light, bg) >= contrast(dark, bg) ? light : dark
  let subtitle = title
  for (let k = 0.45; k > 0; k -= 0.05) { const c = mix(title, bg, k); if (contrast(c, bg) >= 7) { subtitle = c; break } }
  return { title, subtitle }
}

/** The garland's colours per season (src/seasonNames.ts) */
const GARLAND: Record<string, string[]> = {
  christmas: ['#C8323A', '#2F8F4E', '#F2C14E'],
  halloween: ['#F08A24', '#2B2B2B', '#F5D04A'],
  easter: ['#F7C6D9', '#BFE3C4', '#FBE7A1', '#BFD9F5'],
  valentine: ['#E5486B', '#F7A1B5', '#FFFFFF'],
  spring: ['#F4A6C1', '#FFFFFF', '#9ED38B'],
  summer: ['#F7C548', '#4FB3D9', '#F08A5D'],
  autumn: ['#D9622B', '#E59A2F', '#A8432A'],
  winter: ['#FFFFFF', '#CFE6F5', '#A9C7DE'],
}

// ---------------------------------------------------------------------------
// Drawing helpers (stage units)
// ---------------------------------------------------------------------------

type Pt = { x: number; y: number }
const pts = (list: Pt[]) => list.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
const up = (p: Pt, h: number): Pt => ({ x: p.x, y: p.y - h })

/** An upright box on the floor: its top and the two faces turned to us */
function IsoBox({ P, u0, u1, v0, v1, h, base = 0, top, left, right, className }: {
  P: Projection; u0: number; u1: number; v0: number; v1: number; h: number; base?: number
  top: string; left: string; right: string; className?: string
}) {
  const at = (u: number, v: number, z: number) => up(toStage(P, u, v), z)
  const z0 = base, z1 = base + h
  return (
    <g className={className}>
      {/* The face along v = v1 (turned to the lower left) */}
      <polygon points={pts([at(u0, v1, z0), at(u1, v1, z0), at(u1, v1, z1), at(u0, v1, z1)])} fill={left} />
      {/* The face along u = u1 (turned to the lower right) */}
      <polygon points={pts([at(u1, v0, z0), at(u1, v1, z0), at(u1, v1, z1), at(u1, v0, z1)])} fill={right} />
      <polygon points={pts([at(u0, v0, z1), at(u1, v0, z1), at(u1, v1, z1), at(u0, v1, z1)])} fill={top} />
    </g>
  )
}

/** A flat shape lying on the floor */
function FloorRect({ P, u0, u1, v0, v1, z = 0, fill, stroke, className }: {
  P: Projection; u0: number; u1: number; v0: number; v1: number; z?: number; fill: string; stroke?: string; className?: string
}) {
  const at = (u: number, v: number) => up(toStage(P, u, v), z)
  return <polygon className={className} points={pts([at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)])} fill={fill} stroke={stroke} strokeWidth={stroke ? 2 : undefined} strokeLinejoin="round" />
}

/** A panel hung on the left-hand back wall (u = 0) between v0 and v1, from z0 up to z1 */
function WallPanelV({ P, v0, v1, z0, z1, fill, stroke, className }: {
  P: Projection; v0: number; v1: number; z0: number; z1: number; fill: string; stroke?: string; className?: string
}) {
  const at = (v: number, z: number) => up(toStage(P, 0, v), z)
  return <polygon className={className} points={pts([at(v0, z0), at(v1, z0), at(v1, z1), at(v0, z1)])} fill={fill} stroke={stroke} strokeWidth={stroke ? 2 : undefined} />
}

/** A panel on the right-hand back wall (v = 0) between u0 and u1 */
function WallPanelU({ P, u0, u1, z0, z1, fill, stroke, className }: {
  P: Projection; u0: number; u1: number; z0: number; z1: number; fill: string; stroke?: string; className?: string
}) {
  const at = (u: number, z: number) => up(toStage(P, u, 0), z)
  return <polygon className={className} points={pts([at(u0, z0), at(u1, z0), at(u1, z1), at(u0, z1)])} fill={fill} stroke={stroke} strokeWidth={stroke ? 2 : undefined} />
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const PLATFORM_H = 7
const GLASS_H = 34

function Sofa({ P, u0, v0, along }: { P: Projection; u0: number; v0: number; along: 'u' | 'v' }) {
  // Seat and back in the reference's warm orange
  const seat = { top: '#F39A4D', left: '#D9772C', right: '#C4661F' }
  if (along === 'v') {
    return (
      <g>
        <IsoBox P={P} u0={u0} u1={u0 + 0.9} v0={v0} v1={v0 + 4.6} h={34} base={PLATFORM_H} {...seat} />
        <IsoBox P={P} u0={u0 + 0.9} u1={u0 + 2.6} v0={v0} v1={v0 + 4.6} h={16} base={PLATFORM_H} {...seat} />
      </g>
    )
  }
  return (
    <g>
      <IsoBox P={P} u0={u0} u1={u0 + 3.6} v0={v0} v1={v0 + 0.9} h={34} base={PLATFORM_H} {...seat} />
      <IsoBox P={P} u0={u0} u1={u0 + 3.6} v0={v0 + 0.9} v1={v0 + 2.6} h={16} base={PLATFORM_H} {...seat} />
    </g>
  )
}

function Shelf({ P, u0, v0, pal }: { P: Projection; u0: number; v0: number; pal: Palette }) {
  const wood = { top: '#7A5A3E', left: '#5E4430', right: '#4E3828' }
  const books = ['#E26D5C', '#4F86C6', '#F2C14E', '#3FA37A', '#7D8597']
  return (
    <g>
      <IsoBox P={P} u0={u0} u1={u0 + 1.1} v0={v0} v1={v0 + 3.8} h={92} base={PLATFORM_H} {...wood} />
      {[0, 1, 2].map(row => books.map((c, i) => {
        const p = up(toStage(P, u0 + 1.1, v0 + 0.4 + i * 0.66), PLATFORM_H + 14 + row * 26)
        return <rect key={`${row}-${i}`} x={p.x - 9} y={p.y - 18} width={9} height={18} fill={c} opacity={0.9} transform={`translate(${p.x} ${p.y}) skewY(26.57) translate(${-p.x} ${-p.y})`} />
      }))}
      <line x1={0} y1={0} x2={0} y2={0} stroke={pal.wallCap} />
    </g>
  )
}

function Rug({ P, cell, color }: { P: Projection; cell: Cell; color: string }) {
  return <FloorRect P={P} u0={cell.u0 + 2.2} u1={cell.u1 - 1.4} v0={cell.v0 + 2} v1={cell.v1 - 2} z={PLATFORM_H + 0.5} fill={color} stroke="rgba(255,255,255,0.55)" />
}

/** The low glass walls of a room in the back row: both sides, and the front with a doorway in the middle */
function GlassWalls({ P, cell, pal }: { P: Projection; cell: Cell; pal: Palette }) {
  const { u0, u1, v0, v1 } = cell
  const mid = (v0 + v1) / 2
  const segs: [number, number, number, number][] = [
    [u0, v1, u1, v1], // left side
    [u0, v0, u1, v0], // right side
    [u1, v0, u1, mid - 1.4], // front, right of the doorway
    [u1, mid + 1.4, u1, v1], // front, left of it
    // A walled pod stands free, so it has a back wall too; a room's back is the building's
    ...(cell.kind === 'pod' ? [[u0, v0, u0, v1] as [number, number, number, number]] : []),
  ]
  return (
    <g className="of-glass">
      {segs.map(([ua, va, ub, vb], i) => {
        const a0 = up(toStage(P, ua, va), PLATFORM_H), b0 = up(toStage(P, ub, vb), PLATFORM_H)
        return (
          <g key={i}>
            <polygon points={pts([a0, b0, up(b0, GLASS_H), up(a0, GLASS_H)])} fill={pal.glass} stroke="rgba(160,190,225,0.30)" strokeWidth={1.5} />
            <line x1={a0.x} y1={a0.y - GLASS_H} x2={b0.x} y2={b0.y - GLASS_H} stroke="rgba(190,215,240,0.45)" strokeWidth={3} strokeLinecap="round" />
          </g>
        )
      })}
    </g>
  )
}

/** The name on a zone: a dark chip hung where it covers no sprite (floorPlan.ts placeChips), capitals spaced wide */
function Chip({ cell, place }: { cell: Cell; place: ChipPlace }) {
  const text = cell.zone.label.toUpperCase()
  const { x, y, w, h } = place
  return (
    <g className="of-chip" data-zone={cell.zone.id}>
      <rect x={x} y={y} width={w} height={h} rx={h / 2} className="of-chip-box" />
      <circle cx={x + 19} cy={y + h / 2} r={6} fill={TONES[cell.zone.tone]} />
      <text x={x + 32} y={y + 22.5} className="of-chip-text">{text}</text>
    </g>
  )
}

// ---------------------------------------------------------------------------
// The city through the glass, the lamps and the wall things (after the Lunch
// room's picture: a glass wall onto a lit-up city, linear pendant lamps with a
// warm pool under each, a clock and a cork board by the door, a tiled floor)
// ---------------------------------------------------------------------------

/** The glass runs: from just above the skirting to just under the wall cap */
const GLASS_Z0 = 12
const GLASS_Z1 = WALL_H - 12

/** A small seeded random (mulberry32), so the skyline is the same on every render and every machine */
function seeded(seed: number) {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6D2B79F5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/** The city behind one back wall, as a few path strings (one element per layer, not one per window) */
interface CityPaths { sky: string; far: string; near: string; winFar: string; winNear: string; lit: string; litWarm: string; stars: string; mullions: string; frames: string; glare: string }

/**
 * Lay out the skyline seen through a back wall's glass runs.
 * @param at a point on the wall: t along it (floor units), z up it (stage units)
 * @param runs the glass runs along the wall [t0, t1]
 * @param seed the skyline's seed (one per wall, so the two walls differ)
 */
function buildCity(at: (t: number, z: number) => Pt, runs: [number, number][], seed: number): CityPaths {
  const rnd = seeded(seed)
  const f = (n: number) => n.toFixed(1)
  const quad = (t0: number, t1: number, z0: number, z1: number) => {
    const a = at(t0, z0), b = at(t1, z0), c = at(t1, z1), d = at(t0, z1)
    return `M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}L${f(c.x)} ${f(c.y)}L${f(d.x)} ${f(d.y)}Z`
  }
  const o: CityPaths = { sky: '', far: '', near: '', winFar: '', winNear: '', lit: '', litWarm: '', stars: '', mullions: '', frames: '', glare: '' }
  for (const [r0, r1] of runs) {
    o.sky += quad(r0, r1, GLASS_Z0, GLASS_Z1)
    o.frames += quad(r0, r1, GLASS_Z0, GLASS_Z1)
    // Stars high over the towers, a handful a run
    for (let i = 0; i < Math.round((r1 - r0) * 0.9); i++) {
      const p = at(r0 + rnd() * (r1 - r0), GLASS_Z1 - 4 - rnd() * 22)
      o.stars += `M${f(p.x)} ${f(p.y)}h1.6v1.6h-1.6Z`
    }
    // Two rows of towers: taller pale ones far off, lower dark ones in front
    for (const layer of ['far', 'near'] as const) {
      let t = r0 - rnd() * 0.6
      while (t < r1) {
        const w = layer === 'far' ? 0.9 + rnd() * 1.4 : 0.7 + rnd() * 1.2
        const t0 = Math.max(r0, t), t1 = Math.min(r1, t + w)
        const h = layer === 'far' ? 34 + rnd() * 56 : 14 + rnd() * 40
        const top = Math.min(GLASS_Z1 - 6, GLASS_Z0 + h)
        if (t1 - t0 > 0.25) {
          if (layer === 'far') o.far += quad(t0, t1, GLASS_Z0, top); else o.near += quad(t0, t1, GLASS_Z0, top)
          // Windows: a grid on the tower's face; at night some of them are lit
          const colW = layer === 'far' ? 0.26 : 0.34
          for (let c = t0 + 0.14; c + colW * 0.5 < t1 - 0.08; c += colW) {
            for (let z = top - 6; z > GLASS_Z0 + 4; z -= layer === 'far' ? 6 : 8) {
              const win = quad(c, c + colW * 0.5, z - (layer === 'far' ? 2.6 : 3.6), z)
              if (layer === 'far') o.winFar += win; else o.winNear += win
              const p = rnd()
              if (p < (layer === 'far' ? 0.3 : 0.42)) { if (p < 0.08) o.litWarm += win; else o.lit += win }
            }
          }
        }
        t += w + (layer === 'far' ? rnd() * 0.5 : 0.15 + rnd() * 0.6)
      }
    }
    // Mullions: the run split into even panes, and one transom near the top
    const n = Math.max(1, Math.round((r1 - r0) / 2.4))
    for (let i = 1; i < n; i++) {
      const t = r0 + ((r1 - r0) * i) / n
      const a = at(t, GLASS_Z0), b = at(t, GLASS_Z1)
      o.mullions += `M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}`
    }
    const ta = at(r0, GLASS_Z1 - 22), tb = at(r1, GLASS_Z1 - 22)
    o.mullions += `M${f(ta.x)} ${f(ta.y)}L${f(tb.x)} ${f(tb.y)}`
    // A soft diagonal glare across the run
    const g0 = r0 + (r1 - r0) * 0.18, gw = Math.min(1.4, (r1 - r0) * 0.25)
    if (g0 + gw + 1.6 < r1) {
      const g = [at(g0, GLASS_Z0), at(g0 + gw, GLASS_Z0), at(g0 + gw + 1.6, GLASS_Z1), at(g0 + 1.6, GLASS_Z1)]
      o.glare += `M${g.map(q => `${f(q.x)} ${f(q.y)}`).join('L')}Z`
    }
  }
  return o
}

/** Cut the stretch [from, to] of a wall into glass runs, leaving out what hangs on the wall */
function glassRuns(from: number, to: number, keepClear: [number, number][], min = 2.2): [number, number][] {
  const cuts = [...keepClear].sort((x, y) => x[0] - y[0])
  const runs: [number, number][] = []
  let t = from
  for (const [a, b] of cuts) {
    if (b <= t) continue
    if (Math.min(a, to) - t >= min) runs.push([t, Math.min(a, to)])
    t = Math.max(t, b)
    if (t >= to) break
  }
  if (to - t >= min) runs.push([t, to])
  return runs
}

/** The city through one wall's glass: a day sky and towers, and the night's with lit windows faded in over it */
function CityGlass({ city, night, dusk, theme }: { city: CityPaths; night: number; dusk: number; theme: 'default' | 'office' }) {
  const dm = theme === 'office'
  // By day the towers are hazy blue-grey; a low sun warms them
  const far = mix(dm ? '#8E9CA2' : '#93A9C2', '#B98A7A', dusk * 0.5)
  const near = mix(dm ? '#6C777C' : '#6A819C', '#7A5A5E', dusk * 0.5)
  return (
    <g className="of-city">
      <path d={city.sky} fill="url(#of-sky-day)" />
      <path d={city.far} fill={far} />
      <path d={city.winFar} fill="#E3ECF5" opacity={0.45} />
      <path d={city.near} fill={near} />
      <path d={city.winNear} fill="#EEF4FA" opacity={0.5} />
      {/* The setting sun catches a few windows */}
      {dusk > 0 && <path d={city.litWarm} fill="#FFC56E" opacity={dusk * 0.8} />}
      {night > 0 && (
        <g className="of-city-night" style={{ opacity: night }}>
          <path d={city.sky} fill="url(#of-sky-night)" />
          <path d={city.stars} fill="#DCE6F5" opacity={0.7} />
          <path d={city.far} fill="#141D33" />
          <path d={city.near} fill="#0A0F1B" />
          <path d={city.lit} fill="#FFD27A" />
          <path d={city.litWarm} fill="#FFF1C9" />
        </g>
      )}
      <path d={city.glare} fill="#FFFFFF" opacity={0.07 - 0.04 * night} />
      <path d={city.mullions} fill="none" stroke="#323B4A" strokeWidth={3} />
      <path d={city.frames} fill="none" stroke="#3B4555" strokeWidth={4} strokeLinejoin="round" />
    </g>
  )
}

/** A linear pendant lamp over a room: two rods up into the dark, a slim bar, its warm underside and halo */
function PendantLamp({ P, u, v, lamps }: { P: Projection; u: number; v: number; lamps: number }) {
  const Z = 112
  const halfLen = 2.8
  const rod = (dv: number) => {
    const a = up(toStage(P, u, v + dv), Z + 5), b = up(toStage(P, u, v + dv), Z + 60)
    return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#7A8494" strokeWidth={2} strokeOpacity={0.75} />
  }
  const lit = [up(toStage(P, u - 0.25, v - halfLen), Z), up(toStage(P, u + 0.25, v - halfLen), Z), up(toStage(P, u + 0.25, v + halfLen), Z), up(toStage(P, u - 0.25, v + halfLen), Z)]
  const mid = up(toStage(P, u, v), Z)
  return (
    <g className="of-pendant">
      {rod(-halfLen + 0.6)}
      {rod(halfLen - 0.6)}
      <ellipse cx={mid.x} cy={mid.y + 10} rx={120} ry={42} fill="url(#of-halo)" style={{ opacity: lamps }} />
      <IsoBox P={P} u0={u - 0.25} u1={u + 0.25} v0={v - halfLen} v1={v + halfLen} h={6} base={Z} top="#4A5363" left="#2E3540" right="#262C36" />
      <polygon points={pts(lit)} fill="#FFD890" stroke="#FFE2A8" strokeWidth={2} style={{ opacity: 0.25 + 0.75 * lamps }} />
    </g>
  )
}

/** The wall clock on the right-hand wall, telling the real time (to the minute of the last render) */
function WallClock({ c, now }: { c: Pt; now: Date }) {
  const m = now.getMinutes(), h = (now.getHours() % 12) + m / 60
  const hand = (turn: number, len: number) => ({ x2: Math.sin(turn * 2 * Math.PI) * len, y2: -Math.cos(turn * 2 * Math.PI) * len })
  // Why skewY: the clock lies flat on the right-hand wall, whose floor line falls 1 in 2
  return (
    <g className="of-clock" transform={`translate(${c.x.toFixed(1)} ${c.y.toFixed(1)}) skewY(26.57)`}>
      <circle r={17} fill="#20252E" />
      <circle r={14} fill="#ECE6D8" />
      {Array.from({ length: 12 }, (_, i) => { const p = hand(i / 12, 11.5); return <circle key={i} cx={p.x2} cy={p.y2} r={i % 3 === 0 ? 1.4 : 0.8} fill="#3A3F48" /> })}
      <line x1={0} y1={0} {...hand(h / 12, 7.5)} stroke="#1E2228" strokeWidth={2.4} strokeLinecap="round" />
      <line x1={0} y1={0} {...hand(m / 60, 11)} stroke="#1E2228" strokeWidth={1.6} strokeLinecap="round" />
      <circle r={1.6} fill="#C8504A" />
    </g>
  )
}

/** A cork board with a few pinned notes, on the right-hand wall between u0 and u1 */
function CorkBoard({ P, u0, u1 }: { P: Projection; u0: number; u1: number }) {
  const notes: { du: number; z: number; w: number; fill: string }[] = [
    { du: 0.5, z: 96, w: 1.0, fill: '#F2D15C' },
    { du: 1.9, z: 88, w: 0.9, fill: '#F4F1E8' },
    { du: 3.0, z: 98, w: 0.9, fill: '#F08C8C' },
  ]
  return (
    <g className="of-cork">
      <WallPanelU P={P} u0={u0 - 0.2} u1={u1 + 0.2} z0={54} z1={108} fill="#6B4A2E" />
      <WallPanelU P={P} u0={u0} u1={u1} z0={58} z1={104} fill="#B98A55" />
      {notes.map((n, i) => {
        const pin = up(toStage(P, u0 + n.du + n.w / 2, 0), n.z - 3)
        return (
          <g key={i}>
            <WallPanelU P={P} u0={u0 + n.du} u1={u0 + n.du + n.w} z0={n.z - 22} z1={n.z} fill={n.fill} />
            <circle cx={pin.x} cy={pin.y} r={2.2} fill={i === 1 ? '#3B82C4' : '#C8323A'} />
          </g>
        )
      })}
    </g>
  )
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

export default function OfficeFloor({ night, light, clock, theme, season = null, layout = OFFICE_LAYOUT, layer = 'floor', tv = 'dashboard', bellKey = 0 }: OfficeFloorProps) {
  const pal = theme === 'office' ? blendPalette(DM_LIGHT, DM, night) : blendPalette(LIGHT, DARK, night)
  const dawn = light?.dawn ?? 0
  const dusk = light?.dusk ?? 0
  const lamps = light?.lamps ?? night
  const sky = daySky(theme, dawn, dusk)
  // The header sits near the top of the ground gradient (y 50-130 of 1126)
  const ink = headerInk(mix(pal.ground[0], pal.ground[1], 0.08), night, light?.phase)
  const P = layout.projection
  const { U, V } = P

  const statics = useMemo(() => {
    const at = (u: number, v: number) => toStage(P, u, v)
    const top = at(0, 0), right = at(U, 0), front = at(U, V), left = at(0, V)
    const SLAB = 22
    const cells = [...layout.cells].sort((x, y) => (x.u0 + x.v0) - (y.u0 + y.v0))
    const rooms = layout.cells.filter(c => c.kind === 'room')
    const lounge = rooms.find(c => c.zone.props?.includes('sofa')) ?? rooms[0]
    const doorU = layout.door.u

    // Glass along both back walls, kept clear of what hangs on them: the whiteboard,
    // the TV, the lounge's poster and advent calendar; the door with its clock,
    // cork board, extinguisher, bell and sign
    const loungeCell = rooms.find(c => c.zone.props?.includes('sofa'))
    const boardCell = rooms.find(c => c.zone.props?.includes('board'))
    const tvCell = rooms.find(c => c.zone.props?.includes('tv'))
    const clearV: [number, number][] = []
    if (boardCell) clearV.push([boardCell.v0 + 0.8, boardCell.v1 - 0.8])
    if (tvCell) clearV.push([tvCell.v0 + 0.9, tvCell.v0 + 5.6])
    if (loungeCell) clearV.push([loungeCell.v1 - 7.2, loungeCell.v1 - 0.6])
    const runsV = glassRuns(0.8, V - 0.8, clearV)
    const corkU: [number, number] = [doorU - DOOR_SIDE - 6.6, doorU - DOOR_SIDE - 2.2]
    const runsU = glassRuns(0.8, U - 0.8, [[corkU[0] - 0.8, doorU + DOOR_SIDE + 9]])
    const cityV = buildCity((t, z) => up(toStage(P, 0, t), z), runsV, 7)
    const cityU = buildCity((t, z) => up(toStage(P, t, 0), z), runsU, 11)
    const clockAt = up(toStage(P, doorU - DOOR_SIDE / 2 - 0.4, 0), 92)
    // A pendant lamp over each back room, a little behind its middle
    const pendants = rooms.map(c => ({ id: c.zone.id, u: c.u0 + (c.u1 - c.u0) * 0.42, v: (c.v0 + c.v1) / 2 }))
    return { top, right, front, left, SLAB, cells, rooms, lounge, cityV, cityU, corkU, clockAt, pendants, boardCell, tvCell, doorU }
  }, [P, U, V, layout])

  const { top, right, front, left, SLAB, cells, rooms, lounge, cityV, cityU, corkU, clockAt, pendants, boardCell, tvCell, doorU } = statics
  const garland = season ? GARLAND[season] : undefined

  if (layer === 'labels') {
    // Why a layer of its own: the desks of the row in front rise over a pod's
    // front edge, so chips drawn on the floor would be hidden behind them
    return (
      <svg className="office-floor office-floor-labels" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} preserveAspectRatio="none" aria-hidden="true">
        {layout.chips.map(place => { const cell = layout.cells.find(c => c.zone.id === place.zoneId)!; return <Chip key={`c-${place.zoneId}`} cell={cell} place={place} /> })}
      </svg>
    )
  }

  return (
    <svg
      // Why by the night value and not the phase: at dusk the wash is half in, and the header must read on it
      className={`office-floor theme-${theme}${night > 0.5 ? ' is-night' : ' is-light'}`}
      viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${FLOOR_PLAN.title}: ${layout.cells.filter(c => c.zone.label).map(c => c.zone.label).join(', ')}`}
      data-testid="office-floor"
    >
      <defs>
        <linearGradient id="of-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={pal.ground[0]} />
          <stop offset="1" stopColor={pal.ground[1]} />
        </linearGradient>
        <linearGradient id="of-sky-day" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky[0]} />
          <stop offset="1" stopColor={sky[1]} />
        </linearGradient>
        <linearGradient id="of-sky-night" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1A2848" />
          <stop offset="1" stopColor="#3A4C74" />
        </linearGradient>
        <radialGradient id="of-halo">
          <stop offset="0" stopColor="#FFC877" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFC877" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="of-pool">
          <stop offset="0" stopColor="#FFC27A" stopOpacity="0.42" />
          <stop offset="0.6" stopColor="#FFC27A" stopOpacity="0.14" />
          <stop offset="1" stopColor="#FFC27A" stopOpacity="0" />
        </radialGradient>
        {/* Floor tiles: a two-by-two check in floor units, laid on the floor's own axes */}
        <pattern id="of-tiles" patternUnits="userSpaceOnUse" width={2} height={2} patternTransform={`matrix(${2 * P.a} ${P.a} ${-2 * P.a} ${P.a} ${P.x0} ${P.y0})`}>
          <rect x={0} y={0} width={1} height={1} fill={night > 0.5 ? '#FFFFFF' : '#1A2230'} opacity={night > 0.5 ? 0.035 : 0.045} />
          <rect x={1} y={1} width={1} height={1} fill={night > 0.5 ? '#FFFFFF' : '#1A2230'} opacity={night > 0.5 ? 0.035 : 0.045} />
          <path d="M0 0H2M0 1H2M0 0V2M1 0V2" stroke="#000000" strokeOpacity={night > 0.5 ? 0.22 : 0.12} strokeWidth={0.035} fill="none" />
        </pattern>
        <radialGradient id="of-lamp">
          <stop offset="0" stopColor="#FFD9A0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFD9A0" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x={0} y={0} width={STAGE_W} height={STAGE_H} fill="url(#of-ground)" />
      <rect x={0} y={0} width={STAGE_W} height={STAGE_H} className="of-night-ground" style={{ opacity: night * 0.6 }} />

      {/* The header line, in the empty corner above the left-hand wall */}
      <g className="of-header">
        <text x={64} y={92} className="of-title" style={{ fill: ink.title }}>{FLOOR_PLAN.title}</text>
        <text x={64} y={126} className="of-subtitle" style={{ fill: ink.subtitle }}>{FLOOR_PLAN.subtitle.toUpperCase()} · {layout.desks.length} MEJA · {cells.filter(c => c.kind !== 'spare').length} RUANG</text>
      </g>

      {/* The slab: its two front faces, then its top */}
      <polygon points={pts([left, front, up(front, -SLAB), up(left, -SLAB)])} fill={pal.slabLeft} />
      <polygon points={pts([front, right, up(right, -SLAB), up(front, -SLAB)])} fill={pal.slabRight} />
      <polygon points={pts([top, right, front, left])} fill={pal.slabTop} />
      <polygon points={pts([top, right, front, left])} fill="url(#of-tiles)" />
      {theme === 'office' && <polygon points={pts([top, right, front, left])} fill="url(#of-ground)" opacity={0.08} />}

      {/* The back walls, their windows and the door */}
      <polygon points={pts([left, top, up(top, WALL_H), up(left, WALL_H)])} fill={pal.wallFace} />
      <polygon points={pts([top, right, up(right, WALL_H), up(top, WALL_H)])} fill={pal.wallSide} />
      {/* The glass walls onto the city, and a skirting along the foot of both walls */}
      <CityGlass city={cityV} night={night} dusk={dusk} theme={theme} />
      <CityGlass city={cityU} night={night} dusk={dusk} theme={theme} />
      <polygon points={pts([left, top, up(top, 6), up(left, 6)])} fill={pal.wallCap} opacity={0.55} />
      <polygon points={pts([top, right, up(right, 6), up(top, 6)])} fill={pal.wallCap} opacity={0.45} />
      {/* Wall caps */}
      <polyline points={pts([up(left, WALL_H), up(top, WALL_H), up(right, WALL_H)])} fill="none" stroke={pal.wallCap} strokeWidth={8} strokeLinejoin="round" strokeLinecap="round" />
      {garland && (
        <g className="of-garland">
          {Array.from({ length: 36 }, (_, i) => {
            const t = (i + 0.5) / 36
            const p = t < 0.5 ? toStage(P, 0, V * (1 - t * 2)) : toStage(P, U * (t * 2 - 1), 0)
            return <circle key={i} cx={p.x} cy={p.y - WALL_H + 10 + (i % 2) * 6} r={7} fill={garland[i % garland.length]} stroke="rgba(0,0,0,0.12)" />
          })}
        </g>
      )}
      {/* The door to the corridor */}
      <WallPanelU P={P} u0={doorU - DOOR_HALF - 0.3} u1={doorU + DOOR_HALF + 0.3} z0={0} z1={DOOR_HEIGHT + 6} fill={pal.wallCap} />
      <WallPanelU P={P} u0={doorU - DOOR_HALF} u1={doorU + DOOR_HALF} z0={0} z1={DOOR_HEIGHT} fill={pal.door} />
      {(() => { const h = up(toStage(P, doorU + DOOR_HALF - 0.5, 0), 48); return <circle cx={h.x} cy={h.y} r={4} fill="#F2D49B" /> })()}
      <WallPanelU P={P} u0={doorU - 1} u1={doorU + 1} z0={DOOR_HEIGHT + 12} z1={DOOR_HEIGHT + 26} fill="#2F3A45" />
      {/* The fire extinguisher and the bell either side of the door, clear of its click target */}
      {(() => { const p = up(toStage(P, doorU - DOOR_SIDE, 0), 20); return <g><rect x={p.x - 8} y={p.y - 44} width={16} height={44} rx={6} fill="#D93A35" /><rect x={p.x - 4} y={p.y - 52} width={8} height={9} rx={2} fill="#3A3A3A" /></g> })()}
      {(() => { const p = up(toStage(P, doorU + DOOR_SIDE, 0), 86); return <g key={`bell-${bellKey}`} className={bellKey > 0 ? 'of-bell ringing' : 'of-bell'} style={{ transformOrigin: `${p.x}px ${p.y - 14}px` }}><path d={`M ${p.x - 12} ${p.y + 10} Q ${p.x - 12} ${p.y - 14} ${p.x} ${p.y - 14} Q ${p.x + 12} ${p.y - 14} ${p.x + 12} ${p.y + 10} Z`} fill="#E2B340" /><circle cx={p.x} cy={p.y + 13} r={4} fill="#B8892A" /></g> })()}

      <WallClock c={clockAt} now={clock ?? new Date()} />
      <CorkBoard P={P} u0={corkU[0]} u1={corkU[1]} />

      {/* The task board's whiteboard in the manager's room (TaskBoard draws its notes on it) */}
      {boardCell && (
        <g className="of-board">
          <WallPanelV P={P} v0={boardCell.v1 - 1.4} v1={boardCell.v0 + 1.4} z0={WALL_H - 128} z1={WALL_H - 18} fill="#5B6573" />
          <WallPanelV P={P} v0={boardCell.v1 - 1.6} v1={boardCell.v0 + 1.6} z0={WALL_H - 124} z1={WALL_H - 22} fill="#A9B2BF" />
        </g>
      )}
      {/* The TV in the owner's room */}
      {tvCell && (
        <g className="of-tv">
          <WallPanelV P={P} v0={tvCell.v0 + 5.2} v1={tvCell.v0 + 1.3} z0={56} z1={118} fill="#0E1218" stroke="#4A5566" />
          {(() => {
            // The chart: green and rising on the dashboard, blue while a deploy runs, falling red when it failed
            const rise = tv === 'failed' ? [104, 92, 84, 68] : [72, 92, 80, 104]
            const colour = tv === 'failed' ? '#F87171' : tv === 'deploying' ? '#60A5FA' : tv === 'shipped' ? '#86EFAC' : '#4ADE80'
            const line = [4.8, 3.6, 2.6, 1.7].map((dv, i) => up(toStage(P, 0, tvCell.v0 + dv), rise[i]))
            return <polyline className={`of-tv-line tv-${tv}`} points={pts(line)} fill="none" stroke={colour} strokeWidth={4} strokeLinejoin="round" />
          })()}
        </g>
      )}
      {/* The "ship it" poster in the lounge */}
      {lounge && (
        <g className="of-poster">
          <WallPanelV P={P} v0={lounge.v1 - 1.2} v1={lounge.v1 - 4} z0={50} z1={124} fill="#F08A3C" />
          <WallPanelV P={P} v0={lounge.v1 - 1.6} v1={lounge.v1 - 3.6} z0={86} z1={112} fill="#2A3240" />
        </g>
      )}

      {/* Floors: the pods and rooms as raised pastel platforms, back to front */}
      {cells.map(cell => cell.kind === 'spare' ? (
        // A free slot kept for the next team: only its outline on the floor
        <g key={cell.zone.id} data-zone={cell.zone.id} className="of-zone of-spare">
          <FloorRect P={P} u0={cell.u0} u1={cell.u1} v0={cell.v0} v1={cell.v1} z={0.5} fill="rgba(255,255,255,0.02)" stroke="rgba(170,185,210,0.28)" className="of-spare-outline" />
        </g>
      ) : (
        <g key={cell.zone.id} data-zone={cell.zone.id} className={`of-zone of-${cell.kind}`}>
          <IsoBox
            P={P} u0={cell.u0} u1={cell.u1} v0={cell.v0} v1={cell.v1} h={PLATFORM_H}
            top={pal.tone(cell.zone.tone)}
            left={mix(pal.tone(cell.zone.tone), '#000000', 0.22)}
            right={mix(pal.tone(cell.zone.tone), '#000000', 0.36)}
          />
        </g>
      ))}
      {/* What stands in them that is not a sprite */}
      {cells.map(cell => {
        const props = cell.zone.props ?? []
        return (
          <g key={`p-${cell.zone.id}`}>
            {props.includes('rug') && <Rug P={P} cell={cell} color={cell.zone.tone === 'walnut' ? '#6B4A38' : '#3A3329'} />}
            {props.includes('sofa') && (
              <g>
                <Sofa P={P} u0={cell.u0 + 0.4} v0={cell.v1 - 9.4} along="v" />
                <IsoBox P={P} u0={cell.u0 + 4.6} u1={cell.u0 + 6.6} v0={cell.v1 - 8.6} v1={cell.v1 - 6.2} h={12} base={PLATFORM_H} top="#3A4352" left="#2B3240" right="#222833" />
                <Sofa P={P} u0={cell.u0 + 4.0} v0={cell.v1 - 4.2} along="u" />
              </g>
            )}
            {props.includes('shelf') && <Shelf P={P} u0={cell.u0 + 0.2} v0={cell.kind === 'spare' ? cell.v1 - 4.2 : cell.v0 + 0.6} pal={pal} />}
          </g>
        )
      })}
      {layout.cells.filter(c => c.kind === 'room' || c.zone.walled).map(cell => <GlassWalls key={`g-${cell.zone.id}`} P={P} cell={cell} pal={pal} />)}

      {/* Night: the plan dims, the windows go dark, and lamps light each zone */}
      <polygon points={pts([up(left, WALL_H + 8), up(top, WALL_H + 8), up(right, WALL_H + 8), right, up(right, -SLAB), up(front, -SLAB), up(left, -SLAB)])} className="of-night" style={{ opacity: night * 0.38 }} />
      {/* Dawn's pink and the low sun's orange over the room */}
      {dawn + dusk > 0 && <polygon points={pts([up(left, WALL_H + 8), up(top, WALL_H + 8), up(right, WALL_H + 8), right, up(right, -SLAB), up(front, -SLAB), up(left, -SLAB)])} fill={dusk >= dawn ? '#FFB877' : '#FFC9B8'} style={{ opacity: (dusk >= dawn ? 0.42 : 0.3) * Math.max(dawn, dusk), mixBlendMode: 'multiply' }} />}
      <g style={{ opacity: 0.1 + 0.9 * lamps }} className="of-lamps">
        {cells.filter(c => c.kind !== 'spare').map(c => {
          const m = toStage(P, (c.u0 + c.u1) / 2, (c.v0 + c.v1) / 2)
          return <ellipse key={c.zone.id} cx={m.x} cy={m.y} rx={210} ry={105} fill="url(#of-lamp)" />
        })}
        {/* The warm pool on the floor under each pendant */}
        {pendants.map(l => { const m = toStage(P, l.u + 0.6, l.v); return <ellipse key={`pool-${l.id}`} cx={m.x} cy={m.y} rx={170} ry={85} fill="url(#of-pool)" /> })}
      </g>
      {pendants.map(l => <PendantLamp key={`lamp-${l.id}`} P={P} u={l.u} v={l.v} lamps={lamps} />)}
    </svg>
  )
}
