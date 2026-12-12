import type { PublicRoomState } from '@rento/shared';
import type { Cue, PlayOptions } from './sound';

/** Time per hop when a token walks `steps` tiles (the board animation and the step sounds share it). */
export const hopStepMs = (steps: number): number => Math.max(90, Math.min(170, Math.floor(1100 / Math.max(1, steps))));

export interface CueEvent extends PlayOptions {
  cue: Cue;
}

/** Other players' events play at this fraction of the volume. */
const OTHERS = 0.5;
/** More new log lines than this in one update means we were away (reconnecting): stay quiet. */
const CATCH_UP_LOGS = 12;

/**
 * The sounds for one state update. Consequences of a move (rent, buying, cards, jail) wait until
 * the token has finished walking, so they line up with the board.
 */
export function cuesFor(prev: PublicRoomState, next: PublicRoomState, meId: string | undefined): CueEvent[] {
  const out: CueEvent[] = [];
  const currentId = (s: PublicRoomState) => s.players[s.currentPlayerIndex]?.id;
  const isMyTurnNow = Boolean(meId) && currentId(next) === meId && next.phase !== 'GAME_OVER';
  const turnJustCame = isMyTurnNow && (currentId(prev) !== meId || prev.phase === 'WAITING');

  if (prev.phase === 'WAITING') {
    if (next.phase === 'WAITING') return out;
    out.push({ cue: 'start' });
    if (turnJustCame) out.push({ cue: 'turn', delay: 0.5 });
    return out;
  }
  if (next.phase === 'GAME_OVER') {
    if (prev.phase !== 'GAME_OVER') out.push({ cue: next.winnerId && next.winnerId === meId ? 'win' : 'gameOver' });
    return out;
  }

  const prevLogIds = new Set(prev.logs.map((l) => l.id));
  const newLogs = next.logs.filter((l) => !prevLogIds.has(l.id));
  if (newLogs.length > CATCH_UP_LOGS) {
    if (turnJustCame) out.push({ cue: 'turn' });
    return out;
  }

  const mine = (playerId: string | undefined) => Boolean(meId) && playerId === meId;
  const level = (playerId: string | undefined, others = OTHERS) => (mine(playerId) ? 1 : others);
  const actorId = currentId(prev);

  // Dice, then the walk.
  if (newLogs.some((l) => l.type === 'ROLL')) {
    out.push({ cue: 'dice', gain: level(actorId) });
    const d = next.lastDice;
    if (d && d[0] === d[1]) out.push({ cue: 'doubles', delay: 0.4, gain: level(actorId, 0.6) });
  }
  let landAt = 0;
  const move = next.lastMove;
  const newMove = Boolean(move && move.seq !== prev.lastMove?.seq && move.steps.length > 0);
  if (move && newMove) {
    const ms = hopStepMs(move.steps.length);
    const gain = level(move.playerId, 0.45);
    move.steps.forEach((_, i) => {
      if (i < move.steps.length - 1) out.push({ cue: 'step', delay: ((i + 1) * ms) / 1000, amount: i, gain });
    });
    landAt = (move.steps.length * ms) / 1000;
    out.push({ cue: 'land', delay: landAt, gain });
    landAt += 0.12;
  }

  // Property changes.
  let iSpent = false;
  for (const [idxStr, own] of Object.entries(next.properties)) {
    const before = prev.properties[Number(idxStr)];
    if (!before) {
      out.push({ cue: prev.phase === 'AUCTION' ? 'gavel' : 'buy', delay: landAt, gain: level(own.ownerId) });
      if (mine(own.ownerId)) iSpent = true;
    } else if (before.ownerId === own.ownerId && own.houses > before.houses) {
      out.push({ cue: 'build', gain: level(own.ownerId) });
      if (mine(own.ownerId)) iSpent = true;
    }
  }

  if (next.phase === 'AUCTION' && prev.phase !== 'AUCTION') out.push({ cue: 'auction', delay: landAt, gain: 0.8 });
  if (next.trade && next.trade.id !== prev.trade?.id && mine(next.trade.responderId)) out.push({ cue: 'trade' });
  if (newLogs.some((l) => l.type === 'CARD')) out.push({ cue: 'card', delay: landAt, gain: level(actorId) });

  for (const p of next.players) {
    const before = prev.players.find((x) => x.id === p.id);
    if (!before) continue;
    if (p.inJail && !before.inJail) out.push({ cue: 'jail', delay: landAt, gain: level(p.id, 0.55) });
    if (p.bankrupt && !before.bankrupt) out.push({ cue: 'bankrupt', delay: landAt, gain: level(p.id, 0.7) });
  }

  // My money: a coin into the bag when it comes in, a soft fall when it goes (unless it bought something).
  const meBefore = prev.players.find((p) => p.id === meId);
  const meAfter = next.players.find((p) => p.id === meId);
  if (meBefore && meAfter) {
    const delta = meAfter.cash - meBefore.cash;
    if (delta > 0) {
      const passed = Boolean(move && newMove && move.passedGo && mine(move.playerId));
      out.push({ cue: passed ? 'passStart' : 'coinIn', delay: landAt, amount: delta });
    } else if (delta < 0 && !iSpent) {
      out.push({ cue: 'coinOut', delay: landAt, amount: -delta });
    }
  }

  if (turnJustCame) out.push({ cue: 'turn', delay: landAt + 0.15 });
  return out;
}
