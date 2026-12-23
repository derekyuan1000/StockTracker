type Listing = { ticker: string; name: string };

/** Foreign shares traded in London have codes like 0R2V.L, and hardly anyone means those. */
const isLondon = (ticker: string) => ticker.endsWith(".L") && !/^0[A-Z0-9]{3}\.L$/.test(ticker);

/**
 * The same company is often listed in several countries. When London is one of them, it goes where
 * the first of them was. Everything else keeps its place.
 */
export function londonFirst<L extends Listing>(found: L[]): L[] {
  const list = [...found];
  const same = (a: L, b: L) => a.name.toLowerCase() === b.name.toLowerCase();
  for (const l of found.filter((x) => isLondon(x.ticker))) {
    const from = list.indexOf(l);
    const to = list.findIndex((x) => same(x, l) && !isLondon(x.ticker));
    if (to >= 0 && to < from) list.splice(to, 0, ...list.splice(from, 1));
  }
  return list;
}
