/**
 * floorPlan.test.ts - the code-drawn office (src/floorPlan.ts): every desk,
 * route and label comes out of the plan's data, and the layout stays sound
 * when a pod is added.
 */
import { describe, expect, it } from 'vitest'
import {
  buildOfficeLayout, FLOOR_PLAN, OFFICE_LAYOUT, BOSS, CLAUDE, GUEST,
  staffDeskSpotId, zoneOfAgentType, chipAnchor, reservedDeskIds, spriteBoxes, type FloorPlanConfig, type OfficeLayout, type ChipPlace,
} from '../src/floorPlan'
import { ROOMS, ROOM_IDS } from '../src/rooms'
import { findWaypointPath } from '../src/agentManager'
import DEFAULT_ROSTER from '../shared/resident-staff.json'

const inside = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
  // The floor is a parallelogram: test with the cross product along each edge
  let sign = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    if (Math.abs(c) < 1e-9) continue
    if (sign === 0) sign = Math.sign(c)
    else if (Math.sign(c) !== sign) return false
  }
  return true
}

function sound(layout: OfficeLayout) {
  const ids = layout.agentSpots.map(s => s.id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const s of layout.agentSpots) expect(inside(s, layout.walkableArea), s.id).toBe(true)
  for (const w of layout.waypoints) expect(inside(w, layout.walkableArea), w.id).toBe(true)
  // Symmetric and connected from the door
  const byId = new Map(layout.waypoints.map(w => [w.id, w]))
  for (const w of layout.waypoints) for (const c of w.connections) expect(byId.get(c)!.connections, `${c} -> ${w.id}`).toContain(w.id)
  const seen = new Set(['W-door'])
  const queue = ['W-door']
  while (queue.length) for (const n of byId.get(queue.shift()!)!.connections) if (!seen.has(n)) { seen.add(n); queue.push(n) }
  expect(seen.size).toBe(layout.waypoints.length)
  // Every spot is a stop of the walk, so a walk ends on it exactly
  for (const s of layout.agentSpots) {
    const path = findWaypointPath(layout.entryPoint.x, layout.entryPoint.y, s.x, s.y, layout.waypoints)
    expect(path.length, s.id).toBeGreaterThan(0)
  }
}

function inPods(layout: OfficeLayout) {
  const P = layout.projection
  for (const d of layout.desks) {
    const cell = layout.cells.find(c => c.zone.id === d.zoneId)!
    const spot = layout.agentSpots.find(s => s.id === d.spotId)!
    const corner = (u: number, v: number) => {
      const x = P.x0 + 2 * P.a * (u - v), y = P.y0 + P.a * (u + v)
      return { x: (x / 1508) * 100, y: (y / 1126) * 100 }
    }
    // A little slack: a sitter's feet may reach the pod's edge
    const poly = [corner(cell.u0 - 1, cell.v0 - 1), corner(cell.u1 + 1, cell.v0 - 1), corner(cell.u1 + 1, cell.v1 + 1), corner(cell.u0 - 1, cell.v1 + 1)]
    expect(inside(spot, poly), `${d.spotId} in ${d.zoneId}`).toBe(true)
  }
}

describe('the floor plan', () => {
  it('the corridor door is easy to hit: at least 44 px wide, and no hotspot lies over it', () => {
    const door = ROOMS['main-office'].connections.find(c => c.toRoom === 'corridor')!.door!
    // 44 px of the 754 px stage
    expect(door.w).toBeGreaterThanOrEqual((44 / 754) * 100)
    // FurnitureRenderer draws a hotspot 6 % wide and 8 % high round its point
    for (const f of OFFICE_LAYOUT.furniture.filter(f => f.type === 'hotspot')) {
      const apart = f.x + 3 <= door.x || f.x - 3 >= door.x + door.w || f.y + 4 <= door.y || f.y - 4 >= door.y + door.h
      expect(apart, f.id).toBe(true)
    }
  })

  it('has the rooms and pods Irvin approved, in order, from the data', () => {
    expect(FLOOR_PLAN.rooms.map(r => r.id)).toEqual(['lounge', 'manager', 'owner'])
    expect(FLOOR_PLAN.pods.map(p => p.id)).toEqual(['pajak', 'airbnb', 'website', 'tools', 'tamu', 'tm-property'])
    const zone = (id: string) => [...FLOOR_PLAN.rooms, ...FLOOR_PLAN.pods].find(z => z.id === id)!
    expect(zone('pajak').desks).toEqual(['pajak-analis-data', 'pajak-riset-regulasi', 'pajak-sp2dk-pemeriksaan', 'penerjemah-pajak'])
    expect(zone('airbnb').desks).toEqual(['airbnb-analis', 'penerjemah-airbnb'])
    expect(zone('website').desks).toEqual(['website-maintainer', 'ui-ux-designer', 'backend-senior-engineer', 'qa-security-reviewer'])
    expect(zone('tools').desks).toEqual(['researcher', 'tools-officer', 'properti-riset-pasar'])
    expect(zone('manager').desks).toContain('elaine')
    expect(zone('owner').desks).toEqual([BOSS])
    expect(zone('tamu').desks.every(d => d === GUEST)).toBe(true)
    // TM Property: Nadia, Kevin and Mira, in a glass-walled room of their own
    expect(zone('tm-property').desks).toEqual(['properti-designer', 'properti-engineer', 'properti-konten'])
    expect(zone('tm-property').walled).toBe(true)
    expect(zoneOfAgentType('properti-konten')).toBe('tm-property')
    expect(staffDeskSpotId('properti-designer')).toBe('desk-properti-designer')
    // The six pods fill two rows: no empty slot left
    expect(OFFICE_LAYOUT.cells.some(c => c.kind === 'spare')).toBe(false)
  })

  it('every staff member on the roster has a desk in its division', () => {
    for (const m of DEFAULT_ROSTER) {
      const id = staffDeskSpotId(m.agentType)
      expect(id, m.agentType).toBe(`desk-${m.agentType}`)
      expect(ROOMS['main-office'].agentSpots.some(s => s.id === id)).toBe(true)
    }
    expect(zoneOfAgentType('pajak-sp2dk-pemeriksaan')).toBe('pajak')
    expect(zoneOfAgentType('penerjemah-airbnb')).toBe('airbnb')
    expect(zoneOfAgentType('qa-security-reviewer')).toBe('website')
    expect(zoneOfAgentType('tools-officer')).toBe('tools')
    // Anybody else is a guest
    expect(zoneOfAgentType('general-purpose')).toBe('tamu')
    expect(zoneOfAgentType(undefined)).toBe('tamu')
  })

  it('keeps the old numbering where the reducer looks: the boss spot-1, the Claude spot-2, hot desks next', () => {
    const desks = OFFICE_LAYOUT.agentSpots.filter(s => s.type === 'desk').map(s => s.id)
    expect(desks.slice(0, 6)).toEqual(['spot-1', 'spot-2', 'spot-3', 'spot-4', 'spot-5', 'spot-6'])
    expect(OFFICE_LAYOUT.desks.find(d => d.spotId === 'spot-1')!.zoneId).toBe('owner')
    expect(OFFICE_LAYOUT.desks.find(d => d.spotId === 'spot-2')!.owner).toBe(CLAUDE)
    expect(reservedDeskIds().has('spot-3')).toBe(false)
    expect(reservedDeskIds().has('desk-elaine')).toBe(true)
    // What the reducer and the boss's errands look up by kind or id
    const types = OFFICE_LAYOUT.agentSpots.map(s => s.type)
    for (const t of ['coffee', 'water', 'filing', 'printer', 'door'] as const) expect(types).toContain(t)
    const furniture = OFFICE_LAYOUT.furniture.map(f => f.id)
    for (const id of ['coffee', 'filing-1', 'printer-1', 'water-cooler', 'bell', 'kanban-board', 'tv-monitor', 'ship-it-poster', 'fire-extinguisher', 'plant-1', 'plant-5']) {
      expect(furniture, id).toContain(id)
    }
    for (const id of Object.keys(OFFICE_LAYOUT.errands)) expect(inside(OFFICE_LAYOUT.errands[id], OFFICE_LAYOUT.walkableArea), id).toBe(true)
    // Each desk spot works at a desk of its own
    expect(new Set(Object.values(OFFICE_LAYOUT.spotDesk)).size).toBe(Object.keys(OFFICE_LAYOUT.spotDesk).length)
  })

  it('is sound: unique spots, all on the floor, one connected two-way walking graph', () => {
    sound(OFFICE_LAYOUT)
    // And the office in ROOMS is this layout
    expect(ROOMS['main-office'].agentSpots).toBe(OFFICE_LAYOUT.agentSpots)
    const ids = ROOM_IDS.flatMap(id => ROOMS[id].agentSpots.map(s => s.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('a desk spot sits inside the floor of its own pod', () => {
    inPods(OFFICE_LAYOUT)
  })

  it('a glass-walled pod keeps its desks clear of its back and front glass', () => {
    // Irvin: Nadia's desk stood through the TM Property room's back glass (it was 4 units in)
    const P = OFFICE_LAYOUT.projection
    for (const d of OFFICE_LAYOUT.desks) {
      const cell = OFFICE_LAYOUT.cells.find(c => c.zone.id === d.zoneId)!
      if (cell.kind !== 'pod' || !cell.zone.walled) continue
      const f = OFFICE_LAYOUT.furniture.find(x => x.id === d.deskId)!
      const X = (f.x / 100) * 1508 - P.x0, Y = (f.y / 100) * 1126 - P.y0
      const u = (Y / P.a + X / (2 * P.a)) / 2
      const v = (Y / P.a - X / (2 * P.a)) / 2
      expect(u - cell.u0, `${d.deskId} in ${d.zoneId}: back glass`).toBeGreaterThanOrEqual(5)
      // The front glass has a doorway 1.4 units either side of the middle (OfficeFloor.tsx GlassWalls)
      const inDoorway = Math.abs(v - (cell.v0 + cell.v1) / 2) < 1.4
      if (!inDoorway) expect(cell.u1 - u, `${d.deskId} in ${d.zoneId}: front glass`).toBeGreaterThanOrEqual(1)
    }
  })

  it("hangs the lounge's name chip on its side, off the aisle the Pajak pod's desks reach into", () => {
    const lounge = OFFICE_LAYOUT.cells.find(c => c.zone.id === 'lounge')!
    expect(chipAnchor(lounge).v).toBe(lounge.v1)
    // Every other zone keeps its chip in the middle of its front edge
    for (const c of OFFICE_LAYOUT.cells.filter(c => c.zone.id !== 'lounge')) {
      expect(chipAnchor(c)).toEqual({ u: c.u1, v: (c.v0 + c.v1) / 2 })
    }
  })

  it('hangs every name chip clear of every desk, chair, plant, sitter and name tag, and of each other', () => {
    // QA: Manager · Elaine, Ruang Irvin, AirBNB and Website lay over desks (up to 861 px²)
    const check = (layout: OfficeLayout) => {
      const boxes = spriteBoxes(layout.furniture, layout.agentSpots, layout.spriteScale)
      const named = layout.cells.filter(c => c.zone.label)
      expect(layout.chips.map(c => c.zoneId).sort()).toEqual(named.map(c => c.zone.id).sort())
      const box = (c: ChipPlace) => ({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h })
      const hit = (a: { x0: number; y0: number; x1: number; y1: number }, b: typeof a) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0)
      for (const c of layout.chips) {
        expect(c.clear, `${c.zoneId} found a clear place`).toBe(true)
        for (const o of boxes) expect(hit(box(c), o), `${c.zoneId} over a sprite at ${o.x0.toFixed(0)},${o.y0.toFixed(0)}`).toBe(false)
        for (const d of layout.chips) if (d !== c) expect(hit(box(c), box(d)), `${c.zoneId} over ${d.zoneId}`).toBe(false)
        // On the stage, and hung from its own zone or the aisle right beside it
        expect(c.x).toBeGreaterThanOrEqual(0)
        expect(c.x + c.w).toBeLessThanOrEqual(1508)
        const cell = layout.cells.find(x => x.zone.id === c.zoneId)!
        expect(c.anchor.u).toBeGreaterThanOrEqual(cell.u0)
        expect(c.anchor.u).toBeLessThanOrEqual(cell.u1 + 3.8)
        expect(c.anchor.v).toBeGreaterThanOrEqual(cell.v0 - 1.5)
        expect(c.anchor.v).toBeLessThanOrEqual(cell.v1 + 1.5)
      }
    }
    check(OFFICE_LAYOUT)
  })

  it('grows by itself when a pod is added', () => {
    // A seventh pod starts a new row, the rest of it a free slot
    const seven = buildOfficeLayout({ ...FLOOR_PLAN, pods: [...FLOOR_PLAN.pods, { id: 'x', label: 'X', tone: 'rose', desks: ['x-1', 'x-2'] }] })
    expect(seven.cells.filter(c => c.kind === 'spare')).toHaveLength(2)
    expect(seven.desks.filter(d => d.zoneId === 'x').map(d => d.spotId)).toEqual(['desk-x-1', 'desk-x-2'])
    sound(seven)
    inPods(seven)
    expect(Math.max(...seven.cells.map(c => c.row))).toBe(3)
    // ...and draws its sprites smaller to fit
    expect(seven.spriteScale).toBeLessThan(OFFICE_LAYOUT.spriteScale)
  })
})
