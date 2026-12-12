// The product's plain-English glossary.
//
// One definition per term, in one place. Every tooltip in the UI reads from
// this map, so a term is never explained twice in two different ways. The
// audience is someone who has never touched Cardano: no UTxO, no witness
// sets, no protocol-speak unless the explanation itself is unavoidable.
//
// A definition is one sentence. It says what the thing is and what it means
// *for the reader* — not how it is implemented.

export type GlossaryEntry = {
  /** How the term is written in the interface. */
  label: string
  /** One plain sentence a first-time user can act on. */
  text: string
}

export const GLOSSARY = {
  escrow: {
    label: 'escrow',
    text: 'A locked pot of money. Only the rental contract can release it, and only when its rules are met.',
  },
  securityDeposit: {
    label: 'security deposit',
    text: 'Money the tenant locks at the start of the lease. It is returned when the lease ends or a dispute is settled.',
  },
  contract: {
    label: 'rental contract',
    text: 'A small program on Cardano that holds the deposit and enforces the rules. Nobody can override it, not even us.',
  },
  quorum: {
    label: '2-of-3 quorum',
    text: 'Two of the three people — the tenant, the landlord, and a neutral arbiter — have to agree before a disputed deposit moves.',
  },
  requiredSigner: {
    label: 'required signer',
    text: 'Someone whose signature a transaction must carry before the Cardano network will accept it.',
  },
  witness: {
    label: 'witness',
    text: 'A signature a wallet adds to a transaction it approves. Only required signers count toward the signatures the contract checks.',
  },
  signature: {
    label: 'signature',
    text: 'Your wallet’s proof that you approved a transaction. The network checks it; you never share your keys.',
  },
  receipt: {
    label: 'receipt',
    text: 'The permanent record of one rent payment: the period it covered and the amount that was paid.',
  },
  appendOnly: {
    label: 'append-only history',
    text: 'New entries can be added, but existing ones cannot be changed or removed — not by the landlord, the tenant, or us.',
  },
  preprod: {
    label: 'preprod',
    text: 'Cardano’s test network. Real rules, test money — nothing here is worth anything.',
  },
  arbiter: {
    label: 'arbiter',
    text: 'A neutral third person who can break a tie. Chosen when the deposit’s contract was set up, not by either party.',
  },
  deadline: {
    label: 'lease deadline',
    text: 'The date the lease ends. After it, the tenant can take the deposit back without the landlord’s signature.',
  },
  inArrears: {
    label: 'in arrears',
    text: 'A rent period has passed without a payment. The missed period stays unpaid in the history.',
  },
  transaction: {
    label: 'transaction',
    text: 'One action on Cardano, recorded forever with an ID you can look up online.',
  },
  cbor: {
    label: 'CBOR',
    text: 'A transaction written as text so it can be copied and sent to the other signer’s wallet. It contains no keys.',
  },
  stateActive: {
    label: 'locked',
    text: 'The deposit is locked and nothing is contested. It can be released to the landlord, refunded to the tenant, or put in dispute.',
  },
  stateInDispute: {
    label: 'in dispute',
    text: 'One party contested the deposit. It stays locked until two of the three signers agree where it goes.',
  },
  stateReleased: {
    label: 'released to landlord',
    text: 'The deposit has been paid to the landlord. The escrow is closed and cannot be used again.',
  },
  stateRefunded: {
    label: 'refunded to tenant',
    text: 'The deposit has been paid back to the tenant. The escrow is closed and cannot be used again.',
  },
  lease: {
    label: 'lease',
    text: 'The rental agreement this page reads: who rents, how much, and when the deposit is due back.',
  },
} as const satisfies Record<string, GlossaryEntry>

export type GlossaryKey = keyof typeof GLOSSARY

/** The four states the deposit can be in, in the contract's words. */
export type EscrowStatus = 'active' | 'in_dispute' | 'released' | 'refunded'

/** What the state means, in words that stand on their own. */
export const ESCROW_STATE_LABELS: Record<EscrowStatus, string> = {
  active: 'Locked',
  in_dispute: 'In dispute',
  released: 'Released to landlord',
  refunded: 'Refunded to tenant',
}

/** The glossary entry that explains each state. */
export const ESCROW_STATE_HINTS: Record<EscrowStatus, GlossaryKey> = {
  active: 'stateActive',
  in_dispute: 'stateInDispute',
  released: 'stateReleased',
  refunded: 'stateRefunded',
}

/** Whether the escrow is over and accepts no further action. */
export function isSettled(status: EscrowStatus): boolean {
  return status === 'released' || status === 'refunded'
}
