import { clip, fixed } from '../state'
export const MILLION = 1_000_000
const limit = Number.MAX_SAFE_INTEGER

export function money(v: number, label = '金额') {
  if (!Number.isSafeInteger(v) || v < 0) throw Error('SIM_INVALID ' + label + ' 越界 ' + v)
  return v
}
// Nonnegative integers only. The wide path is also used for subunit ceilings.
export function mul(a: number, b: number, d: number, ceil = false): number {
  const t = a * b
  if (t <= limit && t >= 0 && d > 0) return ceil ? Math.ceil(t / d) : Math.floor(t / d)
  const den = BigInt(d)
  return money(Number((BigInt(a) * BigInt(b) + (ceil ? den - 1n : 0n)) / den))
}
export function times(a: number, rate: number, ceil = false) {
  return mul(a, Math.round(rate * MILLION), MILLION, ceil)
}
export function divide(total: number, weights: number[], ids?: number[]): number[] {
  if (!weights.length) return []
  const out = weights.map(() => 0)
  let den = 0
  for (const w of weights) den += w
  if (!den || !total) return out
  if (weights.length === 1) return [total]
  const keys = weights.map((_, i) => i)
  let left = total
  if (total * den <= limit) {
    const rem: number[] = []
    for (let i = 0; i < weights.length; i++) {
      const num = total * weights[i]!
      const n = Math.floor(num / den)
      left -= n
      out[i] = n
      rem.push(num - n * den)
    }
    if (left > 0) keys.sort((i, j) => rem[j]! - rem[i]! || (ids?.[i] ?? i) - (ids?.[j] ?? j))
  } else {
    const big = BigInt(den),
      rem: bigint[] = []
    for (let i = 0; i < weights.length; i++) {
      const num = BigInt(total) * BigInt(weights[i]!)
      const n = Number(num / big)
      left -= n
      out[i] = n
      rem.push(num % big)
    }
    if (left > 0) keys.sort((i, j) => Number(rem[j]! - rem[i]!) || (ids?.[i] ?? i) - (ids?.[j] ?? j))
  }
  for (let i = 0; i < left; i++) out[keys[i]!]!++
  return out
}
export function quote(D: number, S: number, p: number, base = p) {
  if (!(D || S)) return p
  const gap = Math.sign(D - S) * mul(Math.abs(D - S), MILLION, Math.max(D, S, 1))
  return clip(Math.round(p * (1 + (0.18 * gap) / MILLION)), base * 0.25, base * 8)
}
export function spoil(stock: number, loss: number, spoilage: number, carry = 0) {
  if (loss === 1000) return [stock, 0] as const
  const k = Math.round(loss * spoilage * MILLION)
  if (stock * k + carry <= limit) {
    const t = stock * k + carry
    return [Math.min(stock, Math.floor(t / 1e9)), t % 1e9] as const
  }
  const t = BigInt(stock) * BigInt(k) + BigInt(carry)
  return [Math.min(stock, Number(t / 1000000000n)), Number(t % 1000000000n)] as const
}
export function invoice(qty: number, price: number, freight: number, rate: number) {
  const amount = mul(qty, price, 1000, true)
  const shipping = times(amount, freight, true),
    tariff = times(amount, rate, true)
  return { qty, amount, shipping, tariff, total: money(amount + shipping + tariff) }
}
export function affordable(qty: number, cash: number, price: number, freight: number, rate: number) {
  let lo = 0,
    hi = Math.min(qty, mul(cash, 1000, price))
  if (invoice(hi, price, freight, rate).total <= cash) return invoice(hi, price, freight, rate)
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2)
    if (invoice(mid, price, freight, rate).total > cash) hi = mid - 1
    else lo = mid
  }
  return invoice(lo, price, freight, rate)
}
export function vitalRates(
  G: number,
  E: number,
  P: number,
  h: number,
  d: number,
  literacy: number,
  fertility: number,
  lifespan: number,
) {
  const b = fixed(clip((0.031 + 0.004 * d - 0.016 * literacy * d) * fertility * (1 - G) * (1 - 0.85 * E)))
  const m = fixed(
    clip(Math.max(1 / lifespan, 0.0298 - 0.005 * d - 0.014 * h) + 0.3 * G * G + 0.03 * E + 0.009 * P),
  )
  return { b, m }
}
export function roll(list: number[], next: number, len = 12) {
  if (list.length >= len) list.shift()
  list.push(next)
}
export function mean(a: number[]) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]!
  return a.length ? sum / a.length : 0
}
