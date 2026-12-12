import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { tierBasePrice, type MapDef } from '@rento/shared/map';
import { districtTint, formatMoney } from '../../lib/theme';
import { Btn } from '../../components/ui';
import { CommitInput, Empty, Row, Select, SectionTitle, TextInput } from '../fields';
import { DISTRICT_PALETTE, addDistrict, deleteDistrict, patchDistrict, renameDistrictId } from '../model';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

export function DistrictPanel({
  def,
  apply,
  brushDistrict,
  setBrushDistrict,
  rentByDistrict,
}: {
  def: MapDef;
  apply: Apply;
  brushDistrict: string | undefined;
  setBrushDistrict: (id: string) => void;
  /** From the last simulation, when there is one. */
  rentByDistrict: Record<string, number> | null;
}) {
  const [paletteFor, setPaletteFor] = useState<string | null>(null);
  const lots = (id: string) => def.tiles.filter((t) => t.type === 'property' && t.district === id).length;

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle
        right={
          <Btn
            size="sm"
            onClick={() => {
              const r = addDistrict(def);
              apply(() => r.def);
              setBrushDistrict(r.id);
            }}
          >
            <Plus className="h-4 w-4" strokeWidth={3} />
            新街区
          </Btn>
        }
      >
        街区 {def.districts.length}
      </SectionTitle>
      <p className="text-xs font-bold">档位 1–8 决定地价和租金。每个区放 2–4 块地最好。点色块换颜色；点「画笔」让画路和刷子用这个区。</p>
      {def.districts.length === 0 && <Empty>还没有街区。地产格必须属于某个街区。</Empty>}
      {def.districts.map((d) => {
        const n = lots(d.id);
        const isBrush = brushDistrict === d.id;
        const g = (f: string) => `district:${d.id}:${f}`;
        return (
          <div key={d.id} className={`flex flex-col gap-2 border-3 border-ink p-2.5 ${isBrush ? 'bg-paper shadow-hard-sm' : 'bg-white'}`}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="换颜色"
                onClick={() => setPaletteFor(paletteFor === d.id ? null : d.id)}
                className="h-8 w-8 shrink-0 border-3 border-ink"
                style={{ background: districtTint(d.color) }}
              />
              <div className="min-w-0 flex-1">
                <TextInput value={d.name} maxLength={8} onChange={(v) => apply((x) => patchDistrict(x, d.id, { name: v }), g('name'))} />
              </div>
              <button
                type="button"
                onClick={() => setBrushDistrict(d.id)}
                className={`shrink-0 border-3 border-ink px-2 py-1 text-xs font-black ${isBrush ? 'bg-ink text-brand-yellow' : 'bg-white'}`}
              >
                画笔
              </button>
              <button
                type="button"
                aria-label={`删除 ${d.name}`}
                title={n ? `删除后这 ${n} 块地会移到第一个街区` : '删除'}
                onClick={() => apply((x) => deleteDistrict(x, d.id))}
                className="press grid h-8 w-8 shrink-0 place-items-center border-3 border-ink bg-white"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2.6} />
              </button>
            </div>
            {paletteFor === d.id && (
              <div className="flex flex-wrap gap-1">
                {DISTRICT_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => {
                      apply((x) => patchDistrict(x, d.id, { color: c }));
                      setPaletteFor(null);
                    }}
                    className={`h-6 w-6 border-2 border-ink ${c.toUpperCase() === d.color.toUpperCase() ? 'ring-2 ring-ink ring-offset-1' : ''}`}
                    style={{ background: districtTint(c) }}
                  />
                ))}
              </div>
            )}
            <div className="grid grid-cols-[1fr_1fr] gap-2">
              <Row label="档位" hint={`起价 ${formatMoney(tierBasePrice(d.tier))}`}>
                <Select
                  value={String(d.tier)}
                  onChange={(v) => apply((x) => patchDistrict(x, d.id, { tier: Number(v) }))}
                  options={Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} 档` }))}
                />
              </Row>
              <Row label="id">
                <CommitInput
                  mono
                  value={d.id}
                  onCommit={(v) => {
                    const next = renameDistrictId(def, d.id, v);
                    if (!next) return '已被占用或格式不对';
                    apply(() => next);
                    if (isBrush) setBrushDistrict(v);
                    return null;
                  }}
                />
              </Row>
            </div>
            <div className="flex items-center justify-between text-xs font-bold">
              <span className={n < 2 ? 'bg-brand-yellow px-1' : ''}>
                {n} 块地{n === 0 ? '（空区）' : n === 1 ? '（只有 1 块，太少）' : ''}
              </span>
              {rentByDistrict && <span className="font-mono">模拟租金 {formatMoney(rentByDistrict[d.id] ?? 0)}/局</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
