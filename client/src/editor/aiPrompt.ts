import type { MapDef, MapIssue } from '@rento/shared/map';
import schemaText from '../../../maps/map.schema.json?raw';

/**
 * A self-contained prompt for any chat AI: format rules, the JSON Schema, the current map
 * and its open issues. The user writes their request in the marked line, pastes the prompt
 * into the AI, then imports the JSON it returns.
 */
export function buildAiPrompt(def: MapDef, issues: MapIssue[]): string {
  const open = issues
    .slice(0, 30)
    .map((i) => `- [${i.severity === 'error' ? '错误' : '提醒'}] ${i.path}：${i.message} 建议：${i.hint}`)
    .join('\n');
  return `你是桌游「Rento Fortune」（多人在线地产大亨）的地图设计助手。请按下面的格式规则和 JSON Schema 修改这张地图。

我的要求：【在这里写你的要求，例如「改成 32 格左右的新手图，加一条有收费站的捷径」】

格式规则（必须遵守）：
1. 坐标 "at": [x, y] 是非负整数网格，x 向右、y 向下；每格坐标不能重复。
2. "routes" 里每条路线是按行进方向排列的格子 id 序列，相邻两格必须上下左右挨着（距离 1）。"loop": true 表示最后一格接回第一格；"twoWay": true 表示两头都能走（玩家不能原地掉头）。
3. 同一个格子出现在两条路线里，就成为岔路口或汇合点。捷径的写法：路线第一格和最后一格都是主路上的格子。
4. 必须正好有一个 "type": "start"；从起点出发要能走到每一格，并且每一格都能走回起点，不能有死路。
5. "property" 必须写 "name" 和 "district"；每个 district 放 2–4 块地。district 的 "tier"（1–8）决定地价和租金，一般沿行进方向逐步升高。
6. 有 "go_to_jail" 就必须有且只有一个 "jail"。地图上有 "chance" / "fate" 格，"decks" 里对应卡组就不能为空；卡牌的 "move_to" 必须指向存在的格子 id。
7. 所有 id 只用小写字母、数字和连字符，例如 "tea-lane"。名称用中文，2–5 个字最好。
8. 不要照搬现实中任何商业桌游的地名、地价或卡牌文字，全部原创。
9. 不需要写价格和租金，留空会按档位自动计算；只有特意调整时才写 "price" / "rent"。
10. 村规写在 "rules.houseRules"：buildMode 为 "set"（集齐同区才能盖，默认）、"revisit"（停在自己的地上加盖一级，适合新手图）或 "both"；revisitMaxLevel 1–5（5 = 酒店）；rentInJail、doubleStartOnLanding、auctionOnDecline 是开关。不改就别写。
11. 卡在路上的地块（海峡、运河、关隘）可以给 "property" 加 "passToll"：有人买下后，别人从这格经过（不停下）要付这么多给地主，集齐全区翻倍。一般 15–40，别给太多格子加。
12. 被路围起来的空地可以加装饰区域 "areas"：{ "id": "med-sea", "name": "地中海", "rect": [x, y, 宽, 高] }，"kind" 可选 "sea"（默认）或 "land"。区域里不能有格子，只影响画面。

${open ? `当前地图还有这些问题，请一并修好：\n${open}\n\n` : ''}JSON Schema：
\`\`\`json
${schemaText.trim()}
\`\`\`

当前地图：
\`\`\`json
${JSON.stringify(def, null, 2)}
\`\`\`

只返回完整的地图 JSON（从 { 开始到 } 结束），不要解释，不要省略任何部分，不要用 "…" 代替内容。
`;
}

/** Pulls a JSON object out of pasted text: tolerates code fences and chatter around it. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* fall through */
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(trimmed.slice(first, last + 1));
  return JSON.parse(trimmed);
}
