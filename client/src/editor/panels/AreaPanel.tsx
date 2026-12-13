import { Plus, Trash2 } from 'lucide-react';
import type { MapArea, MapDef } from '@rento/shared/map';
import { Btn } from '../../components/ui';
import { Empty, NumberInput, Row, Select, SectionTitle, TextInput } from '../fields';
import { addArea, deleteArea, isAreaRect, patchArea } from '../model';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

const RECT_FIELDS = [
  { label: 'x', min: 0 },
  { label: 'y', min: 0 },
  { label: '宽', min: 1 },
  { label: '高', min: 1 },
] as const;

/** Named seas and land patches drawn in the board's empty spaces. Decoration only. */
export function AreaPanel({
  def,
  apply,
  selected,
  onSelect,
}: {
  def: MapDef;
  apply: Apply;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const areas = def.areas ?? [];
  return (
    <div className="flex flex-col gap-3">
      <SectionTitle
        right={
          <Btn
            size="sm"
            onClick={() => {
              const r = addArea(def);
              apply(() => r.def);
              onSelect(r.id);
            }}
          >
            <Plus className="h-4 w-4" strokeWidth={3} />
            新海域
          </Btn>
        }
      >
        海域 {areas.length}
      </SectionTitle>
      <p className="text-xs font-bold">
        给被路围起来的空地画上海洋或陆地，写上名字，比如「地中海」。只影响画面，不影响玩法；骰子不会放在这里。新海域会自动放在最大的空地上，再用坐标微调。
      </p>
      {areas.length === 0 && <Empty>还没有海域。</Empty>}
      {areas.map((a) => {
        const g = (f: string) => `area:${a.id}:${f}`;
        const set = (patch: Partial<MapArea>, field: string) => apply((d) => patchArea(d, a.id, patch), g(field));
        const rect = isAreaRect(a.rect) ? a.rect : ([0, 0, 1, 1] as [number, number, number, number]);
        const isSel = selected === a.id;
        return (
          <div
            key={a.id}
            onFocus={() => onSelect(a.id)}
            onClick={() => onSelect(a.id)}
            className={`flex flex-col gap-2 border-3 border-ink p-2.5 ${isSel ? 'bg-paper shadow-hard-sm' : 'bg-white'}`}
          >
            <div className="flex items-center gap-2">
              <span className={`h-8 w-8 shrink-0 border-3 border-ink ${a.kind === 'land' ? 'land-dots' : 'sea-waves'}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <TextInput value={a.name} maxLength={8} onChange={(v) => set({ name: v }, 'name')} />
              </div>
              <div className="w-24 shrink-0">
                <Select
                  value={a.kind ?? 'sea'}
                  onChange={(v) => set({ kind: v as MapArea['kind'] }, 'kind')}
                  options={[
                    { value: 'sea', label: '海洋' },
                    { value: 'land', label: '陆地' },
                  ]}
                />
              </div>
              <button
                type="button"
                aria-label={`删除 ${a.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  apply((d) => deleteArea(d, a.id));
                  if (isSel) onSelect(null);
                }}
                className="press grid h-8 w-8 shrink-0 place-items-center border-3 border-ink bg-white"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2.6} />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {RECT_FIELDS.map((f, i) => (
                <Row key={f.label} label={f.label}>
                  <NumberInput
                    value={rect[i]}
                    min={f.min}
                    onChange={(v) => {
                      if (v === undefined || !Number.isInteger(v) || v < f.min) return;
                      const next = [...rect] as [number, number, number, number];
                      next[i] = v;
                      set({ rect: next }, 'rect');
                    }}
                  />
                </Row>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
