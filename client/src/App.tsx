import { lazy, Suspense, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { AccountInfo } from '@rento/shared';
import { useSocket } from './hooks/useSocket';
import { useAuth } from './hooks/useAuth';
import { Lobby } from './components/Lobby';
import { GameScreen } from './components/GameScreen';
import { AuthScreen } from './components/AuthScreen';
import { Btn, Modal } from './components/ui';

// The map editor is its own chunk: players who never open /editor never download it.
const EditorApp = lazy(() => import('./editor/EditorApp'));
const isEditor = window.location.pathname.startsWith('/editor');
// So is the admin page, which only a few people ever open.
const AdminApp = lazy(() => import('./admin/AdminApp'));
const isAdmin = window.location.pathname.startsWith('/admin');

// Dev-only screens rendered from fixtures (?fixture=board). Tree-shaken out of production builds.
const Fixture = import.meta.env.DEV ? lazy(() => import('./dev/Fixture')) : null;
const fixtureName = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('fixture') : null;

export function Toast({ message, onClose }: { message: string | null; onClose: () => void }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key={message}
          role="alert"
          initial={{ opacity: 0, y: -30, rotate: -6 }}
          animate={{ opacity: 1, y: 0, rotate: -1.5 }}
          exit={{ opacity: 0, y: -20 }}
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="fixed left-1/2 top-4 z-[70] flex max-w-[90vw] -translate-x-1/2 items-center gap-3 border-3 border-ink bg-brand-red py-2.5 pl-4 pr-2 shadow-hard-md"
        >
          <span className="font-black">{message}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭提示"
            className="press grid h-8 w-8 place-items-center border-2 border-ink bg-white"
          >
            <X className="h-4 w-4" strokeWidth={3} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function CenterNote({ children }: { children: string }) {
  return (
    <div className="grid min-h-screen place-items-center">
      <div className="border-3 border-ink bg-white px-5 py-3 text-lg font-black shadow-hard-md">{children}</div>
    </div>
  );
}

function LiveApp({
  token,
  account,
  onLogout,
  onAccountChange,
}: {
  token: string;
  account: AccountInfo;
  onLogout: (notice?: string) => void;
  onAccountChange: (account: AccountInfo) => void;
}) {
  const {
    connected,
    latencyMs,
    reconnecting,
    roomState,
    compiled,
    mapSummaries,
    roomList,
    heldSeats,
    closedReason,
    clearClosedReason,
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
  } = useSocket(token, account.id, onLogout);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(clearError, 4000);
    return () => window.clearTimeout(t);
  }, [error, clearError]);

  const inGame = roomState && roomState.phase !== 'WAITING';

  return (
    <div className="min-h-screen">
      <Toast message={error} onClose={clearError} />
      {reconnecting && (
        <div className="hazard fixed inset-x-0 top-0 z-[65] border-b-3 border-ink py-1 text-center">
          <span className="bg-ink px-2 py-0.5 text-sm font-black text-brand-yellow">正在恢复对局连接</span>
        </div>
      )}

      {closedReason && (
        <Modal
          title="房间已关闭"
          onClose={clearClosedReason}
          width="max-w-md"
          footer={
            <Btn tone="yellow" onClick={clearClosedReason}>
              回到大厅
            </Btn>
          }
        >
          <p className="text-lg font-black">{closedReason}</p>
        </Modal>
      )}

      {!inGame ? (
        <Lobby
          account={account}
          roomState={roomState}
          map={compiled}
          mapSummaries={mapSummaries}
          roomList={roomList}
          heldSeats={heldSeats}
          connected={connected}
          onLogout={() => onLogout()}
          onAccountChange={onAccountChange}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
          onAddAI={addAI}
          onRemovePlayer={removePlayer}
          onUpdateSettings={updateSettings}
          onStartGame={() => void sendIntent({ type: 'START_GAME' })}
          onLeaveRoom={leaveRoom}
        />
      ) : compiled ? (
        <GameScreen
          state={roomState}
          map={compiled}
          chats={chats}
          connected={connected}
          latencyMs={latencyMs}
          sendIntent={sendIntent}
          sendChat={sendChat}
          onLeave={leaveRoom}
        />
      ) : (
        <CenterNote>正在加载地图</CenterNote>
      )}
    </div>
  );
}

/** Everyone plays logged in: the login screen until there is a session. */
function AuthedApp({ admin = false }: { admin?: boolean }) {
  const { state, login, register, logout, setAccount } = useAuth();
  if (state.status === 'loading') return <CenterNote>正在登录</CenterNote>;
  if (state.status === 'anonymous') return <AuthScreen key={state.notice ?? ''} notice={state.notice} onLogin={login} onRegister={register} />;
  if (admin) {
    return (
      <Suspense fallback={<CenterNote>正在打开管理页</CenterNote>}>
        <AdminApp account={state.account} onLogout={() => logout()} />
      </Suspense>
    );
  }
  return <LiveApp token={state.token} account={state.account} onLogout={logout} onAccountChange={setAccount} />;
}

export function App() {
  if (isEditor) {
    return (
      <Suspense
        fallback={
          <div className="grid min-h-screen place-items-center">
            <div className="border-3 border-ink bg-white px-5 py-3 text-lg font-black shadow-hard-md">正在打开地图编辑器</div>
          </div>
        }
      >
        <EditorApp />
      </Suspense>
    );
  }
  if (Fixture && fixtureName) {
    return (
      <Suspense fallback={null}>
        <Fixture name={fixtureName} />
      </Suspense>
    );
  }
  return <AuthedApp admin={isAdmin} />;
}

export default App;
