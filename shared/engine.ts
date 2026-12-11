import {
  ALL_CARDS_BY_ID,
  BOARD_SIZE,
  BOARD_TILES,
  CHANCE_CARDS,
  COLOR_GROUP_TILES,
  COMMUNITY_CHEST_CARDS,
  GO_REWARD,
  JAIL_BAIL_AMOUNT,
  JAIL_TILE_INDEX,
  MAX_CONSECUTIVE_DOUBLES,
  MAX_JAIL_TURNS,
  STATION_TILES,
  UTILITY_TILES,
  getTile,
} from './boardData.js';
import type {
  Card,
  ClientIntent,
  ColorGroup,
  DebtContext,
  EngineResult,
  LogType,
  Player,
  PublicRoomState,
  RoomSettings,
  RoomState,
  TradeDraft,
} from './types.js';

export interface EngineDeps {
  rollDice?: () => [number, number];
  now?: () => number;
  shuffle?: <T>(arr: T[]) => T[];
}

const DEFAULT_SETTINGS: RoomSettings = {
  startingCash: 1500,
  turnTimeoutSec: 45,
  auctionMode: 'OPEN',
  auctionTimeoutSec: 15,
  freeParkingJackpot: false,
};

function defaultRollDice(): [number, number] {
  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  return [d1, d2];
}

function defaultShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createInitialRoomState(
  roomCode: string,
  hostPlayer: Omit<
    Player,
    | 'cash'
    | 'position'
    | 'inJail'
    | 'jailTurns'
    | 'getOutOfJailCards'
    | 'bankrupt'
    | 'doublesCount'
    | 'rolledDoublesThisTurn'
    | 'autoPilot'
  >,
  settings?: Partial<RoomSettings>,
  now: number = Date.now()
): RoomState {
  const mergedSettings: RoomSettings = { ...DEFAULT_SETTINGS, ...settings };
  return {
    roomCode,
    phase: 'WAITING',
    pendingAction: null,
    pendingTileIndex: null,
    debt: null,
    auction: null,
    trade: null,
    players: [
      {
        ...hostPlayer,
        cash: mergedSettings.startingCash,
        position: 0,
        inJail: false,
        jailTurns: 0,
        getOutOfJailCards: 0,
        bankrupt: false,
        doublesCount: 0,
        rolledDoublesThisTurn: false,
        autoPilot: false,
      },
    ],
    currentPlayerIndex: 0,
    properties: {},
    chanceDeck: CHANCE_CARDS.map((c) => c.id),
    communityDeck: COMMUNITY_CHEST_CARDS.map((c) => c.id),
    lastDice: null,
    lastCard: null,
    lastMove: null,
    moveSeq: 0,
    pendingMoveModifiers: null,
    turnEndsAt: null,
    winnerId: null,
    settings: mergedSettings,
    logs: [
      {
        id: uid('log'),
        timestamp: now,
        type: 'INFO',
        message: `${hostPlayer.name} 创建了房间 ${roomCode}`,
      },
    ],
    freeParkingPot: 0,
    turnNumber: 1,
    createdAt: now,
    lastActivityAt: now,
  };
}

export function sanitizeRoomState(
  state: RoomState,
  viewerPlayerId?: string
): PublicRoomState {
  return {
    ...state,
    players: state.players.map(({ token: _token, ...pub }) => pub),
    auction: state.auction
      ? {
          tileIndex: state.auction.tileIndex,
          mode: state.auction.mode,
          highestBid: state.auction.highestBid,
          highestBidderId: state.auction.highestBidderId,
          passedPlayerIds: state.auction.passedPlayerIds,
          sealedSubmittedIds: state.auction.sealedSubmittedIds,
          endsAt: state.auction.endsAt,
          startedByPlayerId: state.auction.startedByPlayerId,
        }
      : null,
    youPlayerId: viewerPlayerId,
  };
}

function addLog(state: RoomState, type: LogType, message: string, now: number): void {
  state.logs.push({
    id: uid('log'),
    timestamp: now,
    type,
    message,
  });
  if (state.logs.length > 80) {
    state.logs = state.logs.slice(-80);
  }
}

export function getCurrentPlayer(state: RoomState): Player {
  return state.players[state.currentPlayerIndex];
}

export function getActivePlayers(state: RoomState): Player[] {
  return state.players.filter((p) => !p.bankrupt);
}

export function getPlayerById(state: RoomState, playerId: string): Player | undefined {
  return state.players.find((p) => p.id === playerId);
}

export function hasColorMonopoly(
  state: RoomState,
  playerId: string,
  colorGroup: ColorGroup
): boolean {
  const tiles = COLOR_GROUP_TILES[colorGroup];
  return tiles.every((idx) => state.properties[idx]?.ownerId === playerId);
}

export function hasAnyMortgagedInGroup(
  state: RoomState,
  colorGroup: ColorGroup
): boolean {
  return COLOR_GROUP_TILES[colorGroup].some((idx) => state.properties[idx]?.mortgaged);
}

export function hasAnyHousesInGroup(
  state: RoomState,
  colorGroup: ColorGroup
): boolean {
  return COLOR_GROUP_TILES[colorGroup].some((idx) => (state.properties[idx]?.houses ?? 0) > 0);
}

export function getPropertyMaxLiquidationValue(
  state: RoomState,
  playerId: string
): number {
  let total = 0;
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== playerId) continue;
    const tile = getTile(Number(idxStr));
    if (own.houses > 0 && tile.houseCost) {
      total += own.houses * Math.floor(tile.houseCost / 2);
    }
    if (!own.mortgaged && tile.price) {
      total += Math.floor(tile.price / 2);
    }
  }
  return total;
}

export function getPlayerNetWorth(state: RoomState, playerId: string): number {
  const player = getPlayerById(state, playerId);
  if (!player || player.bankrupt) return 0;
  let total = player.cash;
  for (const [idxStr, own] of Object.entries(state.properties)) {
    if (own.ownerId !== playerId) continue;
    const tile = getTile(Number(idxStr));
    if (tile.price) {
      total += own.mortgaged ? Math.floor(tile.price / 2) : tile.price;
    }
    if (own.houses > 0 && tile.houseCost) {
      total += own.houses * tile.houseCost;
    }
  }
  return total;
}

export function calculateRent(
  state: RoomState,
  tileIndex: number,
  diceTotal: number,
  options?: { stationMultiplier?: number; overrideUtilityMultiplier?: number }
): { amount: number; reason?: string } {
  const own = state.properties[tileIndex];
  if (!own) return { amount: 0 };
  if (own.mortgaged) return { amount: 0, reason: '该地产已抵押' };

  const owner = getPlayerById(state, own.ownerId);
  if (!owner || owner.bankrupt) return { amount: 0 };
  if (owner.inJail) return { amount: 0, reason: `房主 ${owner.name} 正在服刑，免收租金` };

  const tile = getTile(tileIndex);
  if (tile.type === 'PROPERTY' && tile.rent && tile.colorGroup) {
    if (own.houses > 0) {
      return { amount: tile.rent[own.houses] ?? tile.rent[tile.rent.length - 1] };
    }
    const base = tile.rent[0];
    const monopoly = hasColorMonopoly(state, own.ownerId, tile.colorGroup);
    return { amount: monopoly ? base * 2 : base };
  }

  if (tile.type === 'STATION' && tile.rent) {
    const ownedStations = STATION_TILES.filter(
      (idx) => state.properties[idx]?.ownerId === own.ownerId && !state.properties[idx]?.mortgaged
    ).length;
    const baseRent = tile.rent[Math.max(0, ownedStations - 1)] ?? tile.rent[0];
    const mult = options?.stationMultiplier ?? 1;
    return { amount: baseRent * mult };
  }

  if (tile.type === 'UTILITY' && tile.rent) {
    if (options?.overrideUtilityMultiplier) {
      return { amount: diceTotal * options.overrideUtilityMultiplier };
    }
    const ownedUtilities = UTILITY_TILES.filter(
      (idx) => state.properties[idx]?.ownerId === own.ownerId && !state.properties[idx]?.mortgaged
    ).length;
    const mult = tile.rent[Math.max(0, ownedUtilities - 1)] ?? tile.rent[0];
    return { amount: diceTotal * mult };
  }

  return { amount: 0 };
}

function sendPlayerToJail(state: RoomState, player: Player): void {
  player.position = JAIL_TILE_INDEX;
  player.inJail = true;
  player.jailTurns = 0;
  player.doublesCount = 0;
  player.rolledDoublesThisTurn = false;
}

function movePlayerSteps(
  state: RoomState,
  player: Player,
  steps: number,
  collectGo: boolean,
  now: number
): void {
  const from = player.position;
  const stepPath: number[] = [];
  let passedGo = false;

  if (steps >= 0) {
    for (let s = 1; s <= steps; s++) {
      const nextPos = (from + s) % BOARD_SIZE;
      stepPath.push(nextPos);
      if (nextPos === 0 && collectGo) {
        passedGo = true;
      }
    }
  } else {
    for (let s = 1; s <= Math.abs(steps); s++) {
      const nextPos = (((from - s) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
      stepPath.push(nextPos);
    }
  }

  const to = (((from + steps) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  player.position = to;

  if (passedGo) {
    player.cash += GO_REWARD;
    addLog(state, 'INFO', `${player.name} 经过起点，领取 $${GO_REWARD}`, now);
  }

  state.moveSeq += 1;
  state.lastMove = {
    playerId: player.id,
    from,
    to,
    steps: stepPath,
    passedGo,
    seq: state.moveSeq,
  };
  state.phase = 'MOVING';
}

function chargePlayer(
  state: RoomState,
  debtor: Player,
  creditorId: string | 'BANK',
  amount: number,
  reason: string,
  postDebtTransition: DebtContext['postDebtTransition'],
  now: number,
  resumeDice?: [number, number]
): boolean {
  if (amount <= 0) return true;
  if (debtor.cash >= amount) {
    debtor.cash -= amount;
    if (creditorId === 'BANK') {
      if (state.settings.freeParkingJackpot) {
        state.freeParkingPot += amount;
      }
      addLog(state, 'INFO', `${debtor.name} 向银行支付了 $${amount}（${reason}）`, now);
    } else {
      const creditor = getPlayerById(state, creditorId);
      if (creditor) {
        creditor.cash += amount;
        addLog(
          state,
          'RENT',
          `${debtor.name} 向 ${creditor.name} 支付了 $${amount}（${reason}）`,
          now
        );
      }
    }
    return true;
  }

  state.phase = 'ACTION_PENDING';
  state.pendingAction = 'DEBT_SETTLEMENT';
  state.pendingTileIndex = null;
  state.debt = {
    debtorId: debtor.id,
    creditorId,
    amount,
    reason,
    postDebtTransition,
    resumeDice,
  };
  const creditorLabel =
    creditorId === 'BANK' ? '银行' : getPlayerById(state, creditorId)?.name ?? '债权人';
  addLog(
    state,
    'BANKRUPT',
    `${debtor.name} 现金不足，需向 ${creditorLabel} 筹集 $${amount}（${reason}）`,
    now
  );
  return false;
}

function advanceTurn(state: RoomState, now: number): RoomState['phase'] {
  const active = getActivePlayers(state);
  if (active.length <= 1) {
    state.winnerId = active[0]?.id ?? null;
    state.phase = 'GAME_OVER';
    state.turnEndsAt = null;
    if (active[0]) {
      addLog(state, 'WIN', `🎉 ${active[0].name} 成为最后赢家，赢得本局胜利！`, now);
    }
    return 'GAME_OVER';
  }

  const curr = getCurrentPlayer(state);
  curr.doublesCount = 0;
  curr.rolledDoublesThisTurn = false;

  let nextIdx = state.currentPlayerIndex;
  for (let i = 0; i < state.players.length; i++) {
    nextIdx = (nextIdx + 1) % state.players.length;
    if (!state.players[nextIdx].bankrupt) {
      break;
    }
  }
  state.currentPlayerIndex = nextIdx;
  state.turnNumber += 1;
  state.phase = 'ROLLING';
  state.pendingAction = null;
  state.pendingTileIndex = null;
  state.lastCard = null;
  refreshTurnTimer(state, now);
  return 'ROLLING';
}

export function refreshTurnTimer(state: RoomState, now: number): void {
  if (state.phase === 'WAITING' || state.phase === 'GAME_OVER') {
    state.turnEndsAt = null;
    return;
  }
  if (state.phase === 'AUCTION' && state.auction) {
    state.turnEndsAt = state.auction.endsAt;
    return;
  }
  state.turnEndsAt = now + state.settings.turnTimeoutSec * 1000;
}

function drawCard(state: RoomState, deckType: 'CHANCE' | 'COMMUNITY_CHEST'): Card {
  const deck = deckType === 'CHANCE' ? state.chanceDeck : state.communityDeck;
  const cardId = deck.shift()!;
  deck.push(cardId);
  return ALL_CARDS_BY_ID[cardId];
}

function resolveCardEffect(
  state: RoomState,
  player: Player,
  card: Card,
  now: number
): void {
  state.lastCard = card;
  addLog(state, 'CARD', `${player.name} 抽到【${card.title}】：${card.description}`, now);

  const eff = card.effect;
  switch (eff.kind) {
    case 'ADD_MONEY': {
      player.cash += eff.amount;
      state.phase = 'TURN_END';
      break;
    }
    case 'PAY_MONEY': {
      const paid = chargePlayer(state, player, 'BANK', eff.amount, card.title, 'END_TURN', now);
      if (paid) state.phase = 'TURN_END';
      break;
    }
    case 'GET_OUT_OF_JAIL': {
      player.getOutOfJailCards += 1;
      state.phase = 'TURN_END';
      break;
    }
    case 'GO_TO_JAIL': {
      sendPlayerToJail(state, player);
      addLog(state, 'JAIL', `${player.name} 被直接送入监狱！`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'MOVE_TO': {
      const steps =
        eff.tileIndex >= player.position
          ? eff.tileIndex - player.position
          : BOARD_SIZE - player.position + eff.tileIndex;
      if (steps === 0) {
        resolveLandingTile(state, player, now);
      } else {
        movePlayerSteps(state, player, steps, eff.collectGo, now);
      }
      break;
    }
    case 'MOVE_RELATIVE': {
      movePlayerSteps(state, player, eff.steps, false, now);
      break;
    }
    case 'MOVE_NEAREST': {
      const targets = eff.targetType === 'STATION' ? STATION_TILES : UTILITY_TILES;
      let nearest = targets[0];
      let minDist = BOARD_SIZE + 1;
      for (const t of targets) {
        const d = t > player.position ? t - player.position : BOARD_SIZE - player.position + t;
        if (d < minDist) {
          minDist = d;
          nearest = t;
        }
      }
      const steps =
        nearest > player.position
          ? nearest - player.position
          : BOARD_SIZE - player.position + nearest;
      state.pendingMoveModifiers =
        eff.targetType === 'STATION'
          ? { stationMultiplier: eff.rentMultiplier }
          : { overrideUtilityMultiplier: eff.rentMultiplier };
      movePlayerSteps(state, player, steps, true, now);
      break;
    }
    case 'REPAIRS': {
      let houses = 0;
      let hotels = 0;
      for (const own of Object.values(state.properties)) {
        if (own.ownerId !== player.id) continue;
        if (own.houses === 5) hotels += 1;
        else houses += own.houses;
      }
      const cost = houses * eff.perHouse + hotels * eff.perHotel;
      if (cost > 0) {
        const paid = chargePlayer(state, player, 'BANK', cost, card.title, 'END_TURN', now);
        if (paid) state.phase = 'TURN_END';
      } else {
        state.phase = 'TURN_END';
      }
      break;
    }
    case 'COLLECT_FROM_ALL': {
      let collected = 0;
      for (const other of getActivePlayers(state)) {
        if (other.id === player.id) continue;
        const pay = Math.min(other.cash, eff.amount);
        other.cash -= pay;
        collected += pay;
      }
      player.cash += collected;
      addLog(state, 'CARD', `${player.name} 从其他玩家共收到 $${collected}`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'PAY_TO_ALL': {
      const others = getActivePlayers(state).filter((p) => p.id !== player.id);
      const total = others.length * eff.amount;
      if (player.cash >= total) {
        player.cash -= total;
        for (const o of others) o.cash += eff.amount;
        addLog(state, 'CARD', `${player.name} 向每位玩家支付了 $${eff.amount}`, now);
        state.phase = 'TURN_END';
      } else {
        // Owe bank equivalent pool to settle debt cleanly
        chargePlayer(state, player, 'BANK', total, card.title, 'END_TURN', now);
      }
      break;
    }
  }
}

function resolveLandingTile(
  state: RoomState,
  player: Player,
  now: number,
  modifiers?: { stationMultiplier?: number; overrideUtilityMultiplier?: number }
): void {
  const tile = getTile(player.position);
  const diceTotal = state.lastDice ? state.lastDice[0] + state.lastDice[1] : 7;

  switch (tile.type) {
    case 'GO':
    case 'JAIL': {
      state.phase = 'TURN_END';
      break;
    }
    case 'FREE_PARKING': {
      if (state.settings.freeParkingJackpot && state.freeParkingPot > 0) {
        const bonus = state.freeParkingPot;
        player.cash += bonus;
        state.freeParkingPot = 0;
        addLog(state, 'INFO', `${player.name} 在免费停车领取了奖池 $${bonus}！`, now);
      }
      state.phase = 'TURN_END';
      break;
    }
    case 'GO_TO_JAIL': {
      sendPlayerToJail(state, player);
      addLog(state, 'JAIL', `${player.name} 踩到直接入狱，被关进监狱！`, now);
      state.phase = 'TURN_END';
      break;
    }
    case 'TAX': {
      const tax = tile.taxAmount ?? 100;
      const paid = chargePlayer(state, player, 'BANK', tax, tile.name, 'END_TURN', now);
      if (paid) state.phase = 'TURN_END';
      break;
    }
    case 'CHANCE': {
      const card = drawCard(state, 'CHANCE');
      resolveCardEffect(state, player, card, now);
      break;
    }
    case 'COMMUNITY_CHEST': {
      const card = drawCard(state, 'COMMUNITY_CHEST');
      resolveCardEffect(state, player, card, now);
      break;
    }
    case 'PROPERTY':
    case 'STATION':
    case 'UTILITY': {
      const own = state.properties[tile.index];
      if (!own) {
        state.phase = 'ACTION_PENDING';
        state.pendingAction = 'BUY_OR_AUCTION';
        state.pendingTileIndex = tile.index;
        addLog(
          state,
          'INFO',
          `${player.name} 到达无主地产【${tile.name}】（售价 $${tile.price}）`,
          now
        );
      } else if (own.ownerId === player.id) {
        state.phase = 'TURN_END';
      } else {
        const rentInfo = calculateRent(state, tile.index, diceTotal, modifiers);
        if (rentInfo.amount <= 0) {
          addLog(
            state,
            'INFO',
            `${player.name} 经过【${tile.name}】，${rentInfo.reason ?? '无需支付租金'}`,
            now
          );
          state.phase = 'TURN_END';
        } else {
          const paid = chargePlayer(
            state,
            player,
            own.ownerId,
            rentInfo.amount,
            `${tile.name} 租金`,
            'END_TURN',
            now
          );
          if (paid) state.phase = 'TURN_END';
        }
      }
      break;
    }
  }
}

function startAuction(state: RoomState, tileIndex: number, starterId: string, now: number): void {
  const tile = getTile(tileIndex);
  state.phase = 'AUCTION';
  state.pendingAction = null;
  state.pendingTileIndex = null;
  state.auction = {
    tileIndex,
    mode: state.settings.auctionMode,
    highestBid: 0,
    highestBidderId: null,
    passedPlayerIds: [],
    sealedBids: {},
    sealedSubmittedIds: [],
    endsAt: now + state.settings.auctionTimeoutSec * 1000,
    startedByPlayerId: starterId,
  };
  state.turnEndsAt = state.auction.endsAt;
  addLog(
    state,
    'AUCTION',
    `【${tile.name}】开启全员${state.settings.auctionMode === 'SEALED' ? '暗拍' : '公开竞拍'}！`,
    now
  );
}

function finalizeAuction(state: RoomState, now: number): void {
  const auction = state.auction;
  if (!auction) return;

  const tile = getTile(auction.tileIndex);
  let winnerId: string | null = null;
  let winningBid = 0;

  if (auction.mode === 'SEALED') {
    for (const pid of auction.sealedSubmittedIds) {
      const bid = auction.sealedBids[pid] ?? 0;
      const p = getPlayerById(state, pid);
      if (p && !p.bankrupt && p.cash >= bid && bid > winningBid) {
        winningBid = bid;
        winnerId = pid;
      }
    }
  } else {
    winnerId = auction.highestBidderId;
    winningBid = auction.highestBid;
  }

  if (winnerId && winningBid > 0) {
    const winner = getPlayerById(state, winnerId);
    if (winner && !winner.bankrupt && winner.cash >= winningBid) {
      winner.cash -= winningBid;
      state.properties[auction.tileIndex] = {
        ownerId: winner.id,
        houses: 0,
        mortgaged: false,
      };
      addLog(
        state,
        'AUCTION',
        `🔨 拍卖成交！${winner.name} 以 $${winningBid} 拍得【${tile.name}】`,
        now
      );
    } else {
      addLog(state, 'AUCTION', `🔨 【${tile.name}】无人成功履约，流拍归还银行`, now);
    }
  } else {
    addLog(state, 'AUCTION', `🔨 【${tile.name}】无人出价，流拍归还银行`, now);
  }

  state.auction = null;
  state.phase = 'TURN_END';
  refreshTurnTimer(state, now);
}

function validateTradeDraft(
  state: RoomState,
  proposer: Player,
  draft: TradeDraft
): string | null {
  const responder = getPlayerById(state, draft.responderId);
  if (!responder || responder.bankrupt) return '交易对象无效或已破产';
  if (responder.id === proposer.id) return '不能与自己交易';

  if (
    draft.offerCash < 0 ||
    draft.requestCash < 0 ||
    !Number.isInteger(draft.offerCash) ||
    !Number.isInteger(draft.requestCash)
  ) {
    return '交易金额必须为非负整数';
  }
  if (proposer.cash < draft.offerCash) return '你的现金不足以完成报价';
  if (responder.cash < draft.requestCash) return '对方现金不足以支付请求金额';

  if (
    draft.offerJailCards < 0 ||
    draft.requestJailCards < 0 ||
    proposer.getOutOfJailCards < draft.offerJailCards ||
    responder.getOutOfJailCards < draft.requestJailCards
  ) {
    return '出狱卡数量不足';
  }

  const hasOffer =
    draft.offerCash > 0 || draft.offerProperties.length > 0 || draft.offerJailCards > 0;
  const hasRequest =
    draft.requestCash > 0 || draft.requestProperties.length > 0 || draft.requestJailCards > 0;
  if (!hasOffer && !hasRequest) return '交易内容不能为空';

  for (const idx of draft.offerProperties) {
    const own = state.properties[idx];
    if (!own || own.ownerId !== proposer.id) return '你未拥有所选交易地产';
    const tile = getTile(idx);
    if (tile.colorGroup && hasAnyHousesInGroup(state, tile.colorGroup)) {
      return `【${tile.name}】同色系仍有建筑，需先拆除房屋后再交易`;
    }
  }

  for (const idx of draft.requestProperties) {
    const own = state.properties[idx];
    if (!own || own.ownerId !== responder.id) return '对方未拥有所请求的地产';
    const tile = getTile(idx);
    if (tile.colorGroup && hasAnyHousesInGroup(state, tile.colorGroup)) {
      return `【${tile.name}】同色系仍有建筑，需先拆除房屋后再交易`;
    }
  }

  return null;
}

export function applyIntent(
  inputState: RoomState,
  actorId: string,
  intent: ClientIntent,
  deps: EngineDeps = {}
): EngineResult {
  const now = deps.now ? deps.now() : Date.now();
  const rollDice = deps.rollDice ?? defaultRollDice;
  const shuffle = deps.shuffle ?? defaultShuffle;

  const state = structuredClone(inputState);

  const actor = getPlayerById(state, actorId);
  if (!actor) return { ok: false, error: '玩家不在当前房间中' };

  const current = getCurrentPlayer(state);
  const fail = (error: string): EngineResult => ({ ok: false, error });
  const succeed = (): EngineResult => {
    state.lastActivityAt = now;
    return { ok: true, state };
  };

  if (state.phase === 'GAME_OVER' && intent.type !== 'PLAY_AGAIN') {
    return fail('游戏已结束');
  }

  switch (intent.type) {
    case 'START_GAME': {
      if (state.phase !== 'WAITING') return fail('游戏已经开始');
      if (!actor.isHost) return fail('只有房主可以开始游戏');
      if (state.players.length < 2) return fail('至少需要 2 名玩家（可添加 AI 补位）');

      state.chanceDeck = shuffle(CHANCE_CARDS.map((c) => c.id));
      state.communityDeck = shuffle(COMMUNITY_CHEST_CARDS.map((c) => c.id));
      state.currentPlayerIndex = 0;
      state.phase = 'ROLLING';
      state.turnNumber = 1;
      refreshTurnTimer(state, now);
      addLog(state, 'INFO', `🎮 游戏开始！由 ${state.players[0].name} 先手行动`, now);
      return succeed();
    }

    case 'PLAY_AGAIN': {
      if (state.phase !== 'GAME_OVER') return fail('当前对局尚未结束');
      if (!actor.isHost) return fail('只有房主可以发起再来一局');

      state.phase = 'WAITING';
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.debt = null;
      state.auction = null;
      state.trade = null;
      state.properties = {};
      state.lastDice = null;
      state.lastCard = null;
      state.lastMove = null;
      state.winnerId = null;
      state.freeParkingPot = 0;
      state.turnNumber = 1;
      state.currentPlayerIndex = 0;
      state.turnEndsAt = null;
      for (const p of state.players) {
        p.cash = state.settings.startingCash;
        p.position = 0;
        p.inJail = false;
        p.jailTurns = 0;
        p.getOutOfJailCards = 0;
        p.bankrupt = false;
        p.doublesCount = 0;
        p.rolledDoublesThisTurn = false;
      }
      addLog(state, 'INFO', '🔄 房主重置了房间，准备开始新一局', now);
      return succeed();
    }

    case 'PAY_JAIL_BAIL': {
      if (state.phase !== 'ROLLING') return fail('当前阶段无法缴纳保释金');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (!actor.inJail) return fail('你不在监狱中');
      if (actor.cash < JAIL_BAIL_AMOUNT) return fail(`现金不足 $${JAIL_BAIL_AMOUNT}`);

      actor.cash -= JAIL_BAIL_AMOUNT;
      if (state.settings.freeParkingJackpot) {
        state.freeParkingPot += JAIL_BAIL_AMOUNT;
      }
      actor.inJail = false;
      actor.jailTurns = 0;
      addLog(state, 'JAIL', `${actor.name} 支付 $${JAIL_BAIL_AMOUNT} 保释金出狱，请掷骰子`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'USE_JAIL_CARD': {
      if (state.phase !== 'ROLLING') return fail('当前阶段无法使用出狱卡');
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (!actor.inJail) return fail('你不在监狱中');
      if (actor.getOutOfJailCards <= 0) return fail('你没有免费出狱卡');

      actor.getOutOfJailCards -= 1;
      actor.inJail = false;
      actor.jailTurns = 0;
      addLog(state, 'JAIL', `${actor.name} 使用了免费出狱卡，恢复自由！`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'ROLL_DICE': {
      if (state.phase !== 'ROLLING') return fail('当前阶段不能掷骰子');
      if (actor.id !== current.id) return fail('当前不是你的回合');

      const [d1, d2] = rollDice();
      const total = d1 + d2;
      const isDoubles = d1 === d2;
      state.lastDice = [d1, d2];

      addLog(
        state,
        'ROLL',
        `🎲 ${actor.name} 掷出了 ${d1} + ${d2} = ${total}${isDoubles ? '（豹子！）' : ''}`,
        now
      );

      if (actor.inJail) {
        if (isDoubles) {
          actor.inJail = false;
          actor.jailTurns = 0;
          actor.doublesCount = 0;
          actor.rolledDoublesThisTurn = false;
          addLog(state, 'JAIL', `${actor.name} 在狱中掷出豹子，成功越狱！`, now);
          movePlayerSteps(state, actor, total, true, now);
          refreshTurnTimer(state, now);
          return succeed();
        }

        actor.jailTurns += 1;
        if (actor.jailTurns >= MAX_JAIL_TURNS) {
          if (actor.cash >= JAIL_BAIL_AMOUNT) {
            actor.cash -= JAIL_BAIL_AMOUNT;
            if (state.settings.freeParkingJackpot) {
              state.freeParkingPot += JAIL_BAIL_AMOUNT;
            }
            actor.inJail = false;
            actor.jailTurns = 0;
            actor.doublesCount = 0;
            actor.rolledDoublesThisTurn = false;
            addLog(
              state,
              'JAIL',
              `${actor.name} 狱中第 3 次未掷出豹子，强制缴纳 $${JAIL_BAIL_AMOUNT} 保释金并移动`,
              now
            );
            movePlayerSteps(state, actor, total, true, now);
            refreshTurnTimer(state, now);
            return succeed();
          } else {
            chargePlayer(
              state,
              actor,
              'BANK',
              JAIL_BAIL_AMOUNT,
              '第 3 次狱中强制保释金',
              'RESUME_JAIL_MOVE',
              now,
              [d1, d2]
            );
            refreshTurnTimer(state, now);
            return succeed();
          }
        }

        actor.rolledDoublesThisTurn = false;
        state.phase = 'TURN_END';
        addLog(
          state,
          'JAIL',
          `${actor.name} 未掷出豹子，继续服刑（${actor.jailTurns}/${MAX_JAIL_TURNS}）`,
          now
        );
        refreshTurnTimer(state, now);
        return succeed();
      }

      if (isDoubles) {
        actor.doublesCount += 1;
        if (actor.doublesCount >= MAX_CONSECUTIVE_DOUBLES) {
          sendPlayerToJail(state, actor);
          state.phase = 'TURN_END';
          addLog(state, 'JAIL', `🚨 ${actor.name} 连续 3 次掷出豹子，直接入狱！`, now);
          refreshTurnTimer(state, now);
          return succeed();
        }
        actor.rolledDoublesThisTurn = true;
      } else {
        actor.doublesCount = 0;
        actor.rolledDoublesThisTurn = false;
      }

      movePlayerSteps(state, actor, total, true, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'FINISH_MOVING': {
      if (state.phase !== 'MOVING') return fail('当前不在移动阶段');
      if (actor.id !== current.id) return fail('只有当前行动玩家可完成移动结算');

      const modifiers = state.pendingMoveModifiers ?? undefined;
      state.pendingMoveModifiers = null;
      resolveLandingTile(state, actor, now, modifiers);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'BUY_PROPERTY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'BUY_OR_AUCTION') {
        return fail('当前没有可购买的地产');
      }
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (state.pendingTileIndex === null) return fail('目标地产无效');

      const tile = getTile(state.pendingTileIndex);
      const price = tile.price ?? 0;
      if (state.properties[tile.index]) return fail('该地产已有归属');
      if (actor.cash < price) return fail('现金不足以直接购买，请选择拍卖');

      actor.cash -= price;
      state.properties[tile.index] = {
        ownerId: actor.id,
        houses: 0,
        mortgaged: false,
      };
      state.pendingAction = null;
      state.pendingTileIndex = null;
      state.phase = 'TURN_END';
      addLog(state, 'BUY', `🏠 ${actor.name} 花费 $${price} 购入了【${tile.name}】`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'DECLINE_PROPERTY': {
      if (state.phase !== 'ACTION_PENDING' || state.pendingAction !== 'BUY_OR_AUCTION') {
        return fail('当前不在购买决策阶段');
      }
      if (actor.id !== current.id) return fail('当前不是你的回合');
      if (state.pendingTileIndex === null) return fail('目标地产无效');

      startAuction(state, state.pendingTileIndex, actor.id, now);
      return succeed();
    }

    case 'PLACE_BID': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      if (actor.bankrupt) return fail('已破产玩家不能参与竞拍');

      const auction = state.auction;
      if (auction.passedPlayerIds.includes(actor.id)) return fail('你已放弃本轮竞拍');
      if (!Number.isInteger(intent.amount) || intent.amount < 1) {
        return fail('出价必须为大于 0 的整数');
      }
      if (actor.cash < intent.amount) return fail('出价不能超过你持有的现金');

      const activeCount = getActivePlayers(state).length;

      if (auction.mode === 'SEALED') {
        if (auction.sealedSubmittedIds.includes(actor.id)) {
          return fail('暗拍每人仅限出价一次');
        }
        auction.sealedBids[actor.id] = intent.amount;
        auction.sealedSubmittedIds.push(actor.id);
        addLog(state, 'AUCTION', `${actor.name} 已提交暗拍出价`, now);

        if (auction.sealedSubmittedIds.length + auction.passedPlayerIds.length >= activeCount) {
          finalizeAuction(state, now);
        }
        return succeed();
      }

      if (auction.highestBidderId !== null && intent.amount <= auction.highestBid) {
        return fail(`出价必须高于当前最高价 $${auction.highestBid}`);
      }
      if (auction.highestBidderId === actor.id) {
        return fail('你当前已是最高出价者');
      }

      auction.highestBid = intent.amount;
      auction.highestBidderId = actor.id;
      const minExtend = now + Math.min(state.settings.auctionTimeoutSec, 10) * 1000;
      if (auction.endsAt < minExtend) {
        auction.endsAt = minExtend;
        state.turnEndsAt = minExtend;
      }
      addLog(state, 'AUCTION', `💰 ${actor.name} 出价 $${intent.amount}`, now);

      const nonPassedNonLeader = getActivePlayers(state).filter(
        (p) => p.id !== auction.highestBidderId && !auction.passedPlayerIds.includes(p.id)
      );
      if (nonPassedNonLeader.length === 0) {
        finalizeAuction(state, now);
      }
      return succeed();
    }

    case 'PASS_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      if (actor.bankrupt) return fail('已破产玩家无需放弃');

      const auction = state.auction;
      if (auction.passedPlayerIds.includes(actor.id)) return fail('你已经放弃过竞拍');
      if (auction.mode === 'OPEN' && auction.highestBidderId === actor.id) {
        return fail('当前最高出价者不能放弃');
      }
      if (auction.mode === 'SEALED' && auction.sealedSubmittedIds.includes(actor.id)) {
        return fail('你已提交暗拍报价');
      }

      auction.passedPlayerIds.push(actor.id);
      addLog(state, 'AUCTION', `${actor.name} 放弃了竞拍`, now);

      const active = getActivePlayers(state);
      if (auction.mode === 'SEALED') {
        if (auction.sealedSubmittedIds.length + auction.passedPlayerIds.length >= active.length) {
          finalizeAuction(state, now);
        }
      } else {
        const remainingOtherBidders = active.filter(
          (p) => p.id !== auction.highestBidderId && !auction.passedPlayerIds.includes(p.id)
        );
        if (
          (auction.highestBidderId !== null && remainingOtherBidders.length === 0) ||
          (auction.highestBidderId === null && auction.passedPlayerIds.length >= active.length)
        ) {
          finalizeAuction(state, now);
        }
      }
      return succeed();
    }

    case 'FINALIZE_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) return fail('当前没有进行中的拍卖');
      finalizeAuction(state, now);
      return succeed();
    }

    case 'BUILD_HOUSE': {
      if (actor.id !== current.id) return fail('只能在自己回合建造房屋');
      if (state.phase !== 'ROLLING' && state.phase !== 'TURN_END') {
        return fail('当前阶段不能建造房屋');
      }
      const tile = getTile(intent.tileIndex);
      if (tile.type !== 'PROPERTY' || !tile.colorGroup || !tile.houseCost) {
        return fail('该格子不能建造房屋');
      }
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (!hasColorMonopoly(state, actor.id, tile.colorGroup)) {
        return fail('需集齐同色系全部地产才能建房');
      }
      if (hasAnyMortgagedInGroup(state, tile.colorGroup)) {
        return fail('同色系中存在已抵押地产，无法建房');
      }
      if (own.houses >= 5) return fail('该地产已建成酒店，无法继续加盖');

      const groupHouses = COLOR_GROUP_TILES[tile.colorGroup].map(
        (idx) => state.properties[idx]?.houses ?? 0
      );
      const minHouses = Math.min(...groupHouses);
      if (own.houses > minHouses) {
        return fail('必须均匀建造房屋，请先升级同色系房屋更少的地皮');
      }
      if (actor.cash < tile.houseCost) return fail(`现金不足 $${tile.houseCost}`);

      actor.cash -= tile.houseCost;
      own.houses += 1;
      const label = own.houses === 5 ? '酒店 🏨' : `第 ${own.houses} 栋房屋 🏠`;
      addLog(
        state,
        'BUILD',
        `${actor.name} 花费 $${tile.houseCost} 在【${tile.name}】建成了${label}`,
        now
      );
      return succeed();
    }

    case 'SELL_HOUSE': {
      const canAct =
        actor.id === current.id &&
        (state.phase === 'ROLLING' ||
          state.phase === 'TURN_END' ||
          (state.phase === 'ACTION_PENDING' &&
            state.pendingAction === 'DEBT_SETTLEMENT' &&
            state.debt?.debtorId === actor.id));
      if (!canAct) return fail('当前阶段无法变卖房屋');

      const tile = getTile(intent.tileIndex);
      if (tile.type !== 'PROPERTY' || !tile.colorGroup || !tile.houseCost) {
        return fail('该格子没有可拆房屋');
      }
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (own.houses <= 0) return fail('该地产当前没有房屋');

      const groupHouses = COLOR_GROUP_TILES[tile.colorGroup].map(
        (idx) => state.properties[idx]?.houses ?? 0
      );
      const maxHouses = Math.max(...groupHouses);
      if (own.houses < maxHouses) {
        return fail('必须均匀拆除房屋，请先拆除同色系房屋最多的地皮');
      }

      const refund = Math.floor(tile.houseCost / 2);
      own.houses -= 1;
      actor.cash += refund;
      addLog(state, 'BUILD', `${actor.name} 拆除了【${tile.name}】的一栋建筑，收回 $${refund}`, now);
      return succeed();
    }

    case 'MORTGAGE_PROPERTY': {
      const canAct =
        actor.id === current.id &&
        (state.phase === 'ROLLING' ||
          state.phase === 'TURN_END' ||
          (state.phase === 'ACTION_PENDING' &&
            state.pendingAction === 'DEBT_SETTLEMENT' &&
            state.debt?.debtorId === actor.id));
      if (!canAct) return fail('当前阶段无法抵押地产');

      const tile = getTile(intent.tileIndex);
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (own.mortgaged) return fail('该地产已处于抵押状态');
      if (tile.colorGroup && hasAnyHousesInGroup(state, tile.colorGroup)) {
        return fail('抵押前必须先清空同色系的所有房屋');
      }

      const mortgageValue = Math.floor((tile.price ?? 0) / 2);
      own.mortgaged = true;
      actor.cash += mortgageValue;
      addLog(state, 'BUILD', `${actor.name} 抵押了【${tile.name}】，获得 $${mortgageValue}`, now);
      return succeed();
    }

    case 'UNMORTGAGE_PROPERTY': {
      if (actor.id !== current.id) return fail('只能在自己回合赎回地产');
      if (state.phase !== 'ROLLING' && state.phase !== 'TURN_END') {
        return fail('当前阶段无法赎回地产');
      }
      const tile = getTile(intent.tileIndex);
      const own = state.properties[tile.index];
      if (!own || own.ownerId !== actor.id) return fail('你不是该地产的拥有者');
      if (!own.mortgaged) return fail('该地产未被抵押');

      const redeemCost = Math.ceil(((tile.price ?? 0) / 2) * 1.1);
      if (actor.cash < redeemCost) return fail(`现金不足，赎回需 $${redeemCost}`);

      actor.cash -= redeemCost;
      own.mortgaged = false;
      addLog(state, 'BUILD', `${actor.name} 支付 $${redeemCost} 赎回了【${tile.name}】`, now);
      return succeed();
    }

    case 'PROPOSE_TRADE': {
      const inDebtByActor =
        state.phase === 'ACTION_PENDING' &&
        state.pendingAction === 'DEBT_SETTLEMENT' &&
        state.debt?.debtorId === actor.id;
      const canTrade =
        actor.id === current.id &&
        (state.phase === 'ROLLING' || state.phase === 'TURN_END' || inDebtByActor);
      if (!canTrade) return fail('当前阶段不可发起交易');

      const err = validateTradeDraft(state, actor, intent.draft);
      if (err) return fail(err);

      const responder = getPlayerById(state, intent.draft.responderId)!;
      state.trade = {
        id: uid('trade'),
        proposerId: actor.id,
        responderId: responder.id,
        offerCash: intent.draft.offerCash,
        offerProperties: [...intent.draft.offerProperties],
        offerJailCards: intent.draft.offerJailCards,
        requestCash: intent.draft.requestCash,
        requestProperties: [...intent.draft.requestProperties],
        requestJailCards: intent.draft.requestJailCards,
        round: 1,
        returnPhase: state.phase,
        returnPendingAction: state.pendingAction,
      };
      state.phase = 'TRADING';
      addLog(state, 'TRADE', `🤝 ${actor.name} 向 ${responder.name} 发起了交易提案`, now);
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'ACCEPT_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId) return fail('只有交易接收方可以同意交易');

      const proposer = getPlayerById(state, trade.proposerId);
      const responder = getPlayerById(state, trade.responderId);
      if (!proposer || !responder) return fail('交易双方状态异常');

      const err = validateTradeDraft(state, proposer, {
        responderId: responder.id,
        offerCash: trade.offerCash,
        offerProperties: trade.offerProperties,
        offerJailCards: trade.offerJailCards,
        requestCash: trade.requestCash,
        requestProperties: trade.requestProperties,
        requestJailCards: trade.requestJailCards,
      });
      if (err) return fail(err);

      proposer.cash = proposer.cash - trade.offerCash + trade.requestCash;
      responder.cash = responder.cash - trade.requestCash + trade.offerCash;

      proposer.getOutOfJailCards =
        proposer.getOutOfJailCards - trade.offerJailCards + trade.requestJailCards;
      responder.getOutOfJailCards =
        responder.getOutOfJailCards - trade.requestJailCards + trade.offerJailCards;

      for (const idx of trade.offerProperties) {
        state.properties[idx].ownerId = responder.id;
      }
      for (const idx of trade.requestProperties) {
        state.properties[idx].ownerId = proposer.id;
      }

      addLog(
        state,
        'TRADE',
        `✅ ${responder.name} 接受了 ${proposer.name} 的交易协议！`,
        now
      );
      state.phase = trade.returnPhase;
      state.pendingAction = trade.returnPendingAction;
      state.trade = null;
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'REJECT_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId && actor.id !== trade.proposerId) {
        return fail('你无权取消或拒绝该交易');
      }

      const verb = actor.id === trade.proposerId ? '撤回了' : '拒绝了';
      addLog(state, 'TRADE', `❌ ${actor.name} ${verb}交易提案`, now);
      state.phase = trade.returnPhase;
      state.pendingAction = trade.returnPendingAction;
      state.trade = null;
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'COUNTER_TRADE': {
      if (state.phase !== 'TRADING' || !state.trade) return fail('当前没有待处理的交易');
      const trade = state.trade;
      if (actor.id !== trade.responderId) return fail('只有交易接收方可以提出反报价');
      if (intent.draft.responderId !== trade.proposerId) {
        return fail('反报价对象必须是原发起人');
      }

      const err = validateTradeDraft(state, actor, intent.draft);
      if (err) return fail(err);

      const nextResponder = getPlayerById(state, trade.proposerId)!;
      state.trade = {
        ...trade,
        proposerId: actor.id,
        responderId: nextResponder.id,
        offerCash: intent.draft.offerCash,
        offerProperties: [...intent.draft.offerProperties],
        offerJailCards: intent.draft.offerJailCards,
        requestCash: intent.draft.requestCash,
        requestProperties: [...intent.draft.requestProperties],
        requestJailCards: intent.draft.requestJailCards,
        round: trade.round + 1,
      };
      addLog(
        state,
        'TRADE',
        `🔁 ${actor.name} 向 ${nextResponder.name} 发起了第 ${state.trade.round} 轮反报价`,
        now
      );
      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'SETTLE_DEBT': {
      if (
        state.phase !== 'ACTION_PENDING' ||
        state.pendingAction !== 'DEBT_SETTLEMENT' ||
        !state.debt
      ) {
        return fail('当前没有待偿还的债务');
      }
      const debt = state.debt;
      if (actor.id !== debt.debtorId) return fail('只有债务人可以确认偿债');
      if (actor.cash < debt.amount) {
        return fail(`现金仍不足 $${debt.amount}，请继续变卖房屋、抵押地产或发起交易`);
      }

      actor.cash -= debt.amount;
      if (debt.creditorId === 'BANK') {
        if (state.settings.freeParkingJackpot) {
          state.freeParkingPot += debt.amount;
        }
        addLog(state, 'INFO', `${actor.name} 筹足资金并向银行偿清 $${debt.amount}`, now);
      } else {
        const creditor = getPlayerById(state, debt.creditorId);
        if (creditor) {
          creditor.cash += debt.amount;
          addLog(
            state,
            'RENT',
            `${actor.name} 筹足资金并向 ${creditor.name} 偿清 $${debt.amount}`,
            now
          );
        }
      }

      state.debt = null;
      state.pendingAction = null;

      if (debt.postDebtTransition === 'RESUME_JAIL_MOVE' && debt.resumeDice) {
        actor.inJail = false;
        actor.jailTurns = 0;
        actor.doublesCount = 0;
        actor.rolledDoublesThisTurn = false;
        movePlayerSteps(state, actor, debt.resumeDice[0] + debt.resumeDice[1], true, now);
      } else if (debt.postDebtTransition === 'GO_TO_JAIL') {
        sendPlayerToJail(state, actor);
        state.phase = 'TURN_END';
      } else {
        state.phase = 'TURN_END';
      }

      refreshTurnTimer(state, now);
      return succeed();
    }

    case 'DECLARE_BANKRUPTCY': {
      if (
        state.phase !== 'ACTION_PENDING' ||
        state.pendingAction !== 'DEBT_SETTLEMENT' ||
        !state.debt
      ) {
        return fail('当前不在偿债结算状态');
      }
      const debt = state.debt;
      if (actor.id !== debt.debtorId) return fail('只有债务人可以宣告破产');

      // Liquidate all houses at 50% first
      let liquidatedHouseCash = 0;
      for (const [idxStr, own] of Object.entries(state.properties)) {
        if (own.ownerId !== actor.id) continue;
        if (own.houses > 0) {
          const tile = getTile(Number(idxStr));
          liquidatedHouseCash += own.houses * Math.floor((tile.houseCost ?? 0) / 2);
          own.houses = 0;
        }
      }
      actor.cash += liquidatedHouseCash;

      if (debt.creditorId === 'BANK') {
        for (const [idxStr, own] of Object.entries(state.properties)) {
          if (own.ownerId === actor.id) {
            delete state.properties[Number(idxStr)];
          }
        }
        addLog(
          state,
          'BANKRUPT',
          `💀 ${actor.name} 对银行宣告破产，名下所有地产回归无主状态！`,
          now
        );
      } else {
        const creditor = getPlayerById(state, debt.creditorId);
        let transferredCount = 0;
        if (creditor && !creditor.bankrupt) {
          creditor.cash += actor.cash;
          creditor.getOutOfJailCards += actor.getOutOfJailCards;
          for (const own of Object.values(state.properties)) {
            if (own.ownerId === actor.id) {
              own.ownerId = creditor.id;
              transferredCount += 1;
            }
          }
          addLog(
            state,
            'BANKRUPT',
            `💀 ${actor.name} 向 ${creditor.name} 宣告破产，移交 $${actor.cash} 及 ${transferredCount} 块地产！`,
            now
          );
        }
      }

      actor.cash = 0;
      actor.getOutOfJailCards = 0;
      actor.bankrupt = true;
      actor.doublesCount = 0;
      actor.rolledDoublesThisTurn = false;
      state.debt = null;
      state.pendingAction = null;
      state.pendingTileIndex = null;

      advanceTurn(state, now);
      return succeed();
    }

    case 'END_TURN': {
      if (state.phase !== 'TURN_END') return fail('当前阶段不能结束回合');
      if (actor.id !== current.id) return fail('当前不是你的回合');

      if (actor.rolledDoublesThisTurn && !actor.inJail && !actor.bankrupt) {
        actor.rolledDoublesThisTurn = false;
        state.phase = 'ROLLING';
        addLog(state, 'ROLL', `✨ ${actor.name} 因掷出豹子获得额外行动机会！`, now);
        refreshTurnTimer(state, now);
        return succeed();
      }

      const nextPhase = advanceTurn(state, now);
      const nextPlayer = getCurrentPlayer(state);
      if (nextPhase !== 'GAME_OVER') {
        addLog(state, 'INFO', `➡️ 轮到 ${nextPlayer.name} 行动`, now);
      }
      return succeed();
    }
  }
}

export { BOARD_TILES };
