// 사용법: node src/run.mjs <이전 결과 폴더> <새 결과 폴더> [--full]
// 결과: index.json(목차), items/<출처>-<해시>.json(상품), state.json(수집기 기억)
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { collect } from './collect.mjs';

const [before, out] = process.argv.slice(2), full = process.argv.includes('--full'), now = Date.now();
const load = async name => { try { return JSON.parse(await fs.readFile(path.join(before, name), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const nameOf = (id, s) => `items/${id}-${s.hash}.json`;
const old = await load('index.json'), state = await load('state.json') || {}, previous = {};
for (const [id, s] of Object.entries(old?.sources || {})) previous[id] = { ...s, items: await load(nameOf(id, s)) };

const sources = await collect(previous, { state, now, full });
const rows = Object.entries(sources), count = rows.reduce((n, [, s]) => n + s.items.length, 0);
for (const [id, s] of rows) console.log(`${s.error ? '실패' : '정상'} ${id}: ${s.items.length}개${s.reason ? ' · ' + s.reason : ''}`);
if (!count) { console.error('모든 출처가 비어 있어 기존 현황을 덮어쓰지 않습니다.'); process.exit(1); }

await fs.mkdir(path.join(out, 'items'), { recursive: true });
const index = { at: new Date(now).toISOString(), sources: {} };
let changed = 0;
for (const [id, { items, ...head }] of rows) {
  const text = JSON.stringify(items), hash = createHash('sha256').update(JSON.stringify(head.defaults) + text).digest('hex').slice(0, 16);
  index.sources[id] = { ...head, count: items.length, hash };
  await fs.writeFile(path.join(out, nameOf(id, { hash })), text);
  // 목차를 막 받은 앱이 바로 전 파일을 찾을 수 있으므로 한 세대는 남겨 둔다.
  const last = previous[id];
  if (last && last.hash !== hash) await fs.copyFile(path.join(before, nameOf(id, last)), path.join(out, nameOf(id, last)));
  if (last?.hash !== hash) changed += text.length;
}
await fs.writeFile(path.join(out, 'index.json'), JSON.stringify(index));
await fs.writeFile(path.join(out, 'state.json'), JSON.stringify(state));
console.log(`합계 ${count}개 · 바뀐 출처 ${(changed / 1e6).toFixed(1)}M자 · ${((Date.now() - now) / 1000).toFixed(0)}초`);
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `|출처|결과|개수|\n|---|---|---|\n` + rows.map(([, s]) => `|${s.label}|${s.error ? '실패: ' + s.reason : '정상'}|${s.items.length}|`).join('\n') + '\n');
