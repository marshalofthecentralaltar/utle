// Speech session: a slow decoder and flush (moved from server/asrSession.test.ts, round 13)
import { describe, expect, it } from 'vitest'
import { KEEP_MS, LAG_REPORT_MS, MAX_BACKLOG_MS } from '../../asrSession.ts'
import { frame, setup } from './builders.ts'

describe('a slow decoder', () => {
  it('keeps the backlog bounded: the oldest audio is dropped and a lag message says how far behind it was', () => {
    const { sent, loop, session } = setup()
    // Audio arrives for 2 s while nothing is decoded.
    for (let i = 0; i < 20; i += 1) session.audio(frame(1))
    expect(session.backlogMs()).toBeLessThanOrEqual(MAX_BACKLOG_MS)
    expect(sent[0]).toEqual({ type: 'lag', ms: MAX_BACKLOG_MS + 100 })
    // After the drop the queue holds KEEP_MS, so the delay once decoding resumes is at most that.
    expect(session.stats().droppedMs).toBe(MAX_BACKLOG_MS + 100 - KEEP_MS)
    loop.settle()
    expect(session.backlogMs()).toBe(0)
    expect(session.stats().decodedMs + session.stats().droppedMs).toBe(session.stats().receivedMs)
  })

  it('reports lag at most every LAG_REPORT_MS, and 0 once caught up', () => {
    const { sent, loop, clock, session } = setup()
    const lags = (): number[] => sent.filter((message) => message.type === 'lag').map((message) => (message.type === 'lag' ? message.ms : -1))
    for (let i = 0; i < 16; i += 1) session.audio(frame(1))
    expect(lags()).toEqual([1600])
    // More drops within the report interval say nothing new.
    clock.now += LAG_REPORT_MS - 1
    for (let i = 0; i < 13; i += 1) session.audio(frame(1))
    expect(lags()).toEqual([1600])
    // Past it, the next drop is reported.
    clock.now += 1
    for (let i = 0; i < 13; i += 1) session.audio(frame(1))
    expect(lags()).toEqual([1600, 1600])
    // Caught up: lag 0, but not before LAG_REPORT_MS has passed since the last report.
    loop.settle()
    expect(session.backlogMs()).toBe(0)
    expect(lags()).toEqual([1600, 1600])
    clock.now += LAG_REPORT_MS
    session.audio(frame(1))
    loop.settle()
    expect(lags()).toEqual([1600, 1600, 0])
    // Silence from then on: no more lag messages.
    session.audio(frame(1))
    loop.settle()
    expect(lags()).toEqual([1600, 1600, 0])
  })

  it('ends a drop at a quiet frame near the cut rather than in the middle of a word', () => {
    const { loop, session } = setup()
    // 13 loud frames, then 2 quiet, then loud until the backlog overflows at 16 frames.
    for (let i = 0; i < 13; i += 1) session.audio(frame(1))
    session.audio(frame(0))
    session.audio(frame(0))
    session.audio(frame(2))
    // A plain cut would keep 300 ms: frames 14 (quiet), 15 (quiet), 16 (loud), splicing frame 13 to nothing.
    // Frame 13 (loud) next to frame 14 (quiet) is already a clean cut, so nothing more goes.
    expect(session.backlogMs()).toBe(KEEP_MS)
    loop.settle()

    const second = setup()
    for (let i = 0; i < 14; i += 1) second.session.audio(frame(1))
    second.session.audio(frame(0))
    second.session.audio(frame(2))
    // The plain cut lands between two loud frames (13 and 14); the quiet frame 15 is 100 ms on, so the drop ends there.
    expect(second.session.backlogMs()).toBe(100)
    expect(second.session.stats().droppedMs).toBe(1500)
  })

  it('does not drop beyond CUT_SEARCH_MS looking for a quiet frame', () => {
    const { session } = setup()
    for (let i = 0; i < 16; i += 1) session.audio(frame(1))
    expect(session.backlogMs()).toBe(KEEP_MS)
  })
})

describe('flush', () => {
  it('decodes what is queued, sends the utterance so far as a final, and the next frame starts fresh', () => {
    const { recognizer, sent, loop, session } = setup()
    session.audio(frame(1))
    session.audio(frame(2))
    session.flush()
    session.audio(frame(3))
    loop.settle()
    expect(sent).toEqual([
      { type: 'partial', text: 'ava' },
      { type: 'partial', text: 'ava uus' },
      { type: 'final', text: 'ava uus' },
      { type: 'partial', text: 'vaheleht' },
    ])
    expect(recognizer.resets).toBe(1)
  })

  it('sends no final when nothing was heard', () => {
    const { sent, loop, session } = setup()
    session.audio(frame(0))
    session.flush()
    loop.settle()
    expect(sent).toEqual([])
  })

  it('still answers when the frames queued before it were dropped', () => {
    const { sent, loop, session } = setup()
    session.audio(frame(1))
    session.flush()
    for (let i = 0; i < 16; i += 1) session.audio(frame(2))
    loop.settle()
    // The first frame went with the drop, so the flush had nothing to finalise, but the stream went on:
    // the 300 ms kept after the drop plus the frame that came after it.
    expect(sent[0]).toEqual({ type: 'lag', ms: 1600 })
    expect(sent.filter((message) => message.type === 'final')).toEqual([])
    expect(sent.at(-1)).toEqual({ type: 'partial', text: Array(4).fill('uus').join(' ') })
  })
})
