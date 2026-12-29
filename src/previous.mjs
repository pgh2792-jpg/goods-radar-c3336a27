// 사용법: node src/previous.mjs <공개 주소> <받을 폴더>
// 지난 현황을 내려받는다. 첫 실행(404)이 아닌 오류면 멈춰서 기존 현황을 덮어쓰지 않는다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { request } from './lib.mjs';

const [base, dir] = process.argv.slice(2), at = name => base.replace(/\/*$/, '/') + name;
await fs.mkdir(path.join(dir, 'items'), { recursive: true });
let index;
try { index = await (await request(at('index.json?run=' + Date.now()))).text(); }
catch (e) { if (e.message !== 'HTTP 404') throw e; console.log('첫 실행입니다.'); process.exit(0); }
for (const [id, s] of Object.entries(JSON.parse(index).sources)) {
  const name = `items/${id}-${s.hash}.json`;
  await fs.writeFile(path.join(dir, name), await (await request(at(name))).text());
}
await fs.writeFile(path.join(dir, 'state.json'), await (await request(at('state.json?run=' + Date.now()))).text());
await fs.writeFile(path.join(dir, 'index.json'), index);
console.log('지난 현황을 받았습니다.');
