import type { AssetSideEntry } from './mapping/asset.js'

/**
 * Gateway-side asset side cache (D24): page responses carry
 * `additional.thumbnail.unit_id`, the id space that `Download download` /
 * `Streaming streaming` key on (item.id and unit_id are DIFFERENT spaces).
 * The DTO must not grow fields for it (PRD §8.3 is closed; VAL-GW-002's
 * negative list), so the gateway retains it server-side: the media-proxy
 * routes resolve Asset.id → { unitId, cacheKey, thumb readiness } from here.
 * Bounded: oldest entries drop first (Map insertion order).
 */
/**
 * Session-scoped side-cache key (audit issue 2): a bare numeric item id is
 * not enough identity — one account's entry must never answer another's
 * media request.
 */
export function assetSideKey(cacheNs: string, itemId: number): string {
  return `${cacheNs}:${itemId}`
}

export class AssetSideCache {
  private readonly entries = new Map<string, AssetSideEntry>()

  constructor(private readonly max = 6000) {}

  remember(key: string, entry: AssetSideEntry): void {
    this.entries.delete(key)
    if (this.entries.size >= this.max) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    this.entries.set(key, entry)
  }

  lookup(key: string): AssetSideEntry | undefined {
    return this.entries.get(key)
  }

  get size(): number {
    return this.entries.size
  }
}
