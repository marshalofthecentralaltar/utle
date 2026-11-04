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

// Review round 1: one row per branch of every line that has one, its expected text taken from the
// per-language functions at 8d72a5a (the full differential run is artifacts/strings-diff.ts).
const BRANCHES: [lang: 'et' | 'en', path: string, args: unknown[], said: string][] = [
      ['et', 'draftStarted', [null], "Uus sõnum. See läheb brauseris avatud sõnumikasti."],
      ['et', 'draftStarted', ["Mari"], "Uus sõnum. Saaja: Mari."],
      ['et', 'confirmSend', [null,"tere"], "Avatud sõnumikasti: „tere“ Kas saadan?"],
      ['et', 'confirmSend', ["Mari","tere"], "Saaja: Mari. „tere“ Kas saadan?"],
      ['et', 'sent', [null], "Saadetud. Dokument on tagasi."],
      ['et', 'sent', ["Mari"], "Saadetud. Saaja: Mari. Dokument on tagasi."],
      ['et', 'ui.draftName', [null], "Uus sõnum"],
      ['et', 'ui.draftName', ["Mari"], "Sõnum: Mari"],
      ['et', 'inpage.mark', ["?"], "Küsimärk."],
      ['et', 'inpage.mark', [";"], ";"],
      ['et', 'inpage.whichSaved', [["a","b"]], "Kumb: a või b?"],
      ['et', 'inpage.whichSaved', [["a","b","c"]], "Milline: a, b või c?"],
      ['et', 'inpage.whichItem', [["Ava","Ava kiri"]], "Kumb: 1 Ava, 2 Ava kiri?"],
      ['et', 'inpage.savedHint', [["a","b"]], " Või ütle „a“ või „b“."],
      ['et', 'andmed.sayLine', [["a","b"]], "Ütle: a, b"],
      ['et', 'check.ofWords', [1,5,true], ": 1 sõna 5-st."],
      ['et', 'check.ofWords', [1,5,false], ": 1 sõna 5-st seni."],
      ['et', 'andmed.readBack', ["ab",""], "Praegu: ab."],
      ['et', 'andmed.readBack', ["ab","@gmail.com"], "Praegu: ab, lõpp @gmail.com."],
      ['et', 'wake.notForMe', [1], "1 lause ei olnud mulle"],
      ['et', 'wake.notForMe', [2], "2 lauset ei olnud mulle"],
      ['et', 'andmed.add', ["tel"], "Lisa telefon"],
      ['et', 'andmed.kindName', ["contact"], "Kontakt: nimi ja e-posti aadress"],
      ['et', 'andmed.defaultName', ["email"], "minu e-post"],
      ['et', 'strip.serverOk', [{"local":true},false], "Ühendus töötab: TalTechi kõnemudel, mõistmine väljas."],
      ['et', 'strip.serverOk', [{"local":false},true], "Ühendus töötab: kõnemudelit pole, mõistmine sees."],
      ['et', 'strip.serverProfile', [{"name":"ralf","enrolled":true}], "Profiil: ralf, hääl õpetatud."],
      ['et', 'strip.serverProfile', [{"name":"mari","enrolled":false}], "Profiil: mari, hääl õpetamata."],
      ['et', 'browserDone', [{"kind":"showHints"},null,null], "Numbrid on näha. Ütle number."],
      ['et', 'browserDone', [{"kind":"history","direction":"back"},"Uudised",null], "Tagasi: Uudised."],
      ['et', 'browserFailed', [{"kind":"siteSearch","query":"x"},"not_found","behind_dialog:Accept all\nReject all\nMore"], "Otsing on lehe akna taga. Vasta enne aknale, näiteks „accept all“ või „reject all“, siis ütle otsing uuesti."],
      ['et', 'browserFailed', [{"kind":"siteSearch","query":"x"},"not_found","behind_dialog:"], "Otsing on lehe akna taga. Vasta enne aknale, siis ütle otsing uuesti."],
      ['en', 'draftStarted', [null], "New message. It goes into the message box open in the browser."],
      ['en', 'draftStarted', ["Mari"], "New message to Mari."],
      ['en', 'confirmSend', [null,"tere"], "Into the open message box: \"tere\" Send it?"],
      ['en', 'confirmSend', ["Mari","tere"], "To Mari: \"tere\" Send it?"],
      ['en', 'sent', [null], "Sent. The document is back."],
      ['en', 'sent', ["Mari"], "Sent to Mari. The document is back."],
      ['en', 'ui.draftName', [null], "New message"],
      ['en', 'ui.draftName', ["Mari"], "Message to Mari"],
      ['en', 'inpage.mark', ["?"], "Question mark."],
      ['en', 'inpage.mark', [";"], ";"],
      ['en', 'inpage.whichSaved', [["a","b"]], "Which one: a or b?"],
      ['en', 'inpage.whichSaved', [["a","b","c"]], "Which one: a, b or c?"],
      ['en', 'inpage.whichItem', [["Ava","Ava kiri"]], "Which one: 1 Ava, 2 Ava kiri?"],
      ['en', 'inpage.savedHint', [["a","b"]], " Or say \"a\" or \"b\"."],
      ['en', 'andmed.sayLine', [["a","b"]], "Say: a, b"],
      ['en', 'check.ofWords', [1,5,true], ": 1 of 5."],
      ['en', 'check.ofWords', [1,5,false], ": 1 of 5 so far."],
      ['en', 'andmed.readBack', ["ab",""], "Now: ab."],
      ['en', 'andmed.readBack', ["ab","@gmail.com"], "Now: ab, ending @gmail.com."],
      ['en', 'wake.notForMe', [1], "1 sentence was not for me"],
      ['en', 'wake.notForMe', [2], "2 sentences were not for me"],
      ['en', 'andmed.add', ["tel"], "Add phone"],
      ['en', 'andmed.kindName', ["contact"], "Contact: a name and an e-mail address"],
      ['en', 'andmed.defaultName', ["email"], "minu e-post"],
      ['en', 'strip.serverOk', [{"local":true},false], "Connected: TalTech's speech model, understanding off."],
      ['en', 'strip.serverOk', [{"local":false},true], "Connected: no speech model, understanding on."],
      ['en', 'strip.serverProfile', [{"name":"ralf","enrolled":true}], "Profile: ralf, voice learnt."],
      ['en', 'strip.serverProfile', [{"name":"mari","enrolled":false}], "Profile: mari, voice not learnt yet."],
      ['en', 'browserDone', [{"kind":"showHints"},null,null], "Numbers are showing. Say one."],
      ['en', 'browserDone', [{"kind":"history","direction":"back"},"Uudised",null], "Back: Uudised."],
      ['en', 'browserFailed', [{"kind":"siteSearch","query":"x"},"not_found","behind_dialog:Accept all\nReject all\nMore"], "The search is behind a window on the page. Answer it first, for example “Accept all” or “Reject all”, then say the search again."],
      ['en', 'browserFailed', [{"kind":"siteSearch","query":"x"},"not_found","behind_dialog:"], "The search is behind a window on the page. Answer it first, then say the search again."],
]

function lineAt(root: unknown, path: string): (...args: unknown[]) => unknown {
  const value = path.split('.').reduce<unknown>((v, key) => (typeof v === 'object' && v !== null ? Object.getOwnPropertyDescriptor(v, key)?.value : undefined), root)
  if (typeof value !== 'function') throw new Error(`${path} is not a line that takes values`)
  return (...args: unknown[]) => Reflect.apply(value, undefined, args)
}

describe('every branch of a line says what it said before', () => {
  const built = { et: stringsFrom(ET), en: stringsFrom(EN) }
  it.each(BRANCHES)('%s %s %j', (lang, path, args, said) => {
    expect(lineAt(built[lang], path)(...args)).toBe(said)
  })
})
