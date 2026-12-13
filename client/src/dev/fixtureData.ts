/**
 * Dev-only fixtures: hand-made PublicRoomState over real map files, used to look at the UI
 * without a server (`?fixture=board` etc., only when import.meta.env.DEV).
 */
import type {
  LogEntry,
  MapSummary,
  MoveOption,
  PublicPlayer,
  PublicRoomState,
} from '@rento/shared';
import { DEFAULT_HOUSE_RULES, compileMap, type CompiledMap, type MapDef, type MapTile, type MapRoute } from '@rento/shared/map';
import cloudHarborJson from '../../../maps/cloud-harbor.map.json';
import { PLAYER_COLORS } from '../lib/theme';

export const cloudHarborDef = cloudHarborJson as unknown as MapDef;
export const cloudHarbor: CompiledMap = compileMap(cloudHarborDef);

/* ------------------------------------------------------------------ */
/* Synthetic 18 x 14 city grid with two-way avenues                    */
/* ------------------------------------------------------------------ */

function buildCityGrid(): MapDef {
  const W = 18;
  const H = 14;
  const pre = ['梧桐', '银杏', '樱花', '枫林', '松柏', '竹园', '柳岸', '桂花', '海棠', '紫荆', '木棉', '芙蓉', '青石', '红砖', '白塔', '金沙', '玉带', '翠湖', '明珠', '星河', '晨光', '暮云', '听涛', '观澜', '望江', '临溪', '揽月', '摘星', '凤鸣', '龙泉'];
  const suf = ['路', '街', '巷', '里', '坊', '道'];
  let n = 0;
  const nextName = () => {
    const name = pre[n % pre.length] + suf[Math.floor(n / pre.length) % suf.length];
    n += 1;
    return name;
  };
  const districts = [
    { id: 'd1', name: '旧港', color: '#C26A2E', tier: 1 },
    { id: 'd2', name: '老街', color: '#FF8C42', tier: 2 },
    { id: 'd3', name: '花园', color: '#7BC74D', tier: 3 },
    { id: 'd4', name: '湖畔', color: '#2EC4B6', tier: 4 },
    { id: 'd5', name: '学院', color: '#3A86FF', tier: 4 },
    { id: 'd6', name: '新区', color: '#8338EC', tier: 5 },
    { id: 'd7', name: '商圈', color: '#FF006E', tier: 6 },
    { id: 'd8', name: '中心', color: '#E63946', tier: 7 },
    { id: 'd9', name: '天街', color: '#1D3557', tier: 8 },
  ];

  const ring: [number, number][] = [];
  for (let x = 0; x < W; x++) ring.push([x, 0]);
  for (let y = 1; y < H; y++) ring.push([W - 1, y]);
  for (let x = W - 2; x >= 0; x--) ring.push([x, H - 1]);
  for (let y = H - 2; y >= 1; y--) ring.push([0, y]);

  const tiles: MapTile[] = [];
  const idAt = new Map<string, string>();
  const corner: Record<string, Pick<MapTile, 'type' | 'name'>> = {
    '0,0': { type: 'start', name: '城市广场' },
    [`${W - 1},0`]: { type: 'jail', name: '看守所' },
    [`${W - 1},${H - 1}`]: { type: 'rest', name: '中央公园' },
    [`0,${H - 1}`]: { type: 'go_to_jail', name: '违章查处' },
  };
  const cycle: MapTile['type'][] = ['property', 'property', 'chance', 'property', 'property', 'transit', 'property', 'fate', 'property', 'property', 'tax', 'property', 'utility', 'property'];
  let k = 0;
  let prop = 0;
  const add = (at: [number, number], forced?: Pick<MapTile, 'type' | 'name'>) => {
    const key = at.join(',');
    if (idAt.has(key)) return idAt.get(key)!;
    const id = `t${tiles.length}`;
    const type = forced?.type ?? cycle[k++ % cycle.length];
    const tile: MapTile = { id, type, at };
    if (forced?.name) tile.name = forced.name;
    else if (type === 'property') {
      tile.name = nextName();
      tile.district = districts[Math.min(districts.length - 1, Math.floor(prop / 9))].id;
      prop += 1;
    } else if (type === 'transit') tile.name = `${nextName().slice(0, 2)}站`;
    else if (type === 'utility') tile.name = k % 2 ? '自来水厂' : '发电厂';
    else if (type === 'tax') {
      tile.name = '城建税';
      tile.amount = 100;
    }
    tiles.push(tile);
    idAt.set(key, id);
    return id;
  };

  const ringIds = ring.map((at) => add(at, corner[at.join(',')]));
  // Two-way avenues crossing at the centre; tolls where they leave the ring.
  const midY = 7;
  const midX = 9;
  const avenueH: string[] = [];
  for (let x = 0; x < W; x++) avenueH.push(add([x, midY], x === 1 || x === W - 2 ? { type: 'toll', name: '收费站' } : undefined));
  const avenueV: string[] = [];
  for (let y = 0; y < H; y++) avenueV.push(add([midX, y], y === 1 || y === H - 2 ? { type: 'toll', name: '收费站' } : undefined));
  for (const t of tiles) if (t.type === 'toll') t.fee = 50;

  const routes: MapRoute[] = [
    { id: 'ring', name: '环城路', loop: true, tiles: ringIds },
    { id: 'avenue-e', name: '东西大道', tiles: avenueH },
    { id: 'avenue-w', name: '东西大道（反向）', tiles: [...avenueH].reverse() },
    { id: 'avenue-s', name: '南北大道', tiles: avenueV },
    { id: 'avenue-n', name: '南北大道（反向）', tiles: [...avenueV].reverse() },
  ];

  return {
    formatVersion: 1,
    id: 'fixture-city',
    name: '方城',
    description: '18 x 14 测试城：环城单行，两条双向大道十字交叉。',
    districts,
    tiles,
    routes,
    decks: cloudHarborDef.decks,
  };
}

export const cityDef = buildCityGrid();
export const city: CompiledMap = compileMap(cityDef);

/* ------------------------------------------------------------------ */
/* Path options (mirrors the contract: options[0] follows next[0])     */
/* ------------------------------------------------------------------ */

export function enumerateOptions(map: CompiledMap, from: number, steps: number, cameFrom?: number): MoveOption[] {
  const out: MoveOption[] = [];
  const startIdx = map.byId[map.startId].index;
  const walk = (at: number, prev: number | undefined, path: number[]) => {
    if (path.length === steps) {
      if (!out.some((o) => o.to === at)) {
        const tollTotal = path.reduce((s, i) => s + (map.tiles[i].type === 'toll' ? map.tiles[i].fee ?? 0 : 0), 0);
        out.push({ to: at, path: [...path], passesStart: path.slice(0, -1).includes(startIdx), tollTotal });
      }
      return;
    }
    for (const nid of map.tiles[at].next) {
      const ni = map.byId[nid].index;
      if (ni === prev) continue; // no U-turn
      walk(ni, at, [...path, ni]);
    }
  };
  walk(from, cameFrom, []);
  return out;
}

/* ------------------------------------------------------------------ */
/* State builder                                                       */
/* ------------------------------------------------------------------ */

const T0 = Date.now();

function player(p: Partial<PublicPlayer> & Pick<PublicPlayer, 'id' | 'name' | 'avatarColor' | 'avatarIcon'>): PublicPlayer {
  return {
    isAI: false,
    isHost: false,
    connected: true,
    cash: 1500,
    position: 0,
    trail: [],
    inJail: false,
    jailTurns: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    doublesCount: 0,
    rolledDoublesThisTurn: false,
    autoPilot: false,
    ...p,
  };
}

let logSeq = 0;
function log(type: LogEntry['type'], message: string, agoSec: number): LogEntry {
  logSeq += 1;
  return { id: `log-${logSeq}`, type, message, timestamp: T0 - agoSec * 1000 };
}

function byId(map: CompiledMap, id: string): number {
  return map.byId[id].index;
}

export function cloudHarborState(): PublicRoomState {
  const m = cloudHarbor;
  const players = [
    player({ id: 'p1', name: '阿南', avatarColor: PLAYER_COLORS[0], avatarIcon: 'square', isHost: true, cash: 1240, position: byId(m, 'lighthouse-road'), getOutOfJailCards: 1 }),
    player({ id: 'p2', name: '小鲸', avatarColor: PLAYER_COLORS[1], avatarIcon: 'circle', cash: 980, position: byId(m, 'clock-street') }),
    player({ id: 'p3', name: 'AI 富豪 1', avatarColor: PLAYER_COLORS[2], avatarIcon: 'diamond', isAI: true, cash: 2130, position: byId(m, 'clock-street') }),
    player({ id: 'p4', name: '老周', avatarColor: PLAYER_COLORS[3], avatarIcon: 'hexagon', cash: 410, position: byId(m, 'coast-guard'), inJail: true, jailTurns: 1, connected: false }),
  ];
  const own = (id: string, ownerId: string, houses = 0, mortgaged = false) => [byId(m, id), { ownerId, houses, mortgaged }] as const;
  const properties = Object.fromEntries([
    own('net-lane', 'p1', 2),
    own('fish-yard', 'p1', 2),
    own('north-ferry', 'p2'),
    own('clock-street', 'p3', 5),
    own('stone-lane', 'p3', 1),
    own('arcade-street', 'p3', 1),
    own('mist-slope', 'p2', 0, true),
    own('east-station', 'p3'),
    own('academy-road', 'p4'),
    own('dock-street', 'p2'),
    own('night-street', 'p1'),
    own('chip-street', 'p4'),
    own('bank-tower', 'p3'),
    own('wind-farm', 'p1'),
  ]);
  return {
    roomCode: 'K7Q2',
    phase: 'ACTION_PENDING',
    pendingAction: 'BUY_OR_AUCTION',
    pendingTileIndex: byId(m, 'lighthouse-road'),
    debt: null,
    auction: null,
    trade: null,
    players,
    currentPlayerIndex: 0,
    properties,
    decks: { chance: [], fate: [] },
    lastDice: [3, 4],
    lastCard: { deck: 'chance', id: 'seafood-stall', title: '海鲜节摆摊', text: '生意火爆，赚 $80。' },
    pendingMove: null,
    lastMove: null,
    moveSeq: 12,
    pendingMoveModifiers: null,
    turnEndsAt: Date.now() + 38_000,
    winnerId: null,
    endReason: null,
    settings: {
      startingCash: 1500,
      turnTimeoutSec: 60,
      auctionMode: 'OPEN',
      auctionTimeoutSec: 20,
      freeParkingJackpot: false,
      mapId: 'cloud-harbor',
      turnLimit: 30,
      houseRules: { ...DEFAULT_HOUSE_RULES },
    },
    logs: [
      log('ROLL', '小鲸 掷出 2 + 3', 95),
      log('RENT', '小鲸 停在钟楼街，付给 AI 富豪 1 租金 $250', 90),
      log('BUILD', 'AI 富豪 1 在骑楼街盖了 1 栋房', 70),
      log('JAIL', '老周 在海关查验被送进海警所', 50),
      log('ROLL', '阿南 掷出 3 + 4，走上跨海大桥', 8),
      log('INFO', '阿南 经过跨海大桥，交过路费 $50', 6),
      log('INFO', '阿南 来到 灯塔路，无人拥有', 3),
    ],
    freeParkingPot: 0,
    turnNumber: 66,
    round: 17,
    createdAt: T0 - 3_600_000,
    lastActivityAt: T0,
    youPlayerId: 'p1',
  };
}

export function choosingPathState(): PublicRoomState {
  const m = cloudHarbor;
  const s = cloudHarborState();
  const from = byId(m, 'start');
  const options = enumerateOptions(m, from, 7, byId(m, 'sky-tower'));
  s.players[0] = { ...s.players[0], position: from, trail: [byId(m, 'sky-tower')] };
  s.phase = 'CHOOSING_PATH';
  s.pendingAction = null;
  s.pendingTileIndex = null;
  s.pendingMove = { steps: 7, options, collectStart: true };
  s.lastCard = null;
  s.logs = [...s.logs.slice(0, 4), log('ROLL', '阿南 掷出 3 + 4，前方有岔路', 2)];
  return s;
}

export function cityState(): PublicRoomState {
  const m = city;
  const s = cloudHarborState();
  const pick = (type: string, n: number) => m.tiles.filter((t) => t.type === type).slice(0, n).map((t) => t.index);
  const props = pick('property', 40);
  s.settings = { ...s.settings, mapId: 'fixture-city', turnLimit: 0 };
  s.properties = Object.fromEntries(
    props
      .filter((_, i) => i % 3 !== 2)
      .map((idx, i) => [idx, { ownerId: ['p1', 'p2', 'p3', 'p4'][i % 4], houses: i % 7 === 0 ? 3 : i % 11 === 0 ? 5 : 0, mortgaged: i === 5 }])
  );
  const at = (x: number, y: number) => m.tiles.find((t) => t.at[0] === x && t.at[1] === y)!.index;
  s.players = s.players.map((p, i) => ({ ...p, position: [at(9, 4), at(3, 7), at(17, 9), at(17, 0)][i] }));
  s.currentPlayerIndex = 2;
  s.phase = 'ROLLING';
  s.pendingAction = null;
  s.pendingTileIndex = null;
  s.lastDice = [6, 6];
  s.lastCard = { deck: 'fate', id: 'property-fee', title: '补交物业费', text: '付 $60。' };
  return s;
}

export function cityChoosingState(): PublicRoomState {
  const m = city;
  const s = cityState();
  const at = (x: number, y: number) => m.tiles.find((t) => t.at[0] === x && t.at[1] === y)!.index;
  const from = at(9, 4);
  s.currentPlayerIndex = 0;
  s.players[0] = { ...s.players[0], position: from, trail: [at(9, 3)] };
  s.phase = 'CHOOSING_PATH';
  s.lastDice = [2, 3];
  s.pendingMove = { steps: 5, options: enumerateOptions(m, from, 5, at(9, 3)), collectStart: true };
  return s;
}

export const MAP_SUMMARIES: MapSummary[] = [
  { id: 'cloud-harbor', name: '云港', description: cloudHarbor.description, tileCount: 54, districtCount: 10, junctionCount: 2 },
  { id: 'fixture-city', name: '方城', description: city.description, tileCount: city.tiles.length, districtCount: 9, junctionCount: city.tiles.filter((t) => t.isJunction).length },
];

export function lobbyState(): PublicRoomState {
  const s = cloudHarborState();
  s.phase = 'WAITING';
  s.pendingAction = null;
  s.pendingTileIndex = null;
  s.properties = {};
  s.lastDice = null;
  s.lastCard = null;
  s.logs = [];
  s.turnEndsAt = null;
  s.players = s.players.map((p) => ({ ...p, cash: 1500, position: 0, inJail: false, jailTurns: 0, connected: true }));
  return s;
}

export function auctionState(): PublicRoomState {
  const s = cloudHarborState();
  s.phase = 'AUCTION';
  s.pendingAction = null;
  s.auction = {
    tileIndex: byId(cloudHarbor, 'lighthouse-road'),
    mode: 'OPEN',
    highestBid: 140,
    highestBidderId: 'p3',
    passedPlayerIds: ['p4'],
    sealedSubmittedIds: [],
    endsAt: Date.now() + 9_000,
    startedByPlayerId: 'p1',
  };
  return s;
}

export function tradeState(): PublicRoomState {
  const s = cloudHarborState();
  s.phase = 'TRADING';
  s.pendingAction = null;
  s.currentPlayerIndex = 1;
  s.trade = {
    id: 'tr1',
    proposerId: 'p2',
    responderId: 'p1',
    offerCash: 200,
    offerProperties: [byId(cloudHarbor, 'north-ferry')],
    offerJailCards: 0,
    requestCash: 0,
    requestProperties: [byId(cloudHarbor, 'night-street')],
    requestJailCards: 1,
    round: 3,
    history: [
      {
        round: 1,
        proposerId: 'p2',
        offerCash: 50,
        offerProperties: [byId(cloudHarbor, 'north-ferry')],
        offerJailCards: 0,
        requestCash: 0,
        requestProperties: [byId(cloudHarbor, 'night-street')],
        requestJailCards: 1,
      },
      {
        round: 2,
        proposerId: 'p1',
        offerCash: 0,
        offerProperties: [byId(cloudHarbor, 'night-street')],
        offerJailCards: 1,
        requestCash: 300,
        requestProperties: [byId(cloudHarbor, 'north-ferry')],
        requestJailCards: 0,
      },
    ],
    returnPhase: 'ROLLING',
    returnPendingAction: null,
  };
  return s;
}

export function gameOverState(): PublicRoomState {
  const s = cloudHarborState();
  s.phase = 'GAME_OVER';
  s.pendingAction = null;
  s.winnerId = 'p3';
  s.endReason = 'ROUND_LIMIT';
  s.round = 30;
  s.turnEndsAt = null;
  s.players[3] = { ...s.players[3], bankrupt: true, cash: 0 };
  return s;
}

export function jailState(): PublicRoomState {
  const s = cloudHarborState();
  s.currentPlayerIndex = 3;
  s.players[3] = { ...s.players[3], connected: true };
  s.youPlayerId = 'p4';
  s.phase = 'ROLLING';
  s.pendingAction = null;
  s.pendingTileIndex = null;
  return s;
}

export function debtState(): PublicRoomState {
  const s = cloudHarborState();
  s.players[0] = { ...s.players[0], cash: 120, position: byId(cloudHarbor, 'clock-street') };
  s.pendingTileIndex = null;
  s.pendingAction = 'DEBT_SETTLEMENT';
  s.debt = { debtorId: 'p1', creditorId: 'p3', amount: 1100, reason: '钟楼街的酒店租金', postDebtTransition: 'END_TURN' };
  return s;
}

/** Revisit house rule: 阿南 ended on 渔网巷 (own, 2 houses) and may add one more. */
export function upgradeState(): PublicRoomState {
  const m = cloudHarbor;
  const s = cloudHarborState();
  const lot = byId(m, 'net-lane');
  s.settings = { ...s.settings, houseRules: { ...s.settings.houseRules, buildMode: 'revisit', revisitMaxLevel: 4, doubleStartOnLanding: true } };
  s.players[0] = { ...s.players[0], position: lot };
  s.phase = 'ACTION_PENDING';
  s.pendingAction = 'UPGRADE_OR_SKIP';
  s.pendingTileIndex = lot;
  s.lastCard = null;
  s.logs = [...s.logs.slice(0, 5), log('ROLL', '阿南 掷出 2 + 2，停在自己的网仔巷', 2)];
  return s;
}

/** The same decision seen by another player. */
export function upgradeWaitState(): PublicRoomState {
  const s = upgradeState();
  return { ...s, youPlayerId: 'p2' };
}
