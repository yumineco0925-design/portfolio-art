// 気象庁のアメダスの取り先と、値の読み方。画面には触らない。

export const API = 'https://www.jma.go.jp/bosai/amedas/';
export const HOUR = 3600e3;
export const STEP = 10 * 60e3; // 値は10分ごと

// 観測所の番号の頭2桁から府県の区分（気象庁の表の番号）
const PREFS = {"11":"011000","12":"012000","13":"012000","14":"016000","15":"016000","16":"016000","17":"013000","18":"014100","19":"014100","20":"014030","21":"015000","22":"015000","23":"017000","24":"017000","31":"020000","32":"050000","33":"030000","34":"040000","35":"060000","36":"070000","40":"080000","41":"090000","42":"100000","43":"110000","44":"130000","45":"120000","46":"140000","48":"200000","49":"190000","50":"220000","51":"230000","52":"210000","53":"240000","54":"150000","55":"160000","56":"170000","57":"180000","60":"250000","61":"260000","62":"270000","63":"280000","64":"290000","65":"300000","66":"330000","67":"340000","68":"320000","69":"310000","71":"360000","72":"370000","73":"380000","74":"390000","81":"350000","82":"400000","83":"440000","84":"420000","85":"410000","86":"430000","87":"450000","88":"460100","91":"471000","92":"472000","93":"473000","94":"474000"};
// common/const/area.json の offices の名前
const OFFICES = {"011000":"宗谷地方","012000":"上川・留萌地方","013000":"網走・北見・紋別地方","014030":"十勝地方","014100":"釧路・根室地方","015000":"胆振・日高地方","016000":"石狩・空知・後志地方","017000":"渡島・檜山地方","020000":"青森県","030000":"岩手県","040000":"宮城県","050000":"秋田県","060000":"山形県","070000":"福島県","080000":"茨城県","090000":"栃木県","100000":"群馬県","110000":"埼玉県","120000":"千葉県","130000":"東京都","140000":"神奈川県","150000":"新潟県","160000":"富山県","170000":"石川県","180000":"福井県","190000":"山梨県","200000":"長野県","210000":"岐阜県","220000":"静岡県","230000":"愛知県","240000":"三重県","250000":"滋賀県","260000":"京都府","270000":"大阪府","280000":"兵庫県","290000":"奈良県","300000":"和歌山県","310000":"鳥取県","320000":"島根県","330000":"岡山県","340000":"広島県","350000":"山口県","360000":"徳島県","370000":"香川県","380000":"愛媛県","390000":"高知県","400000":"福岡県","410000":"佐賀県","420000":"長崎県","430000":"熊本県","440000":"大分県","450000":"宮崎県","460040":"奄美地方","460100":"鹿児島県（奄美地方除く）","471000":"沖縄本島地方","472000":"大東島地方","473000":"宮古島地方","474000":"八重山地方"};

export const pad = (n) => String(n).padStart(2, '0');

// 世界時のミリ秒を日本の暦に
export function jst(ms) {
  const d = new Date(ms + 9 * HOUR);
  return { Y: d.getUTCFullYear(), M: d.getUTCMonth() + 1, D: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

// 値の時刻 { ms, key（年月日時分秒）, M, D, h, mi }
export function timeOf(ms) {
  const j = jst(ms);
  return { ms, key: `${j.Y}${pad(j.M)}${pad(j.D)}${pad(j.h)}${pad(j.mi)}00`, M: j.M, D: j.D, h: j.h, mi: j.mi };
}

export function parseLatest(s) {
  const m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):00\+09:00$/);
  if (!m) throw new Error('latest_time の形が違う');
  const [, Y, M, D, h, mi] = m;
  const ms = Date.UTC(+Y, +M - 1, +D, +h, +mi) - 9 * HOUR;
  if (ms % STEP) throw new Error('latest_time が10分の区切りでない');
  return timeOf(ms);
}

// 直前の正時（日本の時刻は世界時と9時間ちょうど違うので、世界時の正時と同じ）
export const hourOf = (ms) => ms - (ms % HOUR);

// 府県の区分の番号（気象庁の表の番号は北から南へ並ぶので、都道府県の並べ替えにも使う）
export function areaOf(id) {
  const u = id.slice(0, 2), l = id.slice(2);
  if (id === '13011') return '011000';
  if (id === '15041' || id === '15076') return '012000';
  if (id === '24141') return '017000';
  if (u === '88' && l >= '736') return '460040';
  return PREFS[u] || '';
}

export function prefOf(id) {
  const c = areaOf(id);
  if (!c || !OFFICES[c]) return '';
  if (c.startsWith('01')) return `北海道（${OFFICES[c]}）`;
  if (c === '460040' || c === '460100') return '鹿児島県';
  if (c >= '471000' && c <= '474000') return '沖縄県';
  return OFFICES[c];
}

// 値の横の数: 0 と 1 で値が数の時だけ使う。5 は休止中、ほかは欠測
export function readVal(a) {
  if (!Array.isArray(a)) return { st: 'miss', v: null };
  const [v, f] = a;
  if ((f === 0 || f === 1) && typeof v === 'number' && Number.isFinite(v)) return { st: 'ok', v };
  if (f === 5) return { st: 'rest', v: null };
  return { st: 'miss', v: null };
}

// 1本を待つ長さ。返事と中身がこの間に揃わなければ、取れなかったのと同じに扱う
const WAIT = 15e3;

// 通信の側で取れなかった誤り（つながらない・200 以外・時間切れ）には net を付ける
const netError = (msg, cause) => Object.assign(new Error(msg, { cause }), { net: true });

// 気象庁から1本を字で取る。返事の来ない通信は WAIT で切り、ほかの失敗と同じ道で投げる
async function pull(url) {
  const c = new AbortController();
  const k = setTimeout(() => c.abort(), WAIT);
  let r;
  try {
    r = await fetch(url, { signal: c.signal });
    if (r.ok) return await r.text();
  } catch (err) {
    throw netError(c.signal.aborted ? `時間切れ ${url}` : `取れなかった ${url}`, err);
  } finally {
    clearTimeout(k);
  }
  throw netError(`${r.status} ${url}`);
}

// JSON の字をオブジェクトに。形が違えば null
function objectOf(text) {
  try {
    const d = JSON.parse(text);
    return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
  } catch {
    return null;
  }
}

export const getText = (url) => pull(url);

export async function getJSON(url) {
  const d = objectOf(await pull(url));
  if (!d) throw new Error(`形が違う ${url}`);
  return d;
}

export const latestURL = () => `${API}data/latest_time.txt`;
export const tableURL = () => `${API}const/amedastable.json`;
export const mapURL = (t) => `${API}data/map/${t.key}.json`;

// ---------- 1か所の過去24時間（point） ----------
// point は3時間ごとの版（時は 00・03…21）で、1本に10分ごとの値が入る

export function blockStarts(endMs) {
  const j = jst(endMs - 24 * HOUR);
  let b = Date.UTC(j.Y, j.M - 1, j.D, j.h - (j.h % 3)) - 9 * HOUR;
  const out = [];
  for (; b <= endMs; b += 3 * HOUR) out.push(b);
  return out; // 最大9本
}

function pointURL(id, b) {
  const j = jst(b);
  return `${API}data/point/${id}/${j.Y}${pad(j.M)}${pad(j.D)}_${pad(j.h)}.json`;
}

// 取り先 → { at: 取った時の値の時刻, p: Promise }
// 版の最後の値（2時間50分後）まで入った後に取った物は、もう替わらないので持ち続ける。
// まだ伸びている版は、値の時刻が進んだら取り直す。取れなかった時は前に取れた物を使う。
// 持つのは使った順に新しい方から POINT_KEEP 本（1か所で最大9本なので、4か所と少し）
const points = new Map();
const POINT_KEEP = 40;
// 版の中で使う所: 線の気温と、きょうの最低・最高とその時刻
const POINT_FIELDS = ['temp', 'minTemp', 'maxTemp', 'minTempTime', 'maxTempTime'];

function keepPoint(url, v) {
  points.delete(url);
  points.set(url, v);
  while (points.size > POINT_KEEP) points.delete(points.keys().next().value);
}

// 版の JSON から、時刻の鍵ごとに使う所だけを残す
function slimPoint(d) {
  if (!d) return null;
  const out = {};
  for (const [k, o] of Object.entries(d)) {
    if (!/^\d{14}$/.test(k) || !o || typeof o !== 'object') continue;
    const x = {};
    for (const f of POINT_FIELDS) if (f in o) x[f] = o[f];
    out[k] = x;
  }
  return out;
}

export function getPoint(id, b, at) {
  const url = pointURL(id, b);
  const had = points.get(url);
  if (had && (had.at === at || b + 3 * HOUR - STEP <= had.at)) {
    keepPoint(url, had);
    return had.p;
  }
  const p = pull(url)
    .then((text) => slimPoint(objectOf(text)))
    .catch(() => null)
    .then((d) => {
      if (d) return d;
      if (points.get(url) && points.get(url).p === p) {
        if (had) points.set(url, had);
        else points.delete(url);
      }
      return had ? had.p : null;
    });
  keepPoint(url, { at, p });
  return p;
}

export const keyMs = (k) => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12)) - 9 * HOUR;
