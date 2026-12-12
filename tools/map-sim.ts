/**
 * Headless games with the computer players, to judge whether a map plays well (core in shared/sim.ts).
 *
 *   npm run map:sim -- <file.map.json> [--games 200] [--players 4] [--turn-limit 30] [--seed 1] [--json]
 *
 * Reports average rounds, decision rate (share of dice moves with two or more destinations),
 * how games end, seat win rate, landing frequency and rent per district.
 * Exit codes: 0 ok, 1 the map has errors or a game got stuck, 2 usage or I/O problem.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_TURN_LIMIT, TARGET_DECISION_RATE, describeHouseRules, runSimulation, validateMap } from '@rento/shared';
import type { SimOptions, SimReport } from '@rento/shared';

const USAGE = `用法：
  npm run map:sim -- <地图文件.map.json> [--games 200] [--players 4] [--turn-limit ${DEFAULT_TURN_LIMIT}] [--goal 净资产] [--seed 1] [--json]
  --goal 覆盖地图的 rules.goalNetWorth（0 = 不设胜利目标）
  --build-mode set|revisit|both、--revisit-max 1–5 覆盖地图的村规（盖房方式、停留加盖上限）`;

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const mark = (ok: boolean) => (ok ? '达标' : '未达标');

function printReport(r: SimReport): void {
  const out: string[] = [];
  out.push(`地图 ${r.map.name}（${r.map.id}）：${r.map.tiles} 格，${r.map.districts} 区，${r.map.junctions} 个岔路口`);
  const goal = r.options.goal ?? r.map.goalNetWorth;
  out.push(
    `模拟 ${r.games} 局，${r.options.players} 名 AI，轮数上限 ${r.options.turnLimit || '无'}，` +
      `胜利目标 ${goal ? `$${goal}` : '无'}，种子 ${r.options.seed}`
  );
  const rules = describeHouseRules(r.map.houseRules);
  if (rules) out.push(`村规：${rules}`);
  if (r.stuck) out.push(`卡死 ${r.stuck} 局：${r.errors.join('；')}`);
  out.push('');
  out.push(`决策率        ${pct(r.decisionRate)}（目标 ≥ ${pct(TARGET_DECISION_RATE)}，${mark(r.targets.decisionRate)}）；有选择时平均 ${r.avgOptionsWhenChoosing.toFixed(2)} 个落点`);
  out.push(`平均轮数      ${r.avgRounds.toFixed(1)}（中位数 ${r.medianRounds}），平均 ${r.avgTurns.toFixed(0)} 个回合`);
  out.push(
    `结束方式      破产决出 ${pct(r.endByBankruptcy)}，达到目标 ${pct(r.endByGoal)}，到轮数上限 ${pct(r.endByTurnLimit)}`
  );
  out.push(`破产          平均每局 ${r.avgBankruptcies.toFixed(2)} 人，${pct(r.gamesWithBankruptcy)} 的对局有人破产`);
  out.push(`租金与过路费  平均每局租金 $${r.avgRentPerGame}，过路费 $${r.avgTollsPerGame}`);
  out.push(`胜负差距      赢家平均握有全场 ${pct(r.avgWinnerShare)} 的净资产（${r.options.players} 人平分为 ${pct(1 / r.options.players)}）`);
  out.push(`交易          平均每局提出 ${r.avgTradesProposed.toFixed(1)} 次，成交 ${r.avgTradesAccepted.toFixed(1)} 次；同时集齐的区最多 ${r.avgMonopolies.toFixed(1)} 个，终局房屋 ${r.avgHousesAtEnd.toFixed(1)} 栋`);
  out.push(`座位胜率      ${r.seatWinRate.map((w, i) => `${i + 1} 号 ${pct(w)}`).join('，')}`);
  out.push('');
  out.push('落点频率最高：');
  for (const t of r.landing.slice(0, 8)) out.push(`  ${pct(t.share).padStart(6)}  ${t.name}（${t.id}，${t.type}）`);
  out.push('落点频率最低：');
  for (const t of r.landing.slice(-8).reverse()) out.push(`  ${pct(t.share).padStart(6)}  ${t.name}（${t.id}，${t.type}）`);
  out.push('');
  out.push(`各区租金（每局平均）：${mark(r.targets.noColdDistrict)}`);
  for (const g of r.rentByGroup) {
    out.push(`  ${g.name.padEnd(8, '　')} ${String(g.lots).padStart(2)} 块  $${String(g.rentPerGame).padStart(5)}  ${pct(g.share).padStart(6)}${g.cold ? '  冷门' : ''}`);
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

function parseArgs(argv: string[]): { file: string; opts: SimOptions; json: boolean } {
  let file = '';
  const opts: SimOptions = { games: 200, players: 4, turnLimit: DEFAULT_TURN_LIMIT, seed: 1 };
  let json = false;
  const num = (v: string | undefined, name: string, min: number, max: number) => {
    const x = Number(v);
    if (!Number.isInteger(x) || x < min || x > max) {
      process.stderr.write(`${name} 需要 ${min}–${max} 的整数\n${USAGE}\n`);
      process.exit(2);
    }
    return x;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--games') opts.games = num(argv[++i], '--games', 1, 100_000);
    else if (a === '--players') opts.players = num(argv[++i], '--players', 2, 6);
    else if (a === '--turn-limit') opts.turnLimit = num(argv[++i], '--turn-limit', 0, 1000);
    else if (a === '--seed') opts.seed = num(argv[++i], '--seed', 0, 2 ** 31);
    else if (a === '--goal') opts.goal = num(argv[++i], '--goal', 0, 10_000_000);
    else if (a === '--revisit-max') opts.houseRules = { ...opts.houseRules, revisitMaxLevel: num(argv[++i], '--revisit-max', 1, 5) };
    else if (a === '--build-mode') {
      const mode = argv[++i];
      if (mode !== 'set' && mode !== 'revisit' && mode !== 'both') {
        process.stderr.write(`--build-mode 只能是 set、revisit 或 both\n${USAGE}\n`);
        process.exit(2);
      }
      opts.houseRules = { ...opts.houseRules, buildMode: mode };
    }
    else if (a.startsWith('-')) {
      process.stderr.write(`未知参数 ${a}\n${USAGE}\n`);
      process.exit(2);
    } else file = a;
  }
  if (!file) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(2);
  }
  return { file, opts, json };
}

function main(): void {
  const { file, opts, json } = parseArgs(process.argv.slice(2));
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    process.stderr.write(`读取失败：${(err as Error).message}\n`);
    process.exit(2);
  }
  const result = validateMap(raw);
  if (!result.compiled) {
    process.stderr.write(`地图有 ${result.errorCount} 个错误，先运行 npm run map:check -- ${file}\n`);
    process.exit(1);
  }
  const report = runSimulation(result.compiled, opts);
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else printReport(report);
  process.exit(report.stuck ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
