# Hero MPC Flow Animation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An SVG + CSS animation beside the "Keys" chapter of the landing-page story that acts out
one trade being signed 2-of-3 by the agent and the co-signer.

**Architecture:** A self-contained `MpcFlow` component (inline SVG, CSS-module keyframes, one
shared loop duration) rendered by `ProjectStory` for the chapter whose eyebrow is "Keys". That
chapter alone switches to a two-column layout.

**Tech Stack:** Next.js 16.5 (App Router), React 19, CSS modules, TypeScript 7. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-hero-mpc-flow-design.md`

## Global Constraints

- No new dependency.
- Labels in the SVG are one or two words: `Agent`, `Co-signer`, `You`, `ENS ✓`, `1 of 3`, `2 of 3`,
  `Hedera`, `recovery`.
- Keys chapter body text is exactly: `The agent and the co-signer sign together. Neither can alone.`
- Colours from the existing palette only: accent `#9fe7df`, `#ffffff`, muted `rgba(216, 246, 242, 0.72)`
  and lower alphas; a red for the ✕ may use `#ff8a8a`.
- Absolute imports (`@/components/...`), 100-char lines, functions under 40 lines.
- The SVG is `aria-hidden="true"`; the sentence carries the meaning.

## Review Focus

- `prefers-reduced-motion: reduce`: no motion; the figure shows beat 3's end state (Agent and
  Co-signer linked, signature formed, ✓ on Hedera). Verify by emulating reduced motion.
- Narrow viewport (≤ 720 px): animation stacks above the text, nothing overflows horizontally.
- Browsers without `animation-timeline` (Firefox): the chapter still renders and the loop still runs
  (the loop must not depend on the scroll-driven `.reveal` animation).
- The other four chapters look exactly as before.
- The loop restarts cleanly: no element left visible from the previous cycle at t = 0.

---

### Task 1: `MpcFlow` component and wiring into the Keys chapter

**Files:**
- Create: `dashboard/components/mpc-flow.tsx`
- Create: `dashboard/components/mpc-flow.module.css`
- Modify: `dashboard/components/project-story.tsx` (Keys body text; render `MpcFlow` for Keys)
- Modify: `dashboard/components/project-story.module.css` (two-column variant for Keys)

**Interfaces:**
- Produces: `export function MpcFlow(): JSX.Element` (no props) from `@/components/mpc-flow`.
- `Chapter` gains `readonly visual?: "mpc-flow"`; only the Keys chapter sets it. When set, the
  section gets an extra class `styles["split"]` and renders `<MpcFlow />` before the text block.

- [ ] **Step 1: Build the figure.** One `<svg viewBox="0 0 400 320">`. Triangle of three share
  nodes (circle + label): Agent top-left, Co-signer top-right, You bottom-centre. Dashed key
  outline in the middle that is never filled. A Hedera block to the right/bottom-right. A small
  "trade" dot, a lock, a signature mark, and the badge texts listed in Global Constraints.

- [ ] **Step 2: Animate one 8 s loop** with a CSS custom property `--loop: 8s` shared by every
  keyframe (`animation: <name> var(--loop) infinite`). Beats, as % of the loop:
  - 0–12 %: all three nodes fade in; key outline visible.
  - 12–35 %: trade dot moves from Agent toward the Hedera block, stops at the lock; ✕ and `1 of 3`
    flash; dot fades.
  - 35–75 %: Agent–Co-signer link lights; `ENS ✓` appears by Co-signer; two or three pulses travel
    back and forth on the link; signature mark appears between them; trade dot drops to Hedera;
    ✓ and `2 of 3` show.
  - 75–92 %: You node glows; `recovery` shows.
  - 92–100 %: everything fades back to the 0 % state.
  Under `@media (prefers-reduced-motion: reduce)`: `animation: none` and the beat-3 end state as
  static styles.

- [ ] **Step 3: Wire into the story.** Keys chapter: body text per Global Constraints and
  `visual: "mpc-flow"`. `.split`: grid with two columns (figure, text), text left-aligned, gap
  ~48 px, max-width ~980 px; under 720 px one column, figure first, text centred. The `.reveal`
  wrapper stays on the text so scroll reveal still works.

- [ ] **Step 4: Verify.**
  Run: `cd dashboard && npx tsc --noEmit && npx next build`
  Expected: no errors, no warnings.
  Then `npx next dev -p 5173`, open `/`, scroll to Keys: watch one full loop at desktop width, at
  390 px wide, and with reduced motion emulated; check the other chapters are unchanged.

- [ ] **Step 5: Commit.**
  ```bash
  git add dashboard/components/mpc-flow.tsx dashboard/components/mpc-flow.module.css \
    dashboard/components/project-story.tsx dashboard/components/project-story.module.css
  git commit -m "feat(dashboard): animated 2-of-3 signing flow on the Keys chapter"
  ```
