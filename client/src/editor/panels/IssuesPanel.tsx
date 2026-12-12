import type { MapIssue } from '@rento/shared/map';
import { Empty, SectionTitle } from '../fields';

export function IssuesPanel({ issues, onPick }: { issues: MapIssue[]; onPick: (issue: MapIssue) => void }) {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return (
    <div className="flex flex-col gap-3">
      <SectionTitle>
        检查：{errors.length} 个错误，{warnings.length} 个提醒
      </SectionTitle>
      {issues.length === 0 && <Empty>没有问题，可以试玩了。</Empty>}
      {[...errors, ...warnings].map((i, k) => (
        <button
          key={k}
          type="button"
          onClick={() => onPick(i)}
          className="press flex flex-col gap-1 border-3 border-ink bg-white p-2.5 text-left shadow-hard-xs"
        >
          <span className="flex items-center gap-2">
            <span className={`px-1.5 text-xs font-black ${i.severity === 'error' ? 'bg-brand-red' : 'bg-brand-yellow'}`}>
              {i.severity === 'error' ? '错误' : '提醒'}
            </span>
            <span className="truncate font-mono text-[11px] font-bold">{i.code}</span>
          </span>
          <span className="text-sm font-black leading-snug">{i.message}</span>
          <span className="text-xs font-bold leading-snug text-ink/75">{i.hint}</span>
        </button>
      ))}
    </div>
  );
}
