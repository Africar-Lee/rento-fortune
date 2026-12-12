import { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import type { MapSummary } from '@rento/shared';
import type { MapDef } from '@rento/shared/map';
import { Btn, Modal } from '../components/ui';
import { extractJson } from './aiPrompt';
import { NumberInput, Row } from './fields';
import { blankMap, coerceForEditor, ringShortcutTemplate, ringTemplate } from './model';

export function TemplateModal({ onPick, onClose }: { onPick: (def: MapDef) => void; onClose: () => void }) {
  const [ring, setRing] = useState({ w: 9, h: 7 });
  const [sc, setSc] = useState({ w: 11, h: 8 });
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/maps')
      .then((r) => (r.ok ? (r.json() as Promise<MapSummary[]>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((list) => alive && setMaps(Array.isArray(list) ? list : []))
      .catch(() => alive && setMapsError('连不上服务器，拿不到现有地图'));
    return () => {
      alive = false;
    };
  }, []);

  const copyMap = async (id: string) => {
    setLoading(id);
    try {
      const r = await fetch(`/api/maps/${encodeURIComponent(id)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const def = coerceForEditor(await r.json());
      onPick({ ...def, id: `${def.id}-copy`, name: `${def.name}（改）` });
    } catch {
      setMapsError('读取这张地图失败');
    } finally {
      setLoading(null);
    }
  };

  const ringTiles = 2 * (ring.w + ring.h) - 4;
  const scTiles = 2 * (sc.w + sc.h) - 4 + sc.w - 2;

  return (
    <Modal title="新建地图" kicker="当前地图会被替换，可以撤销" onClose={onClose} width="max-w-3xl">
      <div className="grid gap-4 md:grid-cols-2">
        <Card
          title="新手环线"
          desc="一个环，四个角是起点、监狱、休息区和入狱；每边有机会/命运、车站，其余是地产。没有岔路，最适合新手和测试。"
          meta={`${ringTiles} 格`}
          onPick={() => onPick(ringTemplate(ring.w, ring.h))}
        >
          <Size value={ring} onChange={setRing} min={{ w: 4, h: 4 }} />
        </Card>
        <Card
          title="环线 + 一条捷径"
          desc="在环线上加一条横穿中间的单行捷径：省路但不过起点，中间有收费站。开始有选路的乐趣，又不复杂。"
          meta={`${scTiles} 格 · 1 个岔路口`}
          onPick={() => onPick(ringShortcutTemplate(sc.w, sc.h))}
        >
          <Size value={sc} onChange={setSc} min={{ w: 6, h: 5 }} />
        </Card>
        <Card title="空白地图" desc="从零开始：用「画路」工具拖出路线，再用刷子改格子类型。" meta="0 格" onPick={() => onPick(blankMap())} />
        <div className="flex flex-col gap-2 border-3 border-ink bg-white p-3">
          <div className="text-lg font-black">复制现有地图</div>
          <p className="text-xs font-bold">在服务器上已有的地图基础上改。</p>
          {mapsError && <div className="bg-brand-red px-2 py-1 text-xs font-black">{mapsError}</div>}
          {!maps && !mapsError && <div className="text-sm font-bold">加载中</div>}
          {maps?.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={loading !== null}
              onClick={() => void copyMap(m.id)}
              className="press flex items-center justify-between gap-2 border-3 border-ink bg-paper px-2.5 py-1.5 text-left shadow-hard-xs"
            >
              <span className="font-black">{m.name}</span>
              <span className="font-mono text-[11px] font-bold">
                {loading === m.id ? '读取中' : `${m.tileCount} 格 · ${m.junctionCount} 岔路`}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function Card({
  title,
  desc,
  meta,
  onPick,
  children,
}: {
  title: string;
  desc: string;
  meta: string;
  onPick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-3 border-ink bg-white p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-lg font-black">{title}</span>
        <span className="font-mono text-[11px] font-bold">{meta}</span>
      </div>
      <p className="text-xs font-bold">{desc}</p>
      {children}
      <Btn tone="yellow" size="sm" onClick={onPick} className="mt-auto self-start">
        用这个
      </Btn>
    </div>
  );
}

function Size({
  value,
  onChange,
  min,
}: {
  value: { w: number; h: number };
  onChange: (v: { w: number; h: number }) => void;
  min: { w: number; h: number };
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Row label="宽（格）">
        <NumberInput value={value.w} min={min.w} max={16} onChange={(v) => onChange({ ...value, w: Math.max(min.w, Math.min(16, v ?? min.w)) })} />
      </Row>
      <Row label="高（格）">
        <NumberInput value={value.h} min={min.h} max={14} onChange={(v) => onChange({ ...value, h: Math.max(min.h, Math.min(14, v ?? min.h)) })} />
      </Row>
    </div>
  );
}

export function ImportModal({ onImport, onClose }: { onImport: (def: MapDef) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const tryImport = (raw: string) => {
    try {
      const parsed = extractJson(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('顶层不是对象');
      onImport(coerceForEditor(parsed));
    } catch (err) {
      setError(`读不出地图 JSON：${(err as Error).message}`);
    }
  };

  return (
    <Modal
      title="导入地图"
      kicker="粘贴 JSON（AI 的回复整段粘进来也行），或选一个 .map.json 文件"
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) tryImport(await f.text());
            }}
          />
          <Btn onClick={() => fileRef.current?.click()}>
            <FileUp className="h-4 w-4" strokeWidth={2.6} />
            选文件
          </Btn>
          <Btn tone="yellow" disabled={!text.trim()} onClick={() => tryImport(text)}>
            导入
          </Btn>
        </>
      }
    >
      <textarea
        value={text}
        autoFocus
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        placeholder='{ "id": "my-map", "name": "…", "districts": [], "tiles": [], "routes": [] }'
        className="h-72 w-full resize-none border-3 border-ink bg-white p-2 font-mono text-xs outline-none"
      />
      {error && <div className="mt-2 border-3 border-ink bg-brand-red px-2 py-1 text-sm font-black">{error}</div>}
      <p className="mt-2 text-xs font-bold">导入后即使有错误也会先显示出来，在「检查」页看哪里要改。导入可以撤销。</p>
    </Modal>
  );
}
