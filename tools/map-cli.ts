/**
 * Map tools for people and AI agents.
 *
 *   npm run map:check  -- <file.map.json> [--json]
 *   npm run map:render -- <file.map.json> [-o out.png] [--scale 1.5]
 *
 * Exit codes: 0 ok, 1 map has errors (check only), 2 usage or I/O problem.
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateMap } from '../shared/map/index.js';
import type { MapIssue, MapValidationResult } from '../shared/map/index.js';
import { lineForPath, locateJsonPaths } from './json-locate.js';
import { renderMapSvg } from './map-render.js';

const USAGE = `用法：
  npm run map:check  -- <地图文件.map.json> [--json]
  npm run map:render -- <地图文件.map.json> [-o 输出.png] [--scale 1.5]`;

const color = process.stdout.isTTY
  ? {
      red: (s: string) => `\x1b[31m${s}\x1b[0m`,
      yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
      green: (s: string) => `\x1b[32m${s}\x1b[0m`,
      dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
      bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
    }
  : { red: (s: string) => s, yellow: (s: string) => s, green: (s: string) => s, dim: (s: string) => s, bold: (s: string) => s };

interface Loaded {
  file: string;
  raw: unknown;
  result: MapValidationResult;
  lines: Map<string, number>;
}

function fail(message: string, code = 2): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function load(file: string, asJson: boolean): Loaded {
  if (!fs.existsSync(file)) fail(`找不到文件：${file}`);
  const textContent = fs.readFileSync(file, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(textContent);
  } catch (err) {
    const message = (err as Error).message;
    if (asJson) {
      process.stdout.write(
        `${JSON.stringify(
          {
            file,
            ok: false,
            errorCount: 1,
            warningCount: 0,
            issues: [
              {
                severity: 'error',
                code: 'INVALID_JSON',
                path: '$',
                message: `JSON 语法错误：${message}`,
                hint: '检查报错位置附近的逗号、引号和括号；JSON 不允许注释和末尾多余的逗号。',
              },
            ],
          },
          null,
          2
        )}\n`
      );
      process.exit(1);
    }
    fail(`${color.red('✖ JSON 语法错误')}：${message}\n  → 修复：检查报错位置附近的逗号、引号和括号；JSON 不允许注释和末尾多余的逗号。`, 1);
  }
  return { file, raw, result: validateMap(raw), lines: locateJsonPaths(textContent) };
}

function stats(result: MapValidationResult) {
  const c = result.compiled;
  if (!c) return null;
  const count = (type: string) => c.tiles.filter((t) => t.type === type).length;
  return {
    tiles: c.tiles.length,
    properties: count('property'),
    transit: count('transit'),
    utilities: count('utility'),
    districts: c.districts.length,
    routes: result.map?.routes.length ?? 0,
    junctions: c.junctionIds,
    merges: c.mergeIds,
    startId: c.startId,
    jailId: c.jailId,
  };
}

function withLine(issue: MapIssue, lines: Map<string, number>) {
  return { ...issue, line: lineForPath(lines, issue.path) ?? null };
}

function printHuman({ file, result, lines }: Loaded): void {
  const out: string[] = [];
  out.push(color.bold(`检查 ${file}`));
  const sorted = [...result.issues].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1
  );
  for (const issue of sorted) {
    const line = lineForPath(lines, issue.path);
    const tag = issue.severity === 'error' ? color.red('✖ 错误') : color.yellow('⚠ 警告');
    out.push(`${tag} ${color.bold(issue.code)}  ${issue.path}${line ? color.dim(`（第 ${line} 行）`) : ''}`);
    out.push(`    ${issue.message}`);
    out.push(`    → 修复：${issue.hint}`);
  }
  if (result.errorCount === 0) {
    out.push(color.green(`✔ 通过：0 个错误，${result.warningCount} 个警告`));
  } else {
    out.push(color.red(`✖ 未通过：${result.errorCount} 个错误，${result.warningCount} 个警告`));
  }
  const s = stats(result);
  if (s) {
    out.push(
      `统计：${s.tiles} 格（${s.properties} 地产 · ${s.transit} 车站 · ${s.utilities} 公用事业）· ${s.districts} 个区 · ${s.routes} 条路线`
    );
    out.push(`      岔路口：${s.junctions.join('、') || '无'}；汇合点：${s.merges.join('、') || '无'}`);
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

function parseArgs(argv: string[]) {
  const args = { command: argv[0], file: '', json: false, out: '', scale: 1.5 };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '-o' || a === '--out') args.out = argv[++i] ?? '';
    else if (a === '--scale') args.scale = Number(argv[++i]);
    else if (a.startsWith('-')) fail(`未知参数：${a}\n${USAGE}`);
    else if (!args.file) args.file = a;
    else fail(`多余参数：${a}\n${USAGE}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || (args.command !== 'check' && args.command !== 'render')) fail(USAGE);

  if (args.command === 'check') {
    const loaded = load(args.file, args.json);
    if (args.json) {
      const { result, lines, file } = loaded;
      process.stdout.write(
        `${JSON.stringify(
          {
            file,
            ok: result.ok,
            errorCount: result.errorCount,
            warningCount: result.warningCount,
            issues: result.issues.map((i) => withLine(i, lines)),
            stats: stats(result),
          },
          null,
          2
        )}\n`
      );
    } else {
      printHuman(loaded);
    }
    process.exit(loaded.result.errorCount > 0 ? 1 : 0);
  }

  // render
  const loaded = load(args.file, false);
  if (!Number.isFinite(args.scale) || args.scale <= 0) fail('--scale 必须是正数');
  const base = args.file.replace(/\.map\.json$|\.json$/i, '');
  const pngPath = args.out || `${base}.preview.png`;
  const svgPath = pngPath.replace(/\.png$/i, '') + '.svg';
  const svg = renderMapSvg(loaded.raw, loaded.result);
  fs.mkdirSync(path.dirname(path.resolve(pngPath)), { recursive: true });
  fs.writeFileSync(svgPath, svg);

  const { Resvg } = await import('@resvg/resvg-js');
  const png = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: args.scale },
    font: { loadSystemFonts: true, defaultFontFamily: 'Hiragino Sans GB' },
  })
    .render()
    .asPng();
  fs.writeFileSync(pngPath, png);

  const { errorCount, warningCount } = loaded.result;
  process.stdout.write(
    `已生成 ${pngPath}（以及 ${svgPath}）\n校验：${errorCount} 个错误，${warningCount} 个警告${
      errorCount ? '（问题格子已用红框标出，运行 map:check 查看详情）' : ''
    }\n`
  );
}

main().catch((err) => fail(`出错了：${(err as Error).stack ?? err}`));
