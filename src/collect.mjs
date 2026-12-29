// 모든 출처를 모아 하나의 현황으로 만든다. 한 곳이 실패해도 그곳의 이전 기록만 유지한다.
import { today, DAY } from './lib.mjs';
import online from './online.mjs';
import offline from './offline.mjs';

export const sources = [...online, ...offline];

// 끝난 행사는 앱의 '종료 포함'에서 볼 수 있게 7일만 남기고 지운다. 온라인 상품은 바로 뺀다.
export function expire(items, isOnline, now) {
  const limit = today(now - 7 * DAY);
  return items.filter(x => {
    if (isOnline) return !(x.closeAt ? Date.parse(x.closeAt) <= now : x.end && x.end < today(now));
    return !(x.end && x.end < limit);
  });
}

export async function collect(previous = {}, { state = {}, now = Date.now(), full = false, list = sources } = {}) {
  const result = {};
  await Promise.all(list.map(async s => {
    const saved = previous[s.id], old = { checked: saved?.checked, items: saved?.items || [] }, stamp = new Date(now).toISOString();
    const head = { label: s.label, defaults: s.defaults };
    try {
      const got = await s.read(old, { state, now, full });
      // 앱이 읽지 못할 가격은 지운다. 값 하나 때문에 그 출처 전체가 안 보이는 일을 막는다.
      for (const x of got.items) if (!(Number.isInteger(x.price) && x.price > 0 && x.price < 1e8)) delete x.price;
      const items = expire([...new Map(got.items.map(x => [x.id, x])).values()], s.online, now).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      // 온라인몰 목록이 갑자기 반 넘게 줄면 사이트 이상일 가능성이 커서 이전 기록을 지킨다.
      if (s.online && old.items.length > 200 && items.length < old.items.length / 2) throw Error(`상품 수 급감 ${old.items.length}→${items.length}`);
      // 온라인의 확인 시각은 품절까지 다시 확인한 전체 점검 시각이다.
      result[s.id] = { ...head, checked: s.online && got.full === false ? old.checked : stamp, error: false, items };
    } catch (e) {
      result[s.id] = { ...head, checked: old.checked, error: true, reason: String(e.message).slice(0, 100), items: expire(old.items, s.online, now) };
    }
  }));
  return Object.fromEntries(list.map(s => [s.id, result[s.id]]));
}
