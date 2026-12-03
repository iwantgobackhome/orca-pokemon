// Page counts bound the panel's illustration requests as well as the saved guide IDs.
export const guidePageCounts = { welcome: 2, explore: 3, battle: 4, party: 3, dex: 2, trainer: 2, multiplayer: 2, shop: 2 } as const
export type GuideId = keyof typeof guidePageCounts

export function isGuideId(id: unknown): id is GuideId {
  return typeof id === 'string' && Object.hasOwn(guidePageCounts, id)
}
