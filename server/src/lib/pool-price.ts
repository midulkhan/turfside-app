/** Swimming pool prices: used when the turf adds people and in the player's checkout. */
export type PoolPrices = { price: number; turfPrice: number | null; turfLimit: number | null };
export type PoolLine = { label: string; people?: number; each?: number; amount: number };

/**
 * What `people` cost (poisha). `turf` = they have a turf booking that day, on which `used` people
 * already got the lower price. `pkg` = a package: its price covers its people; anyone more pays the
 * with-turf price while the limit (which counts everyone on that turf booking) allows, then the normal one.
 */
export function poolPrice(p: PoolPrices, people: number, o: { turf?: boolean; used?: number; pkg?: { name: string; price: number; people: number } } = {}) {
  const lines: PoolLine[] = [];
  let rest = people;
  let low = 0;
  if (o.pkg) {
    lines.push({ label: o.pkg.name, people: o.pkg.people, amount: o.pkg.price });
    rest = Math.max(0, people - o.pkg.people);
    low = Math.min(people, o.pkg.people);
  }
  if ((o.turf || o.pkg) && p.turfPrice != null) {
    const n = p.turfLimit == null ? rest : Math.min(rest, Math.max(0, p.turfLimit - (o.used ?? 0) - low));
    if (n) lines.push({ label: 'With turf booking', people: n, each: p.turfPrice, amount: n * p.turfPrice });
    rest -= n;
    low += n;
  }
  if (rest) lines.push({ label: 'Swimming pool', people: rest, each: p.price, amount: rest * p.price });
  return { total: lines.reduce((n, l) => n + l.amount, 0), turfPeople: low, lines };
}
