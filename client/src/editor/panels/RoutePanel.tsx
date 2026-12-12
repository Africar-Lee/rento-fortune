import { ArrowLeftRight, Trash2 } from 'lucide-react';
import type { MapDef } from '@rento/shared/map';
import { Empty, SectionTitle, TextInput, Toggle } from '../fields';
import { deleteRoute, patchRoute, reverseRoute } from '../model';
import type { Selection } from '../EditorCanvas';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

export function RoutePanel({
  def,
  apply,
  selection,
  onSelect,
  setHighlight,
}: {
  def: MapDef;
  apply: Apply;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  setHighlight: (id: string | null) => void;
}) {
  return (
    <div className="flex flex-col gap-3" onMouseLeave={() => setHighlight(null)}>
      <SectionTitle>路线 {def.routes.length}</SectionTitle>
      <p className="text-xs font-bold">
        路线是一串按行进方向排列的格子。环线首尾相连；双向路两头都能走（玩家不能原地掉头）。同一格子出现在两条路线里，就成了岔路口或汇合点。
      </p>
      {def.routes.length === 0 && <Empty>还没有路线。用「画路」工具在画布上拖一条。</Empty>}
      {def.routes.map((r) => {
        const on = selection?.kind === 'route' && selection.id === r.id;
        const kind = r.loop ? '环线' : r.twoWay ? '双向' : '单行';
        return (
          <div
            key={r.id}
            onMouseEnter={() => setHighlight(r.id)}
            onClick={() => onSelect({ kind: 'route', id: r.id })}
            className={`flex cursor-pointer flex-col gap-2 border-3 border-ink p-2.5 ${on ? 'bg-brand-pink shadow-hard-sm' : 'bg-white'}`}
          >
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <div className="min-w-0 flex-1">
                <TextInput
                  value={r.name}
                  maxLength={12}
                  placeholder={r.id}
                  onChange={(v) => apply((d) => patchRoute(d, r.id, { name: v }), `route:${r.id}:name`)}
                />
              </div>
              <button
                type="button"
                title="反向"
                aria-label="反向"
                onClick={() => apply((d) => reverseRoute(d, r.id))}
                className="press grid h-8 w-8 shrink-0 place-items-center border-3 border-ink bg-white"
              >
                <ArrowLeftRight className="h-4 w-4" strokeWidth={2.6} />
              </button>
              <button
                type="button"
                title="删除路线（格子保留）"
                aria-label="删除路线"
                onClick={() => {
                  apply((d) => deleteRoute(d, r.id));
                  if (on) onSelect(null);
                }}
                className="press grid h-8 w-8 shrink-0 place-items-center border-3 border-ink bg-white"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2.6} />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <span className="mr-auto font-mono text-xs font-bold">
                {r.id} · {r.tiles?.length ?? 0} 格 · {kind}
              </span>
              <Toggle on={!!r.loop} onChange={(v) => apply((d) => patchRoute(d, r.id, { loop: v }))}>
                环线
              </Toggle>
              <Toggle on={!!r.twoWay} onChange={(v) => apply((d) => patchRoute(d, r.id, { twoWay: v }))}>
                双向
              </Toggle>
            </div>
          </div>
        );
      })}
    </div>
  );
}
