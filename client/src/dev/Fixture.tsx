/**
 * Dev-only fixture screens (?fixture=<name>), loaded lazily from App only when import.meta.env.DEV.
 * Names: join, board, path, city, city-path, lobby, auction, trade, gameover, jail, debt, stamps,
 * upgrade (revisit house rule: landed on own lot), upgrade-wait (someone else deciding).
 * A few intents are simulated locally so the hop animation and stickers can be checked.
 */
import { useCallback, useEffect, useState } from 'react';
import type { AccountInfo, ClientIntent, HeldSeat, PublicRoomState, RoomListing } from '@rento/shared';
import type { CompiledMap } from '@rento/shared/map';
import { GameScreen } from '../components/GameScreen';
import { Lobby } from '../components/Lobby';
import {
  MAP_SUMMARIES,
  auctionState,
  choosingPathState,
  city,
  cityChoosingState,
  cityState,
  cloudHarbor,
  cloudHarborState,
  debtState,
  gameOverState,
  jailState,
  lobbyState,
  tradeState,
  upgradeState,
  upgradeWaitState,
} from './fixtureData';

const SCREENS: Record<string, () => { state: PublicRoomState; map: CompiledMap }> = {
  board: () => ({ state: cloudHarborState(), map: cloudHarbor }),
  path: () => ({ state: choosingPathState(), map: cloudHarbor }),
  city: () => ({ state: cityState(), map: city }),
  'city-path': () => ({ state: cityChoosingState(), map: city }),
  lobby: () => ({ state: lobbyState(), map: cloudHarbor }),
  auction: () => ({ state: auctionState(), map: cloudHarbor }),
  trade: () => ({ state: tradeState(), map: cloudHarbor }),
  gameover: () => ({ state: gameOverState(), map: cloudHarbor }),
  jail: () => ({ state: jailState(), map: cloudHarbor }),
  debt: () => ({ state: debtState(), map: cloudHarbor }),
  stamps: () => ({ state: cloudHarborState(), map: cloudHarbor }),
  upgrade: () => ({ state: upgradeState(), map: cloudHarbor }),
  'upgrade-wait': () => ({ state: upgradeWaitState(), map: cloudHarbor }),
};

let logN = 1000;
const FIXTURE_ACCOUNT: AccountInfo = {
  id: 'fixture-account',
  username: 'xiaolin',
  displayName: '小林',
  role: 'admin',
  status: 'active',
  createdAt: 0,
  lastLoginAt: null,
};

const FIXTURE_ROOMS: RoomListing[] = [
  { roomCode: 'K7Q2', name: '阿南 的房间', hostName: '阿南', mapName: '新手岛', humans: 2, ai: 1, maxPlayers: 6, phase: 'WAITING', round: 0, visibility: 'public', createdAt: 2 },
  { roomCode: 'M3ZP', name: '周五夜场', hostName: '大刘', mapName: '灯笼城', humans: 4, ai: 0, maxPlayers: 6, phase: 'PLAYING', round: 12, visibility: 'public', createdAt: 1 },
];

/** The account still has a seat in the game in progress, played by the autopilot. */
const FIXTURE_HELD: HeldSeat[] = [
  { roomCode: 'M3ZP', roomName: '周五夜场', phase: 'PLAYING', round: 12, autoPilot: true, elsewhere: false, left: false },
];

/** Account props every Lobby fixture needs. */
const LOBBY_ACCOUNT = {
  account: FIXTURE_ACCOUNT,
  roomList: FIXTURE_ROOMS,
  heldSeats: FIXTURE_HELD,
  onLogout: () => undefined,
  onAccountChange: () => undefined,
};

const newLog = (type: PublicRoomState['logs'][number]['type'], message: string) => ({
  id: `fx-${(logN += 1)}`,
  type,
  message,
  timestamp: Date.now(),
});

function simulate(s: PublicRoomState, map: CompiledMap, intent: ClientIntent): PublicRoomState {
  const me = s.players[s.currentPlayerIndex];
  switch (intent.type) {
    case 'CHOOSE_PATH': {
      const opt = s.pendingMove?.options[intent.optionIndex];
      if (!opt) return s;
      const players = s.players.map((p) => (p.id === me.id ? { ...p, position: opt.to, cash: p.cash - opt.tollTotal } : p));
      const tile = map.tiles[opt.to];
      const ownable = tile.price !== null && !s.properties[opt.to];
      return {
        ...s,
        players,
        phase: ownable ? 'ACTION_PENDING' : 'TURN_END',
        pendingAction: ownable ? 'BUY_OR_AUCTION' : null,
        pendingTileIndex: ownable ? opt.to : null,
        pendingMove: null,
        moveSeq: s.moveSeq + 1,
        lastMove: { playerId: me.id, from: me.position, to: opt.to, steps: opt.path, passedGo: opt.passesStart, seq: s.moveSeq + 1 },
        logs: [...s.logs, newLog('INFO', `${me.name} 来到 ${tile.name}`)],
      };
    }
    case 'BUY_PROPERTY': {
      if (s.pendingTileIndex === null) return s;
      const tile = map.tiles[s.pendingTileIndex];
      return {
        ...s,
        phase: 'TURN_END',
        pendingAction: null,
        properties: { ...s.properties, [s.pendingTileIndex]: { ownerId: me.id, houses: 0, mortgaged: false } },
        players: s.players.map((p) => (p.id === me.id ? { ...p, cash: p.cash - (tile.price ?? 0) } : p)),
        pendingTileIndex: null,
        logs: [...s.logs, newLog('BUY', `${me.name} 买下了 ${tile.name}`)],
      };
    }
    case 'UPGRADE_PROPERTY':
    case 'SKIP_UPGRADE': {
      const idx = s.pendingTileIndex;
      if (idx === null) return s;
      const tile = map.tiles[idx];
      const own = s.properties[idx];
      const build = intent.type === 'UPGRADE_PROPERTY' && own;
      return {
        ...s,
        phase: 'TURN_END',
        pendingAction: null,
        pendingTileIndex: null,
        properties: build ? { ...s.properties, [idx]: { ...own, houses: own.houses + 1 } } : s.properties,
        players: build ? s.players.map((p) => (p.id === me.id ? { ...p, cash: p.cash - (tile.houseCost ?? 0) } : p)) : s.players,
        logs: [...s.logs, newLog('BUILD', build ? `${me.name} 在【${tile.name}】加盖了一栋` : `${me.name} 这次不加盖`)],
      };
    }
    case 'ROLL_DICE': {
      const a = 1 + Math.floor(Math.random() * 6);
      const b = 1 + Math.floor(Math.random() * 6);
      return { ...s, lastDice: [a, b], logs: [...s.logs, newLog('ROLL', `${me.name} 掷出 ${a} + ${b}`)] };
    }
    case 'END_TURN': {
      const next = (s.currentPlayerIndex + 1) % s.players.length;
      return { ...s, currentPlayerIndex: next, phase: 'ROLLING', turnEndsAt: Date.now() + 60_000 };
    }
    default:
      return s;
  }
}

function JoinFixture() {
  const noop = async () => true;
  return (
    <Lobby
      {...LOBBY_ACCOUNT}
      roomState={null}
      map={null}
      mapSummaries={MAP_SUMMARIES}
      connected
      onCreateRoom={noop}
      onJoinRoom={noop}
      onAddAI={() => undefined}
      onRemovePlayer={() => undefined}
      onUpdateSettings={() => undefined}
      onStartGame={() => undefined}
      onLeaveRoom={() => undefined}
    />
  );
}

export default function Fixture({ name }: { name: string }) {
  if (name === 'join') return <JoinFixture />;
  return <FixtureGame name={name} />;
}

function FixtureGame({ name }: { name: string }) {
  const make = SCREENS[name] ?? SCREENS.board;
  const [{ state, map }, setScreen] = useState(make);

  const sendIntent = useCallback(
    async (intent: ClientIntent) => {
      // eslint-disable-next-line no-console
      console.info('[fixture] intent', intent);
      setScreen((cur) => ({ ...cur, state: simulate(cur.state, cur.map, intent) }));
      return true;
    },
    []
  );

  // "stamps": buy a property and roll doubles shortly after mount, to show the stickers.
  useEffect(() => {
    if (name !== 'stamps') return;
    const t1 = window.setTimeout(() => void sendIntent({ type: 'BUY_PROPERTY' }), 400);
    const t2 = window.setTimeout(
      () =>
        setScreen((cur) => ({
          ...cur,
          state: {
            ...cur.state,
            lastDice: [5, 5],
            players: cur.state.players.map((p) => (p.id === 'p2' ? { ...p, cash: p.cash + 200 } : p)),
            logs: [...cur.state.logs, newLog('ROLL', '阿南 掷出 5 + 5，豹子')],
          },
        })),
      1900
    );
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [name, sendIntent]);

  if (state.phase === 'WAITING') {
    const noop = async () => true;
    return (
      <Lobby
        {...LOBBY_ACCOUNT}
        roomState={state}
        map={map}
        mapSummaries={MAP_SUMMARIES}
        connected
        onCreateRoom={noop}
        onJoinRoom={noop}
        onAddAI={() => undefined}
        onRemovePlayer={() => undefined}
        onUpdateSettings={(patch) =>
          setScreen((cur) => {
            const { houseRules, ...rest } = patch;
            const settings = { ...cur.state.settings, ...rest, houseRules: { ...cur.state.settings.houseRules, ...houseRules } };
            return { ...cur, state: { ...cur.state, settings } };
          })
        }
        onStartGame={() => undefined}
        onLeaveRoom={() => undefined}
      />
    );
  }

  return (
    <GameScreen
      state={state}
      map={map}
      chats={[]}
      connected
      latencyMs={120}
      sendIntent={sendIntent}
      sendChat={() => undefined}
      onLeave={() => undefined}
    />
  );
}
