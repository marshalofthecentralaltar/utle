// The string tables are data (round 13, EDGES): et.ts and en.ts hold every line, and a line that
// takes values is a Template here. stringsFrom() turns a table into the Strings the product reads,
// so a line's logic (a choice, a plural, a list) is written once for both languages.

import type { Strings } from './types.ts'
import { browserDoing, browserDone, browserFailed } from './doing.ts'
import type { DoingLines } from './doing.ts'

/**
 * A line that takes values, in the order of the function it becomes. In `fill`, `{0}` is the first
 * value as text, `{0.name}` a field of it, and `{0?yes|no}` (or `{0.field?yes|no}`) says yes when it
 * is set and no when it is not (empty, zero, false, missing).
 */
export interface Template {
  fill: string
  /** Said instead of fill when the value numbered `when` (default 0) is not set; filled the same way. */
  else?: string
  when?: number
  /** Said instead when the first value is 1 (a plural). */
  one?: string
  /** The first value said as this word (a kind, a mark); a value not here is said as it is. */
  map?: Readonly<Record<string, string>>
  /** The first value is a list: each item as `each` ({0} the item, {1} its number from 1), joined by sep, the last two by last. */
  list?: { sep: string; last?: string; each?: string }
  /** Said instead of fill when the list has at most two items. */
  few?: string
}

type Line = (...values: never[]) => string

/** A table: every line that takes values is a Template, everything else as in Strings. */
export type Lines<T> = { [K in keyof T]: T[K] extends Line ? Template : T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? Lines<T[K]> : T[K] }

type Browser = 'browserDoing' | 'browserDone' | 'browserFailed'

/** A language's whole table: the browser lines are their own table (doing.ts). */
export type StringLines = Lines<Omit<Strings, Browser>> & { doing: DoingLines }

const set = (value: unknown): boolean => Boolean(value)

function field(value: unknown, name: string | undefined): unknown {
  if (name === undefined) return value
  return typeof value === 'object' && value !== null ? Object.getOwnPropertyDescriptor(value, name)?.value : undefined
}

/** The template's text with the values in. */
export function fillTemplate(line: string, values: readonly unknown[]): string {
  return line.replace(/\{(\d)(?:\.(\w+))?(?:\?([^|}]*)\|([^}]*))?\}/gu, (_match, index: string, name: string | undefined, yes: string | undefined, no: string | undefined) => {
    const value = field(values[Number(index)], name)
    if (yes !== undefined) return set(value) ? yes : (no ?? '')
    return String(value)
  })
}

function listOf(template: Template, values: readonly unknown[]): unknown[] {
  const list = template.list
  const items = values[0]
  if (list === undefined || !Array.isArray(items)) return [...values]
  const said = items.map((item: unknown, i) => fillTemplate(list.each ?? '{0}', [item, i + 1]))
  const last = list.last ?? list.sep
  const joined = said.length < 2 ? said.join(list.sep) : `${said.slice(0, -1).join(list.sep)}${last}${said.at(-1) ?? ''}`
  return [joined, ...values.slice(1)]
}

/** One template said with these values. */
export function render(template: Template, values: readonly unknown[]): string {
  const first = values[0]
  let line = template.fill
  if (template.few !== undefined && Array.isArray(first) && first.length <= 2) line = template.few
  if (template.one !== undefined && first === 1) line = template.one
  else if (template.else !== undefined && !set(values[template.when ?? 0])) line = template.else
  const listed = listOf(template, values)
  const mapped = template.map !== undefined && typeof first === 'string' ? [template.map[first] ?? first, ...listed.slice(1)] : listed
  return fillTemplate(line, mapped)
}

function isTemplate(value: unknown): value is Template {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && typeof Object.getOwnPropertyDescriptor(value, 'fill')?.value === 'string'
}

function built(value: unknown): unknown {
  if (isTemplate(value)) return (...values: unknown[]) => render(value, values)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, built(inner)]))
}

/** A language's table as the Strings the product reads. */
export function stringsFrom(lines: StringLines): Strings {
  const { doing, ...rest } = lines
  // The walk turns each Template into its function; Lines<T> is T with exactly those replaced.
  const base = built(rest) as Omit<Strings, Browser>
  return {
    ...base,
    browserDoing: (command) => browserDoing(doing, base.read, command),
    browserDone: (command, tabTitle, hints) => browserDone(doing, base.read, command, tabTitle, hints),
    browserFailed: (command, code, message) => browserFailed(doing, base.read, command, code, message),
  }
}
