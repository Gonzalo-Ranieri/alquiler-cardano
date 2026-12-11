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
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    loadRef.current()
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
