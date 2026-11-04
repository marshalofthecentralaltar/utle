// One utterance's turn in the queue (docs/ARCHITECTURE.md 21.3): the box it is judged against,
// places by voice, the rules, and then the rules' step, type-first, or the model first. Moved out of
// createEngine in round 13 (MACHINES); the route is decided in engine/goalMachine.ts.

import type { BoxState } from '../../../src/browser/protocol.ts'
import { inDocument } from '../../../src/core/documentMode.ts'
import { placeByNoun, placeCommand, placeHost, placeNounSaid, placeVoice } from '../../../src/core/places.ts'
import { NO_BOX, PLACE_ASK_MS } from './constants.ts'
import { answeredOf, isStale, routeOf } from './goalMachine.ts'
import { askOnce, beside, follow, perform, verify } from './goals.ts'
import { careOf, clipGoals, wordCount } from './helpers.ts'
import type { Job, Live, Shell } from './types.ts'

const settled = (set: Set<Promise<void>>): Promise<unknown> => Promise.all([...set])

/**
 * Round 8 (29.4.3): saving or removing a place by voice. True when the utterance was that (done, or
 * asking for the word). An answer to the question that is not a usable word ends the question and goes on as usual.
 */
async function placeByVoice(sh: Shell, job: Job, box: BoxState, u: Live | null): Promise<boolean> {
  const { st, wakeText } = sh
  let want = placeVoice(job.utterance, box.armed)
  const asked = st.placeAsk
  st.placeAsk = null
  if (want === null && asked !== null && Date.now() < asked.until) {
    const noun = placeNounSaid(job.utterance)
    if (noun !== '') want = { action: asked.action, noun }
  }
  if (want === null) return false
  if (u !== null) await sh.takeBack(u)
  if (want.noun === null) {
    st.placeAsk = { action: want.action, until: Date.now() + PLACE_ASK_MS }
    sh.say(want.action === 'save' ? wakeText.placeAsk : wakeText.placeAskRemove)
    return true
  }
  if (want.action === 'remove' && placeByNoun(st.places, want.noun) === undefined) {
    sh.say(wakeText.placeNotThere(want.noun))
    return true
  }
  const result = await sh.runSafe(want.action === 'save' ? { kind: 'savePlace', noun: want.noun } : { kind: 'removePlace', noun: want.noun })
  if (!result.ok) sh.say(wakeText.placeNotSaved)
  else sh.say(want.action === 'save' ? wakeText.placeSaved(want.noun, placeHost(result.tab?.url ?? '')) : wakeText.placeRemoved(want.noun))
  return true
}

/** One job in its turn. u: the live utterance whose preview its partials typed, or null. */
export async function handleJob(sh: Shell, job: Job, u: Live | null): Promise<void> {
  const { deps, st, work, inpageText } = sh
  try {
    // A send waits for every verification: nothing is sent while the box is being judged. Any
    // other utterance waits only for a verification running page commands, so commands of two
    // utterances do not interleave.
    await settled(job.send || job.continued ? work.pending : work.acting)
    work.beginWork(job)
    // Round 5: "katkesta" came while this one waited: nothing of it runs, its preview goes.
    if (job.dropped) {
      if (u !== null) await sh.takeBack(u)
      return
    }
    // Round 4: a continued utterance carries what the last one finished as its completed goals.
    if (job.continued && job.chain !== null) job.chain = { ...job.chain, completed: clipGoals(st.lastDone) }
    let box: BoxState
    if (u === null) {
      box = await sh.readBox()
    } else {
      u.over = true
      await u.ready
      if (u.typing !== null) await u.typing
      // The base, never the box as it reads now: that holds the preview. A plain send reads the box as it is now (review).
      box = job.send ? await sh.readBox() : (u.base ?? NO_BOX)
    }
    // Round 8 (29.2): in a document the rules hear whether the pause before this final was a long one.
    if (inDocument(box)) st.session = { ...st.session, paused: job.paused === true }
    // Round 8 (29.4.3): "lisa koht uudised" saves the tab in front; "lisa koht" asks for the word first.
    if (await placeByVoice(sh, job, box, u)) {
      st.lastDone = clipGoals([job.utterance])
      return
    }
    // Round 8: "vaata uudiseid" opens his place, before the rules; never in an armed box (it may be a message).
    const place = box.armed ? null : placeCommand(job.utterance, st.places)
    if (place !== null) {
      await perform(sh, await beside(sh, { session: st.session, commands: [{ kind: 'goTo', url: place.url }], line: sh.wakeText.opening(place.place.label) }, box, null), u, '', job)
      st.lastDone = clipGoals([job.utterance])
      return
    }
    const before = st.session
    const recentBefore = st.recent
    const rules = deps.logic.inpageStep(st.session, job.utterance, box)
    // Round 8 (29.4.1): words the rules type into an armed box open the dictation window.
    sh.wakeDictation(job, box, rules)
    const stale = isStale(job.arrived, job.continued, Date.now())
    const single = box.single === true
    const route = routeOf({ ask: rules.ask === true, armed: box.armed, single, inDocument: inDocument(box), words: wordCount(job.utterance), stale, cancelled: job.cancelled })
    if (route === 'rules') {
      await perform(sh, await beside(sh, rules, box, null), u, stale ? inpageText.catchingUp : '', job)
      st.lastDone = clipGoals([job.utterance])
      return
    }
    if (route === 'typeFirst') {
      // Type first, verify after: the words are in the box at once, and the model only takes
      // them back when it is sure they were something else. The verification does not hold the queue (round 3).
      const typed = await perform(sh, rules, u, '', job)
      const typedSession = st.session
      const expected = rules.commands.reduce<string | null>((text, c) => (c.kind === 'setText' ? c.text : text), null)
      if (!job.cancelled) {
        // Round 9: the verification's job reports the task's spend, not this one.
        job.handedOff = true
        verify(sh, job, box, before, typedSession, typed, expected, recentBefore)
      }
      return
    }
    // Nothing was typed, so there is nothing to show yet: wait for the model.
    work.think(true)
    deps.publish({ line: careOf(job) === 'careful' ? inpageText.thinkingLong : inpageText.thinking })
    try {
      const heard = await askOnce(sh, job, box, box.text, recentBefore, [])
      if (job.dropped) {
        if (u !== null) await sh.takeBack(u)
        return
      }
      const answered = answeredOf({ heard: heard === null ? null : { unclear: heard.intent.kind === 'unclear', plan: heard.plan.length }, single, armed: box.armed, modelOff: sh.modelOff() })
      if (answered === 'fieldUnverified') {
        // A single-line field with a model that gave no answer gets nothing typed (round 5).
        if (u !== null) await sh.takeBack(u)
        sh.say(inpageText.fieldUnverified)
        return
      }
      if (answered === 'rules' || heard === null) {
        await perform(sh, await beside(sh, rules, box, null), u, '', job)
        return
      }
      if (answered === 'rulesUnclear') {
        job.ending = 'unclear'
        await perform(sh, rules, u, '', job)
        return
      }
      await follow(sh, job, box, recentBefore, heard, u)
    } finally {
      work.think(false)
    }
  } finally {
    work.endWork(job)
  }
}
