import { describe, expect, it } from 'vitest'
import { EN } from './en.ts'
import { ET } from './et.ts'
import { render, stringsFrom } from './build.ts'
import type { StringLines } from './build.ts'

// Round 13 (EDGES): the two tables are data with the same shape, and the one set of functions over
// them says what the per-language functions said.

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T

// The type-level half: both tables are the same type, so neither can grow a key the other lacks.
type SameTopKeys = Expect<Equal<keyof typeof ET, keyof typeof EN>>
type BothAreTables = Expect<Equal<typeof ET, StringLines>> | Expect<Equal<typeof EN, StringLines>>
const typeChecks: [SameTopKeys, BothAreTables] = [true, true]

/** Every key path in a table, down to the lines (a Template's own fields are part of its line). */
function paths(value: unknown, at = ''): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [at]
  if (typeof Object.getOwnPropertyDescriptor(value, 'fill')?.value === 'string') return [at]
  return Object.entries(value).flatMap(([key, inner]) => paths(inner, at === '' ? key : `${at}.${key}`))
}

describe('the string tables', () => {
  it('have the same keys at every depth in et and en', () => {
    expect(typeChecks).toEqual([true, true])
    const et = paths(ET).sort()
    const en = paths(EN).sort()
    expect(et.filter((p) => !en.includes(p))).toEqual([])
    expect(en.filter((p) => !et.includes(p))).toEqual([])
    expect(et.length).toBeGreaterThan(400)
  })

  it('are data: no line is a function', () => {
    const fns = (value: unknown): number =>
      typeof value === 'function' ? 1 : typeof value === 'object' && value !== null ? Object.values(value).reduce((n: number, v) => n + fns(v), 0) : 0
    expect(fns(ET)).toBe(0)
    expect(fns(EN)).toBe(0)
  })
})

describe('a Template', () => {
  it('fills values in order, fields, and yes|no choices', () => {
    expect(render({ fill: '"{1}" instead of "{0}".' }, ['a', 'b'])).toBe('"b" instead of "a".')
    expect(render({ fill: 'Profiil: {0.name}, hääl {0.enrolled?õpetatud|õpetamata}.' }, [{ name: 'Ralf', enrolled: false }])).toBe('Profiil: Ralf, hääl õpetamata.')
    expect(render({ fill: 'x {0?on|off}' }, [true])).toBe('x on')
  })

  it('says else when the named value is not set, and one for 1', () => {
    const t = { fill: 'Now: {0}, ending {1}.', else: 'Now: {0}.', when: 1 }
    expect(render(t, ['ab', ''])).toBe('Now: ab.')
    expect(render(t, ['ab', 'ee'])).toBe('Now: ab, ending ee.')
    const plural = { fill: '{0} lauset', one: '1 lause' }
    expect(render(plural, [1])).toBe('1 lause')
    expect(render(plural, [3])).toBe('3 lauset')
  })

  it('joins a list, the last two by last, and says few for two or fewer', () => {
    const which = { fill: 'Milline: {0}?', few: 'Kumb: {0}?', list: { sep: ', ', last: ' või ' } }
    expect(render(which, [['a']])).toBe('Kumb: a?')
    expect(render(which, [['a', 'b']])).toBe('Kumb: a või b?')
    expect(render(which, [['a', 'b', 'c']])).toBe('Milline: a, b või c?')
    expect(render({ fill: 'Kumb: {0}?', list: { sep: ', ', each: '{1} {0}' } }, [['Ava', 'Ava kiri']])).toBe('Kumb: 1 Ava, 2 Ava kiri?')
  })

  it('says a mapped word, or the value itself when it is not in the map', () => {
    const mark = { fill: '{0}', map: { '.': 'Punkt.' } }
    expect(render(mark, ['.'])).toBe('Punkt.')
    expect(render(mark, [';'])).toBe(';')
  })
})

describe('the built strings', () => {
  const et = stringsFrom(ET)
  const en = stringsFrom(EN)

  it('say the lines the per-language functions said', () => {
    expect(et.inpage.whichSaved(['minu e-post', 'töö e-post', 'kodu'])).toBe('Milline: minu e-post, töö e-post või kodu?')
    expect(en.inpage.whichSaved(['a', 'b'])).toBe('Which one: a or b?')
    expect(et.inpage.savedHint(['minu e-post'])).toBe(' Või ütle „minu e-post“.')
    expect(et.strip.serverOk({ local: true }, false)).toBe('Ühendus töötab: TalTechi kõnemudel, mõistmine väljas.')
    expect(en.strip.serverOk({ local: false }, true)).toBe('Connected: no speech model, understanding on.')
    expect(et.wake.notForMe(1)).toBe('1 lause ei olnud mulle')
    expect(en.andmed.add('tel')).toBe('Add phone')
  })

  it('say what a browser command does in either language from one function', () => {
    const scroll = { kind: 'scroll', direction: 'down', mode: 'slow', seconds: 120 } as const
    expect(et.browserDoing(scroll)).toBe('Kerin aeglaselt alla 2 minutit. „Stopp“ lõpetab.')
    expect(en.browserDoing(scroll)).toBe('Scrolling slowly down for 2 minutes. “Stop” ends it.')
    expect(et.browserDone({ kind: 'showHints' }, null, 12)).toBe('Numbrid on näha (12). Ütle number.')
    expect(en.browserFailed({ kind: 'clickHint', number: 7 }, 'not_found')).toBe('There is no number 7.')
  })
})
