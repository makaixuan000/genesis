import type { World, Settlement } from './state'
import { initCity, initFinance, sharing, cashTotal } from './eco/base'
import { Production } from './eco/production'
import { refreshRoutes, trade } from './eco/market'
import { finance, closeBooks } from './eco/fiscal'
export { initCity, cashTotal, refreshRoutes }
export { people, transferPeople, migrate, births, expand } from './eco/population'
export { splitBonds } from './eco/fiscal'
export function initEconomy(w: World) {
  sharing(w)
  for (const p of w.polities)
    initFinance(
      p,
      w.cities.reduce((n, c) => n + (c.polity === p.id ? c.n : 0), 0),
    )
  for (const c of w.cities) initCity(w, c)
  refreshRoutes(w, true)
}
export function economyMonth(w: World) {
  const list: Settlement[][] = w.polities.map(() => [])
  for (const s of w.cities)
    if (s.n > 0) {
      list[s.polity - 1]!.push(s)
      new Production(w, s).run()
    }
  trade(w)
  for (const p of w.polities) {
    const loc = list[p.id - 1]!
    if (loc.length) finance(w, p, loc)
  }
  for (const s of w.cities) if (s.n) closeBooks(w, s)
}
