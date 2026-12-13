import { describe, expect, it } from '@rstest/core'
import type { PoolStats } from '@swcstudio/multithreading'
import {
  backendLabel,
  controlsLive,
  emptyHudNotes,
  failureNote,
  formatPoolStats,
  formatStepMs,
  formatThreads,
  recoveredNotes,
  standingNote,
  visibleNote,
} from '../src/telemetry'

const stats: PoolStats = {
  threads: 8,
  queueDepth: 0,
  active: 1,
  submitted: 120,
  completed: 119,
  failed: 0,
  cancelled: 0,
}

describe('telemetry formatting', () => {
  it('formats step times and the pre-beat placeholder', () => {
    expect(formatStepMs(12.34)).toBe('12.3 ms')
    expect(formatStepMs(0)).toBe('—')
    expect(formatStepMs(null)).toBe('—')
    expect(formatStepMs(undefined)).toBe('—')
  })

  it('labels the backends honestly', () => {
    expect(backendLabel('pool')).toBe('pool (showcase-field)')
    expect(backendLabel('fallback')).toBe('main-thread fallback')
  })

  it('formats pool stats and threads, with placeholders before measurement', () => {
    expect(formatPoolStats(null)).toBe('not yet measured')
    expect(formatPoolStats(stats)).toBe(
      'submitted 120 · completed 119 · failed 0 · active 1 · depth 0',
    )
    expect(formatThreads(null)).toBe('—')
    expect(formatThreads(stats)).toBe('8')
  })
})

describe('HUD note slots (F-21)', () => {
  it('recovery clears only the failure slot — the standing note survives', () => {
    let notes = standingNote(emptyHudNotes(), 'Low-power device signals — stepped down.')
    notes = failureNote(notes, 'Cube beat failed (boom) — keeping the last good frame.')
    expect(visibleNote(notes)).toBe('Cube beat failed (boom) — keeping the last good frame.')
    notes = recoveredNotes(notes)
    expect(notes.failure).toBe(null)
    expect(notes.standing).toBe('Low-power device signals — stepped down.')
    expect(visibleNote(notes)).toBe('Low-power device signals — stepped down.')
  })

  it('shows the standing note when no failure is live, and null when both slots are empty', () => {
    expect(visibleNote(emptyHudNotes())).toBe(null)
    const notes = standingNote(emptyHudNotes(), 'Web Workers unavailable — fallback.')
    expect(visibleNote(notes)).toBe('Web Workers unavailable — fallback.')
    expect(visibleNote(recoveredNotes(notes))).toBe('Web Workers unavailable — fallback.')
  })
})

describe('controlsLive (F-24)', () => {
  it('is live only in the ready, full-motion state', () => {
    expect(controlsLive('ready', false)).toBe(true)
    expect(controlsLive('ready', true)).toBe(false)
    expect(controlsLive('loading', false)).toBe(false)
    expect(controlsLive('no-webgl', false)).toBe(false)
    expect(controlsLive('failed', false)).toBe(false)
  })
})
