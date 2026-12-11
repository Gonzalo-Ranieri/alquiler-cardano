import { useCallback, useEffect, useRef, useState } from 'react'

import { errorMessage } from './errors.ts'

// One hook for "load something from the chain": the loading, the empty case
// (the data is `undefined`), the failure and the retry, in one place, so no
// list on either dashboard has to invent its own.

export type AsyncStatus = 'loading' | 'ready' | 'error'

export type AsyncState<T> = {
  status: AsyncStatus
  data?: T
  error?: string
  reload: () => void
}

/** Whether two dependency lists hold the same values. */
function sameDeps(left: readonly unknown[], right: readonly unknown[]): boolean {
  if (left.length !== right.length) return false
  return left.every((value, index) => Object.is(value, right[index]))
}

export function useAsync<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
): AsyncState<T> {
  const [state, setState] = useState<{
    status: AsyncStatus
    data?: T
    error?: string
  }>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [previousDeps, setPreviousDeps] = useState<readonly unknown[]>(deps)
  const loadRef = useRef(load)

  // New dependencies mean the data on hand is stale: go back to loading
  // before asking for the new one. React's documented way of adjusting state
  // when an input changes.
  if (!sameDeps(previousDeps, deps)) {
    setPreviousDeps(deps)
    setState({ status: 'loading' })
  }

  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    let live = true
    loadRef
      .current()
      .then((data) => {
        if (live) setState({ status: 'ready', data })
      })
      .catch((error: unknown) => {
        if (live) setState({ status: 'error', error: errorMessage(error) })
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  return { ...state, reload }
}
