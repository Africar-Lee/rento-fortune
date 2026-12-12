import { useEffect, useRef, useState } from 'react';
import type { SimSummary } from '@rento/shared';
import type { MapDef } from '@rento/shared/map';
import { districtTint, formatMoney } from '../../lib/theme';
import { Btn } from '../../components/ui';
import { Row, SectionTitle, Select, Toggle } from '../fields';
import type { SimMessage, SimRequest } from '../sim.worker';
import simWorkerUrl from '../sim.worker?worker&url';
import { sameOriginAssetUrl } from '../../lib/assetUrl';

const pct = (x: number) => `${Math.round(x * 100)}%`;

export interface SimResult {
  summary: SimSummary;
  ms: number;
  /** The map JSON the result belongs to; a stale result is labelled. */
  defKey: string;
  players: number;
}

export function SimPanel({
  def,
  errorCount,
  result,
  setResult,
  heatOn,
  setHeatOn,
}: {
  def: MapDef;
  errorCount: number;
  result: SimResult | null;
  setResult: (r: SimResult | null) => void;
  heatOn: boolean;
  setHeatOn: (v: boolean) => void;
}) {
  const [games, setGames] = useState('60');
  const [players, setPlayers] = useState('4');
  const [turnLimit, setTurnLimit] = useState('20');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const runId = useRef(0);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const stop = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setProgress(null);
  };

  const run = () => {
    stop();
    setError(null);
    const worker = new Worker(sameOriginAssetUrl(simWorkerUrl), { type: 'module' });
    workerRef.current = worker;
    const id = ++runId.current;
    const defKey = JSON.stringify(def);
    const n = Number(players);
    setProgress({ done: 0, total: Number(games) });
    worker.onmessage = (e: MessageEvent<SimMessage>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') setProgress({ done: m.done, total: m.total });
      else {
        stop();
        if (m.type === 'done') setResult({ summary: m.summary, ms: m.ms, defKey, players: n });
        else setError(m.error);
      }
    };
    worker.onerror = (e) => {
      stop();
      setError(e.message || '模拟出错了');
    };
    const req: SimRequest = {
      id,
      def,
      opts: { games: Number(games), players: n, turnLimit: Number(turnLimit), seed: Date.now() % 100000 },
    };
    worker.postMessage(req);
  };

  const s = result?.summary;
  const stale = result && result.defKey !== JSON.stringify(def);
  const finished = s ? s.games - s.ends.stuck : 0;
  const districtName = (id: string) => def.districts.find((d) => d.id === id)?.name ?? id;
  const districtColor = (id: string) => {
    const color = def.districts.find((d) => d.id === id)?.color;
    return color ? districtTint(color) : '#DDD';
  };
  const maxRent = s ? Math.max(1, ...Object.values(s.districtRent)) : 1;

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle>模拟对局</SectionTitle>
      <p className="text-xs font-bold">让电脑在这张图上自己打几十局，看节奏快慢、岔路有没有用、哪些区没人去。用的是和服务器一样的规则和电脑玩家。</p>
      <div className="grid grid-cols-3 gap-2">
        <Row label="局数">
          <Select value={games} onChange={setGames} options={['30', '60', '120', '200'].map((v) => ({ value: v, label: v }))} />
        </Row>
        <Row label="人数">
          <Select value={players} onChange={setPlayers} options={['2', '3', '4', '5', '6'].map((v) => ({ value: v, label: `${v} 人` }))} />
        </Row>
        <Row label="回合上限">
          <Select
            value={turnLimit}
            onChange={setTurnLimit}
            options={[
              { value: '0', label: '不限' },
              { value: '20', label: '20' },
              { value: '30', label: '30' },
              { value: '45', label: '45' },
            ]}
          />
        </Row>
      </div>
      {progress ? (
        <div className="flex items-center gap-2">
          <div className="relative h-8 flex-1 border-3 border-ink bg-white">
            <div className="hazard absolute inset-y-0 left-0" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
            <span className="absolute inset-0 grid place-items-center font-mono text-xs font-bold">
              <span className="bg-white px-1">
                {progress.done} / {progress.total}
              </span>
            </span>
          </div>
          <Btn size="sm" onClick={stop}>
            停
          </Btn>
        </div>
      ) : (
        <Btn tone="yellow" disabled={errorCount > 0} onClick={run} title={errorCount > 0 ? '先把错误修好' : ''}>
          {errorCount > 0 ? `还有 ${errorCount} 个错误` : result ? '再模拟一次' : '开始模拟'}
        </Btn>
      )}
      {error && <div className="border-3 border-ink bg-brand-red px-2 py-1.5 text-sm font-black">{error}</div>}

      {s && (
        <div className={`flex flex-col gap-3 ${stale ? 'opacity-60' : ''}`}>
          {stale && <div className="bg-ink px-2 py-1 text-xs font-black text-brand-yellow">地图改过了，这是改之前的结果</div>}
          <div className="flex flex-col gap-1.5 border-3 border-ink bg-white p-3 text-sm font-bold">
            <Line k="对局">
              {s.games} 局 · {result!.players} 人 · 用时 {(result!.ms / 1000).toFixed(1)} 秒
            </Line>
            <Line k="平均">{s.avgRounds.toFixed(1)} 轮结束</Line>
            <Line k="选路">
              {s.decisionRate > 0 ? `${pct(s.decisionRate)} 的掷骰能选落点（平均 ${s.avgOptions.toFixed(1)} 个）` : '没有岔路，全程不用选'}
            </Line>
            <Line k="结局">
              达到目标 {s.ends.goal} · 到回合上限 {s.ends.turn_limit} · 只剩一人 {s.ends.bankruptcy}
              {s.ends.stuck ? ` · 卡住 ${s.ends.stuck}` : ''}
            </Line>
            <Line k="破产">{finished ? pct(s.bankruptcyGames / finished) : '—'} 的对局有人破产</Line>
            <Line k="每局">
              租金 {formatMoney(s.rentPerGame)} · 过路费 {formatMoney(s.tollsPerGame)}
            </Line>
            <Line k="座位胜率">
              {s.seatWins.map((w, i) => `${i + 1} 号 ${finished ? pct(w / finished) : '—'}`).join(' · ')}
            </Line>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-black">结论</span>
            {s.notes.map((n, i) => (
              <div key={i} className="border-l-4 border-ink bg-brand-yellow px-2 py-1 text-sm font-bold">
                {n}
              </div>
            ))}
          </div>

          {Object.keys(s.districtRent).length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-black">各区每局收到的租金</span>
              {Object.entries(s.districtRent)
                .sort((a, b) => b[1] - a[1])
                .map(([id, v]) => (
                  <div key={id} className="flex items-center gap-2 text-xs font-bold">
                    <span className="h-3 w-3 shrink-0 border-2 border-ink" style={{ background: districtColor(id) }} />
                    <span className="w-16 shrink-0 truncate">{districtName(id)}</span>
                    <div className="h-3 flex-1 border-2 border-ink bg-white">
                      <div className="h-full bg-ink" style={{ width: `${(v / maxRent) * 100}%` }} />
                    </div>
                    <span className="w-14 shrink-0 text-right font-mono">{formatMoney(v)}</span>
                    {s.coldDistricts.includes(id) && <span className="shrink-0 bg-brand-red px-1 font-black">冷</span>}
                  </div>
                ))}
            </div>
          )}

          <Toggle on={heatOn} onChange={setHeatOn}>
            在地图上显示落点热度（每局平均停留次数）
          </Toggle>
        </div>
      )}
    </div>
  );
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 font-black">{k}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}
