import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { GLOSSARY, type GlossaryKey } from '../lib/glossary.ts'
import { InfoIcon } from './icons.tsx'
import './tooltip.css'

// A small "what does this mean?" trigger, next to the term it explains.
//
// The definition is never written here: it comes from `lib/glossary.ts`, so
// one term has one explanation across both consoles. The bubble is rendered
// into `document.body` rather than next to the trigger: the rent card clips
// its overflow, and a card that cuts the explanation in half is worse than
// no explanation at all. Portalling also lets the bubble follow the trigger
// on scroll and stay inside the viewport at 375px.

type Align = 'start' | 'center' | 'end'
type Position = { top: number; left: number }

const GAP = 8
const EDGE = 12

/** Whether this focus came from the keyboard (or a screen reader). */
function isKeyboardFocus(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible')
  } catch {
    // Older engines do not know :focus-visible; opening is the safe default.
    return true
  }
}

export default function InfoHint({
  term,
  align = 'center',
}: {
  term: GlossaryKey
  align?: Align
}) {
  const entry = GLOSSARY[term]
  const id = useId()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<Position | undefined>(undefined)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const bubbleRef = useRef<HTMLSpanElement>(null)
  // Mirrors `open` so the click handler can branch without nesting a second
  // state update inside the updater.
  const openRef = useRef(false)
  // A mouse click on an already-hovered trigger should not close it; a tap
  // should toggle it. The pointer type and the state at press time tell them
  // apart — touch browsers may also focus the button before the click.
  const lastPointer = useRef<string | null>(null)
  const openAtPress = useRef(false)

  const setOpenState = useCallback((next: boolean) => {
    openRef.current = next
    setOpen(next)
    // A fresh open starts unpositioned: the bubble stays invisible for one
    // layout pass instead of flashing at the previous term's coordinates.
    if (next) setPosition(undefined)
  }, [])

  const place = useCallback(() => {
    const trigger = triggerRef.current
    const bubble = bubbleRef.current
    if (trigger === null || bubble === null) return

    const anchor = trigger.getBoundingClientRect()
    const size = bubble.getBoundingClientRect()
    const viewport = document.documentElement.clientWidth

    let left = anchor.left + anchor.width / 2 - size.width / 2
    if (align === 'start') left = anchor.left - GAP
    if (align === 'end') left = anchor.right - size.width + GAP
    left = Math.min(Math.max(EDGE, left), viewport - size.width - EDGE)

    let top = anchor.bottom + GAP
    const below = top + size.height
    if (
      below > window.innerHeight - EDGE &&
      anchor.top - size.height - GAP > EDGE
    ) {
      top = anchor.top - size.height - GAP
    }

    setPosition({ top, left })
  }, [align])

  useLayoutEffect(() => {
    if (!open) return
    place()
    window.addEventListener('resize', place)
    // Capture scrolling: the trigger may sit inside a scrolling table.
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])

  useEffect(() => {
    if (!open) return

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      // Focus already lives on the trigger for keyboard users; a hover-opened
      // bubble never had it, so there is nowhere to send focus back to.
      setOpenState(false)
    }

    function closeOutside(event: PointerEvent) {
      const target = event.target as Node
      if (triggerRef.current?.contains(target)) return
      if (bubbleRef.current?.contains(target)) return
      setOpenState(false)
    }

    document.addEventListener('keydown', closeOnEscape)
    document.addEventListener('pointerdown', closeOutside)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.removeEventListener('pointerdown', closeOutside)
    }
  }, [open, setOpenState])

  return (
    <span className="hint">
      <button
        ref={triggerRef}
        type="button"
        className="hint__trigger"
        aria-label={`What does ${entry.label} mean?`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onPointerDown={(event) => {
          lastPointer.current = event.pointerType
          openAtPress.current = openRef.current
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setOpenState(true)
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setOpenState(false)
        }}
        onFocus={(event) => {
          if (isKeyboardFocus(event.currentTarget)) setOpenState(true)
        }}
        onBlur={() => setOpenState(false)}
        onClick={() => {
          // A mouse click lands on a trigger the hover already opened: keep
          // it open. A tap toggles against the state it had before the press,
          // so a focus fired by the tap cannot close it again.
          const wasMouse = lastPointer.current === 'mouse'
          const wasOpen = lastPointer.current === null
            ? openRef.current
            : openAtPress.current
          lastPointer.current = null
          openAtPress.current = false
          if (wasMouse) return
          setOpenState(!wasOpen)
        }}
      >
        <InfoIcon size={14} />
      </button>

      {open &&
        createPortal(
          <span
            ref={bubbleRef}
            role="tooltip"
            id={id}
            className="hint__bubble"
            style={
              position === undefined
                ? { visibility: 'hidden' }
                : { top: position.top, left: position.left }
            }
          >
            {entry.text}
          </span>,
          document.body,
        )}
    </span>
  )
}
