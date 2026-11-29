/**
 * OfficeFloor - the main office drawn in code: an isometric floor plan of
 * walled rooms along the back and open division pods in front (src/floorPlan.ts).
 *
 * Everything here is the ground the pixel sprites stand on: the slab, the
 * two back walls with their windows and the door to the corridor, each
 * pod's pastel floor and name chip, the rooms' low glass walls, and the
 * things that are not sprites (sofas, rugs, shelves, stairs, the task
 * board's whiteboard, the TV, the poster, the extinguisher). Desks, chairs,
 * plants, the coffee machine and the people are sprites drawn on top by
 * App.tsx, at the positions the same layout gives them.
 *
 * Day and night: one drawing, with a night wash and warm lamp pools faded in
 * by `night` (0 day ... 1 night) like the old picture's crossfade. The Dunder
 * Mifflin theme swaps the palette (beige walls, worn carpet). A season adds
 * its garland along the top of the back walls.
 */

import React, { useMemo } from 'react'
import {
  OFFICE_LAYOUT, FLOOR_PLAN, STAGE_W, STAGE_H, WALL_H, DOOR_HALF, DOOR_HEIGHT, DOOR_SIDE, toStage, chipAnchor,
  type Cell, type FloorTone, type OfficeLayout, type Projection,
} from '../floorPlan'
import type { TvMode } from '../roomLife'
import '../styles/office-floor.css'

interface OfficeFloorProps {
  /** 0 day ... 1 night */
  night: number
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

// Dark by default (Irvin: nyaman di mata, tidak menyilaukan): a charcoal-navy
// building, the pods' colours as deep muted versions of themselves, smoky
// glass, and the warmth left to the lamps, the sofa and the lit monitors.
const DARK_BASE = '#1A1F2B'

const DAY: Palette = {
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

/** The name on a zone: a white chip at its front edge (or its side, chipAnchor), capitals spaced wide */
function Chip({ P, cell }: { P: Projection; cell: Cell }) {
  if (!cell.zone.label) return null
  const anchor = chipAnchor(cell)
  const corner = toStage(P, anchor.u, anchor.v)
  const text = cell.zone.label.toUpperCase()
  // Why measured by hand: an SVG cannot size a box to its text before layout; 13.2 units a capital at this size and spacing
  const w = text.length * 13.2 + 46
  const x = corner.x - w / 2
  const y = corner.y + 6
  return (
    <g className="of-chip" data-zone={cell.zone.id}>
      <rect x={x} y={y} width={w} height={34} rx={17} className="of-chip-box" />
      <circle cx={x + 19} cy={y + 17} r={6} fill={TONES[cell.zone.tone]} />
      <text x={x + 32} y={y + 22.5} className="of-chip-text">{text}</text>
    </g>
  )
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

export default function OfficeFloor({ night, theme, season = null, layout = OFFICE_LAYOUT, layer = 'floor', tv = 'dashboard', bellKey = 0 }: OfficeFloorProps) {
  const pal = theme === 'office' ? DM : DAY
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

    // Windows: tall panes along both back walls, skipping the door and the board
    const loungeCell = rooms.find(c => c.zone.props?.includes('sofa'))
    const boardCell = rooms.find(c => c.zone.props?.includes('board'))
    const tvCell = rooms.find(c => c.zone.props?.includes('tv'))
    const panesV: [number, number][] = []
    for (let v = 1.2; v + 2.6 < V - 0.6; v += 3.6) {
      // Kept clear: the whiteboard's wall, the TV, and the poster and advent calendar in the lounge
      const clear: [number, number][] = []
      if (boardCell) clear.push([boardCell.v0 + 0.8, boardCell.v1 - 0.8])
      if (tvCell) clear.push([tvCell.v0 + 1.2, tvCell.v0 + 5.4])
      if (loungeCell) clear.push([loungeCell.v1 - 7.2, loungeCell.v1 - 0.8])
      const blocked = clear.some(([a, b]) => v + 2.6 > a && v < b)
      if (!blocked) panesV.push([v, v + 2.6])
    }
    const panesU: [number, number][] = []
    for (let u = 1.2; u + 2.6 < U - 0.6; u += 3.6) {
      if (u + 2.6 > doorU - DOOR_SIDE - 2 && u < doorU + DOOR_SIDE + 9) continue
      panesU.push([u, u + 2.6])
    }
    return { top, right, front, left, SLAB, cells, rooms, lounge, panesV, panesU, boardCell, tvCell, doorU }
  }, [P, U, V, layout])

  const { top, right, front, left, SLAB, cells, rooms, lounge, panesV, panesU, boardCell, tvCell, doorU } = statics
  const garland = season ? GARLAND[season] : undefined
  const nightPane = mix(pal.pane, '#0B1222', 0.75)

  if (layer === 'labels') {
    // Why a layer of its own: the desks of the row in front rise over a pod's
    // front edge, so chips drawn on the floor would be hidden behind them
    return (
      <svg className="office-floor office-floor-labels" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} preserveAspectRatio="none" aria-hidden="true">
        {cells.map(cell => <Chip key={`c-${cell.zone.id}`} P={P} cell={cell} />)}
      </svg>
    )
  }

  return (
    <svg
      // Why by the night value and not the phase: at dusk the wash is half in, and the header must read on it
      className={`office-floor theme-${theme}${night > 0.5 ? ' is-night' : ''}`}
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
        <radialGradient id="of-lamp">
          <stop offset="0" stopColor="#FFD9A0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFD9A0" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x={0} y={0} width={STAGE_W} height={STAGE_H} fill="url(#of-ground)" />
      <rect x={0} y={0} width={STAGE_W} height={STAGE_H} className="of-night-ground" style={{ opacity: night * 0.6 }} />

      {/* The header line, in the empty corner above the left-hand wall */}
      <g className="of-header">
        <text x={64} y={92} className="of-title">{FLOOR_PLAN.title}</text>
        <text x={64} y={126} className="of-subtitle">{FLOOR_PLAN.subtitle.toUpperCase()} · {layout.desks.length} MEJA · {cells.filter(c => c.kind !== 'spare').length} RUANG</text>
      </g>

      {/* The slab: its two front faces, then its top */}
      <polygon points={pts([left, front, up(front, -SLAB), up(left, -SLAB)])} fill={pal.slabLeft} />
      <polygon points={pts([front, right, up(right, -SLAB), up(front, -SLAB)])} fill={pal.slabRight} />
      <polygon points={pts([top, right, front, left])} fill={pal.slabTop} />
      {theme === 'office' && <polygon points={pts([top, right, front, left])} fill="url(#of-ground)" opacity={0.08} />}

      {/* The back walls, their windows and the door */}
      <polygon points={pts([left, top, up(top, WALL_H), up(left, WALL_H)])} fill={pal.wallFace} />
      <polygon points={pts([top, right, up(right, WALL_H), up(top, WALL_H)])} fill={pal.wallSide} />
      {panesV.map(([v0, v1], i) => (
        <g key={`pv${i}`}>
          <WallPanelV P={P} v0={v0} v1={v1} z0={34} z1={WALL_H - 20} fill={pal.pane} stroke={pal.paneFrame} />
          <WallPanelV P={P} v0={v0} v1={v1} z0={34} z1={WALL_H - 20} fill={nightPane} className="of-night-pane" />
        </g>
      ))}
      {panesU.map(([u0, u1], i) => (
        <g key={`pu${i}`}>
          <WallPanelU P={P} u0={u0} u1={u1} z0={34} z1={WALL_H - 20} fill={pal.pane} stroke={pal.paneFrame} />
          <WallPanelU P={P} u0={u0} u1={u1} z0={34} z1={WALL_H - 20} fill={nightPane} className="of-night-pane" />
        </g>
      ))}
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
      <g style={{ opacity: 0.45 + 0.55 * night }} className="of-lamps">
        {cells.filter(c => c.kind !== 'spare').map(c => {
          const m = toStage(P, (c.u0 + c.u1) / 2, (c.v0 + c.v1) / 2)
          return <ellipse key={c.zone.id} cx={m.x} cy={m.y} rx={210} ry={105} fill="url(#of-lamp)" />
        })}
      </g>
      <style>{`.office-floor .of-night-pane { opacity: ${night}; }`}</style>
    </svg>
  )
}
