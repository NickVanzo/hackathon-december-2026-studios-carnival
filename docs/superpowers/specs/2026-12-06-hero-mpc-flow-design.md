# Hero "Keys" chapter: animated MPC signing flow

## Intent

Visitors to the landing page (hackathon judges first) should understand, in a few seconds and
without reading, how MPC fits into an agent's trade: the key is split in three, the agent and the
co-signer sign together, neither can sign alone, and the third share is the user's recovery share.

## Goals

- An animation beside the "Keys" chapter in `dashboard/components/project-story.tsx` that acts out
  one trade being signed.
- At most one short sentence of body text for that chapter; labels of one or two words.

## Non-goals and anti-goals

- No change to the other chapters' layout.
- No new dependency (no Lottie, no animation library).
- Must not claim anything the code does not do. The co-signer's check is real
  (`mpc-server/src/ens/gate.ts`: the name resolves to the wallet, is not paused, and the
  transaction goes to the declared vault), so it may be shown; nothing else may.

## Storyboard (one loop, about 8 s)

1. Three shares in a triangle: Agent, Co-signer, You. An empty key outline in the middle: the full
   key never exists.
2. A trade leaves the Agent alone, hits a lock: ✕, "1 of 3".
3. The trade goes to the Co-signer, which checks the ENS name (✓), then Agent ⇄ Co-signer exchange
   messages; a signature forms and the trade drops onto Hedera: ✓, "2 of 3".
4. The You share glows briefly: "recovery".

## Approaches

- **Inline SVG + CSS keyframes, looping (chosen).** No dependency; matches the existing CSS-module
  styling; easy to make static for reduced motion.
- Scroll-scrubbed (beats tied to scroll position via `animation-timeline`). Rejected: an 8-beat
  story scrubbed by scroll feels sticky and stalls when the visitor stops scrolling.
- Lottie or canvas. Rejected: a new dependency and an authoring tool for one figure.

## Decided

- Layout for this chapter only: animation left, text right; stacked (animation on top) under ~720 px.
- Body text becomes one sentence, e.g. "The agent and the co-signer sign together. Neither can alone."
- `prefers-reduced-motion: reduce` shows a static frame of beat 3.
- Animation in its own component (`components/mpc-flow.tsx` + CSS module), `aria-hidden` with the
  sentence carrying the meaning; the SVG gets a `<title>` only if not hidden.

## Left to the builder

Exact geometry, timing curves, colours within the existing palette (`#9fe7df` accent, white,
`rgba(216, 246, 242, …)` muted).
