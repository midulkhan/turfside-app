# Home page: never empty, and "Play there again"

Both are additive; older clients and older servers keep working.

## Suggested turfs: `GET /v1/venues/explore?suggest=true`
The first page also returns `suggested: { kind: 'more' | 'other'; items: VenueSummary[] }[]` when the
list has fewer than 5 turfs (for a text search: only when nothing matched). The list itself never changes.
- `more`: what was asked for (same sport, size, floodlights), further away. `other`: other sports or sizes,
  sent only when `more` has fewer than 3. Six in total, never one that is already in the list, never paused.
- Order (`server/src/services/suggest.ts`): distance in 5 km steps, then free today, then rating weighed by
  review count (photos count too), then exact distance.
- Show `more` as "You may also like" and say plainly when nothing was in range.

## No location chosen: `located=false`
Popular turfs, no radius, `distanceKm: null`. Send it until the player picks a location, and don't show
distances measured from a default area. `lat`/`lng` are still required.

## Play there again: `GET /v1/me/play-again` (signed in)
`{ items: [{ venue: { id, name, area, photo }, lastPlayed: { day, start }, times: [{ id, day, start, end, price, offer? }] }] }`
Up to 5 turfs, latest first, from games that have ended (not cancelled, not no-shows). `times`: up to 2, one a
day over the next 7 days, within 2 hours of the hour they last played; if none is close, the next free ones.
`times[].id` is a slot id: the app opens `/venue/:id?day=…&slot=…` with it picked.
