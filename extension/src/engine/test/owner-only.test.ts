// The in-page engine: only the owner, fail closed (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STRINGS } from '../../../../src/core/strings.ts'
import { quickReply } from '../../../../src/core/quickReply.ts'
import { messageCommand } from '../../../../src/core/message.ts'
import { SPEAKER_REASONS, verdictFor } from '../../../../src/speech/asrProtocol.ts'
import type { SpeakerDecision, SpeakerReason } from '../../../../src/speech/asrProtocol.ts'
import { answer, SENTENCE, setup } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

// Issue #3 work package A: the baseline that fails on main. With Kuula ainult mind on, nothing
// speech-driven may reach the page or the model before the server verified the owner's voice for
// that very segment.
describe('issue #3: only the owner, fail closed in the engine', () => {
  it('a partial with only-owner on types nothing into the box and is not shown', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    t.partial('saada')
    t.partial('saada see')
    await t.engine.idle()
    expect(t.ran.filter((c) => c.kind === 'setText')).toEqual([])
    expect(t.heard).toEqual([])
  })

  it('an utterance without a speaker decision runs nothing, asks no model and is not shown', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    t.say('saada')
    t.say(SENTENCE)
    t.continued(`${SENTENCE} siis saada`, 'siis saada')
    await t.engine.idle()
    expect(t.ran).toEqual([])
    expect(t.asked).toEqual([])
    expect(t.heard).toEqual([])
  })
})

describe('only the owner, the engine wall (round 10, ARCHITECTURE 31.4): zero side effects per deny case', () => {
  const decided = (reason: SpeakerReason, over: Partial<SpeakerDecision> = {}): SpeakerDecision => ({ segmentId: 1, sessionId: 's', profileVersion: 'v1-x', verdict: verdictFor(reason), reason, timings: { judgeMs: 10 }, ...over })
  const say = (t: ReturnType<typeof setup>, text: string, decision?: SpeakerDecision): void => {
    const h = t.handlers()
    if (decision === undefined) h?.onUtterance(text)
    else h?.onUtterance(text, decision)
  }
  /** Nothing ran on the page, nothing was asked of the model, nothing was shown or queued. */
  const nothing = async (t: ReturnType<typeof setup>): Promise<void> => {
    await t.engine.idle()
    expect(t.ran).toEqual([])
    expect(t.asked).toEqual([])
    expect(t.heard).toEqual([])
    expect(t.spends).toEqual([])
  }
  const denials: Array<[string, SpeakerDecision | undefined]> = [
    ['no decision', undefined],
    ...SPEAKER_REASONS.filter((r) => r !== 'verified_owner').map((r): [string, SpeakerDecision] => [r, decided(r)]),
    ['owner verdict without verified_owner', decided('insufficient_audio', { verdict: 'owner' })],
    ['verified_owner reason without the owner verdict', decided('verified_owner', { verdict: 'unknown' })],
  ]
  for (const [name, decision] of denials) {
    it(`denies ${name}: no setText, no command, no /api/intent, no queue, no strip words`, async () => {
      const t = setup({ onlyOwner: true, ask: () => Promise.resolve(answer({ kind: 'command', command: { kind: 'clickItem', id: 3 } }, 'x')) })
      t.engine.start()
      t.partial('saada')
      say(t, 'saada', decision)
      say(t, SENTENCE, decision)
      say(t, 'katkesta', decision)
      say(t, "ava youtube'i", decision)
      t.handlers()?.onUtteranceContinued(`${SENTENCE} siis saada`, 'siis saada', decision)
      await nothing(t)
    })
  }

  it('a verified owner utterance runs as before, and its partials are still never typed', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    t.partial('tere')
    say(t, 'tere', decided('verified_owner'))
    await t.engine.idle()
    expect(t.ran).toEqual([{ kind: 'readBox' }, { kind: 'setText', text: 'xtere' }])
    expect(t.heard).toEqual(['tere'])
  })

  it('the wake word does not authorize: an unverified "ütle ..." opens nothing and runs nothing', async () => {
    const t = setup({ onlyOwner: true, wakeWord: 'ütle' })
    t.engine.start()
    t.partial('ütle tere')
    say(t, 'ütle tere')
    say(t, 'tere')
    await nothing(t)
  })

  it('the voice entry flow takes nothing unverified', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    t.engine.setEntry(true)
    say(t, 'minu nimi on Mari', decided('rejected_other'))
    await nothing(t)
  })

  it('with the mode off the handlers are the very same as before', async () => {
    const t = setup()
    t.engine.start()
    t.partial('te')
    say(t, 'tere')
    await t.engine.idle()
    expect(t.ran.map((c) => c.kind)).toContain('setText')
  })
})

describe('criterion 6 (round 10, 31.7): a short word without enough owner audio asks for the longer form', () => {
  it('insufficient_audio runs nothing, asks nothing and puts the longer form on the strip; no recency, no exception for send', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    const owner: SpeakerDecision = { segmentId: 1, sessionId: 's', profileVersion: 'v1-x', verdict: 'owner', reason: 'verified_owner', timings: { judgeMs: 10 } }
    t.handlers()?.onUtterance('tere', owner)
    await t.engine.idle()
    const before = t.ran.length
    // Right after the owner, "saada" with 0.4 s of speech: the recogniser drops it with insufficient_audio.
    t.handlers()?.onForeign('insufficient_audio')
    await t.engine.idle()
    expect(t.ran.length).toBe(before)
    expect(t.asked).toEqual([])
    expect(t.lines.at(-1)).toBe(STRINGS.et.strip.voiceTooShort)
    expect(STRINGS.et.strip.voiceTooShort).toContain('saada sõnum')
    expect(STRINGS.et.strip.voiceTooShort).toContain('jah, kinnitan')
  })

  it('another reason (someone else) does not ask for the longer form', async () => {
    const t = setup({ onlyOwner: true })
    t.engine.start()
    t.handlers()?.onForeign('rejected_other')
    await t.engine.idle()
    expect(t.lines).not.toContain(STRINGS.et.strip.voiceTooShort)
  })

  it('the longer forms the strip asks for are understood: "jah, kinnitan" is yes, "saada sõnum" sends', () => {
    expect(quickReply('jah, kinnitan')).toEqual({ kind: 'yes' })
    expect(quickReply('kinnitan')).toEqual({ kind: 'yes' })
    expect(messageCommand('saada sõnum')?.kind).toBe('send')
  })
})
