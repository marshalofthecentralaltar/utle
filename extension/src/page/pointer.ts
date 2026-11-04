// The pointer as a mouse moves it: the events of arriving, leaving and clicking, and where it rests (round 13: out of read.ts).

import { elementAt } from '../box.ts'

/** The element the pointer rests on (hover), while the page may still react to it. */
let hovered: HTMLElement | null = null

let hoverTimer: ReturnType<typeof setInterval> | null = null

/** The centre of the element's box, clamped to the screen, as event coordinates. */
function centreOf(el: HTMLElement): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect()
  return {
    clientX: (Math.max(r.left, 0) + Math.min(r.right, window.innerWidth)) / 2,
    clientY: (Math.max(r.top, 0) + Math.min(r.bottom, window.innerHeight)) / 2,
  }
}

export function mouseInit(el: HTMLElement, button = 0): MouseEventInit {
  return { bubbles: true, cancelable: true, composed: true, view: window, ...centreOf(el), button, buttons: button === 2 ? 2 : 1 }
}

export function pointerInit(el: HTMLElement, button = 0): PointerEventInit {
  return { ...mouseInit(el, button), pointerType: 'mouse', isPrimary: true }
}

/** The element at el's centre when it is inside el (a span of a message), else el: where a real pointer would land. */
export function targetAt(el: HTMLElement): HTMLElement {
  const { clientX, clientY } = centreOf(el)
  const hit = elementAt(clientX, clientY)
  return hit instanceof HTMLElement && el.contains(hit) ? hit : el
}

/** The pointer and mouse moves, as a pointer resting on el sends them. */
export function move(el: HTMLElement): void {
  el.dispatchEvent(new PointerEvent('pointermove', { ...pointerInit(el), buttons: 0 }))
  el.dispatchEvent(new MouseEvent('mousemove', { ...mouseInit(el), buttons: 0 }))
}

/**
 * The events a mouse sends when it arrives over el: over (bubbling) and enter (on el and on each
 * ancestor, as the browser fires them) for pointer and mouse, then a move. Hover-only controls
 * (WhatsApp's message arrow, YouTube's card menu, Gmail's row actions) show on these.
 */
export function arrive(el: HTMLElement): void {
  const pointer = { ...pointerInit(el), buttons: 0 }
  const mouse = { ...mouseInit(el), buttons: 0 }
  el.dispatchEvent(new PointerEvent('pointerover', pointer))
  el.dispatchEvent(new MouseEvent('mouseover', mouse))
  const chain: HTMLElement[] = []
  for (let node: HTMLElement | null = el; node && node !== document.documentElement; node = node.parentElement) chain.unshift(node)
  for (const node of chain) {
    node.dispatchEvent(new PointerEvent('pointerenter', { ...pointer, bubbles: false }))
    node.dispatchEvent(new MouseEvent('mouseenter', { ...mouse, bubbles: false }))
  }
  move(el)
}

/** The events a mouse sends when it leaves el. */
function leave(el: HTMLElement): void {
  const pointer = { ...pointerInit(el), buttons: 0 }
  const mouse = { ...mouseInit(el), buttons: 0 }
  el.dispatchEvent(new PointerEvent('pointerout', pointer))
  el.dispatchEvent(new MouseEvent('mouseout', mouse))
  for (let node: HTMLElement | null = el; node && node !== document.documentElement; node = node.parentElement) {
    node.dispatchEvent(new PointerEvent('pointerleave', { ...pointer, bubbles: false }))
    node.dispatchEvent(new MouseEvent('mouseleave', { ...mouse, bubbles: false }))
  }
}

/** The pointer comes to rest on el: whatever it rested on before (hover) is left, unless el is inside it. */
export function restOn(el: HTMLElement): void {
  stopHover(el)
  hovered = el
}

/** The hover sequence, the pointer sequence and a click, as a mouse would send them. */
export function activate(el: HTMLElement): void {
  restOn(el)
  arrive(el)
  el.dispatchEvent(new PointerEvent('pointerdown', pointerInit(el)))
  el.dispatchEvent(new MouseEvent('mousedown', mouseInit(el)))
  el.dispatchEvent(new PointerEvent('pointerup', { ...pointerInit(el), buttons: 0 }))
  el.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit(el), buttons: 0 }))
  el.click()
}

/** The pointer leaves what it rested on. Leaving a parent of the next target would hide what he is after, so that is kept. */
function stopHover(next: HTMLElement | null = null): void {
  if (hoverTimer !== null) clearInterval(hoverTimer)
  hoverTimer = null
  const old = hovered
  hovered = null
  if (old && old.isConnected && old !== next && !(next && old.contains(next))) leave(old)
}

/** hover (round 4): a move on target every `every` ms until `until`, while the pointer still rests on el. */
export function holdOn(el: HTMLElement, target: HTMLElement, until: number, every: number): void {
  hoverTimer = setInterval(() => {
    if (hovered !== el || !el.isConnected || Date.now() > until) {
      if (hoverTimer !== null) clearInterval(hoverTimer)
      hoverTimer = null
      return
    }
    move(target.isConnected ? target : el)
  }, every)
}

/** A navigation: the repeat stops; the pointer still rests where it was. */
export function stopRepeat(): void {
  if (hoverTimer !== null) clearInterval(hoverTimer)
  hoverTimer = null
}
