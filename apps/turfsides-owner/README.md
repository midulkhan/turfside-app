# TurfSides Owner (mobile)

The turf owner's phone app: run the day at the turf, scan tickets at the gate, take walk-ins,
and follow bookings and money. Expo SDK 58, Expo Router, TanStack Query.

It calls the same API as the owner web dashboard (`/v1/owner/*`, `/v1/passes/*`) and decides
nothing itself: prices, sessions, booking rules and money all come from the server.
Design: `design/*.dc.html` (Home, Today, Scan, Walk-in, Booking, Bookings, Earnings, Notifications, More).

## Run

```bash
npm install
npx expo run:ios        # dev build (the camera scanner needs a native build, and a real phone)
npm run sim             # after the first build (simulator; serves on localhost)
npx tsc --noEmit && npx expo lint
```

`EXPO_PUBLIC_API_URL` in `.env` points the app at another server (default `https://api.turfsides.com`).

## Layout

```
src/app/            screens (Expo Router)
  (tabs)/           Home · Bookings · Scan · Earnings · More
  today.tsx         day sheet of one turf (walk-ins, closures)
  walkin.tsx        walk-in or phone booking
  close-time.tsx    close one day, several days, or some hours
  booking/[id].tsx  booking details: check in, cancel, ticket QR
  payouts.tsx, notifications.tsx, closures.tsx, reviews.tsx, tournaments.tsx, profile.tsx, settings.tsx, sign-in.tsx
src/api/            HTTP client, owner tokens, query hooks, realtime, session, selected turf
src/lib/            Dhaka dates and money formatting, pass QR reader, storage
src/ui/             theme (light/dark), kit (text, buttons, cards, sheets), shared parts
```

## Rules it follows (from the owner dashboard guide)

- Owner sign-in only (`/v1/owner/auth/*`); the refresh token lives in SecureStore and is rotated by
  one shared in-flight refresh, so it is never reused.
- Money: owner endpoints are taka; earnings, payouts and pass scans are poisha (`fromPoisha`).
- All times are Dhaka; session times are minutes after the day's midnight (can pass 1440).
- Live: one Supabase Realtime channel on `slot_updates` for all the owner's turfs refetches every
  `live` query; without it, it polls every 20 s. The inbox also polls every 45 s.
- Walk-ins send an `Idempotency-Key`, so a double tap never books twice.
- Turf details, sessions, prices and tournaments are edited on the web dashboard for now.
