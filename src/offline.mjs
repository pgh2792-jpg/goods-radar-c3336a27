// 매장·팝업·행사. 행사 주소를 고정하지 않고 목록에서 새 행사를 찾아낸다.
import { page, json, pool, clean, lines, https, period, eventPeriod, eventPlace, regionOf, onlyRegion, workOf, isGoods, today, slim, priceOf, DAY, UNKNOWN, OTHER } from './lib.mjs';

const POP = 'https://www.popcondplay.com';
const day = (ctx, back) => today(ctx.now - back * DAY);
const meta = (html, name) => clean(html.match(new RegExp(`<meta property="og:${name}" content="([^"]*)"`))?.[1]);
const EVENTS = /팝업|전시|행사|카페/;

// 상세 페이지는 하루 한 번만 다시 읽고, 읽은 결과는 state에 남긴다.
async function details(cache, wanted, ctx, limit, read) {
  const keys = new Set(wanted.map(x => x.key));
  for (const k of Object.keys(cache)) if (!keys.has(k)) delete cache[k];
  const due = wanted.filter(x => !(ctx.now - (cache[x.key]?.t || 0) < DAY)).sort((a, b) => (cache[a.key]?.t || 0) - (cache[b.key]?.t || 0)).slice(0, limit);
  let failed = 0;
  await pool(due, 3, async x => { try { cache[x.key] = { t: ctx.now, ...(await read(x)) }; } catch { failed++; } });
  if (due.length && failed === due.length) throw Error('상세 안내 확인 지연');
}

async function popcond(old, ctx) {
  const html = await page(POP + '/ip/calendar');
  const raw = html.match(/const ranges = (\[[\s\S]*?\]);\s*\n/)?.[1];
  if (!raw) throw Error('일정표 형식 변경');
  const list = JSON.parse(raw).filter(x => /^\/ip\/news\/view\/\d+$/.test(x.href) && /팝업|전시|행사|카페|매장|신상품|한정굿즈|이벤트/.test(x.subj) && x.date >= day(ctx, EVENTS.test(x.subj) ? 150 : 30));
  if (!list.length) throw Error('일정표가 비어 있음');
  const uniq = [...new Map(list.map(x => [x.href, { ...x, key: x.href.split('/').pop() }])).values()];
  const cache = ctx.state.pop ||= {};
  await details(cache, uniq, ctx, 150, async x => {
    const h = await page(POP + x.href), all = lines(h), cut = all.findIndex(r => /소식\s*더보기|내가 구독한 IP|아쉬워요/.test(r));
    const at = all.findIndex(r => /20\d\d\.\d\d\.\d\d \d\d:\d\d/.test(r)), rows = all.slice(Math.max(0, at), cut > at ? cut : undefined);
    const title = meta(h, 'title');
    if (!title || at < 0) throw Error('본문 형식 변경');
    const name = at > 0 ? all[at - 1] : '', place = eventPlace(rows);
    return { title, image: https(meta(h, 'image'), POP), place, region: regionOf(place, title) === UNKNOWN ? onlyRegion(rows.join(' ')) : regionOf(place, title), ip: workOf(title, name, rows.join(' ')) || OTHER, ...(eventPeriod(rows.slice(1), x.date) || {}) };
  });
  return { items: uniq.filter(x => cache[x.key]).flatMap(x => {
    const { t, ...d } = cache[x.key], event = EVENTS.test(x.subj);
    // 기간이 안 적힌 행사 소식은 60일, 입고·신상품 소식은 30일까지만 보여준다.
    if (!d.end && x.date < day(ctx, event ? 60 : 30)) return [];
    return [slim({ id: 'pc' + x.key, ...d, place: d.place || '팝콘D플레이', kind: event && d.end ? '팝업' : '매장 공지', status: event && !d.end ? '기간은 원문 확인' : '공식 공지', policy: d.end ? '기간 한정' : undefined, published: x.date, url: POP + x.href })];
  }) };
}

async function reserve(old, ctx) {
  const html = await page(POP + '/reserve'), ids = [...new Set([...html.matchAll(/\/reserve\/view\/(\d+)/g)].map(m => m[1]))];
  if (!ids.length && !/reserve-container/.test(html)) throw Error('예약 목록 형식 변경');
  const rows = await pool(ids, 2, async id => {
    const url = `${POP}/reserve/view/${id}`, h = await page(url);
    const info = Object.fromEntries([...h.matchAll(/<dt[^>]*>([\s\S]{0,60}?)<\/dt>\s*<dd[^>]*>([\s\S]{0,400}?)<\/dd>/g)].map(m => [clean(m[1]), clean(m[2])]));
    const title = meta(h, 'title'), time = period(info['기간'] || '', today(ctx.now)) || eventPeriod(lines(h), today(ctx.now));
    if (!title) return null;
    const place = info['장소'];
    return slim({ id: 'pr' + id, title: title.replace(/^\[[^\]]+\]\s*/, ''), image: https(meta(h, 'image'), POP), ip: workOf(title) || OTHER, kind: place ? '팝업' : '매장 공지', place: place || '팝콘D플레이 예약', region: regionOf(place, title), status: '사전 예약', policy: '기간 한정', ...time, url });
  });
  return { items: rows.filter(Boolean) };
}

const HY = 'https://www.ehyundai.com/newPortal/SN/';
const HYBRANCH = { B00140000: '더현대 서울', B00146000: '더현대 대구', B00121000: '압구정본점', B00122000: '무역센터점', B00126000: '천호점', B00127000: '신촌점', B00141000: '미아점', B00142000: '목동점', B00143000: '중동점', B00145000: '킨텍스점', B00148000: '판교점', B00129000: '울산점', B00147000: '충청점', B00124000: '커넥트현대 부산', B00179000: '커넥트현대 청주', B00172000: '아울렛 김포점', B00174000: '아울렛 송도점', B00177000: '아울렛 대전점', B00178000: '아울렛 남양주 SPACE 1', B00173000: '아울렛 동대문점', B00171000: '아울렛 가산점', B00175000: '아울렛 가든파이브점', B00176000: '아울렛 대구점' };
async function hyundai(old, ctx) {
  const codes = ctx.state.hy ||= {}, items = [], missed = [];
  await pool(Object.entries(HYBRANCH), 3, async ([branch, name]) => {
    try {
      codes[branch] ||= (await page(HY + 'SN_0101000.do?branchCd=' + branch)).match(/curtMblDmCd\s*=\s*["']([^"']+)/)?.[1];
      if (!codes[branch]) throw Error('지점 식별자 없음');
      for (let n = 1, pages = 1; n <= pages && n <= 5; n++) {
        const { result } = await json(HY + 'GetCmsContentsAJX.do?' + new URLSearchParams({ apiID: 'ifAppHdcms012', param: `mblDmCd=${codes[branch]}&evntCrdTypeCd=01&pageSize=50&page=${n}` }));
        if (String(result?.result) !== '200') throw Error('행사 목록 응답 지연');
        pages = result.pageCount || 1;
        for (const e of result.items || []) {
          const title = clean(e.evntCrdNm).replace(/^\[POP-UP STORE\]\s*/i, '');
          if (!isGoods(title)) continue;
          const d = s => /^20\d{6}/.test(s || '') ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : undefined;
          const floor = e.evntFlrCd?.label !== '미입력' ? e.evntFlrCd?.label : '', place = `현대백화점 ${name} ${clean(e.evntPlceNm || floor || '')}`.trim();
          items.push(slim({ id: 'hy' + e.evntCrdCd, title, ip: workOf(title) || OTHER, kind: '팝업', region: regionOf(name), place, status: '행사 안내', policy: '기간 한정', start: d(e.expsEvntStartDt) || d(e.evntStrtDt), end: d(e.expsEvntEndDt) || d(e.evntEndDt), image: https(e.imgPath2 && 'https://imgprism.ehyundai.com/' + e.imgPath2), imageKind: '행사 이미지', url: HY + `SN_0201000.do?branchCd=${branch}&evntCrdCd=${e.evntCrdCd}` }));
        }
      }
    } catch { delete codes[branch]; missed.push(branch); }
  });
  if (missed.length > Object.keys(HYBRANCH).length / 2) throw Error('지점 행사 확인 지연');
  // 행사 페이지에 대표 상품이 실려 있으면 상품도 함께 보여준다.
  const goods = await pool(items, 3, async row => {
    try {
      return [...(await page(row.url)).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<img class="p_productImg" src="([^"]+)"[^>]*>[\s\S]*?<dd class="p_productNm"[^>]*>([\s\S]*?)<\/dd>[\s\S]*?<dd class="p_productPrc"[^>]*>([\s\S]*?)<\/dd>/g)].slice(0, 30).flatMap(m => {
        const title = clean(m[2]);
        if (!title || title.startsWith('(')) return [];
        return slim({ ...row, id: row.id + '-' + title, title, ip: workOf(title, row.title) || OTHER, image: https(m[1], row.url), imageKind: '상품 사진', price: priceOf(m[3]), status: '행사 출품', note: row.title });
      });
    } catch { return []; }
  });
  // 이번에 응답이 없던 지점은 이전 기록을 유지한다.
  const kept = old.items.filter(x => missed.some(b => x.url.includes('branchCd=' + b)));
  return { items: [...kept, ...items, ...goods.flat()] };
}

const AK = 'https://www.akplaza.com/board/event/';
async function akplaza() {
  const html = (await pool([1, 2, 3], 2, n => page(AK + 'list?page=' + n))).join('\n'), blocks = html.split(/<div class="posts-item"/).slice(1);
  if (!blocks.length) throw Error('행사 목록 형식 변경');
  return { items: blocks.flatMap(b => {
    const no = b.match(/view\((\d+)\)/)?.[1], title = clean(b.match(/class="posts-name"[^>]*>([\s\S]*?)<\/a>/)?.[1]), summary = clean(b.match(/class="posts-summary"[^>]*>([\s\S]*?)<\/p>/)?.[1]), branch = clean(b.match(/badge-name">([^<]*)/)?.[1]);
    if (!no || !title || !isGoods(title + ' ' + summary)) return [];
    return [slim({ id: 'ak' + no, title, ip: workOf(title, summary) || OTHER, kind: '팝업', region: regionOf(branch), place: 'AK플라자 ' + branch, status: '행사 안내', policy: '기간 한정', ...period(clean(b.match(/class="body">([\s\S]*?)<\/span>/)?.[1])), image: https(b.match(/<img src="([^"]+)"/)?.[1], AK), imageKind: '행사 이미지', url: `${AK}view?eventKind=&seq=${no}` })];
  }) };
}

const ANI = 'https://www.animate-onlineshop.co.kr/board/';
async function animateStores(old, ctx) {
  const html = await page(ANI + 'list.php?bdId=event&period=current'), blocks = html.split(/<div class="event_cont">/).slice(1);
  if (!blocks.length && !/event_list/.test(html)) throw Error('매장 행사 목록 형식 변경');
  const list = blocks.map(b => ({ key: b.match(/gd_btn_view\('event',\s*(\d+)/)?.[1], title: clean(b.match(/<strong>([\s\S]*?)<\/strong>/)?.[1]), image: https(b.match(/<img src="([^"]+)"/)?.[1], ANI), time: period(clean(b.match(/이벤트기간<\/strong>([\s\S]*?)<\/span>/)?.[1])) })).filter(x => x.key && x.title);
  const cache = ctx.state.aniEvent ||= {};
  await details(cache, list, ctx, 30, async x => {
    const rows = lines(await page(`${ANI}view.php?bdId=event&sno=${x.key}`)), at = rows.findIndex(r => /개최\s*(장소|점포)|실시\s*(점포|매장)|대상\s*(점포|매장)/.test(r));
    const text = at < 0 ? '' : rows.slice(at, at + 3).join(' ');
    return { stores: [...new Set(text.match(/[가-힣]{2,8}점(?!포)/g) || [])], gift: rows.find(r => /특전/.test(r) && r.length > 8 && !/소진/.test(r))?.slice(0, 80) };
  });
  return { items: list.flatMap(x => {
    const { stores = [], gift } = cache[x.key] || {}, byRegion = new Map();
    for (const s of stores.length ? stores : ['']) { const r = s ? regionOf(s) : UNKNOWN; byRegion.set(r, [...(byRegion.get(r) || []), s]); }
    return [...byRegion].map(([region, names]) => slim({ id: `ae${x.key}-${region}`, title: x.title, ip: workOf(x.title) || OTHER, kind: '매장 공지', region, place: '애니메이트 ' + (names.filter(Boolean).join(' · ') || '매장'), status: '매장 페어', policy: '기간 한정', ...x.time, note: gift, image: x.image, imageKind: '행사 이미지', url: `${ANI}view.php?bdId=event&sno=${x.key}` }));
  }) };
}

const CW = 'https://comicw.net';
async function comicworld(old, ctx) {
  const html = await page(CW + '/c'), all = [...html.matchAll(/<a href="\/c\/(\d+)">(20\d\d-\d\d-\d\d) ([^<]+)<\/a>/g)].map(m => ({ key: m[1], date: m[2], title: clean(m[3]) }));
  if (!all.length) throw Error('행사 달력 형식 변경');
  const list = all.filter(x => x.date >= day(ctx, 60) && !/내한|콘서트|concert|live\b|라이브|tour|투어|팬\s*미팅|fan\s*meeting/i.test(x.title));
  const cache = ctx.state.cw ||= {};
  await details(cache, list, ctx, 60, async x => {
    const h = await page(`${CW}/c/${x.key}`), rows = lines(h), from = rows.findIndex(r => /행사 캘린더/.test(r)), body = rows.slice(from + 1, from + 40);
    const time = body.map(r => period(r, x.date)).find(p => p?.start === x.date);
    const i = body.findIndex(r => /^(장소|위치|지역)(\s|[:：]|$)/.test(r)), place = i < 0 ? eventPlace(body) : (body[i].replace(/^(장소|위치|지역)\s*[:：]?\s*/, '') || body[i + 1]);
    return { place: place?.slice(0, 60), region: regionOf(place, x.title, body.slice(0, 12).join(' ')), end: time?.end || x.date, image: https(meta(h, 'image'), CW) };
  });
  return { items: list.filter(x => cache[x.key] && cache[x.key].region !== UNKNOWN).map(x => {
    const { t, ...d } = cache[x.key];
    return slim({ id: 'cw' + x.key, title: x.title, ip: workOf(x.title) || OTHER, kind: '행사', ...d, place: d.place || '장소는 원문 확인', start: x.date, status: '행사 일정', policy: '기간 한정', imageKind: '행사 이미지', url: `${CW}/c/${x.key}` });
  }) };
}

const UFO = 'https://www.ufotable.com/koreacafe/event.html';
async function ufotable(old, ctx) {
  const html = (await page(UFO)).replace(/<!--[\s\S]*?-->/g, ''), parts = html.split(/<div id="event\d+"/).slice(1);
  if (!parts.length && !/event|이벤트/i.test(html)) throw Error('매장 행사 형식 변경');
  return { items: parts.flatMap(b => {
    const menu = [...b.matchAll(/<dt[^>]*>([^<]{4,60})/g)].map(m => clean(m[1])), time = b.match(/개최 기간\s*:?\s*([^<]+)/)?.[1];
    const span = time && period(time, today(ctx.now)), heading = menu.length ? menu.slice(0, 2).join(' · ') + ' 특전' : '';
    if (!heading || !span) return [];
    return [slim({ id: `ufo-${span.start}-${heading}`, title: heading, ip: workOf(heading, clean(b)) || OTHER, kind: '매장 공지', region: '서울', place: '유포테이블 카페 홍대점', status: '매장 행사', policy: '기간 한정', ...span, image: https(b.match(/<img[^>]+src="([^"]+)"/)?.[1], UFO), imageKind: '행사 이미지', url: UFO })];
  }) };
}

async function newswire(old, ctx) {
  const seen = new Map(old.items.map(x => [x.id, x]));
  let ok = 0;
  await pool(['all', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3, async id => {
    try {
      const xml = await page('https://api.newswire.co.kr/rss/' + (id === 'all' ? 'all' : 'region/' + id));
      if (!/<rss\b/i.test(xml)) return;
      ok++;
      for (const [, b] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const tag = t => clean((b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, ''));
        const title = tag('title'), text = title + ' ' + tag('description').replace(/^.*?--\(뉴스와이어\)--/, ''), url = tag('link'), no = url.match(/^https:\/\/www\.newswire\.co\.kr\/newsRead\.php\?.*no=(\d+)/)?.[1], date = Date.parse(tag('pubDate'));
        if (!no || !date || !isGoods(title) || !/팝업|굿즈|스토어|전시|한정판|페스티벌/.test(text)) continue;
        seen.set('wire' + no, slim({ id: 'wire' + no, title, ip: workOf(text) || OTHER, kind: '지역 소식', region: regionOf(title, text), place: '뉴스와이어', status: '보도 자료', published: today(date), note: '보도에 언급된 행사 · 일정과 재고는 원문 확인', url }));
      }
    } catch { /* 다른 지역 목록은 계속 확인 */ }
  });
  if (!ok) throw Error('보도자료 확인 지연');
  return { items: [...seen.values()].filter(x => x.published >= day(ctx, 60)) };
}

const D = { imageKind: '공지 이미지', policy: '기간 미공개' };
export default [
  { id: 'popcond', label: '팝콘D플레이', defaults: D, read: popcond },
  { id: 'reserve', label: '팝콘D플레이 예약', defaults: D, read: reserve },
  { id: 'hyundai', label: '현대백화점', defaults: D, read: hyundai },
  { id: 'akplaza', label: 'AK플라자', defaults: D, read: akplaza },
  { id: 'animateStores', label: '애니메이트 매장', defaults: D, read: animateStores },
  { id: 'comicworld', label: '코믹월드 행사 달력', defaults: D, read: comicworld },
  { id: 'ufotable', label: '유포테이블 카페', defaults: D, read: ufotable },
  { id: 'newswire', label: '뉴스와이어', defaults: D, read: newswire },
];
