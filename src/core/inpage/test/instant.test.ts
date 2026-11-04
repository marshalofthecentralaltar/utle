// In-page rules: inpageInstant agrees with inpageStep, and properties (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { inpageInstant, inpageStep } from '../../inpage.ts'
import { session, box, setTextOf, COMMAND_PHRASES, SOFT_WORDS } from './builders.ts'

const DICTATION = [
  'Ma jõuan homme kell kolm',
  'ja võtan koogi kaasa',
  'Kas sa tuled täna õhtul kinno?',
  'Tere Mari',
  'Ma olen natuke hiljaks jäämas',
  'kirjuta mulle kui jõuad',
  'Aitäh, et aitasid',
  'Ma tulen bussi asemel hoopis rongiga täna',
  'I will be there at three',
  'see you tomorrow',
]

describe('inpageInstant agrees with inpageStep', () => {
  it.each(COMMAND_PHRASES)('"%s" is instant and not dictation', (u) => {
    expect(inpageInstant(session(), u)).toBe(true)
    // The soft one-word phrases are dictation while the armed box holds words (section 22): an empty box here.
    const step = inpageStep(session(), u, box(SOFT_WORDS.includes(u) ? '' : 'kolm kolm. Tere'))
    const dictated = step.commands.length === 1 && step.commands[0]?.kind === 'setText' && step.commands[0].text.endsWith(u)
    expect(dictated).toBe(false)
  })

  it.each(DICTATION)('"%s" is dictation and not instant', (u) => {
    expect(inpageInstant(session(), u)).toBe(false)
    const step = inpageStep(session(), u, box('Tere.'))
    expect(step.commands).toHaveLength(1)
    expect(step.commands[0]?.kind).toBe('setText')
  })

  it('a command that ends with a connective is not instant: more is coming (round 4)', () => {
    expect(inpageInstant(session(), 'keri alla ja')).toBe(false)
    expect(inpageInstant(session(), 'mine whatsappi ja siis')).toBe(false)
    expect(inpageInstant(session(), 'scroll down then')).toBe(false)
    expect(inpageInstant(session(), 'keri alla')).toBe(true)
  })

  it('the one-breath form is not instant', () => {
    expect(inpageInstant(session(), 'kirjuta Marile, et ma jõuan homme')).toBe(false)
    expect(inpageInstant(session(), 'tell Mari that I am late')).toBe(false)
  })

  it('a bare number is instant only while labels show', () => {
    expect(inpageInstant(session({ hints: true }), 'viis')).toBe(true)
    expect(inpageInstant(session(), 'viis')).toBe(false)
  })

  it('everything is instant while asleep, because it is ignored', () => {
    expect(inpageInstant(session({ asleep: true }), 'Ma jõuan homme kell kolm')).toBe(true)
  })
})

describe('properties', () => {
  it.each([...COMMAND_PHRASES, ...DICTATION])('asleep, "%s" emits nothing and changes nothing', (u) => {
    if (['ärka üles', 'wake up'].includes(u)) return
    const s = session({ asleep: true, undo: ['a'] })
    const step = inpageStep(s, u, box('Tere'))
    expect(step.commands).toEqual([])
    expect(step.session).toEqual(s)
  })

  it.each(DICTATION)('dictation "%s" emits exactly one setText that keeps the old text as its start', (u) => {
    for (const before of ['', 'Tere', 'Tere.', 'Rida\n']) {
      const step = inpageStep(session(), u, box(before))
      const text = setTextOf(step.commands)
      expect(text.startsWith(before.replace(/\.$/, ''))).toBe(true)
      expect(text.length).toBeGreaterThan(before.length - 1)
    }
  })

  it.each(COMMAND_PHRASES)('command "%s" never types its own words', (u) => {
    const step = inpageStep(session({ hints: true }), u, box(SOFT_WORDS.includes(u) ? '' : 'kolm kolm. Tere'))
    for (const c of step.commands) {
      if (c.kind === 'setText') expect(c.text.toLowerCase()).not.toContain(u.toLowerCase())
      if (c.kind === 'insertText') throw new Error('in-page mode never uses insertText')
    }
  })
})
