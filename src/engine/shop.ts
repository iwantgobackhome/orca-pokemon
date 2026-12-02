import type { Ball, GameState, Wallet } from './types.ts'
import { activeEvent } from './season.ts'

export const SHOP_PRICES = Object.freeze({ ball: 20, greatBall: 35, ultraBall: 50, quickBall: 60, masterBall: 50_000 })
export const COIN_RULES = Object.freeze({ firstTokensPerCoin: 1000, firstCoins: 100, laterTokensPerCoin: 2_500, dailyCap: 1500 })
export const ballNames: Record<Ball, string> = { ball: '몬스터볼', greatBall: '슈퍼볼', ultraBall: '하이퍼볼', quickBall: '퀵볼', masterBall: '마스터볼' }
const firstTierTokens = COIN_RULES.firstCoins * COIN_RULES.firstTokensPerCoin
export const MAX_DAY_TOKENS = firstTierTokens + (COIN_RULES.dailyCap - COIN_RULES.firstCoins) * COIN_RULES.laterTokensPerCoin
const legacyLaterTokensPerCoin = 10_000
export const LEGACY_MAX_DAY_TOKENS = firstTierTokens + (COIN_RULES.dailyCap - COIN_RULES.firstCoins) * legacyLaterTokensPerCoin

export function localDay(now: number): string {
  const date = new Date(now)
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-')
}

export function isBall(value: unknown): value is Ball {
  return typeof value === 'string' && Object.hasOwn(SHOP_PRICES, value)
}

export function ballInventory(items: GameState['items']) {
  return { ball: items.ball, greatBall: items.greatBall, ultraBall: items.ultraBall ?? 0,
    quickBall: items.quickBall ?? 1, masterBall: items.masterBall ?? 0 }
}

function coinsFor(dayTokens: number) {
  return Math.floor(Math.min(firstTierTokens, dayTokens) / COIN_RULES.firstTokensPerCoin) +
    Math.floor(Math.max(0, dayTokens - firstTierTokens) / COIN_RULES.laterTokensPerCoin)
}

// Unmarked wallets counted second-tier progress at the old rate. Express their
// deposits and partial coin in today's units without changing the balance.
export function creditedDayTokens(wallet: Wallet | undefined, today: string) {
  if (!wallet || wallet.date !== today) return 0
  if (wallet.laterTokensPerCoin || wallet.dayTokens <= firstTierTokens) return wallet.dayTokens
  return firstTierTokens + Math.floor((wallet.dayTokens - firstTierTokens) * COIN_RULES.laterTokensPerCoin / legacyLaterTokensPerCoin)
}

export function walletView(state: GameState, now: number) {
  const wallet = state.wallet
  return { balance: wallet?.balance ?? 0, purchaseSeq: wallet?.purchaseSeq ?? 0,
    earnedToday: coinsFor(creditedDayTokens(wallet, localDay(now))) }
}

export function ensureWallet(state: GameState, today: string): Wallet {
  if (!state.wallet) {
    state.wallet = { balance: 0, purchaseSeq: 0, date: today, dayTokens: 0, laterTokensPerCoin: COIN_RULES.laterTokensPerCoin }
    // Each pre-wallet session sets its own floor on its next token observation.
    for (const [id, baseline] of Object.entries(state.tokenBaseline)) {
      if (typeof baseline === 'number') state.tokenBaseline[id] = [baseline]
    }
  }
  return state.wallet
}

export function creditTokens(wallet: Wallet, tokens: number, today: string) {
  // Each batch belongs to its observation day. A later day drops fractional
  // credit, and a clock rollback cannot reopen a previously spent daily cap.
  if (today < wallet.date) return
  wallet.dayTokens = creditedDayTokens(wallet, today)
  wallet.date = today
  wallet.laterTokensPerCoin = COIN_RULES.laterTokensPerCoin
  const room = Number.MAX_SAFE_INTEGER - wallet.balance
  if (room === 0) return
  const before = coinsFor(wallet.dayTokens)
  wallet.dayTokens = Math.min(MAX_DAY_TOKENS, wallet.dayTokens + tokens)
  const coins = coinsFor(wallet.dayTokens) - before
  if (coins >= room) {
    // Discard excess tokens when the wallet fills. earnedToday still counts
    // only money actually deposited, even if the trainer later spends it.
    const deposited = before + room
    wallet.dayTokens = Math.min(COIN_RULES.firstCoins, deposited) * COIN_RULES.firstTokensPerCoin +
      Math.max(0, deposited - COIN_RULES.firstCoins) * COIN_RULES.laterTokensPerCoin
    wallet.balance = Number.MAX_SAFE_INTEGER
  } else {
    wallet.balance += coins
  }
}

export function buyBall(state: GameState, ball: Ball, expectedPurchaseSeq: number) {
  if (!isBall(ball)) {
    state.lastResult = { kind: 'invalid', message: '상점 정보를 확인하고 다시 선택해 주세요.' }
    return
  }
  purchase(state, expectedPurchaseSeq, { name: ballNames[ball], price: SHOP_PRICES[ball], balls: { [ball]: 1 } })
}

export function buyEventProduct(state: GameState, id: string, expectedPurchaseSeq: number, now: number) {
  const product = activeEvent(now)?.event.product
  if (!product || product.id !== id) {
    state.lastResult = { kind: 'invalid', message: '지금은 판매하지 않는 이벤트 상품이에요.' }
    return
  }
  purchase(state, expectedPurchaseSeq, product)
}

function purchase(state: GameState, expectedPurchaseSeq: number, product: { name: string; price: number; balls: Partial<Record<Ball, number>> }) {
  const { name, price } = product
  const inventory = ballInventory(state.items)
  const balls = Object.entries(product.balls) as [Ball, number][]
  if (balls.some(([ball, count]) => !Number.isSafeInteger(inventory[ball]) || inventory[ball] < 0 || inventory[ball] > Number.MAX_SAFE_INTEGER - count)) {
    state.lastResult = { kind: 'invalid', message: '보관할 수 있는 수량을 초과했어요.' }
    return
  }
  if (!spendCoins(state, expectedPurchaseSeq, price)) return
  for (const [ball, count] of balls) state.items[ball] = inventory[ball] + count
  state.lastResult = { kind: 'buy', message: name + ' 1개를 구입했어요. 포켓머니 ' + price.toLocaleString('ko-KR') + 'P를 사용했어요.' }
}

export function spendCoins(state: GameState, expectedPurchaseSeq: number, price: number) {
  const wallet = state.wallet
  if (state.starterId === null || !Number.isSafeInteger(expectedPurchaseSeq) ||
      expectedPurchaseSeq < 0 || expectedPurchaseSeq !== (wallet?.purchaseSeq ?? 0)) {
    state.lastResult = { kind: 'invalid', message: '상점 정보를 확인하고 다시 선택해 주세요.' }
    return false
  }
  if (!wallet || !Number.isSafeInteger(wallet.balance) || wallet.balance < price) {
    state.lastResult = { kind: 'invalid', message: '포켓머니가 부족해요. 필요한 금액은 ' + price.toLocaleString('ko-KR') + 'P예요.' }
    return false
  }
  if (wallet.purchaseSeq >= Number.MAX_SAFE_INTEGER) {
    state.lastResult = { kind: 'invalid', message: '보관할 수 있는 수량을 초과했어요.' }
    return false
  }
  wallet.balance -= price
  wallet.purchaseSeq++
  return true
}
