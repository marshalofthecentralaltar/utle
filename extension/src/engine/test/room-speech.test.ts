// The in-page engine: always-on mode keeps room speech out (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoxState } from '../../../../src/browser/protocol.ts'
import type { IntentAnswer } from '../../../../src/core/pageIntent.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import type { AskFailure } from '../../engine.ts'
import type { AddresseeAnswer, AddresseeRequest } from '../../../../src/core/addressee.ts'
import { verdictFor } from '../../../../src/speech/asrProtocol.ts'
import type { SpeakerDecision } from '../../../../src/speech/asrProtocol.ts'
import { asking, previewing, answer, setup, recording } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('round 10 (#6): always-on mode keeps room speech out of the bar and out of running tasks', () => {
  const ARMED: BoxState = { present: true, text: 'Tere.', armed: true }
  const ROOM = ['kas sa tuled ka poodi', 'ma ei tea veel', 'pane see sinna lauale']
  const roomAware = (request: AddresseeRequest): Promise<AddresseeAnswer | AskFailure> =>
    Promise.resolve({ verdict: request.utterance.startsWith('kirjuta') || request.utterance.startsWith('ava') || request.utterance.startsWith('mine') ? 'command' : ROOM.includes(request.utterance) ? 'ignore' : 'dictation' })

  it('a final no rule knows goes to the addressee check with the last three finals and the page; "ignore" never reaches the bar, the box or the model', async () => {
    const checked: AddresseeRequest[] = []
    const t = setup({
      logic: { ...asking, inpagePreview: previewing.inpagePreview },
      box: ARMED,
      ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'x' })),
      addressee: (request) => {
        checked.push(request)
        return roomAware(request)
      },
    })
    t.engine.start()
    t.say('saada')
    for (const room of ROOM) {
      t.partial(room.split(' ')[0] ?? '')
      t.say(room)
    }
    await t.engine.idle()
    // A rule's command ("saada") is never checked.
    expect(checked.map((c) => c.utterance)).toEqual(ROOM)
    expect(checked[2]?.finals).toEqual(['saada', 'kas sa tuled ka poodi', 'ma ei tea veel'])
    expect(checked[0]?.page.url).toBe('https://www.youtube.com/')
    expect(checked[0]?.page.box).toEqual({ present: true, armed: true })
    // Nothing of the room: no final on the strip, no intent ask, the previews taken back.
    for (const room of ROOM) expect(t.heard).not.toContain(room)
    expect(t.heard.at(-1)).toBe('')
    expect(t.asked).toEqual([])
    expect(t.page().text).toBe('Tere.')
    expect(t.state.ignored).toBe(STRINGS.et.wake.notForMe(3))
  })

  it('"dictation" and "command" go on as before; a failed check goes on as before too (the rules and the model still judge)', async () => {
    const seen: string[] = []
    let fail = false
    const t = setup({ logic: recording(seen, asking), box: ARMED, addressee: (request) => (fail ? Promise.resolve({ error: 'unreachable' }) : roomAware(request)) })
    t.engine.start()
    t.say('jõuan kell viis')
    t.say('kirjuta Marile tere')
    await t.engine.idle()
    fail = true
    t.say('kas sa tuled ka poodi')
    await t.engine.idle()
    expect(seen).toEqual(['jõuan kell viis', 'kirjuta Marile tere', 'kas sa tuled ka poodi'])
    expect(t.heard).toContain('jõuan kell viis')
  })

  it('wake mode never asks the addressee check (the word is the address)', async () => {
    const checked: string[] = []
    const t = setup({ wakeWord: 'Ütle', addressee: (request) => {
      checked.push(request.utterance)
      return roomAware(request)
    } })
    t.engine.start()
    t.say('kas sa tuled ka poodi')
    t.say('ütle tere')
    await t.engine.idle()
    expect(checked).toEqual([])
  })

  it("a running chain (\"mine youtube'i ja ava video\") is never appended to or interrupted by room speech: addressee ignore, or the gate's reject", async () => {
    const unarmed: BoxState = { present: false, text: '', armed: false }
    const hold: { release: ((a: IntentAnswer) => void) | null } = { release: null }
    const t = setup({
      logic: asking,
      box: unarmed,
      onlyOwner: true,
      addressee: roomAware,
      ask: (request) =>
        request.chain === undefined
          ? Promise.resolve({ intent: { kind: 'command', command: { kind: 'goTo', url: 'https://www.youtube.com/' } }, say: 'lähen youtube', done: true, plan: ['ava video'] })
          : new Promise<IntentAnswer>((resolve) => {
              hold.release = resolve
            }),
    })
    const owner: SpeakerDecision = { segmentId: 1, sessionId: 's', profileVersion: 'v1-x', verdict: verdictFor('verified_owner'), reason: 'verified_owner', timings: { judgeMs: 10 } }
    const other: SpeakerDecision = { ...owner, verdict: verdictFor('rejected_other'), reason: 'rejected_other' }
    t.engine.start()
    t.handlers()?.onUtterance("mine youtube'i ja ava video", owner)
    await vi.waitFor(() => expect(hold.release).not.toBeNull())
    // The second goal is being asked. The room speaks: his own side talk (addressee ignore), then another voice (gate reject).
    t.handlers()?.onUtterance('kas sa tuled ka poodi', owner)
    t.handlers()?.onUtteranceContinued("mine youtube'i ja ava video ma ei tea veel", 'ma ei tea veel', owner)
    t.handlers()?.onUtterance('pane see sinna lauale', other)
    t.handlers()?.onUtteranceContinued("mine youtube'i ja ava video ja siis kustuta kõik", 'ja siis kustuta kõik', other)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.signals.every((s) => !s.aborted)).toBe(true)
    hold.release?.({ intent: { kind: 'command', command: { kind: 'clickItem', id: 3 } }, say: 'avan', done: true })
    await t.engine.idle()
    expect(t.asked.map((a) => a.utterance)).toEqual(["mine youtube'i ja ava video", 'ava video'])
    expect(t.asked.every((a) => a.chain === undefined || (a.chain.remaining.length === 0 && !JSON.stringify(a.chain).includes('poodi')))).toBe(true)
    expect(t.ran.map((c) => c.kind).filter((k) => k !== 'readBox' && k !== 'readPage')).toEqual(['goTo', 'clickItem'])
    for (const room of [...ROOM, 'ja siis kustuta kõik']) expect(t.heard.join(' | ')).not.toContain(room)
  })

  it('review 1 (race): a continuation that arrives while the last final is still being judged waits for that verdict; an ignored final’s words never reach the strip or a chain', async () => {
    const pending: { release: ((a: AddresseeAnswer) => void) | null } = { release: null }
    const t = setup({
      logic: asking,
      box: ARMED,
      ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'x' })),
      addressee: (request) =>
        request.utterance === 'kas sa tuled ka poodi'
          ? new Promise<AddresseeAnswer>((resolve) => {
              pending.release = resolve
            })
          : Promise.resolve({ verdict: 'dictation' }),
    })
    t.engine.start()
    t.say('kas sa tuled ka poodi')
    await vi.waitFor(() => expect(pending.release).not.toBeNull())
    // The same voice goes on before the first verdict is in.
    t.handlers()?.onUtteranceContinued('kas sa tuled ka poodi siis homme', 'siis homme')
    await new Promise((resolve) => setTimeout(resolve, 10))
    pending.release?.({ verdict: 'ignore' })
    await t.engine.idle()
    for (const h of t.heard) expect(h).not.toContain('poodi')
    expect(t.asked.every((a) => !JSON.stringify(a).includes('poodi'))).toBe(true)
    expect(t.heard).toContain('siis homme')
  })

  it('review 1 (box): no partial is previewed into the box while its final is being judged; an ignored one never touches the box', async () => {
    const pending: { release: ((a: AddresseeAnswer) => void) | null } = { release: null }
    const t = setup({
      logic: { ...asking, inpagePreview: previewing.inpagePreview },
      box: ARMED,
      addressee: () =>
        new Promise<AddresseeAnswer>((resolve) => {
          pending.release = resolve
        }),
    })
    t.engine.start()
    t.partial('kas sa')
    t.partial('kas sa tuled ka')
    await new Promise((resolve) => setTimeout(resolve, 10))
    // The strip may show his live words; the box gets nothing.
    expect(t.heard).toContain('kas sa tuled ka')
    t.say('kas sa tuled ka poodi')
    await vi.waitFor(() => expect(pending.release).not.toBeNull())
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    pending.release?.({ verdict: 'ignore' })
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    expect(t.page().text).toBe('Tere.')
    expect(t.heard.at(-1)).toBe('')
  })

  it('round 10 prompt 5 (LIVE): his own dictation in the toggle mode is live on the strip only; the box gets the whole sentence with its verdict (32.3)', async () => {
    const pending: { release: ((a: AddresseeAnswer) => void) | null } = { release: null }
    const t = setup({
      logic: { ...asking, inpagePreview: previewing.inpagePreview },
      box: ARMED,
      ask: (request) => Promise.resolve(answer({ kind: 'dictate', text: request.utterance })),
      addressee: () =>
        new Promise<AddresseeAnswer>((resolve) => {
          pending.release = resolve
        }),
    })
    t.engine.start()
    t.partial('jõuan')
    t.partial('jõuan kell')
    await new Promise((resolve) => setTimeout(resolve, 10))
    // While he speaks: every partial on the strip, nothing typed.
    expect(t.heard).toEqual(expect.arrayContaining(['jõuan', 'jõuan kell']))
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    t.say('jõuan kell viis')
    await vi.waitFor(() => expect(pending.release).not.toBeNull())
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    expect(t.page().text).toBe('Tere.')
    pending.release?.({ verdict: 'dictation' })
    await t.engine.idle()
    // The verdict is in: the sentence lands whole, never a piece of it.
    const typed = t.ran.flatMap((c) => (c.kind === 'setText' ? [c.text] : []))
    expect(typed.length).toBeGreaterThan(0)
    expect(typed.every((x) => x.includes('jõuan kell viis'))).toBe(true)
    expect(t.page().text).toContain('jõuan kell viis')
  })

  it('round 10 prompt 6 (QUICK): the check is asked on the stable words before the hold releases the final; the final takes that verdict without a second ask, and nothing is typed before the final (32.3)', async () => {
    const checked: AddresseeRequest[] = []
    const pending: { release: ((a: AddresseeAnswer) => void) | null } = { release: null }
    const t = setup({
      logic: { ...asking, inpagePreview: previewing.inpagePreview },
      box: ARMED,
      ask: (request) => Promise.resolve(answer({ kind: 'dictate', text: request.utterance })),
      addressee: (request) => {
        checked.push(request)
        return new Promise<AddresseeAnswer>((resolve) => {
          pending.release = resolve
        })
      },
    })
    t.engine.start()
    t.say('saada')
    t.partial('jõuan kell viis')
    // The final arrived at the client: its words are stable, the client still holds it (LOCAL_HOLD_MS).
    t.handlers()?.onStable?.('jõuan kell viis')
    await vi.waitFor(() => expect(checked.map((c) => c.utterance)).toEqual(['jõuan kell viis']))
    expect(checked[0]?.finals).toEqual(['saada'])
    pending.release?.({ verdict: 'dictation' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    // The verdict is in, the final is not: nothing typed yet.
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    // The pause names the same words again: no second ask.
    t.handlers()?.onStable?.('jõuan kell viis')
    t.say('jõuan kell viis')
    await t.engine.idle()
    expect(checked.map((c) => c.utterance)).toEqual(['jõuan kell viis'])
    const typed = t.ran.flatMap((c) => (c.kind === 'setText' ? [c.text] : []))
    expect(typed.length).toBeGreaterThan(0)
    expect(typed.every((x) => x.includes('jõuan kell viis'))).toBe(true)
  })

  it('round 10 prompt 6 (QUICK): a final whose words or finals differ from the stable words is asked again, the early verdict dropped unread; "katkesta" drops it too; only the owner: no ask without a verified decision', async () => {
    const checked: string[] = []
    const t = setup({
      logic: { ...asking, inpagePreview: previewing.inpagePreview },
      box: ARMED,
      ask: (request) => Promise.resolve(answer({ kind: 'dictate', text: request.utterance })),
      addressee: (request) => {
        checked.push(request.utterance)
        // The fragment reads as dictation; the whole sentence is room talk.
        return request.utterance === 'kas sa tuled' ? Promise.resolve({ verdict: 'dictation' }) : roomAware(request)
      },
    })
    t.engine.start()
    t.handlers()?.onStable?.('kas sa tuled')
    await vi.waitFor(() => expect(checked).toEqual(['kas sa tuled']))
    // The final kept more words than the stable ones (the hold joined the next final): asked again.
    t.say('kas sa tuled ka poodi')
    await t.engine.idle()
    expect(checked).toEqual(['kas sa tuled', 'kas sa tuled ka poodi'])
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    expect(t.page().text).toBe('Tere.')
    // Stable words, then "katkesta", then the same words as a final: asked again after the cancel.
    t.handlers()?.onStable?.('jõuan kell viis')
    await vi.waitFor(() => expect(checked.at(-1)).toBe('jõuan kell viis'))
    t.say('katkesta')
    t.say('jõuan kell viis')
    await t.engine.idle()
    expect(checked.filter((x) => x === 'jõuan kell viis')).toHaveLength(2)

    // Only the owner: stable words without a verified owner decision ask nothing.
    const owned: string[] = []
    const o = setup({
      logic: asking,
      box: ARMED,
      onlyOwner: true,
      addressee: (request) => {
        owned.push(request.utterance)
        return roomAware(request)
      },
    })
    o.engine.start()
    o.handlers()?.onStable?.('jõuan kell viis')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await o.engine.idle()
    expect(owned).toEqual([])
  })

  it('review 1 (cancel): "katkesta" does not wait behind a pending check, and the pending sentence is dropped with everything else', async () => {
    const t = setup({ logic: asking, box: ARMED, addressee: () => new Promise<AddresseeAnswer>(() => undefined) })
    t.engine.start()
    t.say('kas sa tuled ka poodi')
    await new Promise((resolve) => setTimeout(resolve, 10))
    t.say('katkesta')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(t.state.line).toBe(STRINGS.et.inpage.cancelled)
    expect(t.heard).toContain('katkesta')
  })

  it('round 11 (F6): after a read-back the check is told so, until something else runs', async () => {
    const to: BoxState = { present: true, text: '', armed: true, kind: 'field', fieldKind: 'email', single: true, mail: true, label: 'Saajad' }
    const checked: AddresseeRequest[] = []
    const t = setup({
      logic: asking,
      box: to,
      // The page answers a typing into the one-line field with the field: the strip reads it back.
      answers: (command) => (command.kind === 'setText' ? { ok: true, box: { ...to, text: command.text } } : { ok: true }),
      ask: (request) => Promise.resolve(request.utterance.startsWith('mine') ? answer({ kind: 'command', command: { kind: 'goTo', url: 'https://a.ee/' } }) : answer({ kind: 'dictate', text: 'natim@example.com' })),
      addressee: (request) => {
        checked.push(request)
        return Promise.resolve({ verdict: 'dictation' })
      },
    })
    t.engine.start()
    t.say('kirjuta natim ät example punkt com')
    await t.engine.idle()
    t.say('Nadim on nõrga t-ga')
    await t.engine.idle()
    t.say('ei kustuta see ära')
    await t.engine.idle()
    t.say('mine kuhugi mujale')
    await t.engine.idle()
    t.say('ja veel midagi')
    await t.engine.idle()
    expect(checked.map((c) => c.readBack ?? false)).toEqual([false, true, true, true, false])
  })

  it('round 11 (F6, review 1): the demo path: a sentence judged ignore runs nothing, so the next is still told; a rule that runs nothing ends it', async () => {
    const to: BoxState = { present: true, text: '', armed: true, kind: 'field', fieldKind: 'email', single: true, mail: true, label: 'Saajad' }
    const checked: AddresseeRequest[] = []
    const t = setup({
      logic: asking,
      box: to,
      answers: (command) => (command.kind === 'setText' ? { ok: true, box: { ...to, text: command.text } } : { ok: true }),
      ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'natim@example.com' })),
      addressee: (request) => {
        checked.push(request)
        return Promise.resolve({ verdict: request.utterance.startsWith('Nadim') ? 'ignore' : 'command' })
      },
    })
    t.engine.start()
    t.say('kirjuta natim ät example punkt com')
    await t.engine.idle()
    // As in the demo: his first correction judged not for Ütle ...
    t.say('Nadim on nõrga teega')
    await t.engine.idle()
    expect(t.state.ignored).toBe(STRINGS.et.wake.notForMe(1))
    // ... and the one after it is still checked as right after the read-back.
    t.say('ei kustuta see terve meil ära')
    await t.engine.idle()
    // A rule that runs nothing (no commands, no ask: never checked) ends the read-back.
    t.say('vaikus')
    await t.engine.idle()
    t.say('ja veel midagi')
    await t.engine.idle()
    expect(checked.map((c) => [c.utterance, c.readBack ?? false])).toEqual([
      ['kirjuta natim ät example punkt com', false],
      ['Nadim on nõrga teega', true],
      ['ei kustuta see terve meil ära', true],
      ['ja veel midagi', false],
    ])
  })
})
