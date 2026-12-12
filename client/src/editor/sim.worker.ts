/// <reference lib="webworker" />
/**
 * Balance check off the main thread: plays headless games between computer players
 * on the editor's map with the same engine and AI the server uses.
 */
import { simulateMap, validateMap, type SimOptions, type SimSummary } from '@rento/shared';

export type SimRequest = { id: number; def: unknown; opts: SimOptions };
export type SimMessage =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'done'; summary: SimSummary; ms: number }
  | { id: number; type: 'error'; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<SimRequest>) => {
  const { id, def, opts } = e.data;
  const post = (m: SimMessage) => ctx.postMessage(m);
  const v = validateMap(def);
  if (!v.compiled) {
    post({ id, type: 'error', error: `地图还有 ${v.errorCount} 个错误，先修好再模拟。` });
    return;
  }
  const t0 = performance.now();
  try {
    const summary = simulateMap(v.compiled, opts, (done, total) => post({ id, type: 'progress', done, total }));
    post({ id, type: 'done', summary, ms: Math.round(performance.now() - t0) });
  } catch (err) {
    post({ id, type: 'error', error: (err as Error).message || String(err) });
  }
};
