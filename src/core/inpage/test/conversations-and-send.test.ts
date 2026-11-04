// In-page rules: conversations and send (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { inpageStep } from '../../inpage.ts'
import { ET, session, box, NO_BOX, EMPTY, only } from './builders.ts'

describe('rule 4: conversations', () => {
  it.each([
    ['ava vestlus Mariga', 'Mari'],
    ['Ava vestlus Jaaniga.', 'Jaani'],
    ['ava Mari vestlus', 'Mari'],
    ['kirjuta Marile', 'Mari'],
    ['Kirjuta Marile.', 'Mari'],
    ['sõnum Marile', 'Mari'],
    ['kirjuta sõnum Jaanile', 'Jaani'],
    ['ava vestlus Mari Tammega', 'Mari Tamme'],
    ['open chat with Mari', 'Mari'],
    ['open the conversation with John Smith', 'John Smith'],
    ['message Mari', 'Mari'],
    ['write to Mari', 'Mari'],
  ])('"%s" opens the conversation with %s', (u, name) => {
    const step = inpageStep(session(), u, box('vana tekst'))
    expect(step.commands).toEqual(only({ kind: 'openConversation', name }))
    expect(step.line).toBe(ET.browserDoing({ kind: 'openConversation', name }))
    expect(step.session.undo).toEqual([])
  })

  it('the one-breath form opens and types, and does not send', () => {
    const step = inpageStep(session({ undo: ['x'] }), 'kirjuta Marile, et ma jõuan homme kell kolm', box('vana'))
    expect(step.commands).toEqual([
      { kind: 'openConversation', name: 'Mari' },
      { kind: 'setText', text: 'Ma jõuan homme kell kolm.' },
    ])
    expect(step.session.undo).toEqual([''])
  })

  it('the English one-breath form', () => {
    const step = inpageStep(session({ lang: 'en' }), 'tell Mari that I will be late', EMPTY)
    expect(step.commands).toEqual([
      { kind: 'openConversation', name: 'Mari' },
      { kind: 'setText', text: 'I will be late.' },
    ])
  })

  it.each(['kirjuta mulle', 'Kirjuta talle', 'kirjuta meile'])('"%s" is a pronoun, so dictation', (u) => {
    expect(inpageStep(session(), u, EMPTY).commands[0]?.kind).toBe('setText')
  })

  it.each(['uus sõnum', 'kirjuta sõnum', 'new message'])('"%s" without a name asks for the name', (u) => {
    const step = inpageStep(session(), u, EMPTY)
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.sayWho)
  })
})

describe('rule 5: send', () => {
  it.each(['saada', 'Saada ära.', 'saada sõnum', 'saada see', 'send', 'send it', 'Send the message.'])('"%s" presses send', (u) => {
    const step = inpageStep(session({ undo: ['a'] }), u, box('Tere'))
    expect(step.commands).toEqual(only({ kind: 'pressSend' }))
    expect(step.line).toBe(ET.browserDoing({ kind: 'pressSend' }))
  })

  it.each([EMPTY, box('   '), NO_BOX])('nothing to send with box %j', (b) => {
    const step = inpageStep(session(), 'saada', b)
    expect(step.commands).toEqual([])
    expect(step.line).toBe(ET.inpage.nothingToSend)
  })
})
