// 네트워크 없이 도는 검사: 등록·품절·종료·출처 실패가 앱에 올바르게 반영되는지 확인한다.
import assert from 'node:assert/strict';
import { collect, expire } from '../src/collect.mjs';
import { merge, deadlines } from '../src/online.mjs';
import { period, eventPeriod, eventPlace, regionOf, onlyRegion, workOf, notGoods, isGoods, priceOf, UNKNOWN } from '../src/lib.mjs';

const now = Date.parse('2026-12-29T06:00:00Z');
const row = (id, extra = {}) => ({ id, title: id, ...extra });
const source = (read, online = false) => [{ id: 's', label: '시험', online, defaults: {}, read }];
const ids = r => r.s.items.map(x => x.id).join();

// 새 상품은 들어오고, 목록에서 사라진 상품은 빠진다.
let r = await collect({ s: { checked: 'x', items: [row('a'), row('gone')] } }, { now, list: source(async () => ({ items: [row('a'), row('new')] })) });
assert.equal(ids(r), 'a,new'); assert.equal(r.s.error, false);
// 출처가 실패하면 이전 기록과 확인 시각을 지키고 실패로 표시한다.
r = await collect({ s: { checked: 'x', items: [row('a')] } }, { now, list: source(async () => { throw Error('HTTP 503'); }) });
assert.equal(ids(r), 'a'); assert.equal(r.s.error, true); assert.equal(r.s.checked, 'x');
// 실패 중에도 기간이 끝난 상품은 빠진다.
r = await collect({ s: { checked: 'x', items: [row('a', { end: '2026-12-28' }), row('b')] } }, { now, list: source(async () => { throw Error('x'); }, true) });
assert.equal(ids(r), 'b');
// 상품이 갑자기 반 넘게 사라지면 사이트 이상으로 보고 덮어쓰지 않는다.
const many = Array.from({ length: 300 }, (_, i) => row('i' + String(i).padStart(3, '0')));
r = await collect({ s: { checked: 'x', items: many } }, { now, list: source(async () => ({ items: many.slice(0, 100), full: true }), true) });
assert.equal(r.s.items.length, 300); assert.equal(r.s.error, true);
// 새 상품만 본 회차는 전체 점검 시각을 바꾸지 않는다.
r = await collect({ s: { checked: 'before', items: [row('a')] } }, { now, list: source(async () => ({ items: [row('a')], full: false }), true) });
assert.equal(r.s.checked, 'before');
// 품절은 빼고, 이번에 못 본 상품은 유지한다.
const kept = merge({ items: [row('a'), row('b'), row('c')] }, new Map([['a', row('a', { price: 1 })], ['b', null], ['d', row('d')]]));
assert.deepEqual(kept.map(x => x.id), ['a', 'c', 'd']); assert.equal(kept[0].price, 1);
// 예약 마감은 한 번 읽으면 기억해서, 마감된 상품이 전체 점검 때 다시 나타나지 않는다.
const state = {}, reserve = () => [row('r', { status: '예약 판매', url: 'u' })], ctx = { state, now };
let items = reserve(); await deadlines(items, ctx, true, async () => '【예약기간】 2026년 12월 20일 23:59 까지');
assert.equal(items[0].closeAt, '2026-12-20T23:59:00+09:00'); assert.equal(expire(items, true, now).length, 0);
await deadlines([], ctx, false); items = reserve(); await deadlines(items, ctx, true, async () => { throw Error('지연'); });
assert.equal(expire(items, true, now).length, 0);

// 종료 처리: 온라인은 마감 즉시, 행사는 7일 뒤에 지운다. 한국 날짜 기준.
const at = t => Date.parse(t);
assert.equal(expire([row('x', { closeAt: '2026-12-29T15:00:00+09:00', end: '2026-12-29' })], true, at('2026-12-29T05:59:59Z')).length, 1);
assert.equal(expire([row('x', { closeAt: '2026-12-29T15:00:00+09:00', end: '2026-12-29' })], true, at('2026-12-29T06:00:00Z')).length, 0);
assert.equal(expire([row('x', { end: '2026-12-29' })], true, at('2026-12-29T14:59:59Z')).length, 1);
assert.equal(expire([row('x', { end: '2026-12-29' })], true, at('2026-12-29T15:00:00Z')).length, 0);
assert.equal(expire([row('x', { end: '2026-12-22' }), row('y', { end: '2026-12-21' })], false, now).length, 1);

assert.equal(priceOf('<del>59,000원</del> <b>29,500원</b>'), 29500); assert.equal(priceOf('가격 미정'), undefined);
r = await collect({}, { now, list: source(async () => ({ items: [row('a', { price: 5900029500 }), row('b', { price: 9000 })] })) });
assert.deepEqual(r.s.items.map(x => x.price), [undefined, 9000]);

const P = (t, s, e, base) => assert.deepEqual(period(t, base), s && { start: s, end: e }, t);
P('운영 기간 : 2026.12.18(금) ~ 2027.01.24(일)', '2026-12-18', '2027-01-24');
P('2026.12.11(FRI) – 2027.01.10(SUN)', '2026-12-11', '2027-01-10');
P('2027년 1월 2일(토) ~ 2027년 1월 17일(일)', '2027-01-02', '2027-01-17');
P('2027.01.02 00:00 ~ 2027.01.17 23:59', '2027-01-02', '2027-01-17');
P('12월 8일 ~ 1월 10일', '2026-12-08', '2027-01-10', '2026-12-29');
P('12월 8일 ~ 1월 10일', '2026-12-08', '2027-01-10', '2027-01-05');
P('2027. 01. 09 — 01. 10', '2027-01-09', '2027-01-10');
P('9월 16일 ~', null); P('11:00 ~ 22:00', null); P('2026.13.40 ~ 2026.14.41', null);
assert.deepEqual(eventPeriod(['사전예약 2026.11.01 ~ 2026.11.05', '📅 2026.12.11(금) - 2027.01.10(일)'], '2026-11-01'), { start: '2026-12-11', end: '2027-01-10' });
assert.equal(eventPlace(['📍', '장소', '롯데백화점 부산본점 B1F']), '롯데백화점 부산본점 B1F');
assert.equal(eventPlace(['📍 AK PLAZA 홍대 2F 📅 2026']), 'AK PLAZA 홍대 2F');
assert.equal(eventPlace(['매장 : 구매 즉시 교환을 원칙으로']), null);
for (const [t, a] of [['커넥트현대 부산', '부산'], ['더현대 대구', '대구'], ['압구정본점', '서울'], ['충청점', '충북'], ['아울렛 남양주 SPACE 1', '경기'], ['경기도 광주시', '경기'], ['세종문화회관', '서울'], ['고양이의 보은', UNKNOWN], ['도쿄', UNKNOWN]]) assert.equal(regionOf(t), a, t);
assert.equal(onlyRegion('홍대점, 부산점에서 진행'), UNKNOWN); assert.equal(onlyRegion('제주점 한정'), '제주');
assert.equal(workOf('먼작귀 키링'), '치이카와'); assert.equal(workOf('플라워 원피스 잠옷'), null); assert.equal(workOf('원피스 피규어'), '원피스');
for (const t of ['[대원씨아이] 철야의 노래 7권', '【일본서적-코믹스】 주술회전', '[STEAM] 게임']) assert.ok(notGoods(t), t);
for (const t of ['【굿즈-키홀더】 하이큐!!', '[대원씨아이] 주술회전 30권 아크릴 한정판', '[닌텐도] 커비 인형']) assert.ok(!notGoods(t), t);
assert.ok(isGoods('블라인더스 가챠')); assert.ok(!isGoods('골프 클럽 특가전'));
console.log('검사 통과');
