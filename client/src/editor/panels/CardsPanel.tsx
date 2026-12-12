import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  MAP_CARD_EFFECT_KINDS,
  MAP_TILE_TYPES,
  defaultDecks,
  type MapCard,
  type MapCardEffect,
  type MapCardEffectKind,
  type MapDeckType,
  type MapDef,
  type MapTileType,
} from '@rento/shared/map';
import { TILE_TYPE_LABELS } from '../../lib/tileStyle';
import { Btn } from '../../components/ui';
import { Empty, NumberInput, Row, Select, SectionTitle, TextInput, Toggle } from '../fields';
import { nextFreeId, produce } from '../model';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

const KIND_LABEL: Record<MapCardEffectKind, string> = {
  gain: '得到钱',
  pay: '付钱',
  move_to: '移动到某格',
  move_steps: '前进 / 后退',
  move_nearest: '去最近的某类格子',
  go_to_jail: '直接入狱',
  jail_free: '出狱卡',
  repairs: '按房屋交修缮费',
  collect_from_each: '每人给你钱',
  pay_each: '你给每人钱',
};

function defaultEffect(kind: MapCardEffectKind, startId: string): MapCardEffect {
  switch (kind) {
    case 'gain':
    case 'pay':
      return { kind, amount: 100 };
    case 'move_to':
      return { kind, tile: startId };
    case 'move_steps':
      return { kind, steps: 3 };
    case 'move_nearest':
      return { kind, tileType: 'transit' };
    case 'repairs':
      return { kind, perHouse: 25, perHotel: 100 };
    case 'collect_from_each':
    case 'pay_each':
      return { kind, amount: 30 };
    default:
      return { kind } as MapCardEffect;
  }
}

const DECK_LABEL: Record<MapDeckType, string> = { chance: '机会', fate: '命运' };

export function CardsPanel({ def, apply }: { def: MapDef; apply: Apply }) {
  const [open, setOpen] = useState<string | null>(null);
  const startId = def.tiles.find((t) => t.type === 'start')?.id;
  const allIds = [...(def.decks?.chance ?? []), ...(def.decks?.fate ?? [])].map((c) => c.id);

  const editDeck = (deck: MapDeckType, fn: (cards: MapCard[]) => MapCard[], group?: string) =>
    apply(
      (d) =>
        produce(d, (x) => {
          const decks = { ...(x.decks ?? {}) };
          decks[deck] = fn([...(decks[deck] ?? [])]);
          x.decks = decks;
        }),
      group
    );

  const tileOptions = def.tiles.map((t) => ({ value: t.id, label: `${t.name ?? TILE_TYPE_LABELS[t.type]}（${t.id}）` }));

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle
        right={
          <Btn
            size="sm"
            disabled={!startId}
            title={startId ? '' : '先放一个起点'}
            onClick={() =>
              startId &&
              apply((d) => ({ ...d, decks: defaultDecks(startId, d.tiles.map((t) => t.type)) }))
            }
          >
            用默认卡组
          </Btn>
        }
      >
        卡牌
      </SectionTitle>
      <p className="text-xs font-bold">停在机会 / 命运格时从对应卡组抽一张。默认卡组会按地图上有的格子类型自动挑卡（例如没有车站就不放「去最近车站」）。</p>

      {(['chance', 'fate'] as MapDeckType[]).map((deck) => {
        const cards = def.decks?.[deck] ?? [];
        const tiles = def.tiles.filter((t) => t.type === deck).length;
        return (
          <div key={deck} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-black">
                {DECK_LABEL[deck]} {cards.length} 张
                <span className="ml-2 font-mono text-xs">（地图上 {tiles} 格）</span>
              </span>
              <Btn
                size="sm"
                onClick={() => {
                  const id = nextFreeId(allIds, deck === 'chance' ? 'c' : 'f');
                  editDeck(deck, (cs) => [...cs, { id, title: '新卡', text: '写点什么', effect: { kind: 'gain', amount: 50 } }]);
                  setOpen(`${deck}:${id}`);
                }}
              >
                <Plus className="h-4 w-4" strokeWidth={3} />
                加一张
              </Btn>
            </div>
            {cards.length === 0 && tiles > 0 && <Empty>地图上有{DECK_LABEL[deck]}格，这个卡组不能是空的。</Empty>}
            {cards.map((card, i) => {
              const key = `${deck}:${card.id}`;
              const isOpen = open === key;
              const g = (f: string) => `card:${key}:${f}`;
              const setCard = (patch: Partial<MapCard>, f: string) =>
                editDeck(deck, (cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)), g(f));
              const setEffect = (patch: Partial<MapCardEffect>, f: string) =>
                editDeck(
                  deck,
                  (cs) => cs.map((c, j) => (j === i ? { ...c, effect: { ...c.effect, ...patch } as MapCardEffect } : c)),
                  g(f)
                );
              const eff = card.effect ?? ({ kind: 'gain', amount: 0 } as MapCardEffect);
              return (
                <div key={key} className="border-3 border-ink bg-white">
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : key)}
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
                  >
                    {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" strokeWidth={3} /> : <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={3} />}
                    <span className="min-w-0 flex-1 truncate text-sm font-black">{card.title}</span>
                    <span className="shrink-0 font-mono text-[11px] font-bold">{KIND_LABEL[eff.kind] ?? eff.kind}</span>
                  </button>
                  {isOpen && (
                    <div className="flex flex-col gap-2 border-t-3 border-ink p-2.5">
                      <Row label="标题">
                        <TextInput value={card.title} maxLength={12} onChange={(v) => setCard({ title: v }, 'title')} />
                      </Row>
                      <Row label="文字">
                        <TextInput value={card.text} maxLength={60} onChange={(v) => setCard({ text: v }, 'text')} />
                      </Row>
                      <Row label="效果">
                        <Select
                          value={eff.kind}
                          onChange={(k) => setCard({ effect: defaultEffect(k, startId ?? '') }, 'kind')}
                          options={MAP_CARD_EFFECT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
                        />
                      </Row>
                      <EffectFields eff={eff} setEffect={setEffect} tileOptions={tileOptions} />
                      <Btn
                        size="sm"
                        tone="red"
                        className="self-start"
                        onClick={() => editDeck(deck, (cs) => cs.filter((_, j) => j !== i))}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={2.6} />
                        删除这张
                      </Btn>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function EffectFields({
  eff,
  setEffect,
  tileOptions,
}: {
  eff: MapCardEffect;
  setEffect: (patch: Partial<MapCardEffect>, field: string) => void;
  tileOptions: { value: string; label: string }[];
}) {
  // Cast helpers: each branch only touches fields of its own kind.
  const set = (patch: Record<string, unknown>, f: string) => setEffect(patch as Partial<MapCardEffect>, f);
  switch (eff.kind) {
    case 'gain':
    case 'pay':
    case 'collect_from_each':
    case 'pay_each':
      return (
        <Row label="金额">
          <NumberInput value={eff.amount} min={0} onChange={(v) => set({ amount: v ?? 0 }, 'amount')} />
        </Row>
      );
    case 'move_steps':
      return (
        <Row label="步数" hint="负数 = 沿来路后退">
          <NumberInput value={eff.steps} onChange={(v) => set({ steps: v ?? 0 }, 'steps')} />
        </Row>
      );
    case 'move_to':
      return (
        <>
          <Row label="目标格子">
            <Select value={eff.tile} onChange={(v) => set({ tile: v }, 'tile')} options={tileOptions} />
          </Row>
          <Toggle on={eff.collectStartBonus !== false} onChange={(v) => set({ collectStartBonus: v }, 'csb')}>
            途经起点照常领奖励
          </Toggle>
        </>
      );
    case 'move_nearest':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Row label="格子类型">
            <Select
              value={(eff.tileType ?? '') as MapTileType | ''}
              onChange={(v) => set({ tileType: v || undefined }, 'tileType')}
              options={[{ value: '' as const, label: '（不限）' }, ...MAP_TILE_TYPES.map((t) => ({ value: t, label: TILE_TYPE_LABELS[t] }))]}
            />
          </Row>
          <Row label="标签">
            <TextInput mono value={eff.tag} onChange={(v) => set({ tag: v || undefined }, 'tag')} />
          </Row>
          <Row label="租金倍数" hint="有主时">
            <NumberInput value={eff.rentMultiplier} min={0} step={0.5} onChange={(v) => set({ rentMultiplier: v }, 'rm')} />
          </Row>
        </div>
      );
    case 'repairs':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Row label="每栋房">
            <NumberInput value={eff.perHouse} min={0} onChange={(v) => set({ perHouse: v ?? 0 }, 'ph')} />
          </Row>
          <Row label="每座酒店">
            <NumberInput value={eff.perHotel} min={0} onChange={(v) => set({ perHotel: v ?? 0 }, 'pt')} />
          </Row>
        </div>
      );
    default:
      return null;
  }
}
