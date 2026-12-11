# RentChain — visual system

## Direction

**A ledger instrument, not a dashboard.** The reference points are the places
where on-chain data is already treated with respect: a block explorer (mono
values, truncated hashes with a full-value `title`, timestamps in UTC), a
wallet (one large balance, a network that is visibly connected), and DeFi
cards (a quiet border, a number that carries the hierarchy). The canvas is
deep indigo with a faint 56px grid and a single violet glow behind the
header. Cards are layered surfaces, never floating glass. Money is gold; the
protocol is violet; on-chain links are sky; state is green, gold or red
**and** a word. Display type is Space Grotesk, interface type is Fira Sans,
and every value that came from the chain is Iosevka.
## Type

Three faces, three jobs. Nothing here is decorative: each family marks where a
value came from.

| Face | Role | Loaded |
|---|---|---|
| Iosevka 400 / 500 | every value that came from the chain: amounts, addresses, hashes, UTC timestamps, receipt numbers, CBOR, the script hash in the footer | self-hosted, `public/fonts/*.woff2`, preloaded |
| Fira Sans 400 / 500 / 600 | interface: labels, buttons, paragraphs, table headers, the `ADA` unit | Google Fonts |
| Space Grotesk 400–700 | display: page titles, card titles, the stat and vault figures | Google Fonts |

**Why Iosevka for data.** The mono is the voice of the chain, not a second body
face. Iosevka is narrow (0.5em advance against Fira Code's 0.6em), tall and
plainly mechanical: it reads like an instrument readout, and it buys horizontal
room in the receipt table and the CBOR block, which are the two places where
the width was tight. Its default zero is slashed, which is exactly the "this is
really machine data" signal we wanted for hashes and addresses — so no
`font-feature-settings` is needed (`cv76` 1 is the unslashed alternative in
this build; we keep the default). One consequence accepted on purpose: the
slashed zero also shows in the gold amounts, because the same table column
carries dates, amounts and hashes and a per-element variant would read as an
inconsistency.

**Why it is subset, not the npm package as-is.** `@fontsource/iosevka` 5.3.1
does ship woff2, but its `latin` file is **984 KB per weight** (it carries
Iosevka's whole symbol repertoire: box drawing, maths, arrows) — a three-weight
import would be ~3 MB for a console that prints hex, digits and ASCII letters.
The two files in `public/fonts/` are `pyftsubset` extracts of that same 5.3.1
build (Iosevka 22.1.2, SIL OFL 1.1 — licence text next to the fonts):

```sh
pyftsubset iosevka-latin-400-normal.woff2 \
  --unicodes="U+0020-007E,U+00A0-017F,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2026,U+00B7,U+2192,U+00D7,U+2212" \
  --layout-features="calt,ccmp,locl" \
  --flavor=woff2 --output-file=iosevka-400.woff2
```

Latin-1 + Latin Extended-A, plus the four non-ASCII glyphs the UI actually
prints (`— – … · →`). 24.5 KB (400) and 24.7 KB (500); 48 KB for both, against
the 106 KB of Google-hosted Fira Code latin it replaced (three weights). Chain
data no longer depends on an external origin at all; a glyph outside the range
falls back to the system mono per character, which is the correct failure.

**No variable build.** `@fontsource-variable/iosevka` does not exist, and
upstream publishes one static build per variant — there is no weight axis to
bind. Variants evaluated and rejected: Iosevka Curly (the curly brackets and
braces only show up in code this console does not print), Iosevka Aile and
Etoile (proportional/display faces, not data faces), and the Nerd Font TTF
builds on the team's disk (14 MB each and full of icons that would never be
used in a browser bundle).

**Fine adjustments made for the narrower fit.** The em size is not neutral when
a face changes width, so the small mono blocks were raised by ~0.5px: receipt
table 12.5 → 13px (11.5px at 375px), CBOR 11.5 → 12px, CBOR bar 9.5 → 10px,
address chip 11.5 → 12px, footer script hash 10.5 → 11px, the transaction link
11 → 11.5px, facts/meta values and chips +0.5px, inline `code` 0.86 → 0.9em.
Tracking was measured, not guessed, on a four-step 64px comparison: `.mono`
drops its old -0.01em (Iosevka's own sidebearings are already tight) and
`.amount` goes from -0.035em to -0.01em — the old value collided at Iosevka's
narrower fit. `tabular-nums` stays wherever it already was; the table's
`overflow-x` still owns horizontal overflow and the page itself does not scroll
sideways at 1440 or 375.
## Tokens (`src/index.css`)

| Group | Tokens |
|---|---|
| Surfaces | `--color-background #0B0A18`, `--color-surface #141326`, `--color-card #1A1930`, `--color-card-raised #23203C`, `--color-inset #0E0D1C` |
| Ink | `--color-foreground #F8FAFC`, `--color-muted-foreground #94A3B8` |
| Protocol | `--color-primary #8B5CF6`, `--color-primary-strong #7C3AED`, `--color-primary-deep #6D28D9`, `--color-primary-soft #C4B5FD` |
| Money | `--color-accent #FBBF24`, `--color-accent-soft #FDE68A` |
| State | `--color-success #34D399`, `--color-danger #EF4444`, `--color-danger-soft #FCA5A5` |
| Chain links | `--color-chain #7DD3FC` |
| Lines | `--color-border #4C1D95`, `--color-border-subtle`, `--color-border-strong` |
| Shape | `--radius-xs/sm/md/lg/xl` 4/8/12/18/24px; space 4/8/12/16/24/32/48/64px |
| Depth / motion | one inset highlight + one large soft shadow, two coloured glows; no hard black shadow. `--dur-fast 140ms`, `--dur-base 220ms`, `--dur-slow 300ms`, `--ease-out` |

Only `src/index.css` contains colour literals. Surfaces are one step deeper
than the scaffold (`#0F0F23` → `#0B0A18`, `#1E1D35` → `#1A1930`) so the card
and inset layers separate; the protocol, money and ink tokens are unchanged.
## Contrast (measured, sRGB)

| Pair | Ratio |
|---|---|
| Ink `#F8FAFC` on canvas `#0B0A18` / card `#1A1930` | 18.7 / 16.4 |
| Muted `#94A3B8` on canvas / card | 7.7 / 6.7 |
| Gold `#FBBF24` on card | 10.3 |
| Success `#34D399` on card | 8.9 |
| Danger text `#FCA5A5` on card | 9.0 |
| Soft violet `#C4B5FD` on card | 9.3 |
| Sky `#7DD3FC` on card | 10.3 |
| White on primary `#7C3AED` / hover `#8145F0` | 5.7 / 5.2 |

`#8B5CF6` measures 4.05 on the card, so it is used for borders, dots and glow
only — never for text. Every normal-size text token clears 4.5:1 on the surface
it sits on.
## Rules

- **Colour is never the only signal.** Badges, role chips, notices and the
  deposit legend always spell the state out; the dots and tints are decoration.
  Data is mono and tabular, dates are UTC, the amount column is right-aligned.
- **Focus and touch are explicit.** A 2px `#C4B5FD` ring with 2px offset on
  every control; every target is ≥44px except inline text links.
- **Motion has a job.** Rows enter with a 40ms stagger, panels rise once,
  the connected/network dots pulse slowly. Nothing animates width or height;
  `prefers-reduced-motion` collapses every animation to its final state.
- **Icons are inline SVG**, 24px grid, 1.75px stroke, `currentColor`, always
  `aria-hidden` when decorative; icon-only controls carry an `aria-label`.
- **Data is mono and aligned.** Amounts use tabular figures and gold; dates
  are UTC; the table's amount column is right-aligned. The table owns its
  horizontal overflow (and reflows dates to fit at 375px); the page never
  scrolls horizontally.
- **Empty / loading / error have a design.** A stable skeleton with
  `aria-busy`, an empty state with a hint, and an error summary with
  `role="alert"`, focus on failure, and a retry path.
## ui-ux-pro-max — what was run and taken

1. `--design-system "crypto web3 fintech dashboard dark neon precise" --density 8 --motion 5 --variance 6` — kept the Swiss grid and the gold-trust/purple-tech palette; discarded the landing "Trust & Authority" section list (this is an app, not a landing). Took the stagger idea but implemented it in CSS, avoiding a GSAP dependency.
2. `--domain style "crypto web3 futuristic glass dark"` — cyberpunk was too neon/glitch; spatial/liquid glass was rejected as the surface language. Took terminal discipline: mono data, dark canvas, restrained glow.
3. `--domain color "dark crypto purple gold precision"` — the NFT/Web3 palette is exactly the project's existing tokens (`#0F0F23`, `#1E1D35`, `#4C1D95`, `#8B5CF6`, `#FBBF24`). Kept them, added layered surfaces and sky for chain links.
4. `--domain typography "crypto dashboard monospace display"` — "Dashboard Data" (Fira Code + Fira Sans) confirmed. Rejected Orbitron as a landing font; added Space Grotesk for display lines only. The data face was later replaced with a subset of Iosevka — see **Type** above.
5. `--domain ux "focus visible keyboard navigation"` — visible focus on every control and a logical tab order; verified in the browser.
6. `--domain ux "empty state loading skeleton"` — stable skeleton with `aria-busy`, empty states with a hint/action instead of blank panels.
7. `--domain ux "error summary validation feedback"` — focusable `role="alert"` summary, focus moved after a failed submission, retry action retained.
8. `--stack react "list rerender memo keys"` — stable keys (`receipt.index`, `item.id`), `useMemo` for the derived lease list, no blanket `memo`.
9. `references/pro-rules.md` — no emoji icons, one SVG family, 44px targets, dark-mode contrast measured, reduced motion verified, no sticky UI hiding focus.

The pre-delivery checklist is green except for light mode (dark-only product) and native Dynamic Type (web console).
