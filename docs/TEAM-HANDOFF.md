# TurfSides — what's done, and how a teammate picks it up (4 Dec 2026)

## What's done

### Player app (customers) — repo root `src/`, Expo SDK 58
- Browse without an account: Explore, search (by name, area, turf ID `TS-5741` or share code), saved turfs, locations.
- Turf page: photos, sessions, prices per slot, rating, map link, turf ID with copy, share link + share card.
- Sign in / sign up with an emailed code (passwordless); password reset by email; 2FA.
- Booking: pick slots → hold (cart) → checkout → bKash. Part payment (owner sets taka per slot, default 500) or full; rest paid at the turf.
- Automatic offers (percent off by day, time, date, turf) and promo codes; extras (bibs, ball, water) in the cart.
- Waitlist: "tell me if it frees up" on a booked time.
- My bookings and tickets: one ticket + QR per booking, every time listed, gaps shown.
- Squads (find players) and opponents (team vs team), share links, join without payment.
- Tournaments, reviews, notifications (push + in-app, paged), light/dark theme, splash video.
- Booking confirmation emails; walk-ins reach the player's account if they sign up later.

### Partner app (turf owners and staff) — `apps/turfsides-owner/`, Expo SDK 58
- Email-code sign-in; separate owner accounts (`/v1/owner/*`).
- Home: today's schedule (day strip, every session, live), money split.
- Bookings: Upcoming / day / 7 days / 30 days / month, search, filters, export.
- Earnings and payouts: commission ledger, nightly settlement, payout account (bKash, Nagad, Rocket, bank), payout history.
- Lime + button in the tab bar: Scan ticket, Walk-in booking, Close time, New offer (owners). Staff keep one-tap Scan.
- Walk-ins (create, edit, emailed QR PDF, reminders), close time, closures.
- Turfs: sessions per weekday, prices per slot, Google Maps link, photos, booking pause, archive, part-payment amount per turf.
- Customers (regulars, notes), discounts (automatic offers + promo codes), extras, reviews, tournaments, stats & reports, daily summary (bookings and money in).
- Staff accounts: gate and walk-ins, or "Full access" (everything except the payout account and the staff list; `owner_staff.access`), push notifications, branded emails (reminder, staff invite, payout).
- Removed on purpose: expenses — app, web and API (endpoints and the `owner_expenses` table were dropped in migration 055, Dec 2026).

### API — `server/` (Node 22, Fastify 5, zod, Postgres)
- Deploys on push to `main` (paths `server/**`) via `.github/workflows/deploy-server.yml`: tests → cPanel → restart. Migrations run on start (001…055).
- Health check: `https://api.turfsides.com/health`.

### turfsides.com
- `site/`: `.htaccess` + `.well-known/assetlinks.json` (share links `turfsides.com/<code>`, Android App Links, ticket and card links forwarded to the API).
- The customer website (Next.js on Vercel) and the owner web dashboard (`turfsidesadmin`, Next.js) are **separate projects, not in this repo**. Their rules are in `docs/WEBSITE-GUIDE.md`.

### Known gaps
- Players can't cancel from the app yet (server supports it, 6 h rule).
- bKash refund API not integrated (`refund_required` is recorded).
- iOS Universal Links need a paid Apple account; Android release builds still use the debug signing key.
- SMS gateway and EAS project linking waiting on the owner's OK.

---

## Prompt to paste into Claude Code (run it from the `turfsides` folder)

```
You are working on TurfSides, a turf booking platform in Bangladesh. This repo holds:
- Player app (customers): repo root src/ — Expo SDK 58, Expo Router
- Partner app (turf owners and staff): apps/turfsides-owner/ — Expo SDK 58, Expo Router
- API: server/ — Node 22, Fastify 5, zod, Postgres; one API for every app (https://api.turfsides.com)
- turfsides.com share-link files: site/

Before you change anything, read these in full: AGENTS.md, ARCHITECTURE.md, docs/WEBSITE-GUIDE.md,
docs/TEAM-HANDOFF.md. WEBSITE-GUIDE.md is newer than ARCHITECTURE.md where they differ.

Rules you must follow:
1. Never break an existing endpoint: only add fields and routes. Old app versions stay on phones for months.
2. Migrations are additive only, numbered (next is 050), and registered in server/src/migrations.ts.
   Never edit a shipped migration.
3. Owner routes go under /v1/owner/*. Players and owners are separate accounts; never mix tokens.
4. Every new or changed endpoint gets tests in server/test/. The full suite must pass.
5. Money is integer poisha in the API (1 taka = 100 poisha); dates are Asia/Dhaka; times are minutes
   from midnight. Prices, slots and availability come from the server only; slot availability is never cached.
6. Expo changes every SDK: check the versioned docs at https://docs.expo.dev/versions/v58.0.0/ before using
   any Expo API. Install packages with `npx expo install`.
7. Use the design tokens and theme (src/theme/tokens.ts, apps/turfsides-owner/src/ui/theme.ts); no hard-coded
   colours. Lime = primary action only.
8. When you fix something on one screen, check every screen with the same pattern and fix it there too.
9. Never commit secrets (.env, keys). Never force-push main.

Before you say a task is done:
- Player app (repo root): npx tsc --noEmit && npx expo lint
- Partner app (apps/turfsides-owner): npx tsc --noEmit && npx expo lint
- Server (server/): npm run build && npm test
- Check the change on a simulator or emulator if it is visible in an app.

Git:
- Work on a branch, then: git fetch origin && git rebase origin/main && git push origin <branch>:main
  (only after I say yes). Another person also pushes to main, so always rebase first.
- Pushing server/** to main deploys the API automatically. After a server push, check the
  "Deploy API" GitHub Action passed and https://api.turfsides.com/health is OK.

Ask me before: committing or pushing, deleting data, adding a paid service, or changing anything
on the live server or the turfsides.com hosting.

My task: <describe what you want changed here>
```
