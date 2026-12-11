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
  const domRestricted = (parts[2] as string) !== '*'
  const dowRestricted = (parts[4] as string) !== '*'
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
 * schedule matches. Searches at most ~1 year ahead (leap-day-only
 * schedules need the room); throws `no_next_time` beyond that.
 */
export function nextCronTime(expression: string | CronSchedule, from: Date): Date {
  const schedule = typeof expression === 'string' ? parseCron(expression) : expression
  const cursor = new Date(from.getTime())
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)
  const deadline = cursor.getTime() + 366 * 24 * 60 * 60 * 1000
  while (cursor.getTime() <= deadline) {
    if (schedule.matches(cursor)) {
      return new Date(cursor.getTime())
    }
    cursor.setMinutes(cursor.getMinutes() + 1)
  }
  throw new JobError(
    'no_next_time',
    `No time matching "${schedule.expression}" within a year after ${from.toISOString()}`,
  )
}
