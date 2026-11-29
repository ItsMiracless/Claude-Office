/**
 * officeLight.ts - how light the office is, from the local clock.
 *
 * AUTO follows the real time of day on the viewer's own clock: a dawn glow
 * from 05:00, full daylight from 06:30 (the pendant lamps off), a low orange
 * sun from 15:30, dusk from 17:30 and night from 19:00 (the city's windows
 * lit, the lamps on with warm pools on the floor). Every value ramps over
 * the minutes between, so a page refreshed once a minute changes gently.
 * DAY and NIGHT lock the look (the title bar's button, src/settings.ts).
 *
 * Why fixed hours and not sunrise maths: the office is in Indonesia, near
 * the equator, where the sun rises and sets at about the same time all year
 * (src/daylight.ts estimates for London).
 */

import type { DayPhase } from './daylight'
import type { DayNightMode } from './settings'

export interface OfficeLight {
  phase: DayPhase
  /** 0 full day ... 1 full night: the night art, the dark palette, the lit city */
  night: number
  /** 0 ... 1: the pink-peach morning sky */
  dawn: number
  /** 0 ... 1: the low orange afternoon sun and the sunset */
  dusk: number
  /** 0 ... 1: how brightly the pendant lamps and their pools on the floor burn */
  lamps: number
}

/** The hours (local, decimal) each part of the day starts */
export const HOURS = {
  dawn: 5,
  morning: 6.5,
  afternoon: 11,
  evening: 15.5,
  dusk: 17.5,
  night: 19,
} as const

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
/** 0 before a, 1 after b, eased between */
const ramp = (h: number, a: number, b: number) => { const t = clamp01((h - a) / (b - a)); return t * t * (3 - 2 * t) }
/** 0 outside [a, d], 1 between b and c, eased on both sides */
const hump = (h: number, a: number, b: number, c: number, d: number) => Math.min(ramp(h, a, b), 1 - ramp(h, c, d))

/**
 * The office's light at a moment.
 * @param date the moment (its local hours and minutes are used)
 */
export function lightAt(date: Date): OfficeLight {
  const h = date.getHours() + date.getMinutes() / 60
  const phase: DayPhase = h < HOURS.dawn ? 'night'
    : h < HOURS.morning ? 'dawn'
    : h < HOURS.afternoon ? 'morning'
    : h < HOURS.evening ? 'afternoon'
    : h < HOURS.dusk ? 'evening'
    : h < HOURS.night ? 'dusk'
    : 'night'
  // Night falls off across dawn and comes back across dusk
  const night = h < 12 ? 1 - ramp(h, HOURS.dawn, HOURS.morning) : ramp(h, HOURS.dusk, HOURS.night)
  const dawn = hump(h, HOURS.dawn, HOURS.dawn + 1, HOURS.morning, HOURS.morning + 1)
  const dusk = hump(h, HOURS.evening, HOURS.dusk + 0.25, HOURS.dusk + 0.75, HOURS.night)
  // The lamps go on as the light goes: off by mid-morning, half on in a golden afternoon
  const lamps = clamp01(Math.max(night, 0.5 * dusk, 0.6 * (1 - ramp(h, HOURS.morning, HOURS.morning + 1.5)) * (h < 12 ? 1 : 0)))
  return { phase, night: round3(night), dawn: round3(dawn), dusk: round3(dusk), lamps: round3(lamps) }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

/** What a locked mode shows */
const LOCKED: Record<'day' | 'night', OfficeLight> = {
  day: { phase: 'morning', night: 0, dawn: 0, dusk: 0, lamps: 0 },
  night: { phase: 'night', night: 1, dawn: 0, dusk: 0, lamps: 1 },
}

/**
 * The light the office shows for the viewer's choice: the clock's in AUTO, or locked.
 * @param mode the title bar's choice (src/settings.ts readDayNightMode)
 * @param date the moment, for AUTO
 */
export function officeLight(mode: DayNightMode, date: Date): OfficeLight {
  return mode === 'auto' ? lightAt(date) : LOCKED[mode]
}

/** The title bar's button steps AUTO, then DAY (light), then NIGHT (dark), then back to AUTO */
export function nextDayNightMode(mode: DayNightMode): DayNightMode {
  return mode === 'auto' ? 'day' : mode === 'day' ? 'night' : 'auto'
}

/**
 * A fixed clock for previews and screenshots: `?clock=17:45` shows the office at
 * a quarter to six; anything else (or nothing) is the real time.
 */
export function previewClock(search: string, now = new Date()): Date {
  const m = /^(\d{1,2}):(\d{2})$/.exec(new URLSearchParams(search).get('clock') ?? '')
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return now
  const d = new Date(now)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  return d
}
