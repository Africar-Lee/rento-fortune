import { useEffect, useRef } from 'react';
import type { ChatMessage, PublicRoomState } from '@rento/shared';
import { cuesFor } from '../lib/gameCues';
import { installSoundUnlock, sound } from '../lib/sound';

/**
 * Plays the game's sounds: events from state changes, other people's chat, and a soft tick in
 * the last five seconds of my own turn.
 */
export function useGameSounds(
  state: PublicRoomState,
  meId: string | undefined,
  chats: ChatMessage[],
  countdownSec: number | null,
  myTurnToAct: boolean
): void {
  useEffect(installSoundUnlock, []);

  const prevRef = useRef<PublicRoomState | null>(null);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = state;
    if (!prev || prev.roomCode !== state.roomCode) return;
    for (const { cue, ...o } of cuesFor(prev, state, meId)) sound.play(cue, o);
  }, [state, meId]);

  const lastChatRef = useRef<string | undefined>(chats[chats.length - 1]?.id);
  useEffect(() => {
    const last = chats[chats.length - 1];
    if (!last || last.id === lastChatRef.current) return;
    const first = lastChatRef.current === undefined && chats.length > 1;
    lastChatRef.current = last.id;
    if (!first && last.senderId !== meId) sound.play('chat');
  }, [chats, meId]);

  const tickedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!myTurnToAct || countdownSec === null || countdownSec > 5 || countdownSec < 1) {
      tickedRef.current = null;
      return;
    }
    if (tickedRef.current === countdownSec) return;
    tickedRef.current = countdownSec;
    sound.play('tick', { amount: countdownSec });
  }, [myTurnToAct, countdownSec]);
}
