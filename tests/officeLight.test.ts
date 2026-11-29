/**
 * officeLight.test.ts - the office's light follows the local clock in AUTO
 * (src/officeLight.ts), and DAY / NIGHT lock it whatever the time.
 */
import { describe, expect, it } from 'vitest'
import { lightAt, officeLight, nextDayNightMode, previewClock, HOURS } from '../src/officeLight'
import { readDayNightMode, saveDayNightMode, type PrefStorage } from '../src/settings'

const at = (h: number, m = 0) => { const d = new Date(2026, 10, 29); d.setHours(h, m, 0, 0); return d }

describe('the light by the clock (AUTO)', () => {
  it('names the part of the day at each boundary', () => {
    expect(lightAt(at(4, 59)).phase).toBe('night')
    expect(lightAt(at(5, 0)).phase).toBe('dawn')
    expect(lightAt(at(6, 29)).phase).toBe('dawn')
    expect(lightAt(at(6, 30)).phase).toBe('morning')
    expect(lightAt(at(10, 59)).phase).toBe('morning')
    expect(lightAt(at(11, 0)).phase).toBe('afternoon')
    expect(lightAt(at(15, 29)).phase).toBe('afternoon')
    expect(lightAt(at(15, 30)).phase).toBe('evening')
    expect(lightAt(at(17, 30)).phase).toBe('dusk')
    expect(lightAt(at(18, 59)).phase).toBe('dusk')
    expect(lightAt(at(19, 0)).phase).toBe('night')
    expect(lightAt(at(23, 59)).phase).toBe('night')
  })

  it('is dark at night with the lamps on, bright at noon with the lamps off', () => {
    expect(lightAt(at(2))).toMatchObject({ night: 1, lamps: 1, dawn: 0, dusk: 0 })
    expect(lightAt(at(21))).toMatchObject({ night: 1, lamps: 1 })
    expect(lightAt(at(12, 30))).toMatchObject({ night: 0, lamps: 0, dawn: 0, dusk: 0 })
  })

  it('glows at dawn and at sunset', () => {
    expect(lightAt(at(6)).dawn).toBeGreaterThan(0.8)
    expect(lightAt(at(17, 45)).dusk).toBe(1)
    expect(lightAt(at(17, 45)).lamps).toBeGreaterThanOrEqual(0.5)
  })

  it('changes gently: never more than a few percent from one minute to the next', () => {
    let prev = lightAt(at(0))
    for (let m = 1; m < 24 * 60; m++) {
      const now = lightAt(at(Math.floor(m / 60), m % 60))
      for (const k of ['night', 'dawn', 'dusk', 'lamps'] as const) expect(Math.abs(now[k] - prev[k]), `${k} at ${m} min`).toBeLessThan(0.04)
      prev = now
    }
  })

  it('night falls across dusk and lifts across dawn', () => {
    expect(lightAt(at(HOURS.dusk)).night).toBe(0)
    expect(lightAt(at(18, 15)).night).toBeGreaterThan(0.3)
    expect(lightAt(at(18, 15)).night).toBeLessThan(0.7)
    expect(lightAt(at(HOURS.night)).night).toBe(1)
    expect(lightAt(at(HOURS.dawn)).night).toBe(1)
    expect(lightAt(at(6, 30)).night).toBe(0)
  })
})

describe('the title bar toggle', () => {
  it('steps AUTO, DAY (light), NIGHT (dark), back to AUTO', () => {
    expect(nextDayNightMode('auto')).toBe('day')
    expect(nextDayNightMode('day')).toBe('night')
    expect(nextDayNightMode('night')).toBe('auto')
  })

  it('DAY and NIGHT lock the look whatever the clock says; AUTO follows it again', () => {
    expect(officeLight('day', at(23))).toMatchObject({ night: 0, lamps: 0 })
    expect(officeLight('night', at(12))).toMatchObject({ night: 1, lamps: 1, phase: 'night' })
    expect(officeLight('auto', at(23))).toEqual(lightAt(at(23)))
    expect(officeLight('auto', at(12))).toEqual(lightAt(at(12)))
  })

  it('remembers the choice per viewer, and falls back to AUTO when storage is blocked', () => {
    const map = new Map<string, string>()
    const store: PrefStorage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v) } }
    saveDayNightMode('night', store)
    expect(readDayNightMode(store)).toBe('night')
    const blocked: PrefStorage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(() => saveDayNightMode('day', blocked)).not.toThrow()
    expect(readDayNightMode(blocked)).toBe('auto')
  })
})

describe('?clock= for previews', () => {
  it('pins the clock to a valid HH:MM and ignores anything else', () => {
    const now = at(9, 15)
    expect(previewClock('?clock=17:45', now).getHours()).toBe(17)
    expect(previewClock('?clock=17:45', now).getMinutes()).toBe(45)
    expect(previewClock('?clock=25:00', now)).toBe(now)
    expect(previewClock('?clock=abc', now)).toBe(now)
    expect(previewClock('', now)).toBe(now)
  })
})
