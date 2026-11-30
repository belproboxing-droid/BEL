# Antigravity Prompt — Hide Admin Link, Move Recovery Into Tickets

**Model: Gemini 4 Hydrogen — High thinking.** This is a small targeted edit;
using Neon/Opus here wastes credits.

Open a **new** conversation at `/home/iron_stark/Projects/BEL` and paste:

```
Targeted UI cleanup only. Do not add features, do not install packages, do not
run builds or dev servers, do not commit.

1. client/src/components/Navbar.tsx
   - Remove the 'RECOVER TICKET' nav entry (href '#/recover').
   - Remove the 'ADMIN' nav entry (href '#/admin').
   Admin must not appear anywhere in the public navigation.

2. client/src/components/Footer.tsx
   - Remove the 'RECOVER TICKET' footer link (href '#/recover').

3. client/src/pages/TicketsPage.tsx
   - Add ONE discreet text link near the bottom info/footer area of the tickets
     page: "Lost your ticket? Recover it →" pointing to '#/recover'.
   - Style it with the existing muted text / gold #C5A15A accent already used
     on that page. It must not compete with the booking CTA.
   - Do not modify BelTicket, the ticket cards, or any layout.

4. client/src/App.tsx
   - Keep the '#/admin' and '#/recover' routes exactly as they are. Both must
     remain reachable by typing the URL directly. Do not change role gating in
     AdminPage. Do not remove the scanner route.

5. Do not touch sitemap.xml/robots.txt or any server file.

Verify with: cd client && npx tsc -b --noEmit
Report files changed and the tsc result. Nothing else.
```
