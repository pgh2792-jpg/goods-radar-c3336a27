// 공통 도구: 요청, 글자 정리, 날짜·지역·작품 판별. AI 호출은 없다.
const UA = 'GoodsRadar/2.1 (public merchandise notices)';
export const DAY = 86400000;

const wait = ms => new Promise(r => setTimeout(r, ms));

export async function request(url, { headers = {}, tries = 3, timeout = 20000 } = {}) {
  let last;
  for (let n = 0; n < tries; n++) {
    if (n) await wait(1500 * n);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
      if (res.ok) return res;
      last = Error('HTTP ' + res.status);
      // 4xx는 다시 물어도 같은 답이므로 바로 멈춘다(429 제외).
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = Error(e.cause?.code || e.message);
    }
  }
  throw last;
}
export const page = async (url, options) => (await request(url, options)).text();
export const json = async (url, options) => (await request(url, options)).json();

// 같은 사이트에 한꺼번에 몰리지 않도록 동시 요청 수를 제한한다.
export async function pool(list, size, work) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await work(list[i], i); }
  }));
  return out;
}

export function decode(s = '') {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
const SPACE = /[\s\u2028\u2029\u2800]+/g;
export const clean = (s = '') => decode(s.replace(/<[^>]+>/g, ' ')).replace(SPACE, ' ').trim();
// 줄 단위 의미(기간, 장소)를 살려서 본문을 꺼낸다.
export function lines(html) {
  return decode(html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br[^>]*>|<\/(p|div|li|dd|dt|dl|h\d|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split(/\n/).map(x => x.replace(SPACE, ' ').trim()).filter(Boolean);
}
export function https(raw, base) {
  if (!raw) return undefined;
  try {
    const u = new URL(decode(raw), base);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return undefined;
    u.protocol = 'https:';
    return u.href;
  } catch { return undefined; }
}

export const today = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
export const iso = (y, m, d) => [y, String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-');
const real = s => { const t = new Date(s + 'T00:00:00Z'); return !isNaN(t) && t.toISOString().slice(0, 10) === s; };

const ONE = String.raw`(?:(20\d\d)\s*[.년/-]\s*)?(\d{1,2})\s*[.월/-]\s*(\d{1,2})\s*일?\.?\s*(?:\([^)]{1,12}\))?\s*(?:(?:오전|오후|AM|PM)?\s*\d{1,2}\s*[:시]\s*(?:\d{2})?분?)?`;
const RANGE = new RegExp(String.raw`(?<![\d.])` + ONE + String.raw`\s*[~–—〜-]\s*` + ONE + String.raw`(?!\d)`, 'i');
// 연도가 빠진 날짜는 글이 올라온 날을 기준으로 채운다.
export function period(text, base = today()) {
  const m = text.match(RANGE);
  if (!m) return null;
  const by = +base.slice(0, 4), bm = +base.slice(5, 7);
  let sy = m[1] ? +m[1] : by;
  if (!m[1] && m[4]) sy = +m[4] - (+m[2] > +m[5] ? 1 : 0);
  else if (!m[1] && +m[2] < bm - 6) sy++;
  else if (!m[1] && +m[2] > bm + 6) sy--;
  const start = iso(sy, m[2], m[3]);
  let end = iso(m[4] ? +m[4] : sy, m[5], m[6]);
  if (!m[4] && end < start) end = iso(sy + 1, m[5], m[6]);
  return real(start) && real(end) && end >= start ? { start, end } : null;
}
// 예약·응모 기간을 행사 기간으로 착각하지 않도록 줄의 뜻을 먼저 본다.
export function eventPeriod(rows, base) {
  const found = rows.map((row, i) => ({ hit: period(row, base), ctx: (rows[i - 1]?.length < 25 ? rows[i - 1] + ' ' : '') + row })).filter(x => x.hit);
  const good = found.filter(x => !/예약|신청|응모|당첨|모집|티켓|예매|발송|배송/.test(x.ctx));
  return (good.find(x => /기간|일정|일시|운영|📅|🗓/u.test(x.ctx)) || good[0])?.hit || null;
}
const PLACE = String.raw`(?:📍|(?:운영|개최|행사|진행)?\s*(?:장소|위치)\s*[:：])\s*`;
const LABEL = /^[^가-힣A-Za-z0-9]*(?:운영|개최|행사|진행|이벤트)?\s*(?:장소|위치|기간|일정|시간|일시)[^가-힣A-Za-z0-9]*$/;
export function eventPlace(rows) {
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i].match(new RegExp(PLACE + '(.*)$', 'u'));
    if (!m && !/^[^가-힣A-Za-z0-9]*(?:운영|개최|행사|진행)?\s*장소$/.test(rows[i])) continue;
    const raw = [m?.[1], rows[i + 1], rows[i + 2]].find(r => r && !LABEL.test(r) && !/기간|교환|니다|방법|만날 수|20\d\d[.년]/.test(r));
    const value = raw?.replace(new RegExp('^' + PLACE, 'u'), '').replace(/\s*(?:📅|⏰|✅|🎁|※|🗓).*$/u, '').trim();
    if (value && value.length > 1) return value.slice(0, 60);
  }
  return null;
}

// 앞쪽이 우선한다.
const AREAS = [
  ['부산', /부산|센텀|서면|해운대|벡스코|BEXCO|남포동|기장군/i],
  ['대구', /대구|동성로|엑스코|EXCO/i], ['대전', /대전|둔산|유성구/], ['울산', /울산/],
  ['인천', /인천|송도|부평|구월동|청라/], ['제주', /제주|서귀포/],
  ['서울', /서울|용산|성수|여의도|잠실|홍대|홍익|연남|합정|신촌|명동|강남|코엑스|삼성동|건대|압구정|무역센터|천호|미아|목동|동대문|가산|가든파이브|영등포|타임스퀘어|왕십리|노원|을지로|종로|인사동|광화문|세종문화회관|세종대학교|양재|고척|DDP|SETEC|세텍/],
  ['경기', /경기|수원|성남|분당|판교|고양(?!이)|일산|킨텍스|KINTEX|용인|부천|중동점|화성시|하남|안양|평택|광명|파주|의정부|남양주|안산|이천시|김포|시흥|동탄|안성|광교|기흥/i],
  ['광주', /광주|충장로|김대중컨벤션/], ['세종', /세종/],
  ['강원', /강원|춘천|원주|강릉|속초|동해시|태백|평창/],
  ['충북', /충북|충청북도|청주|충주|제천|음성군|진천|단양|충청점/], ['충남', /충남|충청남도|천안|아산|공주시|서산|논산|당진|보령|센터시티/],
  ['전북', /전북|전라북도|전주|군산|익산|정읍|남원시|완주/], ['전남', /전남|전라남도|여수|순천|목포|광양|나주|무안/],
  ['경북', /경북|경상북도|포항|경주|구미시|안동시|경산|김천|영주시/], ['경남', /경남|경상남도|창원|김해|진주시|진주점|양산시|거제|통영|마산/],
];
export const UNKNOWN = '지역 미확인';
export const regionOf = (...texts) => {
  for (const t of texts) { if (!t) continue; const hit = AREAS.find(([, re]) => re.test(t)); if (hit) return hit[0]; }
  return UNKNOWN;
};

// 긴 본문은 여러 지점을 나열하는 일이 많아, 한 지역만 나올 때만 믿는다.
export const onlyRegion = text => { const hits = AREAS.filter(([, re]) => re.test(text)); return hits.length === 1 ? hits[0][0] : UNKNOWN; };

const WORKS = [
  ['치이카와', /치이카와|먼작귀|chiikawa/i], ['귀멸의 칼날', /귀멸의\s*칼날/],
  ['산리오', /산리오|헬로\s*키티|시나모롤|쿠로미|마이멜로디|폼폼푸린|포차코|한교동|리틀\s*트윈\s*스타|케로케로케로피|sanrio/i],
  ['짱구는 못말려', /짱구|크레용\s*신짱|흰둥이/], ['주술회전', /주술회전/], ['하이큐!!', /하이큐/],
  ['프로젝트 세카이', /프로젝트\s*세카이|프로세카|COLORFUL LIVE/i], ['하츠네 미쿠', /하츠네\s*미쿠|보컬로이드|VOCALOID/i], ['최애의 아이', /최애의\s*아이/],
  ['나의 히어로 아카데미아', /히어로\s*아카데미아/], ['원피스', /원피스(?!\s*(?:수영|잠옷|드레스))|ONE\s?PIECE/i], ['진격의 거인', /진격의\s*거인/],
  ['은혼', /은혼/], ['체인소 맨', /체인소\s*맨/], ['스파이 패밀리', /스파이\s*패밀리|SPY\s*[×x]\s*FAMILY/i], ['블루 록', /블루\s*록/],
  ['명탐정 코난', /명탐정\s*코난/], ['포켓몬', /포켓\s*몬|피카츄|pok[eé]mon/i], ['에반게리온', /에반게리온/], ['블루 아카이브', /블루\s*아카이브/],
  ['도라에몽', /도라에몽/], ['슬램덩크', /슬램\s*덩크/], ['헌터×헌터', /헌터\s*[×xX]\s*헌터/], ['나루토', /나루토/], ['블리치', /블리치/], ['드래곤볼', /드래곤\s*볼/],
  ['장송의 프리렌', /프리렌/], ['승리의 여신: 니케', /승리의\s*여신|니케/], ['명조', /명조/], ['원신', /원신/], ['붕괴: 스타레일', /스타레일/], ['젠레스 존 제로', /젠레스/],
  ['우마무스메', /우마무스메/], ['러브 라이브!', /러브\s*라이브/], ['BanG Dream!', /BanG\s*Dream|뱅드림|MyGO|Ave\s*Mujica/i], ['앙상블 스타즈!!', /앙상블\s*스타즈/],
  ['아이돌 마스터', /아이돌\s*마스터|IDOLM@STER/i], ['아이돌리쉬 세븐', /아이돌리쉬/], ['문호 스트레이독스', /문호\s*스트레이/], ['림버스 컴퍼니', /LIMBUS|림버스/i],
  ['봇치 더 록!', /봇치/], ['케이온!', /케이온/], ['케로로', /케로로/], ['유희왕', /유희왕/], ['디지몬', /디지몬/], ['건담', /건담|GUNDAM/i], ['세일러문', /세일러\s*문/],
  ['지브리', /지브리|토토로|마녀\s*배달부|센과\s*치히로|하울의|라퓨타|원령공주|포뇨|나우시카|아리에티|고양이의\s*보은|붉은\s*돼지|도토리숲|코리코|귀를\s*기울이면|가오나시/],
  ['해리 포터', /해리\s*포터|신비한\s*동물|호그와트|마호도코로|harry\s*potter/i], ['마블', /마블(?!링)|어벤져스|아이언맨|데드풀|스파이더맨|MARVEL/i], ['스타워즈', /스타워즈|STAR\s*WARS/i],
  ['디즈니', /디즈니|미키\s*마우스|곰돌이\s*푸|토이\s*스토리|겨울왕국|DISNEY/i], ['무민', /무민/], ['스누피', /스누피|피너츠/], ['미니언즈', /미니언/], ['스폰지밥', /스폰지밥/],
  ['카카오프렌즈', /카카오\s*프렌즈|춘식이/], ['라인프렌즈', /라인\s*프렌즈|BT21/i], ['산엑스', /산엑스|San-?X|스밋코구라시|리락쿠마/i], ['담곰이', /담곰이|농담곰/],
  ['무직타이거', /무직\s*타이거/], ['잔망루피', /잔망\s*루피/], ['별의 커비', /커비/], ['슈퍼 마리오', /마리오(?!네트)/], ['동물의 숲', /동물의\s*숲/], ['젤다의 전설', /젤다/], ['스플래툰', /스플래툰/], ['피크민', /피크민/],
  ['오버워치', /오버워치/], ['디아블로', /디아블로/], ['워크래프트', /워크래프트|하스스톤/], ['에일리언 스테이지', /에일리언\s*스테이지|ALIEN\s*STAGE/i], ['몬치치', /몬치치/], ['팝마트', /라부부|팝마트/],
  ['마도카☆마기카', /마도카/], ['5등분의 신부', /[5오]등분의\s*신부/], ['약사의 혼잣말', /약사의\s*혼잣말/], ['초 가구야 공주!', /초\s*(?:\(超\))?\s*가구야/], ['NU: 카니발', /NU:?\s*카니발/i], ['가정교사 히트맨 리본!', /히트맨\s*(?:REBORN|리본)/i], ['Paradox Live', /Paradox\s*Live/i],
  ['지박소년 하나코 군', /하나코\s*군/], ['히카루가 죽은 여름', /히카루가\s*죽은/], ['괴수 8호', /괴수\s*8호/], ['마도조사', /마도조사/], ['죠죠의 기묘한 모험', /죠죠/], ['걸즈 밴드 크라이', /걸즈\s*밴드\s*크라이/], ['사카모토 데이즈', /사카모토\s*데이즈/], ['페르소나', /페르소나/],
  ['타몬 군 지금 어느 쪽?!', /타몬\s*군/], ['오란고교 호스트부', /오란고교/], ['캐릭캐릭 체인지!', /캐릭캐릭/], ['흑집사', /흑집사/], ['닌타마 란타로', /닌타마/], ['그 비스크 돌은 사랑을 한다', /비스크\s*돌/], ['코드 기어스', /코드\s*기어스/], ['소드 아트 온라인', /소드\s*아트\s*온라인/], ['Re: 제로부터 시작하는 이세계 생활', /Re:?\s*제로부터|리제로/i],
  ['소닉', /소닉/], ['던전밥', /던전밥/], ['Fate', /\bFate\b|페이트\s*\//i], ['마슐', /마슐/], ['단다단', /단다단/], ['나 혼자만 레벨업', /나\s*혼자만\s*레벨업/], ['아이카츠!·프리파라', /아이카츠|프리파라/], ['드래곤 퀘스트', /드래곤\s*퀘스트|스마일\s*슬라임/], ['이누야샤', /이누야샤/], ['고장난 론', /고장\s*난\s*론|고장난\s*론/], ['골든 카무이', /골든\s*카무이/], ['톰과 제리', /톰과\s*제리/], ['울트라맨', /울트라맨/], ['토미카', /토미카|프라레일/], ['트릭컬', /트릭컬/],
  ['단간론파', /단간론파/], ['제5인격', /제5인격/], ['천관사복', /천관사복/], ['도쿄 리벤저스', /도쿄\s*리벤저스/], ['고스트 바둑왕', /고스트\s*바둑왕/], ['이나즈마 일레븐', /이나즈마/], ['윈드 브레이커', /WIND\s*BREAKER|윈드\s*브레이커/i], ['기븐', /기븐/], ['버추얼 유튜버', /홀로라이브|hololive|니지산지|NIJISANJI|VTuber|이세계아이돌|플레이브/i],
];
export const OTHER = '기타 캐릭터';
export const workOf = (...texts) => { for (const t of texts) { const hit = t && WORKS.find(([, re]) => re.test(t)); if (hit) return hit[0]; } return null; };
export const isGoods = t => workOf(t) !== null || /굿즈|캐릭터|가챠|쿠지|피규어|애니메이션|애니메이트|만화|코믹|웹툰|인형|키덜트|덕후|키링|랜덤\s*박스/.test(t);

// 만화책·음반·게임 소프트웨어는 굿즈가 아니므로 제외한다. 굿즈가 딸린 한정판은 남긴다.
export const notGoods = t => /서적-|^\[(?:음악|영상|Blu-?ray|DVD|티켓|STEAM|스위치\s*2?|PS\s*\d|XBOX[^\]]*)\]|^【(?:Blu-?ray|DVD|CD)】|포인트\s*경품/i.test(t)
  || (/\[(?:대원씨아이|대원키즈|대원앤북|미우|DL)\]|\d+\s*권/.test(t) && !/한정판|특장판|굿즈|아크릴|피규어|키링|인형/.test(t));

// 정가와 할인가가 함께 적혀 있으면 뒤에 오는 실제 판매가를 쓴다.
export const priceOf = html => { const n = Number(clean(html).match(/\d[\d,]*/g)?.pop().replaceAll(',', '')); return n > 0 && n < 1e8 ? n : undefined; };

// 빈 값은 보내지 않아 받는 용량을 줄인다.
export const slim = row => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
