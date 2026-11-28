// FNV-1a seeds calendar opponents. Mulberry32 advances a single serializable
// uint32 cursor, including when the initial seed is zero.
export function seedFor(key: string): number {
  let seed = 2166136261
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619)
  return seed >>> 0
}

export function randomStream(seed: number) {
  let cursor = seed >>> 0
  return {
    next() {
      cursor = (cursor + 0x6D2B79F5) >>> 0
      let value = Math.imul(cursor ^ cursor >>> 15, cursor | 1)
      value ^= value + Math.imul(value ^ value >>> 7, value | 61)
      return ((value ^ value >>> 14) >>> 0) / 4294967296
    },
    cursor: () => cursor,
  }
}
