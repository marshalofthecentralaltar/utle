// In-page rules: inpageResult and a whole conversation (moved from src/core/inpage.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import type { BoxState, BrowserCommand } from '../../../browser/protocol.ts'
import { inpageResult, inpageStep } from '../../inpage.ts'
import { ET, session, box, OK } from './builders.ts'

describe('inpageResult', () => {
  it('a successful send says "Saadetud." and empties undo', () => {
    const r = inpageResult(session({ undo: ['a', 'b'] }), [{ kind: 'pressSend' }], OK)
    expect(r.line).toBe('Saadetud.')
    expect(r.session.undo).toEqual([])
  })

  it('tab and navigation commands give the tab title', () => {
    const r = inpageResult(session(), [{ kind: 'switchTab', to: 'next' }], { ok: true, tab: { title: 'WhatsApp', url: 'https://web.whatsapp.com/' } })
    expect(r.line).toBe('Vaheleht: WhatsApp.')
  })

  it('showHints gives the label count, and a failure clears hints', () => {
    expect(inpageResult(session({ hints: true }), [{ kind: 'showHints' }], { ok: true, hints: 12 }).line).toBe(
      ET.browserDone({ kind: 'showHints' }, null, 12),
    )
    const failed = inpageResult(session({ hints: true }), [{ kind: 'showHints' }], { ok: false, code: 'not_allowed', message: 'x' })
    expect(failed.session.hints).toBe(false)
    expect(failed.line).toBe(ET.browserFailed({ kind: 'showHints' }, 'not_allowed'))
  })

  it('a conversation that opens is named', () => {
    expect(inpageResult(session(), [{ kind: 'openConversation', name: 'Mari' }], OK).line).toBe(ET.inpage.conversationOpen('Mari'))
  })

  it('a conversation that is not found says so in Estonian', () => {
    const commands: BrowserCommand[] = [
      { kind: 'openConversation', name: 'Mari' },
      { kind: 'setText', text: 'Tere.' },
    ]
    const r = inpageResult(session({ undo: [''] }), commands, { ok: false, code: 'not_found', message: 'No conversation matches "Mari"' })
    expect(r.line).toBe('Vestlust „Mari“ ei leitud.')
    expect(r.session.undo).toEqual([])
  })

  it('no_target is plain Estonian, never the extension message', () => {
    const r = inpageResult(session(), [{ kind: 'scroll', direction: 'down' }], { ok: false, code: 'no_target', message: 'No window' })
    expect(r.line).toBe(ET.browserFailed({ kind: 'scroll', direction: 'down' }, 'no_target'))
    expect(r.line).not.toContain('No window')
  })

  it('a failed setText removes the undo entry it pushed', () => {
    const step = inpageStep(session({ undo: ['a'] }), 'Tere', box('b'))
    expect(step.session.undo).toEqual(['a', 'b'])
    const r = inpageResult(step.session, step.commands, { ok: false, code: 'not_found', message: 'x' })
    expect(r.session.undo).toEqual(['a'])
    expect(r.line).toBe(ET.inpage.boxNotFound)
  })

  it('a failed undo keeps the entry so it can be tried again', () => {
    const step = inpageStep(session({ undo: ['a', 'b'] }), 'võta tagasi', box('b c'))
    const r = inpageResult(step.session, step.commands, { ok: false, code: 'failed', message: 'x' })
    expect(r.session.undo).toEqual(['a', 'b'])
  })

  it('a successful setText says it is done and keeps undo', () => {
    const r = inpageResult(session({ undo: ['a'] }), [{ kind: 'setText', text: 'a b' }], OK)
    expect(r.line).toBe(ET.inpage.written)
    expect(r.session.undo).toEqual(['a'])
  })

  it('a failed send says it did not send, and a timed-out send warns it may have gone', () => {
    const failed = inpageResult(session({ undo: ['a'] }), [{ kind: 'pressSend' }], { ok: false, code: 'not_found', message: 'x' })
    expect(failed.line).toBe(ET.inpage.notSent(ET.inpage.boxNotFound))
    expect(failed.session.undo).toEqual(['a'])
    const timedOut = inpageResult(session(), [{ kind: 'pressSend' }], { ok: false, code: 'failed', message: 'timed_out' })
    expect(timedOut.line).toBe(ET.sendTimedOut)
  })

  it('English session, English lines', () => {
    expect(inpageResult(session({ lang: 'en' }), [{ kind: 'pressSend' }], OK).line).toBe('Sent.')
  })
})

describe('a whole conversation', () => {
  it('opens, writes, repairs, appends, deletes, undoes and sends', () => {
    let s = session()
    let page: BoxState = box('')
    const texts: string[] = []
    const ran: BrowserCommand[][] = []
    function say(u: string): string {
      const step = inpageStep(s, u, page)
      ran.push(step.commands)
      for (const c of step.commands) {
        if (c.kind === 'setText') {
          page = box(c.text)
          texts.push(c.text)
        }
      }
      const r = inpageResult(step.session, step.commands, OK)
      s = r.session
      return r.line
    }

    expect(s.asleep).toBe(false)
    say('kirjuta Marile')
    expect(ran.at(-1)).toEqual([{ kind: 'openConversation', name: 'Mari' }])
    say('Ma jõuan homme kell kolm')
    expect(page.text).toBe('Ma jõuan homme kell kolm.')
    say('mitte kolm, vaid neli')
    expect(page.text).toBe('Ma jõuan homme kell neli.')
    say('Ja võtan koogi kaasa')
    expect(page.text).toBe('Ma jõuan homme kell neli ja võtan koogi kaasa.')
    say('kustuta viimane sõna')
    expect(page.text).toBe('Ma jõuan homme kell neli ja võtan koogi')
    say('võta tagasi')
    expect(page.text).toBe('Ma jõuan homme kell neli ja võtan koogi kaasa.')
    const line = say('saada')
    expect(ran.at(-1)).toEqual([{ kind: 'pressSend' }])
    expect(line).toBe('Saadetud.')
    expect(s.undo).toEqual([])
    expect(texts).toEqual([
      'Ma jõuan homme kell kolm.',
      'Ma jõuan homme kell neli.',
      'Ma jõuan homme kell neli ja võtan koogi kaasa.',
      'Ma jõuan homme kell neli ja võtan koogi',
      'Ma jõuan homme kell neli ja võtan koogi kaasa.',
    ])
  })
})
