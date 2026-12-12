import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// React Testing Library's automatic cleanup only registers itself when a
// global `afterEach` exists, and this suite does not use Vitest's globals —
// so the cleanup is done here.
afterEach(() => {
  cleanup()
})
