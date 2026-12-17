import { JobError } from './errors'

/**
 * Five-field cron (SPE-47629): minute hour day-of-month month
 * day-of-week. Supports `*`, values, ranges (`a-b`), steps
 * (`*\/n`, `a-b/n`) and comma lists. Day-of-week 0 and 7 are both
 * Sunday. Matching follows the classic cron rule: when BOTH
 * day-of-month and day-of-week are restricted, a day matches if
 * EITHER does; when one is `*`, the other decides alone. Times
 * are interpreted in the local timezone of the `Date` values.
 */
export interface CronSchedule {
  readonly expression: string
  matches(date: Date): boolean
}

interface FieldSpec {
  min: number
  max: number
  sundayAlias?: boolean
}

const FIELDS: Array<{ name: string; spec: FieldSpec }> = [
  { name: 'minute', spec: { min: 0, max: 59 } },
  { name: 'hour', spec: { min: 0, max: 23 } },
  { name: 'day-of-month', spec: { min: 1, max: 31 } },
  { name: 'month', spec: { min: 1, max: 12 } },
  { name: 'day-of-week', spec: { min: 0, max: 7, sundayAlias: true } },
]

function parseField(raw: string, fieldName: string, spec: FieldSpec): Set<number> {
  const values = new Set<number>()
  for (const part of raw.split(',')) {
    const stepSplit = part.split('/')
    if (stepSplit.length > 2 || stepSplit[0] === '') {
      throw new JobError('invalid_cron', `Malformed cron field "${part}" in ${fieldName}`)
    }
    const base = stepSplit[0] as string
    const step = stepSplit.length === 2 ? Number(stepSplit[1]) : 1
    if (!Number.isInteger(step) || step < 1) {
      throw new JobError('invalid_cron', `Bad step in cron field "${part}" (${fieldName})`)
    }
    let lo: number
    let hi: number
    if (base === '*') {
      lo = spec.min
      hi = spec.max
    } else if (base.includes('-')) {
      const [a, b] = base.split('-')
      if (a === '' || b === '' || base.split('-').length !== 2) {
        throw new JobError('invalid_cron', `Malformed range in cron field "${part}" (${fieldName})`)
      }
      lo = Number(a)
      hi = Number(b)
    } else {
      lo = Number(base)
      hi = stepSplit.length === 2 ? spec.max : lo
    }
    if (
      !Number.isInteger(lo) ||
      !Number.isInteger(hi) ||
      lo < spec.min ||
      hi > spec.max ||
      lo > hi
    ) {
      throw new JobError(
        'invalid_cron',
        `Value out of range in cron field "${part}" (${fieldName}: ${spec.min}-${spec.max})`,
      )
    }
    for (let value = lo; value <= hi; value += step) {
      values.add(spec.sundayAlias && value === 7 ? 0 : value)
    }
  }
  return values
}

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) {
    throw new JobError(
      'invalid_cron',
      `Cron expressions have exactly 5 fields, got ${parts.length}: "${expression}"`,
    )
  }
  const sets = parts.map((part, index) => {
    const field = FIELDS[index] as { name: string; spec: FieldSpec }
    return parseField(part, field.name, field.spec)
  })
  const [minutes, hours, dom, months, dow] = sets as [
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
  ]
  // A field is restricted only when its value set is a proper subset
  // of the full range: `*/1` and `1-31` cover every value, so they
  // behave like `*` for the OR rule even though they are not spelled `*`.
  const domRestricted = dom.size < 31
  const dowRestricted = dow.size < 7
  return {
    expression,
    matches(date: Date): boolean {
      if (!minutes.has(date.getMinutes()) || !hours.has(date.getHours())) {
        return false
      }
      if (!months.has(date.getMonth() + 1)) {
        return false
      }
      const domHit = dom.has(date.getDate())
      const dowHit = dow.has(date.getDay())
      if (domRestricted && dowRestricted) {
        return domHit || dowHit
      }
      if (domRestricted) {
        return domHit
      }
      if (dowRestricted) {
        return dowHit
      }
      return true
    },
  }
}

/**
 * The next minute boundary strictly after `from` at which the
 * schedule matches. Searches a full leap cycle (4 years + a day)
 * ahead: a Feb-29-only schedule created just after a leap day is
 * almost 4 years from its next occurrence, and a shorter window
 * made `schedule()` throw for it and turned the firing pass into
 * a poison pill after every Feb-29 firing. Throws `no_next_time`
 * beyond the leap cycle (only schedules that can never match,
 * e.g. Feb 30, get there).
 */
export function nextCronTime(expression: string | CronSchedule, from: Date): Date {
  const schedule = typeof expression === 'string' ? parseCron(expression) : expression
  const cursor = new Date(from.getTime())
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)
  const deadline = cursor.getTime() + (4 * 366 + 1) * 24 * 60 * 60 * 1000
  while (cursor.getTime() <= deadline) {
    if (schedule.matches(cursor)) {
      return new Date(cursor.getTime())
    }
    cursor.setMinutes(cursor.getMinutes() + 1)
  }
  throw new JobError(
    'no_next_time',
    `No time matching "${schedule.expression}" within a leap cycle after ${from.toISOString()}`,
  )
}
