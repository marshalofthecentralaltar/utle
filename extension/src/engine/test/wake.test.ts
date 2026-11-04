// The in-page engine: wake mode (PASSIVE, ACTIVE, HARD_OFF) (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntentAnswer } from '../../../../src/core/pageIntent.ts'
import { STRINGS } from '../../../../src/core/strings.ts'
import { asking, previewing, answer, setup, recording } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('wake mode (29.4.1; round 10: PASSIVE, ACTIVE, HARD_OFF)', () => {
  const DROPPED = [
    'keri alla', 'saada', 'tere Mari', 'ma tahtsin ütelda et tulen', 'ütlesin talle', 'ütles et tuleb', 'ütleb ta', 'mine', 'kas sa kuuled', 'kell on viis',
    'jah', 'ei', 'aitäh', 'kaks', 'see on hea', 'ma ütlen sulle', 'okei', 'vaikus', 'kuule', 'tule siia',
  ]
  const WOKEN: ReadonlyArray<readonly [string, string]> = [
    ['Ütle, keri alla', 'keri alla'],
    ['ütle tere Mari', 'tere Mari'],
    ['ütel jõuan kell viis', 'jõuan kell viis'],
    ['Üтле, aitäh', 'aitäh'],
    ['ütle mine', 'mine'],
    ['ÜTLE homme', 'homme'],
    ['ütle... kas sobib', 'kas sobib'],
    ['Ütle: jah', 'jah'],
    ['ütle vaikus', 'vaikus'],
    ['ütle kaks', 'kaks'],
  ]

  it('PASSIVE: 20 finals without the word reach nothing (no rules, no page, no strip words); 10 with it are acted on, the word stripped', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: false }, wakeWord: 'Ütle' })
    t.engine.start()
    expect(t.state.line).toBe(STRINGS.et.wake.prompt('Ütle'))
    for (const final of DROPPED) t.say(final)
    await t.engine.idle()
    expect(seen).toEqual([])
    expect(t.ran.filter((c) => c.kind !== 'readBox')).toEqual([])
    expect(t.heard).toEqual([])
    expect(t.state.ignored).toBe(STRINGS.et.wake.notForMe(20))
    for (const [final] of WOKEN) t.say(final)
    await t.engine.idle()
    expect(seen).toEqual(WOKEN.map(([, want]) => want))
    // The strip shows only what was said to Ütle, the word stripped.
    expect(t.heard).toEqual(WOKEN.map(([, want]) => want))
    expect(t.state.wakeOpen).toBe(true)
    expect(t.state.ignored).toBe('')
  })

  it('PASSIVE: nothing of the room reaches the bar, the box, the model or the queue; the strip counts it quietly', async () => {
    const t = setup({ logic: { ...asking, inpagePreview: previewing.inpagePreview }, box: { present: true, text: 'Tere.', armed: true }, wakeWord: 'Ütle', ask: () => Promise.resolve(answer({ kind: 'dictate', text: 'x' })) })
    t.engine.start()
    t.partial('kas sa')
    t.partial('kas sa tuled ka')
    t.say('kas sa tuled ka poodi')
    t.partial('ma ei')
    t.say('ma ei tea veel')
    t.say('Ma ütlen sulle homme.')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    expect(t.asked).toEqual([])
    expect(t.heard).toEqual([])
    expect(t.spends).toEqual([])
    expect(t.instant('saada')).toBe(false)
    expect(t.state.ignored).toBe(STRINGS.et.wake.notForMe(3))
    expect(STRINGS.et.wake.notForMe(3)).toBe('3 lauset ei olnud mulle')
    expect(t.state.wakeOpen ?? false).toBe(false)
  })

  it('PASSIVE: "No nii, Ütle, keri alla" mid-sentence wakes, the lead-in never reaches the rules or the strip', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: false }, wakeWord: 'Ütle' })
    t.engine.start()
    t.partial('No nii')
    t.partial('No nii, Ütle, keri')
    t.say('No nii, Ütle, keri alla')
    await t.engine.idle()
    expect(seen).toEqual(['keri alla'])
    expect(t.heard.some((h) => h.includes('No nii'))).toBe(false)
    expect(t.heard.at(-1)).toBe('keri alla')
  })

  it("PASSIVE: \"ütlemine youtube'i\" (the recogniser's glued form) wakes and runs \"mine youtube'i\" once", async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: false }, wakeWord: 'Ütle' })
    t.engine.start()
    t.say("ütlemine youtube'i")
    await t.engine.idle()
    expect(seen).toEqual(["mine youtube'i"])
  })

  it('the bare word toggles: PASSIVE to ACTIVE and back, nothing typed either way; a woken command stays ACTIVE', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: true }, wakeWord: 'Ütle' })
    t.engine.start()
    t.say('Ütle.')
    await t.engine.idle()
    expect(t.state.wakeOpen).toBe(true)
    expect(t.state.line).toBe(STRINGS.et.wake.active)
    t.say('tere Mari')
    await t.engine.idle()
    t.say('Ütle')
    await t.engine.idle()
    expect(t.state.wakeOpen).toBe(false)
    expect(t.state.line).toBe(STRINGS.et.wake.passive('Ütle'))
    t.say('see on room talk')
    await t.engine.idle()
    t.say('ütle mine')
    await t.engine.idle()
    expect(t.state.wakeOpen).toBe(true)
    expect(seen).toEqual(['tere Mari', 'mine'])
  })

  it('ACTIVE ends after 20 s of silence, never while a task runs; "aitab" and a sent message end it at once', async () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const goTo = (url: string): IntentAnswer['intent'] => ({ kind: 'command', command: { kind: 'goTo', url } })
    // A chain of two page loads of 15 s each: 30 s of work, longer than the idle time.
    const t = setup({
      logic: recording(seen, asking),
      box: { present: false, text: '', armed: false },
      wakeWord: 'Ütle',
      goToMs: 15_000,
      ask: (request) =>
        request.chain !== undefined
          ? Promise.resolve(answer(goTo('https://b.ee/'), 'b', true))
          : request.utterance.startsWith('mine a.ee')
            ? Promise.resolve({ intent: goTo('https://a.ee/'), say: 'a', done: true, plan: ['mine b.ee'] })
            : Promise.resolve({ error: 'unreachable' }),
    })
    t.engine.start()
    t.say('Ütle, mine a.ee ja siis b.ee')
    await vi.advanceTimersByTimeAsync(25_000)
    expect(t.state.wakeOpen).toBe(true)
    await vi.advanceTimersByTimeAsync(6_000)
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'goTo')).toHaveLength(2)
    // The idle time runs from the end of the task.
    await vi.advanceTimersByTimeAsync(18_000)
    expect(t.state.wakeOpen).toBe(true)
    t.partial('ja')
    await vi.advanceTimersByTimeAsync(19_000)
    expect(t.state.wakeOpen).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(t.state.wakeOpen).toBe(false)
    expect(t.state.line).toBe(STRINGS.et.wake.passive('Ütle'))
    t.say('ütle tere')
    await t.engine.idle()
    t.say('aitab')
    await t.engine.idle()
    expect(t.state.wakeOpen).toBe(false)
    t.say('ütle kaks')
    await t.engine.idle()
    t.say('saada')
    await t.engine.idle()
    expect(t.ran.some((c) => c.kind === 'pressSend')).toBe(true)
    expect(t.state.wakeOpen).toBe(false)
    t.say('tere jälle')
    await t.engine.idle()
    expect(seen).toEqual(['mine a.ee ja siis b.ee', 'tere', 'kaks', 'saada'])
  })

  it('HARD_OFF: stopping by hand ends everything; the next start is PASSIVE and needs the word again', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: true }, wakeWord: 'Ütle' })
    t.engine.start()
    t.say('ütle tere')
    await t.engine.idle()
    t.engine.stop()
    expect(t.state.wakeOpen).toBe(false)
    t.say('ütle veel')
    await t.engine.idle()
    t.engine.start()
    t.say('veel')
    await t.engine.idle()
    expect(seen).toEqual(['tere'])
  })

  it('ACTIVE: a partial is previewed again; a continuation of a woken final passes, one of a dropped final is gated on its own', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen), box: { present: true, text: '', armed: false }, wakeWord: 'Ütle' })
    t.engine.start()
    t.say('tere')
    t.continued('tere siis vaikus', 'siis vaikus')
    t.say('ütle mine')
    t.continued('ütle mine siis kaks', 'siis kaks')
    await t.engine.idle()
    expect(seen).toEqual(['mine', 'siis kaks'])
  })

  it('wake: the voice entry flow of Minu andmed is not gated', async () => {
    const t = setup({ wakeWord: 'Ütle' })
    t.engine.start()
    t.engine.setEntry(true)
    t.say('r')
    await t.engine.idle()
    expect(t.ran).toEqual([{ kind: 'savedEntry', utterance: 'r' }])
  })

  it('without wake mode nothing is gated and wakeOpen is never published', async () => {
    const seen: string[] = []
    const t = setup({ logic: recording(seen) })
    t.engine.start()
    t.say('tere')
    await t.engine.idle()
    expect(seen).toEqual(['tere'])
    expect(t.state.wakeOpen).toBeUndefined()
  })

  it('#2 privacy: with a hosted server or a cloud recogniser, wake mode does not start the microphone and says why (0 frames in PASSIVE)', async () => {
    for (const option of [{ hosted: true }, { uploads: true }]) {
      const t = setup({ wakeWord: 'Ütle', ...option })
      t.engine.start()
      t.engine.toggle()
      t.engine.toggle()
      await t.engine.idle()
      expect(t.starts(), JSON.stringify(option)).toBe(0)
      expect(t.state.problem).toBe(STRINGS.et.wake.uploadsOff)
      expect(t.state.listening ?? false).toBe(false)
    }
    // Always-on with a hosted server starts as before: there every word is meant to be heard.
    const always = setup({ hosted: true })
    always.engine.start()
    expect(always.starts()).toBe(1)
  })
})
