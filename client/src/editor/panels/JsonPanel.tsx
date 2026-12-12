import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef, MapIssue } from '@rento/shared/map';
import { coerceForEditor } from '../model';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;

const LINE_PX = 18;

/** JSON.stringify(v, null, 2), plus the line each JSON path starts on (validator paths, root = ""). */
export function prettyWithLines(value: unknown): { text: string; lines: Map<string, number> } {
  const parts: string[] = [];
  const lines = new Map<string, number>();
  let line = 0;
  const w = (s: string) => {
    parts.push(s);
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) line++;
  };
  const pad = (n: number) => '  '.repeat(n);
  const rec = (v: unknown, path: string, depth: number) => {
    lines.set(path, line);
    if (Array.isArray(v)) {
      if (v.length === 0) return w('[]');
      w('[\n');
      v.forEach((x, i) => {
        w(pad(depth + 1));
        rec(x === undefined ? null : x, `${path}[${i}]`, depth + 1);
        w(i < v.length - 1 ? ',\n' : '\n');
      });
      w(`${pad(depth)}]`);
    } else if (v && typeof v === 'object') {
      const keys = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined);
      if (keys.length === 0) return w('{}');
      w('{\n');
      keys.forEach((k, i) => {
        w(`${pad(depth + 1)}${JSON.stringify(k)}: `);
        rec((v as Record<string, unknown>)[k], path ? `${path}.${k}` : k, depth + 1);
        w(i < keys.length - 1 ? ',\n' : '\n');
      });
      w(`${pad(depth)}}`);
    } else w(JSON.stringify(v) ?? 'null');
  };
  rec(value, '', 0);
  return { text: parts.join(''), lines };
}

/** Line of a validator path, falling back to the nearest parent that exists. */
function lineOf(lines: Map<string, number>, path: string): number | null {
  let p = path === '$' ? '' : path;
  for (;;) {
    const hit = lines.get(p);
    if (hit !== undefined) return hit;
    if (!p) return null;
    const cut = Math.max(p.lastIndexOf('.'), p.lastIndexOf('['));
    p = cut > 0 ? p.slice(0, cut) : '';
  }
}

export function JsonPanel({ def, apply, issues }: { def: MapDef; apply: Apply; issues: MapIssue[] }) {
  const pretty = useMemo(() => prettyWithLines(def), [def]);
  const [text, setText] = useState(pretty.text);
  const [parseError, setParseError] = useState<string | null>(null);
  const focusedRef = useRef(false);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  // Follow outside edits unless the user is typing here.
  useEffect(() => {
    if (!focusedRef.current) {
      setText(pretty.text);
      setParseError(null);
    }
  }, [pretty.text]);

  // Apply edits once they parse.
  useEffect(() => {
    if (!focusedRef.current || text === pretty.text) return;
    const t = window.setTimeout(() => {
      try {
        const parsed = JSON.parse(text) as unknown;
        setParseError(null);
        apply(() => coerceForEditor(parsed), 'json');
      } catch (err) {
        setParseError((err as Error).message);
      }
    }, 450);
    return () => window.clearTimeout(t);
  }, [text, pretty.text, apply]);

  const jumpTo = (path: string) => {
    const area = areaRef.current;
    if (!area || text !== pretty.text) return;
    const line = lineOf(pretty.lines, path);
    if (line === null) return;
    const all = text.split('\n');
    let start = 0;
    for (let i = 0; i < line; i++) start += all[i].length + 1;
    area.focus();
    area.setSelectionRange(start, start + all[line].length);
    area.scrollTop = Math.max(0, (line - 4) * LINE_PX);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="text-xs font-bold">直接改这里也行，能解析就立刻生效。可以把 AI 改好的整段 JSON 粘进来。</p>
      <textarea
        ref={areaRef}
        value={text}
        spellCheck={false}
        onFocus={() => (focusedRef.current = true)}
        onBlur={() => {
          focusedRef.current = false;
          if (!parseError) setText(pretty.text);
        }}
        onChange={(e) => setText(e.target.value)}
        className="thin-scrollbar min-h-[300px] w-full flex-1 resize-none whitespace-pre border-3 border-ink bg-white p-2 font-mono text-[12px] outline-none focus:bg-paper"
        style={{ lineHeight: `${LINE_PX}px` }}
      />
      {parseError && <div className="border-3 border-ink bg-brand-red px-2 py-1 text-xs font-black">JSON 解析失败：{parseError}</div>}
      {issues.length > 0 && (
        <div className="thin-scrollbar flex max-h-40 flex-col gap-1 overflow-y-auto">
          {issues.map((i, k) => (
            <button
              key={k}
              type="button"
              onClick={() => jumpTo(i.path)}
              className="flex items-baseline gap-2 border-2 border-ink bg-white px-2 py-1 text-left text-xs"
            >
              <span className={`shrink-0 px-1 font-black ${i.severity === 'error' ? 'bg-brand-red' : 'bg-brand-yellow'}`}>
                {i.severity === 'error' ? '错' : '提醒'}
              </span>
              <span className="shrink-0 font-mono font-bold">{i.path}</span>
              <span className="min-w-0 truncate font-bold">{i.message}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
