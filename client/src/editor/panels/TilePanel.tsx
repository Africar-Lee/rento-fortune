import { Trash2 } from 'lucide-react';
import {
  DEFAULT_TILE_NAMES,
  MAP_OWNABLE_TYPES,
  MAP_TILE_TYPES,
  type MapDef,
  type MapTile,
  type MapTileType,
} from '@rento/shared/map';
import { TILE_TYPE_LABELS, TYPE_STYLE } from '../../lib/tileStyle';
import { districtTint, formatMoney } from '../../lib/theme';
import { Btn, TileIcon } from '../../components/ui';
import type { Derived } from '../derive';
import { CommitInput, Empty, NumberInput, NumberListInput, Row, Select, SectionTitle, TextInput } from '../fields';
import { patchTile, renameTileId, setTileType } from '../model';
import type { Selection } from '../EditorCanvas';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

const RENT_HINT: Partial<Record<MapTileType, string>> = {
  property: '空地, 1 栋, 2 栋, 3 栋, 4 栋, 酒店',
  transit: '拥有 1 座, 2 座, …',
  utility: '拥有 1 座, 2 座, … 的骰子倍数',
};

export function TilePanel({
  def,
  derived,
  tile,
  apply,
  onSelect,
  onDelete,
  brushDistrict,
}: {
  def: MapDef;
  derived: Derived;
  tile: MapTile | undefined;
  apply: Apply;
  onSelect: (sel: Selection) => void;
  onDelete: (id: string) => void;
  brushDistrict: string | undefined;
}) {
  if (!tile) {
    return (
      <div className="flex flex-col gap-3">
        <SectionTitle>格子</SectionTitle>
        <Empty>
          用「选择」工具点一个格子来编辑它。
          <br />
          「画路」工具：按住拖过空格子，松手生成一段路线；拖回起点就连成环；经过已有格子会接上，形成岔路。
        </Empty>
        <Stats def={def} derived={derived} />
      </div>
    );
  }

  const ct = derived.compiled?.byId[tile.id];
  const ownable = MAP_OWNABLE_TYPES.includes(tile.type);
  const g = (field: string) => `tile:${tile.id}:${field}`;
  const set = (patch: Partial<MapTile>, field: string) => apply((d) => patchTile(d, tile.id, patch), g(field));
  const routes = def.routes.filter((r) => r.tiles?.includes(tile.id));
  const style = TYPE_STYLE[tile.type];
  const bandBase = tile.type === 'property' ? def.districts.find((d) => d.id === tile.district)?.color : undefined;
  const band = bandBase ? districtTint(bandBase) : undefined;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-3">
        <span
          className="grid h-11 w-11 shrink-0 place-items-center border-3 border-ink"
          style={{ background: style.bg, color: style.fg, boxShadow: band ? `inset 0 10px 0 ${band}` : undefined }}
        >
          <TileIcon type={tile.type} size={22} tags={tile.tags ?? []} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-lg font-black leading-tight">{tile.name ?? DEFAULT_TILE_NAMES[tile.type]}</div>
          <div className="font-mono text-[11px] font-bold">
            {TILE_TYPE_LABELS[tile.type]} · [{tile.at[0]}, {tile.at[1]}]
            {derived.junctions.has(tile.id) ? ' · 岔路口' : ''}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Row label="类型">
          <Select
            value={tile.type}
            onChange={(v) => apply((d) => setTileType(d, [tile.id], v, brushDistrict ?? def.districts[0]?.id))}
            options={MAP_TILE_TYPES.map((t) => ({ value: t, label: TILE_TYPE_LABELS[t] }))}
          />
        </Row>
        <Row label="id" hint="改了会同步路线和卡牌">
          <CommitInput
            mono
            value={tile.id}
            onCommit={(v) => {
              const next = renameTileId(def, tile.id, v);
              if (!next) return '已被占用，或格式不对（小写字母、数字、连字符）';
              apply(() => next);
              onSelect({ kind: 'tile', id: v });
              return null;
            }}
          />
        </Row>
      </div>

      <Row label="名称" hint={ownable ? '必填，2–5 字最好' : '可不填'}>
        <TextInput value={tile.name} maxLength={12} placeholder={DEFAULT_TILE_NAMES[tile.type]} onChange={(v) => set({ name: v }, 'name')} />
      </Row>

      {tile.type === 'property' && (
        <Row label="街区">
          <Select
            value={tile.district ?? ''}
            onChange={(v) => set({ district: v || undefined }, 'district')}
            options={[
              { value: '', label: '（未选）' },
              ...def.districts.map((d) => ({ value: d.id, label: `${d.name} · ${d.tier} 档` })),
            ]}
          />
        </Row>
      )}

      {ownable && (
        <div className="grid grid-cols-2 gap-2.5">
          <Row label="地价" hint="空 = 按档位">
            <NumberInput value={tile.price} min={0} placeholder={ct?.price != null ? String(ct.price) : ''} onChange={(v) => set({ price: v }, 'price')} />
          </Row>
          {tile.type === 'property' && (
            <Row label="每栋房价">
              <NumberInput
                value={tile.houseCost}
                min={0}
                placeholder={ct?.houseCost != null ? String(ct.houseCost) : ''}
                onChange={(v) => set({ houseCost: v }, 'houseCost')}
              />
            </Row>
          )}
        </div>
      )}
      {ownable && (
        <Row label="租金表" hint={RENT_HINT[tile.type]}>
          <NumberListInput value={tile.rent} placeholder={ct?.rent?.join(', ') ?? ''} onChange={(v) => set({ rent: v }, 'rent')} />
        </Row>
      )}
      {tile.type === 'property' && (
        <Row label="咽喉过路费" hint="有主后别人路过付给地主，集齐全区翻倍；空 = 没有">
          <NumberInput value={tile.passToll} min={0} placeholder="无" onChange={(v) => set({ passToll: v || undefined }, 'passToll')} />
        </Row>
      )}
      {tile.type === 'toll' && (
        <Row label="过路费" hint="路过和停下都收">
          <NumberInput value={tile.fee} min={0} placeholder={String(ct?.fee ?? 50)} onChange={(v) => set({ fee: v }, 'fee')} />
        </Row>
      )}
      {tile.type === 'tax' && (
        <Row label="税额">
          <NumberInput value={tile.amount} min={0} placeholder={String(ct?.amount ?? 100)} onChange={(v) => set({ amount: v }, 'amount')} />
        </Row>
      )}

      <Row label="标签" hint="逗号分隔，卡牌可按标签找格子">
        <TextInput
          mono
          value={(tile.tags ?? []).join(', ')}
          placeholder="seaside, water"
          onChange={(v) =>
            set(
              {
                tags: v
                  .split(/[,，]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              },
              'tags'
            )
          }
        />
      </Row>
      <Row label="说明">
        <textarea
          value={tile.description ?? ''}
          rows={2}
          onChange={(e) => set({ description: e.target.value }, 'description')}
          className="w-full resize-y border-3 border-ink bg-white px-2 py-1.5 text-sm font-bold outline-none focus:bg-paper"
        />
      </Row>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-black">所在路线</span>
        {routes.length === 0 ? (
          <span className="bg-brand-red px-2 py-1 text-xs font-black">不在任何路线上，玩家走不到</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {routes.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelect({ kind: 'route', id: r.id })}
                className="press border-2 border-ink bg-white px-2 py-0.5 font-mono text-xs font-bold shadow-hard-xs"
              >
                {r.name ?? r.id}
              </button>
            ))}
          </div>
        )}
      </div>

      <Btn tone="red" size="sm" onClick={() => onDelete(tile.id)} className="self-start">
        <Trash2 className="h-4 w-4" strokeWidth={2.6} />
        删除格子
      </Btn>
    </div>
  );
}

function Stats({ def, derived }: { def: MapDef; derived: Derived }) {
  const count = (t: MapTileType) => def.tiles.filter((x) => x.type === t).length;
  const c = derived.compiled;
  const prices = c ? c.tiles.filter((t) => t.price != null).map((t) => t.price!) : [];
  const rows: [string, string][] = [
    ['格子', String(def.tiles.length)],
    ['地产 / 车站 / 公用', `${count('property')} / ${count('transit')} / ${count('utility')}`],
    ['街区', String(def.districts.length)],
    ['路线', String(def.routes.length)],
    ['岔路口', String(derived.junctions.size)],
    ['机会 / 命运', `${count('chance')} / ${count('fate')}`],
    ['地价范围', prices.length ? `${formatMoney(Math.min(...prices))} – ${formatMoney(Math.max(...prices))}` : '—'],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-3 border-ink bg-white p-3 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-black">{k}</dt>
          <dd className="text-right font-mono font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
