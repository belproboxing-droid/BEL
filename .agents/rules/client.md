---
trigger: glob
globs: "client/src/**/*.tsx, client/src/**/*.ts, client/src/**/*.css"
description: "React/Vite client conventions for BEL."
---

# Client conventions

- React 19 + TypeScript strict. No `any`; no new runtime dependencies without asking.
- Tailwind 4 utility classes; palette is `#C5A15A` (gold), `#0B0B0A` (ink), `#F2E9D7` (paper).
- Never import server secrets. Only `VITE_*` env vars are available.
- All server calls go through `src/lib/api.ts`. Do not call `fetch` directly in components.
- Images: prefer the existing `src/assets/images/*` files; do not add new heavy PNGs.
- `TicketsPage.tsx` is large and design-critical: targeted edits only.
