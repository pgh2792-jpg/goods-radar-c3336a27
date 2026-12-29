// 온라인몰. 매시간은 새 상품만, 6시간마다 전체 목록을 다시 받아 품절·종료 상품을 뺀다.
import { page, json, pool, clean, https, workOf, notGoods, OTHER, slim, iso } from './lib.mjs';
import { DAEWON_CLIENT } from './config.mjs';

const FULL_EVERY = 5.5 * 3600000;
const needFull = (old, ctx) => ctx.full || !old.items.length || !(ctx.now - Date.parse(old.checked) < FULL_EVERY);

// 새로 본 상품은 덮어쓰고, 새로 품절된 상품은 뺀다. 못 본 상품은 그대로 둔다.
export function merge(old, seen) {
  const map = new Map(old.items.map(x => [x.id, x]));
  for (const [id, row] of seen) row ? map.set(id, row) : map.delete(id);
  return [...map.values()];
}

const DW = 'https://www.daewonshop.com/product/detail/';
const DWAPI = 'https://shop-api.e-ncp.com';
const DWHEAD = { clientId: DAEWON_CLIENT, version: '1.0', platform: 'PC', Origin: 'https://www.daewonshop.com' };
const NOT_GOODS = /^(소프트웨어|디지털코드|주변기기|만화|유아동|게임 예약판매)$/;
async function daewon(old, ctx) {
  const cats = await json(DWAPI + '/categories', { headers: DWHEAD });
  const skip = new Set(), neutral = new Set();
  for (const top of cats.multiLevelCategories || []) for (const c of [top, ...(top.children || [])]) {
    if (c !== top && NOT_GOODS.test(c.label)) skip.add(String(c.categoryNo));
    if (/한눈에보기/.test(top.label) || c === top) neutral.add(String(c.categoryNo));
  }
  if (!skip.size) throw Error('상품 분류 형식 변경');
  const get = async n => {
    const r = await json(DWAPI + '/products/search?' + new URLSearchParams({ pageSize: '100', pageNumber: String(n), 'order.by': 'RECENT_PRODUCT', 'order.direction': 'DESC' }), { headers: DWHEAD });
    if (!Array.isArray(r.items) || !Number.isInteger(r.totalCount)) throw Error('상품 목록 형식 변경');
    return r;
  };
  const read = p => {
    const id = 'dw' + p.productNo, nos = String(p.displayCategoryNos || '').split('|').filter(x => x && !neutral.has(x));
    if (!p.productName || p.adult || p.isSoldOut || p.saleStatusType !== 'ONSALE' || (nos.length && nos.every(x => skip.has(x)))) return [id, null];
    const title = clean(p.productName);
    if (notGoods(title)) return [id, null];
    const row = { id, title, ip: workOf(title, p.brandName) || OTHER, url: DW + p.productNo, price: Number(p.salePrice) - Number(p.immediateDiscountAmt || 0) || undefined, status: p.canAddToCart ? '주문 가능' : '판매처 등록', image: https(p.listImageUrls?.[0], DW), published: p.registerYmdt?.slice(0, 10) };
    if (p.salePeriodType === 'REGULAR') row.policy = '상시 판매';
    else if (p.salePeriodType === 'PERIOD' && /^20\d\d-/.test(p.saleEndYmdt || '')) { row.policy = '기간 한정'; row.end = p.saleEndYmdt.slice(0, 10); row.closeAt = p.saleEndYmdt.replace(' ', 'T') + '+09:00'; }
    return [id, slim(row)];
  };
  const first = await get(1), seen = new Map(first.items.map(read));
  const full = needFull(old, ctx), total = Math.ceil(first.totalCount / 100), last = full ? total : Math.min(3, total);
  await pool(Array.from({ length: last - 1 }, (_, i) => i + 2), 3, async n => { for (const p of (await get(n)).items) seen.set(...read(p)); });
  if (!full) return { items: merge(old, seen), full: false };
  // 넘기는 동안 상품이 추가되면 몇 개가 겹칠 수 있지만, 크게 모자라면 불완전한 목록이다.
  if (seen.size < first.totalCount * 0.97) throw Error(`상품 목록이 일부만 도착 ${seen.size}/${first.totalCount}`);
  return { items: [...seen.values()].filter(Boolean), full: true };
}

const ANI = 'https://www.animate-onlineshop.co.kr/goods/';
async function animate(old, ctx) {
  const get = async n => {
    const html = (await page(ANI + 'goods_search.php?' + new URLSearchParams({ keyword: '', pageNum: '96', sort: 'date', page: String(n) }), { timeout: 30000 })).replace(/<!--[\s\S]*?-->/g, '');
    const total = Number(html.match(/검색결과\s*([\d,]+)개/)?.[1].replaceAll(',', ''));
    const rows = [...html.matchAll(/<li class="goodsitem[^"]*"[^>]*>([\s\S]*?)<\/li>/g)].map(([, b]) => {
      const no = b.match(/goodsNo=(\d+)/)?.[1], title = clean(b.match(/<strong class="item_name">([\s\S]*?)<\/strong>/)?.[1]);
      if (!no || !title) throw Error('상품 목록 형식 변경');
      if (/soldout_icon|class="item_soldout"|alt="[^"]*품절[^"]*"/i.test(b) || notGoods(title)) return ['an' + no, null];
      const reserve = /예약상품/.test(b);
      return ['an' + no, slim({ id: 'an' + no, title, ip: workOf(title) || OTHER, url: ANI + 'goods_view.php?goodsNo=' + no, price: Number(clean(b.match(/<strong class="item_price">([\s\S]*?)<\/strong>/)?.[1]).replace(/\D/g, '')) || undefined, status: reserve ? '예약 판매' : '판매처 등록', policy: reserve ? '기간 한정' : undefined, image: https(b.match(/class="item_photo_box"[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1], ANI) })];
    });
    return { total, rows };
  };
  const first = await get(1);
  if (!first.total || !first.rows.length) throw Error('상품 목록 형식 변경');
  const seen = new Map(first.rows), full = needFull(old, ctx), total = Math.ceil(first.total / 96), last = full ? total : Math.min(3, total);
  await pool(Array.from({ length: last - 1 }, (_, i) => i + 2), 3, async n => { for (const [id, row] of (await get(n)).rows) seen.set(id, row); });
  if (full && seen.size < first.total * 0.97) throw Error(`상품 목록이 일부만 도착 ${seen.size}/${first.total}`);
  const items = full ? [...seen.values()].filter(Boolean) : merge(old, seen);
  await deadlines(items, ctx, full);
  return { items, full };
}
// 예약 마감 시각은 상세 페이지에만 있어서, 오래 확인하지 않은 것부터 조금씩 본다.
// 알아낸 마감 시각은 state에 남겨, 마감된 상품이 전체 점검 때 되살아나지 않게 한다.
export async function deadlines(items, ctx, full, read = url => page(url, { tries: 1 })) {
  const log = ctx.state.aniDetail ||= {}, live = new Set(items.map(x => x.id));
  if (full) for (const id of Object.keys(log)) if (!live.has(id)) delete log[id];
  const due = items.filter(x => x.status === '예약 판매').sort((a, b) => (log[a.id]?.t || 0) - (log[b.id]?.t || 0) || b.id.localeCompare(a.id)).slice(0, 100);
  await pool(due, 2, async row => {
    try {
      const t = clean(await read(row.url)).match(/(20\d\d)년\s*(\d{1,2})월\s*(\d{1,2})일\s*(?:\([^)]*\)\s*)?(\d\d):(\d\d)\s*까지/);
      log[row.id] = slim({ t: Math.floor(ctx.now / 1000), close: t && `${iso(t[1], t[2], t[3])}T${t[4]}:${t[5]}:00+09:00` });
    } catch { /* 다음 차례에 다시 확인 */ }
  });
  for (const row of items) {
    delete row.end; delete row.closeAt;
    const close = row.status === '예약 판매' && log[row.id]?.close;
    if (close) { row.closeAt = close; row.end = close.slice(0, 10); }
  }
}

const base = { kind: '온라인', region: '온라인', place: '온라인몰', policy: '기간 미공개', imageKind: '상품 사진' };
export default [
  { id: 'daewonCatalog', label: '대원샵', online: true, defaults: base, read: daewon },
  { id: 'animate', label: '애니메이트코리아', online: true, defaults: base, read: animate },
];
