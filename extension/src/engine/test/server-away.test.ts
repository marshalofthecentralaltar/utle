// The in-page engine: the server going away and coming back (moved from extension/src/engine.test.ts, round 13)
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STRINGS } from '../../../../src/core/strings.ts'
import { setup } from './builders.ts'

afterEach(() => {
  vi.useRealTimers()
})

// ---------- the first run (30.1, ONBOARD lane): server-down lines and the connection dot ----------
describe('the server going away and coming back (30.1)', () => {
  const S = STRINGS.et.strip
  const count = (list: string[], value: string): number => list.filter((x) => x === value).length

  it('server down: a local address says the local line once, however often the socket fails; listening stays on', async () => {
    const t = setup()
    t.engine.start()
    await t.engine.idle()
    t.connection('connecting')
    t.connection('down')
    t.connection('down')
    t.connection('down')
    expect(t.state.problem).toBe(S.serverDownLocal)
    expect(count(t.problems, S.serverDownLocal)).toBe(1)
    expect(t.state.listening).toBe(true)
    expect(t.state.connection).toBe('down')
    expect(S.serverDownLocal).toBe('Kõneserver ei vasta. Palu abilisel see käivitada (npm run dev).')
    expect(STRINGS.en.strip.serverDownLocal).toBe('The speech server is not answering. Ask your helper to start it (npm run dev).')
  })

  it('hosted: a hosted address says the hosted line instead', async () => {
    const t = setup({ hosted: true })
    t.engine.start()
    await t.engine.idle()
    t.connection('down')
    expect(t.state.problem).toBe(S.serverDownHosted)
    expect(S.serverDownHosted).toBe('Kõneserver ei vasta. Kontrolli internetiühendust või palu abilisel vaadata serverit.')
    expect(STRINGS.en.strip.serverDownHosted).toBe('The speech server is not answering. Check the internet connection or ask your helper to look at the server.')
  })

  it('server down: a 401 from the status says the wrong-token line, not the down line', async () => {
    const t = setup({ status: 'bad_token', hosted: true })
    t.engine.start()
    await t.engine.idle()
    t.connection('down')
    expect(t.state.problem).toBe(S.badToken)
    expect(t.problems).not.toContain(S.serverDownHosted)
  })

  it('server back: "Server vastab jälle." once when the socket is ready again, and the problem clears', async () => {
    const t = setup()
    t.engine.start()
    await t.engine.idle()
    t.connection('connecting')
    t.connection('connected')
    expect(t.lines).not.toContain(S.serverBack)
    t.connection('down')
    t.connection('connected')
    t.connection('connected')
    expect(t.state.problem).toBe('')
    expect(t.state.line).toBe(S.serverBack)
    expect(count(t.lines, S.serverBack)).toBe(1)
    expect(S.serverBack).toBe('Server vastab jälle.')
    expect(STRINGS.en.strip.serverBack).toBe('The server is answering again.')
    // A second outage is a new one: the line is said again, once.
    t.connection('down')
    t.connection('down')
    t.connection('connected')
    expect(count(t.problems, S.serverDownLocal)).toBe(2)
    expect(count(t.lines, S.serverBack)).toBe(2)
  })

  it('server down: turning listening off ends the outage; the next failing start says the line again', async () => {
    const t = setup()
    t.engine.start()
    await t.engine.idle()
    t.connection('down')
    t.engine.stop()
    t.engine.start()
    t.connection('connecting')
    t.connection('down')
    expect(count(t.problems, S.serverDownLocal)).toBe(2)
    expect(t.lines).not.toContain(S.serverBack)
  })

  it('server down: the connection dot follows the socket (connecting, connected, down)', async () => {
    const t = setup()
    t.engine.start()
    await t.engine.idle()
    t.connection('connecting')
    t.connection('connected')
    t.connection('down')
    t.connection('connected')
    expect(t.connections.slice(-4)).toEqual(['connecting', 'connected', 'down', 'connected'])
  })
})
