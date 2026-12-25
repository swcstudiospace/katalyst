import { describe, expect, it } from '@rstest/core'
import { JobError, nextCronTime, parseCron } from '../src/index'

describe('parseCron', () => {
  it('rejects malformed expressions', () => {
    expect(() => parseCron('* * * *')).toThrow(JobError)
    expect(() => parseCron('* * * * * *')).toThrow(JobError)
    expect(() => parseCron('61 * * * *')).toThrow(JobError)
    expect(() => parseCron('* * * * 8')).toThrow(JobError)
    expect(() => parseCron('*/0 * * * *')).toThrow(JobError)
    expect(() => parseCron('x * * * *')).toThrow(JobError)
  })

  it('matches steps, ranges and lists', () => {
    const schedule = parseCron('*/15 9-17 * * 1,3,5')
    // Monday 2026-01-05 10:15 — inside the window.
    expect(schedule.matches(new Date(2026, 0, 5, 10, 15))).toBe(true)
    // Monday 10:16 — not a step minute.
    expect(schedule.matches(new Date(2026, 0, 5, 10, 16))).toBe(false)
    // Tuesday 2026-01-06 10:15 — not a listed weekday.
    expect(schedule.matches(new Date(2026, 0, 6, 10, 15))).toBe(false)
    // Monday 08:15 — outside the hour range.
    expect(schedule.matches(new Date(2026, 0, 5, 8, 15))).toBe(false)
  })

  it('applies the dom/dow OR rule when both are restricted', () => {
    const schedule = parseCron('0 0 13 * 5')
    // Friday 2026-02-13 — both hit.
    expect(schedule.matches(new Date(2026, 1, 13, 0, 0))).toBe(true)
    // Friday 2026-02-20 — weekday only.
    expect(schedule.matches(new Date(2026, 1, 20, 0, 0))).toBe(true)
    // Sunday 2026-04-13 — day-of-month only.
    expect(schedule.matches(new Date(2026, 3, 13, 0, 0))).toBe(true)
    // Monday 2026-02-16 — neither.
    expect(schedule.matches(new Date(2026, 1, 16, 0, 0))).toBe(false)
  })

  it('treats 0 and 7 as Sunday', () => {
    const sunday = new Date(2026, 0, 4, 12, 0) // a Sunday
    expect(parseCron('0 12 * * 0').matches(sunday)).toBe(true)
    expect(parseCron('0 12 * * 7').matches(sunday)).toBe(true)
  })
})

describe('nextCronTime', () => {
  it('finds the next step boundary strictly after from', () => {
    const next = nextCronTime('*/15 * * * *', new Date(2026, 0, 5, 10, 7, 42))
    expect(next).toEqual(new Date(2026, 0, 5, 10, 15, 0))
  })

  it('rolls over hours, days and months', () => {
    expect(nextCronTime('0 9 * * *', new Date(2026, 0, 5, 9, 0, 0))).toEqual(
      new Date(2026, 0, 6, 9, 0, 0),
    )
    expect(nextCronTime('0 0 1 * *', new Date(2026, 0, 15, 12, 0))).toEqual(
      new Date(2026, 1, 1, 0, 0, 0),
    )
  })

  it('finds leap day within the search window', () => {
    expect(nextCronTime('0 0 29 2 *', new Date(2027, 5, 1))).toEqual(new Date(2028, 1, 29, 0, 0))
  })
})

describe('fix-forward: cron regressions', () => {
  it('finds a leap day almost a full leap cycle out (F1)', () => {
    // From just after the 2028 leap day, the next Feb 29 is 2032 —
    // far beyond the old 366-day search window, which threw.
    expect(nextCronTime('0 0 29 2 *', new Date(2028, 2, 1))).toEqual(new Date(2032, 1, 29, 0, 0))
  })

  it('rejects a leading-dash field instead of parsing it as a range from the minimum (F15)', () => {
    expect(() => parseCron('-5 * * * *')).toThrow(JobError)
    expect(() => parseCron('5- * * * *')).toThrow(JobError)
    expect(() => parseCron('* * * * -1')).toThrow(JobError)
  })

  it('treats */1 as unrestricted for the dom/dow OR rule (F14)', () => {
    // dom is */1 (every day) but NOT restricted, so the Friday
    // day-of-week alone decides — the old code counted */1 as
    // restricted and the OR rule made every day match.
    const schedule = parseCron('0 0 */1 * 5')
    // Monday 2026-02-16 — not a Friday.
    expect(schedule.matches(new Date(2026, 1, 16, 0, 0))).toBe(false)
    // Friday 2026-02-20.
    expect(schedule.matches(new Date(2026, 1, 20, 0, 0))).toBe(true)
    // Mirror image: dow */1 unrestricted, dom decides alone.
    const byDom = parseCron('0 0 13 * */1')
    expect(byDom.matches(new Date(2026, 1, 13, 0, 0))).toBe(true)
    expect(byDom.matches(new Date(2026, 1, 14, 0, 0))).toBe(false)
  })
})

describe('nextCronTime when clocks fall back', () => {
  // America/New_York repeats 01:00-01:59 on 2026-11-01: EDT from 05:00Z, EST from 06:00Z.
  const inNewYork = (run: () => void) => {
    const previous = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      run()
    } finally {
      if (previous === undefined) {
        delete process.env.TZ
      } else {
        process.env.TZ = previous
      }
    }
  }

  it('stays after `from` inside the repeated hour', () => {
    inNewYork(() => {
      expect(nextCronTime('* * * * *', new Date('2026-11-01T06:30:00Z'))).toEqual(
        new Date('2026-11-01T06:31:00Z'),
      )
    })
  })

  it('runs a fixed-time schedule once', () => {
    inNewYork(() => {
      expect(nextCronTime('30 1 * * *', new Date('2026-11-01T05:30:00Z'))).toEqual(
        new Date('2026-11-02T06:30:00Z'),
      )
    })
  })
})
