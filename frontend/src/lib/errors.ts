// Turning a failure into something a person can read, and act on.
//
// The chain's own errors are not swallowed: they are shown as they are, with
// a recovery path next to them. Only the codes that mean "the user did not
// agree" or "another signature is missing" get a plainer sentence, because
// those two are about what to do next rather than about what broke.

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Unknown error'
}

const TX_ERROR_HINTS: Record<string, string> = {
  SIGN_DECLINED: 'The wallet declined to sign the transaction.',
  MISSING_SIGNATURES: 'The transaction still needs another signature.',
  REJECTED: 'The chain rejected the transaction.',
  SUBMIT_FAILED: 'The transaction could not be submitted.',
}

/** The message of a failed transaction, with the code spelled out. */
export function describeTxError(error: unknown): string {
  const message = errorMessage(error)
  const code = (error as { code?: unknown } | null | undefined)?.code
  if (typeof code === 'string') {
    const hint = TX_ERROR_HINTS[code]
    if (hint !== undefined) return `${hint} (${message})`
  }
  return message
}
