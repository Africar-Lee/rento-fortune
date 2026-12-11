import { useEffect, useState } from 'react';
import { AlertCircle, LogOut, X } from 'lucide-react';
import { useSocket } from './hooks/useSocket';
import { Lobby } from './components/Lobby';
import { Board } from './components/Board';
import { DesktopPlayerList, MobileTopBar } from './components/PlayerPanel';
import { ActionBar } from './components/ActionBar';
import { AuctionModal } from './components/AuctionModal';
import { TradeModal } from './components/TradeModal';
import { PropertyModal } from './components/PropertyModal';
import { ChatAndLog } from './components/ChatAndLog';
import { GameOverModal } from './components/GameOverModal';

export function App() {
  const {
    connected,
    reconnecting,
    roomState,
    chats,
    error,
    clearError,
    createRoom,
    joinRoom,
    leaveRoom,
    addAI,
    removePlayer,
    updateSettings,
    sendIntent,
    sendChat,
  } = useSocket();

  const [isPropertyOpen, setPropertyOpen] = useState(false);
  const [isTradeOpen, setTradeOpen] = useState(false);
  const [isMobileChatOpen, setMobileChatOpen] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(clearError, 4000);
    return () => clearTimeout(t);
  }, [error, clearError]);

  const countdownSec =
    roomState?.turnEndsAt !== null && roomState?.turnEndsAt !== undefined
      ? Math.max(0, Math.ceil((roomState.turnEndsAt - now) / 1000))
      : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Error Toast */}
      {error && (
        <div className="fixed left-1/2 top-3 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-rose-500/50 bg-rose-950/95 px-4 py-2.5 text-xs font-semibold text-rose-100 shadow-2xl">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
          <button onClick={clearError} className="ml-1 text-rose-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Reconnecting Banner */}
      {reconnecting && (
        <div className="fixed inset-x-0 top-0 z-[55] bg-amber-500 py-1 text-center text-xs font-bold text-slate-950">
          正在恢复对局连接...
        </div>
      )}

      {!roomState || roomState.phase === 'WAITING' ? (
        <Lobby
          roomState={roomState}
          connected={connected}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
          onAddAI={addAI}
          onRemovePlayer={removePlayer}
          onUpdateSettings={updateSettings}
          onStartGame={() => void sendIntent({ type: 'START_GAME' })}
          onLeaveRoom={leaveRoom}
        />
      ) : (
        <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col gap-2 p-2 pb-36 lg:h-screen lg:flex-row lg:gap-4 lg:overflow-hidden lg:p-3 lg:pb-3">
          {/* Mobile Header & Top Player Bar */}
          <div className="flex items-center gap-2 lg:hidden">
            <div className="min-w-0 flex-1">
              <MobileTopBar roomState={roomState} />
            </div>
            <button
              onClick={leaveRoom}
              title="离开房间"
              className="shrink-0 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>

          {/* Main Board Area */}
          <div className="flex flex-1 items-center justify-center lg:min-w-0">
            <Board
              roomState={roomState}
              onIntent={(intent) => void sendIntent(intent)}
              countdownSec={countdownSec}
            />
          </div>

          {/* Desktop Right Sidebar */}
          <aside className="hidden lg:flex lg:w-[370px] xl:w-[410px] lg:flex-col lg:gap-3 lg:overflow-hidden">
            <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/90 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400 animate-pulse'}`} />
                <span className="text-sm font-extrabold tracking-wide text-white">RENTO FORTUNE</span>
              </div>
              <button
                onClick={leaveRoom}
                className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300 transition hover:bg-rose-500/20 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                退出
              </button>
            </div>

            <div className="max-h-[38%] overflow-y-auto pr-1">
              <DesktopPlayerList roomState={roomState} />
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-3">
              <ActionBar
                roomState={roomState}
                onIntent={(intent) => void sendIntent(intent)}
                onOpenProperties={() => setPropertyOpen(true)}
                onOpenTrade={() => setTradeOpen(true)}
              />
            </div>

            <div className="min-h-[180px] flex-1">
              <ChatAndLog
                logs={roomState.logs}
                chats={chats}
                onSendChat={sendChat}
              />
            </div>
          </aside>

          {/* Mobile Fixed Bottom Action Bar */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 p-2.5 backdrop-blur lg:hidden">
            <ActionBar
              roomState={roomState}
              onIntent={(intent) => void sendIntent(intent)}
              onOpenProperties={() => setPropertyOpen(true)}
              onOpenTrade={() => setTradeOpen(true)}
              onOpenChat={() => setMobileChatOpen(true)}
            />
          </div>

          {/* Mobile Chat & Log Drawer */}
          {isMobileChatOpen && (
            <div
              className="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-sm lg:hidden"
              onClick={() => setMobileChatOpen(false)}
            >
              <div
                className="h-[72vh] w-full rounded-t-3xl bg-slate-900 p-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-sm font-bold text-white">对局日志与聊天</span>
                  <button
                    onClick={() => setMobileChatOpen(false)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="h-[calc(100%-2.25rem)]">
                  <ChatAndLog
                    logs={roomState.logs}
                    chats={chats}
                    onSendChat={sendChat}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Game Modals */}
          <AuctionModal
            roomState={roomState}
            onIntent={(intent) => void sendIntent(intent)}
          />
          <TradeModal
            roomState={roomState}
            isCreateOpen={isTradeOpen}
            onCloseCreate={() => setTradeOpen(false)}
            onIntent={sendIntent}
          />
          <PropertyModal
            roomState={roomState}
            isOpen={isPropertyOpen}
            onClose={() => setPropertyOpen(false)}
            onIntent={(intent) => void sendIntent(intent)}
          />
          <GameOverModal
            roomState={roomState}
            onPlayAgain={() => void sendIntent({ type: 'PLAY_AGAIN' })}
            onLeave={leaveRoom}
          />
        </div>
      )}
    </div>
  );
}

export default App;
