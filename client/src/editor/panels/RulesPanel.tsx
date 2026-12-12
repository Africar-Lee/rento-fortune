import { DEFAULT_RULES, RENT_SCALE_MAX, RENT_SCALE_MIN, type MapDef, type MapHouseRules, type MapRules } from '@rento/shared/map';
import { CommitInput, NumberInput, Row, Select, SectionTitle, TextInput } from '../fields';
import { produce } from '../model';
import { BUILD_MODE_LABEL, DEFAULT_HOUSE_RULES, buildRuleText, levelLabel, mapHouseRules, rawMapHouseRules } from '../../lib/houseRules';

type Apply = (fn: (d: MapDef) => MapDef, group?: string) => void;
type NumericRule = Exclude<keyof MapRules, 'houseRules'>;

const onOff = (v: boolean) => (v ? '开' : '关');

const HOUSE_BOOL_FIELDS: Array<{ key: 'rentInJail' | 'doubleStartOnLanding' | 'auctionOnDecline'; label: string; hint: string }> = [
  { key: 'rentInJail', label: '坐牢照收租', hint: '地主在监狱里，别人停他的地照样付租' },
  { key: 'doubleStartOnLanding', label: '正好停起点双倍', hint: '不是路过，而是正好停在起点时领双倍' },
  { key: 'auctionOnDecline', label: '不买就拍卖', hint: '关掉后，没人买的地继续空着' },
];

const RULE_FIELDS: Array<{ key: NumericRule; label: string; hint: string; step?: number; min?: number; max?: number }> = [
  { key: 'startCash', label: '起始资金', hint: '每人开局的现金', min: 0 },
  { key: 'passStartBonus', label: '过起点奖励', hint: '每次经过起点领取', min: 0 },
  { key: 'goalNetWorth', label: '目标身家', hint: '达到即胜；0 = 不设，设了要大于起始资金', min: 0 },
  { key: 'rentScale', label: '租金倍数', hint: `${RENT_SCALE_MIN}–${RENT_SCALE_MAX}，岔路多的大图可以调高`, step: 0.25, min: RENT_SCALE_MIN, max: RENT_SCALE_MAX },
  { key: 'jailBail', label: '保释金', hint: '交钱立刻出狱', min: 0 },
  { key: 'maxJailTurns', label: '最多关几回合', hint: '1–10', min: 1, max: 10 },
];

export function RulesPanel({ def, apply }: { def: MapDef; apply: Apply }) {
  const setTop = (patch: Partial<MapDef>, field: string) =>
    apply(
      (d) =>
        produce(d, (x) => {
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '') delete (x as unknown as Record<string, unknown>)[k];
            else (x as unknown as Record<string, unknown>)[k] = v;
          }
        }),
      `map:${field}`
    );
  const setRule = (key: NumericRule, v: number | undefined) =>
    apply(
      (d) =>
        produce(d, (x) => {
          const rules = { ...(x.rules ?? {}) } as Record<string, number>;
          if (v === undefined) delete rules[key];
          else rules[key] = v;
          x.rules = rules;
        }),
      `rule:${key}`
    );
  const rawHr = rawMapHouseRules(def);
  const effHr = mapHouseRules(def);
  const setHouse = <K extends keyof MapHouseRules>(key: K, v: MapHouseRules[K] | undefined) =>
    apply(
      (d) =>
        produce(d, (x) => {
          const hr: MapHouseRules = { ...(x.rules?.houseRules ?? {}) };
          if (v === undefined) delete hr[key];
          else hr[key] = v;
          const rules: MapRules = { ...(x.rules ?? {}) };
          if (Object.keys(hr).length === 0) delete rules.houseRules;
          else rules.houseRules = hr;
          x.rules = rules;
        }),
      `house:${key}`
    );

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle>地图信息</SectionTitle>
      <Row label="名称">
        <TextInput value={def.name} maxLength={16} onChange={(v) => setTop({ name: v }, 'name')} />
      </Row>
      <Row label="id" hint="文件名和房间里用的标识">
        <CommitInput
          mono
          value={def.id}
          onCommit={(v) => {
            if (!/^[a-z0-9][a-z0-9-]*$/.test(v)) return '只用小写字母、数字和连字符';
            setTop({ id: v }, 'id');
            return null;
          }}
        />
      </Row>
      <Row label="简介">
        <textarea
          value={def.description ?? ''}
          rows={3}
          onChange={(e) => setTop({ description: e.target.value }, 'description')}
          className="w-full resize-y border-3 border-ink bg-white px-2 py-1.5 text-sm font-bold outline-none focus:bg-paper"
        />
      </Row>

      <SectionTitle>规则</SectionTitle>
      <p className="text-xs font-bold">留空就用默认值（灰字）。房主在大厅还能改回合上限和目标身家。</p>
      <div className="grid grid-cols-2 gap-2.5">
        {RULE_FIELDS.map((f) => (
          <Row key={f.key} label={f.label}>
            <NumberInput
              value={def.rules?.[f.key]}
              min={f.min}
              max={f.max}
              step={f.step}
              placeholder={String(DEFAULT_RULES[f.key])}
              onChange={(v) => setRule(f.key, v)}
            />
            <span className="text-[11px] font-bold leading-tight text-ink/65">{f.hint}</span>
          </Row>
        ))}
      </div>

      <SectionTitle>村规</SectionTitle>
      <p className="text-xs font-bold">
        常见的玩法变体，写进地图就是这张图的默认玩法；房主开局前还能在大厅改。选「默认」就不写进文件。
      </p>
      <p className="border-3 border-ink bg-brand-yellow px-2.5 py-1.5 text-xs font-black">现在：{buildRuleText(effHr)}。</p>
      <div className="grid grid-cols-2 gap-2.5">
        <Row label="盖房方式">
          <Select
            value={rawHr.buildMode ?? ''}
            onChange={(v) => setHouse('buildMode', v === '' ? undefined : v)}
            options={[
              { value: '', label: `默认（${BUILD_MODE_LABEL[DEFAULT_HOUSE_RULES.buildMode]}）` },
              { value: 'set', label: '集齐同区' },
              { value: 'revisit', label: '踩地升级' },
              { value: 'both', label: '都行' },
            ]}
          />
          <span className="text-[11px] font-bold leading-tight text-ink/65">踩地升级 = 停在自己的地上加盖一级，新手图推荐</span>
        </Row>
        <Row label="踩地最多升到">
          <Select
            value={rawHr.revisitMaxLevel === undefined ? '' : String(rawHr.revisitMaxLevel)}
            onChange={(v) => setHouse('revisitMaxLevel', v === '' ? undefined : Number(v))}
            options={[
              { value: '', label: `默认（${levelLabel(DEFAULT_HOUSE_RULES.revisitMaxLevel)}）` },
              ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: levelLabel(n) })),
            ]}
          />
          <span className="text-[11px] font-bold leading-tight text-ink/65">
            {effHr.buildMode === 'set' ? '盖房方式是「集齐同区」时不起作用' : '只限制踩地加盖，集齐同区照样能盖满'}
          </span>
        </Row>
        {HOUSE_BOOL_FIELDS.map((f) => {
          const raw = rawHr[f.key];
          return (
            <Row key={f.key} label={f.label}>
              <Select
                value={raw === undefined ? '' : raw ? 'on' : 'off'}
                onChange={(v) => setHouse(f.key, v === '' ? undefined : v === 'on')}
                options={[
                  { value: '', label: `默认（${onOff(DEFAULT_HOUSE_RULES[f.key])}）` },
                  { value: 'on', label: '开' },
                  { value: 'off', label: '关' },
                ]}
              />
              <span className="text-[11px] font-bold leading-tight text-ink/65">{f.hint}</span>
            </Row>
          );
        })}
      </div>
    </div>
  );
}
