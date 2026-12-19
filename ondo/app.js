// いま、何度。 案1 自動販売機
// 気象庁のアメダスの気温を、見る人のブラウザが直接取って缶に並べる。

import {
  HOUR, pad, jst, timeOf, hourOf, areaOf, prefOf, readVal, parseLatest,
  getText, getJSON, latestURL, tableURL, mapURL, blockStarts, getPoint, keyMs,
} from './jma.js';
import * as keep from './keep.js';
import { FILTERS, parse, build, sameF, sortOf, sortName } from './route.js';

const WARM = 15;          // この作品の決め: 15℃ 以上を「あったか〜い」
const SITE = 'いま、何度。';
const TICK = 10 * 60e3;   // 取り直しの間隔
const FLABEL = { frz: '氷点下', snow: '雪のある所', high: '標高1000m以上' };
const TH_MAX = 60;        // 境目の幅（keep.js と同じ）
const ROW_STEP = 10;      // 表の PageUp・PageDown で動く行の数

// 並びの言い方（上がる向き、下がる向き）と、値の無い所の言い方
const ORDER = {
  temp: ['寒い順', '暖かい順'],
  name: ['名前の五十音順', '名前の五十音の逆順'],
  pref: ['都道府県の北から順', '都道府県の南から順'],
  alt: ['標高の低い順', '標高の高い順'],
  snow: ['積雪の少ない順', '積雪の多い順'],
  watch: ['知らせる温度の低い順', '知らせる温度の高い順'],
};
const NONE = { alt: '標高の分からない', snow: '積雪の値の無い', watch: '知らせない' };
// 初めて押した時の向き。標高と積雪は多い方から見たいので下がる向き
const FIRST_DESC = new Set(['alt', 'snow']);

// 向きの矢印（上がる・下がる）と、並べていない列の上下の印
const P_UP = 'M6 1 11 7H7.5v8h-3V7H1z';
const P_DOWN = 'M6 15 1 9h3.5V1h3v8H11z';
const P_BOTH = 'M6 1 10 6H2z M6 15 2 10h8z';

const $ = (id) => document.getElementById(id);
const el = {
  when: $('when'), note: $('note'), auto: $('auto'),
  navObs: $('nav-obs'), navWatch: $('nav-watch'),
  machine: $('machine'), room: $('room'), roomH: $('room-h'), wList: $('w-list'), aList: $('a-list'),
  count: $('count'), glass: $('glass'), shelf: $('shelf'), tbl: $('tbl'), tbody: $('tbody'),
  heads: [...document.querySelectorAll('#tbl thead th[data-key]')],
  chips: [...document.querySelectorAll('[data-chip]')],
  state: $('state'), stateT: $('state-t'), retry: $('retry'),
  prev: $('prev'), next: $('next'), prevN: $('prev-n'), nextN: $('next-n'),
  range: $('range'), caption: $('caption'),
  seal: $('seal'), sealBox: $('seal-box'), looks: [...document.querySelectorAll('.look')],
  panel: $('panel'), name: $('d-name'), lcdK: $('lcd-k'), lcdV: $('lcd-v'),
  info: $('info'), hint: $('d-hint'), body: $('d-body'), yomi: $('d-yomi'), where: $('d-where'), copy: $('copy'),
  min: $('d-min'), max: $('d-max'), snowRow: $('d-snow-row'), snow: $('d-snow'), chart: $('d-chart'),
  wbox: $('wbox'), watchBtn: $('watch-btn'), wctl: $('wctl'), wTag: $('w-tag'), wTxt: $('w-txt'), wNow: $('w-now'),
  wDown: $('w-down'), wUp: $('w-up'), wOff: $('w-off'), wDirs: [...document.querySelectorAll('.w-dir')],
  wUndo: $('w-undo'), wUndoB: $('w-undo-b'),
  trayIn: $('tray-in'), trayAll: $('tray-all'), keys: $('keyhint'), back: $('back'),
  top: document.querySelector('.top'), foot: document.querySelector('.foot'),
  front: document.querySelector('.front'), bar: document.querySelector('.bar'), pager: document.querySelector('.pager'),
};
const TRAY_EMPTY = el.trayIn.innerHTML;

// 見ている状態。URL と同じ中身を持つ（route.js）
let V = parse(location.search);

const S = {
  t: null,           // 値の時刻 { ms, key, M, D, h, mi }
  table: null,       // 観測所の表（amedastable）
  meta: new Map(),   // 番号 → 名前・よみ・標高・都道府県・缶の柄
  snow: new Map(),   // 番号 → 積雪 { st, v }（正時の版）
  snowMs: null,      // 積雪の版の時刻
  all: [],           // 気温を測る観測所の全部
  byId: new Map(),
  list: [],          // 並びと絞り込みを当てた一覧
  page: 0,
  active: 0,         // 缶の並びの中で Tab が止まる1か所（list の位置）
  tActive: 0,        // 表の中で Tab が止まる1行（list の位置）
  tDirty: true,      // 表の行を作り直す
  tReveal: 'sel',    // 表を出した時は止まる1行まで、並びか絞り込みを替えた時は頭まで枠を送る
  shown: null,       // 右に出している観測所の番号
  cols: 0,
  rows: 3,
  k: 1,             // 1段の窓で缶を大きく描く倍率（style.css の --can-k）
  per: 36,           // 1つの窓に並べる缶の数（横に並べる幅では 列×段。段は窓の高さから）
  line: null,        // 描いた24時間の線 { pts, id, x0, x1, H }。窓の高さで線の枠の高さが替わった時に描き直す
  loading: false,
  failed: false,     // 直前の取り直しが取れなかった
  lastCheck: 0,      // 最後に取りに行った時刻
  timer: 0,
  undo: null,        // 外した見張り { w, i, from: 'panel' | 'room' }。次の操作まで持つ
};

// ---------- 小さな道具 ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
const fmtDot = (v) => (v < 0 ? '-' : '') + Math.abs(v).toFixed(1);
const say = (v) => (v < 0 ? `氷点下${Math.abs(v).toFixed(1)}度` : `${v.toFixed(1)}度`);
const sayTh = (th) => (th < 0 ? `氷点下${-th}度` : `${th}度`);
const textTh = (th) => `${th < 0 ? '−' : ''}${Math.abs(th)}℃`;
const clock = (t) => `${t.h}時${pad(t.mi)}分`;
const dirText = (d) => (d === 'below' ? '下回ったら' : '上回ったら');
const tagText = (w) => `${textTh(w.th)}${w.dir === 'below' ? '↓' : '↑'}`;
const sayWatch = (w) => `${sayTh(w.th)}を${dirText(w.dir)}`;
const watchMap = () => new Map(keep.watches().map((w) => [w.id, w]));
// 見張りの札。境目の外は頭に ● と is-out、まだ見ていない知らせがあれば is-new
const isOut = (s, w) => !!(s && w && s.st === 'ok' && keep.outside(w, s.v));
const outSay = (w) => (w.dir === 'below' ? 'いま下回っています' : 'いま上回っています');
const wtagHTML = (s, w) => {
  const out = isOut(s, w);
  return `<span class="wtag${out ? ' is-out' : ''}${keep.unreadOf(w.id) > 0 ? ' is-new' : ''}" aria-hidden="true">${out ? '●' : ''}${tagText(w)}</span>`;
};
const COLL = new Intl.Collator('ja');
const noMod = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
const off = (b) => b.getAttribute('aria-disabled') === 'true';
Object.assign(el, { dOut: $('d-out'), copyUrl: $('copy-url'), tray: $('tray'), trayCount: $('tray-count') });
Object.assign(S, {
  movedAt: -Infinity, // 見張る・外す・元に戻すを押した時刻（二度押し止め。開いた直後は止めない）
  trayIn: null,  // 見張った直後で、取り出し口に落ちてくる1行の番号
  roomNew: null, // 見張りの画面を開いた時にまだ見ていなかった知らせ（この画面を出ている間、印を残す）
});
// 名前の取れない見張り: 一覧にも表にも無ければ見張った時の名前、それも無ければ番号は出さない
const nameOf = (id, w = null) => {
  const m = S.byId.get(id) || metaOf(id);
  if (m) return m.name;
  const k = w || keep.watchOf(id);
  return (k && k.n) || '名前を取れていない観測所';
};

// 戻る・進むの後の位置は popstate で決める（ブラウザに戻させない）
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
const T_PER = 100; // 表の1ページの行の数
Object.assign(el, {
  find: $('find'), segs: [...document.querySelectorAll('.seg-b')], grid: document.querySelector('#tbl table'),
  prevU: $('prev-u'), nextU: $('next-u'), keyMove: $('key-move'),
});
Object.assign(S, {
  tDrawn: -1,        // 表に描いている行の先頭（list の位置）。-1 は描いていない
  findT: 0,          // 探す欄の入力をまとめる時計
  fontRaf: 0,        // 書体が届いた時の測り直しを1フレームに1回にまとめる
  lineRaf: 0,        // 線の枠の大きさが替わった時の描き直しを1フレームに1回にまとめる
  anchor: 0,         // 見る人が決めた一覧の先頭の位置（0から）。窓の大きさが替わっても替えず、ページはこの位置の載るページにする
});
// 1ページの数: 缶は 列×段、表は100行
const perOf = (view) => (view === 'table' ? T_PER : S.per);
// 並びの札の字（上がる向き、下がる向き）
const CHIP = {
  temp: ['寒い順', '暖かい順'],
  name: ['名前順', '名前の逆順'],
  pref: ['北から順', '南から順'],
  alt: ['標高の低い順', '標高の高い順'],
  snow: ['積雪の少ない順', '積雪の多い順'],
  watch: ['知らせる温度の低い順', '知らせる温度の高い順'],
};

const kindOf = (s) => (s.st !== 'ok' ? 'out' : s.v >= WARM ? 'hot' : 'cold');
const labelOf = (s) => (s.st === 'rest' ? '準備中' : s.st !== 'ok' ? '売切' : s.v >= WARM ? 'あったか〜い' : 'つめた〜い');
const sayTemp = (s) => (s.st === 'ok' ? say(s.v) : s.st === 'rest' ? '休止中' : '欠測');
const textTemp = (s) => (s.st === 'ok' ? `${fmt(s.v)}℃` : s.st === 'rest' ? '休止中' : '欠測');
// 見た目の数と読み上げの言葉を分けて持つ（マイナスの記号の読みに頼らない）
const numHTML = (text, spoken) => `<span aria-hidden="true">${text}</span><span class="vh">${spoken}</span>`;
const tempHTML = (s) => (s.st === 'ok' ? numHTML(`${fmt(s.v)}℃`, say(s.v)) : `<span class="t-x">${s.st === 'rest' ? '休止中' : '欠測'}</span>`);

// 缶の名前の切れ目。数は1行目の字数で、0 は切らない。表に無い名前は、かなと漢字の境で切る
const BREAKS = {
  '上富良野': 1, '浜鬼志別': 1, '沖永良部': 1, '与那国島': 3, '音威子府': 0, 'セントレア': 3,
  '根室中標津': 2, '大島北ノ山': 2, '八重見ヶ原': 2, '菊川牧之原': 2, '加賀中津原': 2, '松山南吉田': 2,
  '江戸川臨海': 3, '兎和野高原': 3, '廿日市津田': 3, '洞爺湖温泉': 3, '田沢湖高原': 3, '相模原中央': 3,
  '諏訪之瀬島': 4, 'えりも岬': 3, 'ぬかびら源泉郷': 4,
};
// ケ・ヶ・ノは漢字の名前の中の字として扱う（六ケ所、大島北ノ山）
const isKana = (ch) => /[ぁ-ゖァ-ヺー]/.test(ch) && !/[ケヶノ]/.test(ch);

function splitName(n) {
  const c = [...n];
  const L = c.length;
  let a = BREAKS[n];
  if (a === undefined) {
    a = 0;
    if (L > 3) {
      for (let i = 1; i < L; i++) {
        if (isKana(c[i - 1]) !== isKana(c[i]) && (!a || Math.abs(L - 2 * i) < Math.abs(L - 2 * a))) a = i;
      }
      if (!a && !c.every(isKana)) a = Math.ceil(L / 2); // かなだけの名前は1行のまま
      if (a && Math.max(a, L - a) > 4) a = Math.ceil(L / 2);
    }
  }
  return a > 0 && a < L ? [c.slice(0, a).join(''), c.slice(a).join('')] : [n];
}

// 名前の1行が缶の窓より広い時は、その行だけ字を小さくする（字の大きさは今の地の字から測る）
function fitNames() {
  const spans = [...el.shelf.querySelectorAll('.can-n > span')];
  for (const sp of spans) sp.style.fontSize = '';
  const over = [];
  for (const sp of spans) {
    // 1段の窓は缶を zoom で大きく描くので、見えている幅を倍率で割って CSS の px にそろえる
    const pa = sp.parentElement, z = pa.getBoundingClientRect().width / (pa.offsetWidth || 1) || 1;
    const room = pa.clientWidth - 4;
    const w = sp.getBoundingClientRect().width / z;
    if (room > 0 && w > room) over.push([sp, (parseFloat(getComputedStyle(sp).fontSize) * room) / w]);
  }
  for (const [sp, fs] of over) sp.style.fontSize = `${Math.floor(fs * 4) / 4}px`;
}

// 探す字のそろえ方: NFKC、英字は小文字、カタカナはひらがな
const fold = (t) => String(t || '').normalize('NFKC').toLowerCase()
  .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
// 名前とよみは部分の一致、都道府県は前方の一致（「京都」で東京都を拾わない）。北海道は括弧の中の地方の名前も前方の一致
function hitQ(s, q) {
  if (!s.fq) {
    const m = /[（(]([^）)]+)[）)]/.exec(s.pref);
    s.fq = [fold(s.name), fold(s.kana), fold(s.pref), m ? fold(m[1]) : ''];
  }
  const [n, k, p, a] = s.fq;
  return n.includes(q) || k.includes(q) || p.startsWith(q) || (!!a && a.startsWith(q));
}

// 5℃刻みの7段。15℃の境は帯の「あったか〜い」と同じ所
const tOf = (v) => (v < -5 ? 0 : v < 0 ? 1 : v < 5 ? 2 : v < 10 ? 3 : v < 15 ? 4 : v < 20 ? 5 : 6);
const tierOf = (s) => (s.st === 'ok' ? `t${tOf(s.v)}` : 'tx');
// 積雪の帽子の大きさ（0 は載せない）。1〜29cm は1、30〜99cm は2、100cm 以上は3
const capOf = (s) => (!S.snowLost && s.snow && s.snow.st === 'ok' && s.snow.v >= 1 ? (s.snow.v >= 100 ? 3 : s.snow.v >= 30 ? 2 : 1) : 0);

// ---------- 取った物を持つ ----------
function metaOf(id) {
  let m = S.meta.get(id);
  if (m) return m;
  const r = S.table && S.table[id];
  if (!r || typeof r.kjName !== 'string') return null;
  m = {
    name: r.kjName,
    kana: String(r.knName || '').split(/[：:]/)[0],
    alt: typeof r.alt === 'number' ? r.alt : null,
    pref: prefOf(id),
    area: areaOf(id),
  };
  S.meta.set(id, m);
  return m;
}

Object.assign(S, {
  snowLost: false,   // 積雪の版が取れなかった間 true。setSnow が走ったら false
  shelfDirty: false, // 見えていない棚を描かずに飛ばした
  same: false,       // 直前の取り直しで latest_time が前と同じだった
});

// 積雪は正時の版にだけ入る
function setSnow(map, h) {
  const m = new Map();
  for (const [id, o] of Object.entries(map)) {
    if (o && typeof o === 'object' && 'snow' in o) m.set(id, readVal(o.snow));
  }
  S.snow = m;
  S.snowMs = h;
  S.snowLost = false;
}

// 全国の値から観測所を組む。気温を測っていない所（雨だけ等）と、番号の形の違う物は並べない
function ingest(t, map) {
  const all = [];
  for (const [id, o] of Object.entries(map)) {
    if (!/^\d{5}$/.test(id)) continue;
    if (!o || typeof o !== 'object' || !('temp' in o)) continue;
    const m = metaOf(id);
    if (!m) continue;
    const r = readVal(o.temp);
    all.push({ ...m, id, st: r.st, v: r.v, snow: S.snow.get(id) || null, i: -1 });
  }
  if (!all.length) throw new Error('気温の値が1つも無い');
  S.t = t;
  S.all = all;
  S.byId = new Map(all.map((s) => [s.id, s]));
}

// 並べる値。無い時は null（どちらの向きでも後ろ）
function keyVal(s, key, W) {
  switch (key) {
    case 'temp': return s.st === 'ok' ? s.v : null;
    case 'name': return s.kana || s.name;
    case 'pref': return s.area || null;
    case 'alt': return s.alt;
    case 'snow': return s.snow && s.snow.st === 'ok' ? s.snow.v : null;
    case 'watch': { const w = W.get(s.id); return w ? w.th : null; }
    default: return null;
  }
}

// 実際に使う並び。積雪の版が取れていない間、積雪の並びは寒い順で並べる（札・表の見出し・表示板もこれで描く）
const sortNow = () => (S.snowLost && sortOf(V.sort).key === 'snow' ? sortOf('cold') : sortOf(V.sort));

// 並びと絞り込み。値の無い所はどちらの向きでも後ろ。同じ値の時は、気温のある所の寒い順、番号の順
function derive() {
  const f = V.f;
  const q = fold(V.q);
  const xs = S.all.filter((s) =>
    (!q || hitQ(s, q)) &&
    (!f.has('frz') || (s.st === 'ok' && s.v < 0)) &&
    (!f.has('snow') || (s.snow && s.snow.st === 'ok' && s.snow.v > 0)) &&
    (!f.has('high') || (s.alt != null && s.alt >= 1000)));
  const { key, desc } = sortNow();
  const dir = desc ? -1 : 1;
  const W = key === 'watch' ? watchMap() : null;
  const kv = new Map(xs.map((s) => [s.id, keyVal(s, key, W)]));
  xs.sort((a, b) => {
    const va = kv.get(a.id), vb = kv.get(b.id);
    const na = va == null, nb = vb == null;
    if (na !== nb) return na ? 1 : -1;
    if (!na && va !== vb) {
      const c = typeof va === 'string' ? COLL.compare(va, vb) : va - vb;
      if (c) return dir * c;
    }
    if (key === 'pref') {
      const c = COLL.compare(a.kana, b.kana);
      if (c) return c;
    }
    if (key !== 'temp') {
      const oa = a.st === 'ok' ? 0 : 1, ob = b.st === 'ok' ? 0 : 1;
      if (oa !== ob) return oa - ob;
      if (oa === 0 && a.v !== b.v) return a.v - b.v;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  for (const s of S.all) s.i = -1;
  xs.forEach((s, i) => { s.i = i; });
  S.list = xs;
  S.tDirty = true;
}

// ページの番号は、缶なら 列×段、表なら100行ずつ。V.p と S.page はいま出している見方の番号
const lastPage = () => Math.max(0, Math.ceil(S.list.length / perOf(V.view)) - 1);
const pageOfId = (id, view = V.view) => {
  const s = id && S.byId.get(id);
  return s && s.i >= 0 ? Math.floor(s.i / perOf(view)) : null;
};
// URL の from（先頭の位置）は p から出す。p が null なら選んだ所の載るページ、無ければ v.at のまま
function urlQ(v) {
  const per = perOf(v.view);
  const sp = pageOfId(v.s, v.view);
  const sAt = sp != null ? sp * per : null;
  let at = typeof v.p === 'number' ? v.p * per : v.p === null ? sAt : v.at;
  if (at == null) at = sAt != null ? sAt : 0;
  return build({ ...v, at }, sAt);
}
const urlOf = (v) => urlQ(v) || './';
// 1件を開く URL。ページはその缶の載るページにする（表と取り出し口と見張りの画面から開く時）
const openURL = (id) => urlOf({ ...V, s: id, screen: 'obs', p: pageOfId(id) });

// 先頭の位置: いまのページに載っていれば見る人の決めた位置、載っていなければページの頭
function anchorOn() {
  const per = perOf(V.view);
  return Number.isInteger(S.anchor) && S.anchor < S.list.length && Math.floor(S.anchor / per) === S.page ? S.anchor : S.page * per;
}
// ページを送った時（ボタン・キー・絞り込みで縮んだ時）は、先頭の位置をそのページの頭にする
function pageTo(p) {
  S.page = V.p = p;
  S.anchor = p * perOf(V.view);
}

function writeURL(push) {
  V.at = anchorOn();
  const q = urlQ({ ...V, p: undefined });
  if (q !== location.search) history[push ? 'pushState' : 'replaceState'](null, '', q || location.pathname);
  syncNav();
  // 狭い幅の「一覧へ戻る」: 選んだ所を外し、その缶の載るページへ
  const sp = pageOfId(V.s);
  el.back.href = urlOf({ ...V, s: null, p: sp != null ? sp : V.p });
}

// ---------- 状態を当てる ----------
// 見る人の操作は push、読み込みと幅の変化は replace
function apply(next, { push = false, relist = false } = {}) {
  const prev = V;
  V = { ...next, f: new Set(next.f), q: next.q || '' };
  const listed = relist || prev.sort !== V.sort || !sameF(prev.f, V.f) || prev.q !== V.q;
  if (listed) derive();
  const sel = V.s ? S.byId.get(V.s) : null;
  V.s = sel ? sel.id : null;
  // p が数ならそのページ、null なら選んだ所のページ、無ければ URL の from の位置（それも無ければ選んだ所）
  const per = perOf(V.view);
  let page = V.p, anchor = null;
  if (typeof page !== 'number') {
    if (page === undefined && V.at != null) {
      page = Math.floor(V.at / per);
      anchor = V.at;
    } else page = sel && sel.i >= 0 ? Math.floor(sel.i / per) : 0;
  }
  V.p = S.page = Math.max(0, Math.min(lastPage(), page));
  const start = S.page * per;
  // 先頭の位置を替えるのは、URL の from・ページ送り・並びや絞り込み・選んだ所が替わった時だけ（画面の切り替えなどでは替えない）
  const onPage = (x) => Number.isInteger(x) && x < S.list.length && Math.floor(x / per) === S.page;
  const keepA = !listed && V.s === prev.s && V.view === prev.view && onPage(S.anchor);
  S.anchor = onPage(anchor) ? anchor : keepA ? S.anchor : start;
  V.at = S.anchor;
  // 選んだ所を外した時（一覧へ戻る・戻る）は、止まる1か所を外した缶か行に置く
  const was = !sel && prev.s ? S.byId.get(prev.s) : null;
  const at = sel || (was && was.i >= 0 ? was : null);
  const inPage = (i) => i >= start && i < start + per && i < S.list.length;
  const home = Math.min(start, Math.max(0, S.list.length - 1));
  const hit = at && at.i >= 0 && inPage(at.i);
  if (V.view === 'table') S.tActive = hit ? at.i : !listed && inPage(S.tActive) ? S.tActive : home;
  else S.active = hit ? at.i : home;
  renderShelf({ hold: false });
  if (!sel) renderIdle();
  else if (sel.id !== S.shown) {
    renderPanel(sel);
    loadPoints(sel);
  } else renderWatchBox();
  renderScreen();
  renderCount();
  renderTray();
  syncChips();
  setTitle();
  writeURL(push);
}

// replace: 探す欄の入力のように、履歴を積まずに置き換える
function go(patch, { replace = false } = {}) {
  const next = { ...V, ...patch };
  if (!('p' in patch) && ('sort' in patch || 'f' in patch || 'q' in patch)) {
    next.p = 0;
    S.tReveal = 'top';
  } else if (!('p' in patch) && 'view' in patch && patch.view !== V.view) {
    // 見方を替えた時: 選んだ所がいまのページにあればその所のページ、無ければ同じ先頭の位置のページ
    const sel = V.s && S.byId.get(V.s);
    const per = perOf(V.view), top = S.page * per;
    const onPage = sel && sel.i >= top && sel.i < top + per;
    next.p = onPage ? null : undefined;
    next.at = anchorOn();
  }
  apply(next, { push: !replace });
}

// ---------- 取る ----------
const VER = 10 * 60e3; // 版の間隔（jma.js の STEP と同じ）
const SOON = 90e3;     // latest_time が前と同じだった時に確かめ直すまで
const GAP_MAX = 6;     // 取り直しが飛んだ時に取る間の版の数（新しい方から）

// 通信の失敗（e.net）は warn、それ以外の例外は error に出す。画面の文は呼ぶ側のまま
function logFail(what, err) {
  if (err && err.net) console.warn(what, err.message);
  else console.error(what, err);
}

// 積雪の版が取れなかった: 前の値を事実の形で残さない。次の取り直しで取り直す（snowMs が null）
function loseSnow() {
  S.snow = new Map();
  S.snowMs = null;
  S.snowLost = true;
}

// 間の版の気温だけを、判定に渡す形（番号 → { st, v }）にする
function tempsOf(map) {
  const m = new Map();
  for (const [id, o] of Object.entries(map)) {
    if (/^\d{5}$/.test(id) && o && typeof o === 'object' && 'temp' in o) m.set(id, readVal(o.temp));
  }
  return m;
}

// 前の版と今の版の間の時刻。新しい方から GAP_MAX 本まで
function gapsOf(fromMs, toMs) {
  const out = [];
  for (let ms = toMs - VER; ms > fromMs && out.length < GAP_MAX; ms -= VER) out.push(ms);
  return out;
}

async function load() {
  if (S.loading) return;
  S.loading = true;
  S.lastCheck = Date.now();
  S.same = false;
  const hadRetryFocus = document.activeElement === el.retry;
  el.glass.setAttribute('aria-busy', 'true');
  el.state.hidden = false;
  el.stateT.textContent = '気象庁から値を取っています。';
  if (!el.retry.hidden) el.retry.setAttribute('aria-disabled', 'true');
  let err = null;
  try {
    // latest_time の時刻の全国の値と観測所の表を並べて取る。最新が正時でなければ、積雪のために直前の正時の版を1本足す
    const t = parseLatest(await getText(latestURL()));
    const h = hourOf(t.ms);
    const [map, table, hourMap] = await Promise.all([
      getJSON(mapURL(t)),
      S.table || getJSON(tableURL()),
      h === t.ms ? null : getJSON(mapURL(timeOf(h))).catch((e) => {
        console.warn('積雪の版を取れなかった:', e.message);
        return null;
      }),
    ]);
    S.table = table;
    if (h === t.ms) setSnow(map, h);
    else if (hourMap) setSnow(hourMap, h);
    else loseSnow();
    ingest(t, map);
  } catch (e) {
    err = e || new Error('取れなかった');
  } finally {
    S.loading = false;
  }
  if (err) {
    fail(err);
    schedule();
    return;
  }
  S.failed = false;
  el.glass.removeAttribute('aria-busy');
  el.state.hidden = true;
  el.retry.hidden = true;
  el.retry.removeAttribute('aria-disabled');
  setWhen();
  setNote();
  apply(parse(location.search), { relist: true });
  announce(`${clock(S.t)}の値です。${listLine()}`);
  if (hadRetryFocus) focusHome();
  schedule();
}

function fail(err) {
  logFail('取れなかった:', err);
  el.glass.removeAttribute('aria-busy');
  S.t = null;
  S.all = [];
  S.list = [];
  S.byId = new Map();
  S.tDirty = true;
  el.shelf.replaceChildren();
  el.tbody.replaceChildren();
  el.state.hidden = false;
  el.stateT.textContent = '気象庁から値を取れませんでした。';
  el.retry.hidden = false;
  el.retry.removeAttribute('aria-disabled');
  el.when.textContent = '値を取れませんでした';
  el.count.textContent = '';
  el.range.textContent = '';
  setPager();
  setNote();
  renderIdle();
  renderScreen();
  renderTray();
  syncChips();
  setTitle();
  announce('気象庁から値を取れませんでした。「もう一度取る」で取り直せます。');
}

// 10分ごとの取り直し: latest_time を取り、変わっていたらその時刻の全国の値を取る。
// 積雪は正時の版の時だけ替える（間が空いて正時の版を飛ばした時は、その版を1本足す）。
// 見張りがあって間が飛んだ時は、間の版も取って続いた2版ずつ判定する（取れない版は飛ばす）
async function refresh() {
  if (S.loading || !S.t) return;
  S.loading = true;
  S.lastCheck = Date.now();
  S.same = false;
  const wasFailed = S.failed, lostWas = S.snowLost;
  let fresh = null, err = null;
  try {
    const t = parseLatest(await getText(latestURL()));
    if (t.ms > S.t.ms) {
      const prevT = S.t, prevById = S.byId;
      const h = hourOf(t.ms);
      const needHour = h !== t.ms && (S.snowMs == null || h > S.snowMs);
      // 同じ版は1回だけ取る。積雪の版と間の版は取れなければ null にし、取り直しは止めない
      const side = new Map();
      const extra = (ms, what) => {
        if (!side.has(ms)) {
          side.set(ms, getJSON(mapURL(timeOf(ms))).catch((e) => {
            console.warn(`${what}を取れなかった:`, e.message);
            return null;
          }));
        }
        return side.get(ms);
      };
      const gaps = keep.watches().length ? gapsOf(prevT.ms, t.ms) : [];
      const [map, hourMap, ...mids] = await Promise.all([
        getJSON(mapURL(t)),
        needHour ? extra(h, '積雪の版') : null,
        ...gaps.map((ms) => extra(ms, '間の版')),
      ]);
      const snowWas = [S.snow, S.snowMs, S.snowLost];
      if (h === t.ms) setSnow(map, h);
      else if (hourMap) setSnow(hourMap, h);
      else if (needHour) loseSnow();
      try {
        ingest(t, map);
      } catch (e) {
        [S.snow, S.snowMs, S.snowLost] = snowWas;
        throw e;
      }
      const between = gaps.map((ms, k) => mids[k] && { t: timeOf(ms), by: tempsOf(mids[k]) }).filter(Boolean).reverse();
      const chain = [{ t: prevT, by: prevById }, ...between, { t, by: S.byId }];
      const list = keep.watches();
      const found = [];
      for (let k = 1; k < chain.length; k++) found.push(...keep.judge(chain[k - 1].t, chain[k].t, list, chain[k - 1].by, chain[k].by));
      fresh = keep.addAlerts(found);
    } else {
      S.same = true;
    }
    S.failed = false;
  } catch (e) {
    err = e || new Error('取り直せなかった');
    S.failed = true;
  } finally {
    S.loading = false;
  }
  if (err) logFail('取り直せなかった:', err);
  setNote();
  if (fresh) {
    const gone = update();
    // 積雪が取れなくなった・取れるようになった時、積雪で絞るか並べていれば一覧の文を続ける
    const more = S.snowLost !== lostWas && (V.f.has('snow') || sortOf(V.sort).key === 'snow') ? listLine() : '';
    announce(fitLine(updateLines(fresh, gone).map((x) => x + more)));
  } else if (S.failed && !wasFailed) {
    announce(`取り直せませんでした。${clock(S.t)}の値のままです。`);
  }
}

// 取り直した値を画面に当てる。開いているページと、フォーカスのある缶と行は動かさない。
// 開いていた観測所が今回の版に無ければ、その番号を返す
function update() {
  const focused = document.activeElement;
  const was = S.list[S.active];
  const tWas = S.list[S.tActive];
  derive();
  const gone = V.s && !S.byId.has(V.s) ? V.s : null;
  if (gone) V.s = null;
  const keepP = Math.min(S.page, lastPage());
  if (keepP !== S.page) pageTo(keepP);
  const start = S.page * S.per;
  const a = was && S.byId.get(was.id);
  S.active = a && a.i >= start && a.i < start + S.per
    ? a.i
    : Math.min(Math.max(start, Math.min(S.active, start + S.per - 1)), Math.max(0, S.list.length - 1));
  const ta = tWas && S.byId.get(tWas.id);
  S.tActive = ta && ta.i >= 0 ? ta.i : Math.min(S.tActive, Math.max(0, S.list.length - 1));
  setWhen();
  // 表か見張りの画面の間は、見えていない棚を作り直さない（缶の画面へ戻る所で描く）
  if (V.view === 'table' || V.screen === 'watch') {
    S.shelfDirty = true;
    setRange();
  } else {
    renderShelf();
    S.shelfDirty = false;
  }
  renderTable();
  const s = S.shown && S.byId.get(S.shown);
  if (s) {
    setLcd(s);
    setSnowRow(s);
    renderWatchBox();
    loadPoints(s);
  } else if (S.shown || V.s == null) renderIdle();
  renderTray();
  if (V.screen === 'watch') renderRoom();
  renderCount();
  syncChips();
  setTitle();
  writeURL(false);
  if (gone) {
    // 狭い幅で1件の画面のまま止まらないよう、画面を一覧に戻す
    renderScreen();
    if (el.panel.contains(document.activeElement)) focusHome();
  }
  rescue(focused);
  return gone;
}

// ---------- 取り直しの時計 ----------
// 待つのは前に取りに行った時から。latest_time が前と同じだった回は90秒で確かめ直す
function schedule(wait = S.same ? SOON : TICK) {
  clearTimeout(S.timer);
  S.timer = 0;
  if (!keep.auto() || document.hidden) return;
  S.timer = setTimeout(tick, Math.max(1000, S.lastCheck + wait - Date.now()));
}

// どの抜け方でも次の時計を掛ける
async function tick() {
  S.timer = 0;
  try {
    if (!S.loading) {
      if (S.t) await refresh();
      else await load();
    }
  } finally {
    schedule();
  }
}

// 表に戻った時と入りに戻した時は1回取る（1分以内に取った後なら待つ）
function wake() {
  if (!keep.auto() || document.hidden) return;
  if (Date.now() - S.lastCheck >= 60e3) tick();
  else schedule();
}

// ---------- 上の帯 ----------
function setWhen() {
  el.when.textContent = `${S.t.M}月${S.t.D}日 ${clock(S.t)}の値`;
}

function setNote() {
  const t = !keep.auto() ? '止めています' : S.failed ? '取り直せませんでした' : '';
  el.note.textContent = t;
  el.note.hidden = !t;
}

function syncNav() {
  const w = V.screen === 'watch' && !!S.t;
  el.navObs.setAttribute('href', urlOf({ ...V, screen: 'obs' }));
  el.navWatch.setAttribute('href', urlOf({ ...V, screen: 'watch' }));
  el.trayAll.setAttribute('href', urlOf({ ...V, screen: 'watch' }));
  if (w) {
    el.navWatch.setAttribute('aria-current', 'page');
    el.navObs.removeAttribute('aria-current');
  } else {
    el.navObs.setAttribute('aria-current', 'page');
    el.navWatch.removeAttribute('aria-current');
  }
  // まだ見ていない知らせの数。見張りの画面で見たら消える（renderRoom）
  const n = keep.unread().length;
  const html = n > 0
    ? `<span class="nav-t">知らせ</span><span class="nav-n" aria-hidden="true">${n}</span><span class="vh">　新しい知らせ${n}件</span>`
    : '<span class="nav-t">知らせ</span>';
  if (el.navWatch.innerHTML !== html) el.navWatch.innerHTML = html;
}

// 条件の札・見方の切り替え・探す欄・表の見出しに URL の状態を映す。値を取れていない間は押せない
function syncChips() {
  const { key, desc } = sortNow();
  for (const b of [...el.chips, ...el.segs]) {
    if (S.t) b.removeAttribute('aria-disabled');
    else b.setAttribute('aria-disabled', 'true');
  }
  for (const b of el.chips) {
    const k = b.dataset.chip;
    if (k === 'sort') {
      // いまの並びの名前。気温の並びは押すと寒い順と暖かい順を入れ替え、ほかの並びは押すと寒い順に戻す
      const temp = key === 'temp';
      b.querySelector('.chip-t').textContent = CHIP[key][desc ? 1 : 0];
      b.querySelector('.chip-next').textContent = `　押すと${CHIP.temp[temp && !desc ? 1 : 0]}にします`;
      b.querySelector('.arr path').setAttribute('d', desc ? P_DOWN : P_UP);
      b.removeAttribute('aria-pressed');
      if (temp) delete b.dataset.on;
      else b.dataset.on = 'true';
    } else {
      b.setAttribute('aria-pressed', String(V.f.has(k)));
      // 積雪の版が取れていない間は、雪のある所で絞れない（絞っている時は外せる）
      if (k === 'snow' && S.t && S.snowLost && !V.f.has(k)) b.setAttribute('aria-disabled', 'true');
    }
  }
  for (const b of el.segs) b.setAttribute('aria-pressed', String(b.dataset.view === V.view));
  if (document.activeElement !== el.find && el.find.value !== V.q) el.find.value = V.q || '';
  for (const th of el.heads) {
    const on = th.dataset.key === key;
    // 積雪の版が取れていない間は、積雪の列で並べられない
    const sb = th.querySelector('.sort-b');
    if (th.dataset.key === 'snow' && S.t && S.snowLost) sb.setAttribute('aria-disabled', 'true');
    else sb.removeAttribute('aria-disabled');
    if (on) th.setAttribute('aria-sort', desc ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
    th.querySelector('.si').innerHTML = `<path d="${on ? (desc ? P_DOWN : P_UP) : P_BOTH}"/>`;
  }
}

function setTitle() {
  if (V.screen === 'watch' && S.t) {
    document.title = `知らせ｜${SITE}`;
    return;
  }
  const s = V.s && S.byId.get(V.s);
  document.title = s ? `${s.name} ${textTemp(s)}｜${SITE}` : SITE;
}

// 読み上げの入れ物と下の帯の字幕。同じ文が続く時は一度空けてから入れ、もう一度読ませる
let sayTimer = 0;
function announce(text) {
  clearTimeout(sayTimer);
  if (el.caption.textContent !== text) {
    el.caption.textContent = text;
    return;
  }
  el.caption.textContent = '';
  sayTimer = setTimeout(() => { el.caption.textContent = text; }, 150);
}

function listLine() { return listLines()[0]; }
// 一覧の文。[詳しい文, 短い文]。短い文は条件の名前を省く（条件は札と探す欄に出ている）
function listLines() {
  const { key, desc } = sortOf(V.sort);
  if (S.snowLost && (V.f.has('snow') || key === 'snow')) return ['積雪の値を気象庁から取れませんでした。次の取り直しでもう一度取ります。', '積雪の値を取れませんでした。'];
  const order = ORDER[key][desc ? 1 : 0];
  const cond = [...(V.q ? [`「${V.q}」`] : []), ...FILTERS.filter((k) => V.f.has(k)).map((k) => FLABEL[k])].join('・');
  if (!S.list.length) return [`${cond}で絞ると、当たる観測所はありません。`, '当たる観測所はありません。'];
  const head = cond ? `${cond}で絞った、` : '';
  const two = (body, tail = '') => [`${head}${body}${tail}`, `${cond ? '絞り込んだ' : ''}${body}`];
  if (key === 'temp') {
    const ok = S.list.filter((s) => s.st === 'ok').length;
    const rest = S.list.length - ok;
    return two(`${rest ? '気温のある' : ''}${ok}か所を${order}に並べました。`, rest ? `値の無い${rest}か所は後ろに並べました。` : '');
  }
  let tail = '';
  if (NONE[key]) {
    const W = watchMap();
    const none = S.list.filter((s) => keyVal(s, key, W) == null).length;
    if (none) tail = `${NONE[key]}${none}か所は後ろに並べました。`;
  }
  return two(`${S.list.length}か所を${order}に並べました。`, tail);
}

// 取り直しの文の候補。詳しい順に並べ、横に並べる幅では字幕の2行に入るいちばん詳しい文を使う（fitLine）。
// またいだ所は3か所まで名前と知らせる温度を言い、4か所からは数と先頭の2つ。入らなければ名前を削り、最後は数だけにする
function updateLines(fresh, gone = null) {
  const t = clock(S.t);
  const g = gone ? `${nameOf(gone)}は今回の値にありません。` : '';
  const n = keep.watches().length;
  const ids = new Set();
  const hits = (fresh || []).filter((a) => !ids.has(a.id) && ids.add(a.id));
  if (!n || !hits.length) return g ? [`${t}の値になりました。${g}`, `${t}の値。${g}`] : [`${t}の値になりました。`];
  const k = hits.length;
  const cnt = `${k}か所が知らせる温度をまたぎました。`;
  const out = [];
  if (k <= 3) {
    const said = hits.map((a) => `${nameOf(a.id)}が${sayTh(a.th)}を${a.dir === 'below' ? '下回りました' : '上回りました'}`);
    out.push(`${t}の値になりました。${g}知らせる観測所${n}か所のうち、${said.join('、')}。`);
    out.push(`${t}の値になりました。${g}${hits.map((a) => nameOf(a.id)).join('、')}が知らせる温度をまたぎました。`);
  } else {
    const head = hits.slice(0, 2).map((a) => nameOf(a.id)).join('、');
    out.push(`${t}の値になりました。${g}知らせる観測所${n}か所のうち${k}か所が知らせる温度をまたぎました（${head}ほか）。知らせの画面に並べました。`);
  }
  out.push(`${t}の値になりました。${g}${cnt}知らせの画面に並べました。`);
  out.push(`${t}、${gone ? `${nameOf(gone)}は値にありません。` : ''}${cnt}`);
  return out;
}

// 横に並べる幅では字幕の帯は2行まで（帯を伸ばさない）。候補を詳しい順に当て、2行に入る最初の文を返す。
// 測る間だけ字を差し替え、同じ処理の中で元に戻す（読み上げに出るのは announce で入れた文だけ）
function fitLine(cands) {
  if (cands.length < 2 || !WIDE.matches) return cands[0];
  const c = el.caption, was = c.textContent;
  let pick = cands[cands.length - 1];
  for (const t of cands) {
    c.textContent = t;
    if (c.scrollHeight <= c.clientHeight + 1) {
      pick = t;
      break;
    }
  }
  c.textContent = was;
  return pick;
}

// 選んで開いている観測所が、いまの絞り込みで一覧から外れた時の一言（詳しい文と短い文）
function outLines() {
  const s = S.shown && S.byId.get(S.shown);
  return s && s.i < 0 ? [`選んでいる${s.name}は入っていません。`, `${s.name}は外れています。`] : [''];
}

// 並びと絞り込みを替えた時の字幕。横に並べる幅では2行に入るいちばん詳しい文にする。
// 削る順は、外れた観測所の言い方、次に一覧の文の条件。外れた観測所のことはどの文にも残す
function listSay() {
  const L = listLines(), O = outLines();
  return fitLine([...new Set(L.flatMap((l) => O.map((o) => l + o)))]);
}

// ---------- 一覧（缶の並び） ----------
function slotHTML(s, w) {
  const lines = splitName(s.name).map((x) => `<span>${esc(x)}</span>`).join('');
  const tag = s.st === 'ok'
    ? `${fmt(s.v)}<span class="tag-u">℃</span>`
    : `<span class="tag-x">${s.st === 'rest' ? '休止中' : '欠測'}</span>`;
  const cap = capOf(s);
  return `<span class="can ${tierOf(s)}" aria-hidden="true">${cap ? `<span class="can-snow s${cap}" aria-hidden="true"></span>` : ''}<span class="can-n">${lines}</span></span>` +
    (w ? wtagHTML(s, w) : '') +
    `<span class="tag" aria-hidden="true">${tag}</span>` +
    `<span class="lab" aria-hidden="true">${labelOf(s)}</span>` +
    `<span class="btn" aria-hidden="true"></span>`;
}

// 読み上げの名前は「名前　都道府県　気温　積雪　見張り」の順。見張っていない缶も「見張りなし」と言う
const ariaName = (s, w) => `${s.name}　${s.pref}　${sayTemp(s)}${capOf(s) ? `　積雪${s.snow.v}センチ` : ''}　` +
  (w ? `${sayWatch(w)}知らせる${isOut(s, w) ? `　${outSay(w)}` : ''}${keep.unreadOf(w.id) > 0 ? '　新しい知らせあり' : ''}` : '知らせなし');

// 缶の枠は作り直さず中身だけ替える（取り直しの時にフォーカスと読み上げの位置を落とさない）
function fillSlot(a, s, W) {
  const w = W.get(s.id) || null;
  const sig = `${s.id}|${s.st}|${s.v}|${tierOf(s)}|${capOf(s)}|${s.snow && s.snow.st === 'ok' ? s.snow.v : ''}|` +
    `${w ? `${w.th}${w.dir}|${isOut(s, w) ? 'out' : 'in'}|${keep.unreadOf(w.id) > 0 ? 'new' : ''}` : ''}`;
  if (a.dataset.sig !== sig) {
    a.dataset.sig = sig;
    a.dataset.id = s.id;
    a.className = `slot ${kindOf(s)}${s.st === 'rest' ? ' rest' : ''}`;
    a.setAttribute('aria-label', ariaName(s, w));
    a.innerHTML = slotHTML(s, w);
  }
  a.setAttribute('href', urlOf({ ...V, s: s.id, screen: 'obs' }));
  a.dataset.i = String(s.i);
  a.tabIndex = s.i === S.active ? 0 : -1;
  if (s.id === V.s) a.setAttribute('aria-current', 'true');
  else a.removeAttribute('aria-current');
}

// hold: フォーカスのある缶を、同じ観測所（ページから出たら同じ位置）に残す
// 表を出している間は缶を描かず（S.page は表のページ）、缶の画面へ戻る時に描く
function renderShelf({ hold = true } = {}) {
  const tbl = V.view === 'table' && !!S.t;
  const PER = perOf(tbl ? 'table' : 'can');
  const start = S.page * PER;
  const n = S.list.length;
  let inShelf = false;
  if (tbl) S.shelfDirty = true;
  else {
    const items = S.list.slice(start, start + PER);
    const ae = document.activeElement;
    inShelf = hold && ae && ae.matches && ae.matches('#shelf a.slot');
    const kids = el.shelf.children;
    if (inShelf) {
      const k = items.findIndex((s) => s.id === ae.dataset.id);
      const pos = Array.prototype.indexOf.call(kids, ae.parentElement);
      if (k >= 0) S.active = start + k;
      else if (items.length) S.active = start + Math.min(pos, items.length - 1);
    }
    while (kids.length > items.length) el.shelf.lastElementChild.remove();
    while (kids.length < items.length) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'slot';
      li.append(a);
      el.shelf.append(li);
    }
    const W = watchMap();
    items.forEach((s, k) => fillSlot(kids[k].firstElementChild, s, W));
    S.shelfDirty = false;
    if (!el.shelf.hidden && el.glass.clientWidth) fitNames();
  }
  setRange();
  if (inShelf) focusSlot(S.active);
}

// 下の段の「何本目／全何本」と前後のボタン、当たる所が無い時の文。棚を描かない時（表・見張りの画面）も書く
function setRange() {
  const tbl = V.view === 'table' && !!S.t;
  const PER = perOf(tbl ? 'table' : 'can');
  const start = S.page * PER;
  const n = S.list.length;
  const u = tbl ? 'か所' : '本';
  // 単位は .rg-u に入れる。下の段を1行に収める幅では、単位を見た目から外す（読み上げには残す）
  el.range.innerHTML = n ? `${start + 1}〜${Math.min(start + PER, n)}<span class="rg-u">${u}目</span>／${n}<span class="rg-u">${u}</span>` : '';
  setPager();
  if (S.t && !S.loading) {
    el.state.hidden = n > 0;
    if (!n) el.stateT.textContent = listLine();
  }
}

function syncShelf() {
  for (const a of el.shelf.querySelectorAll('a.slot')) {
    a.tabIndex = +a.dataset.i === S.active ? 0 : -1;
    if (a.dataset.id === V.s) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
}

// 前と次のボタン。缶は 列×段 の「本」、表は100行の「か所」。次が無い時は次のボタンを隠す
function setPager() {
  const n = S.list.length, tbl = V.view === 'table' && !!S.t, PER = perOf(tbl ? 'table' : 'can');
  const noPrev = !n || S.page <= 0;
  const noNext = !n || S.page >= lastPage();
  el.prev.setAttribute('aria-disabled', String(noPrev));
  el.next.setAttribute('aria-disabled', String(noNext));
  el.next.hidden = noNext;
  const rest = n - (S.page + 1) * PER;
  el.prevN.textContent = String(PER);
  el.nextN.textContent = String(rest > 0 ? Math.min(PER, rest) : PER);
  el.prevU.textContent = el.nextU.textContent = tbl ? 'か所' : '本';
}

function renderCount() {
  el.count.textContent = S.t ? `${S.list.length}か所` : '';
}

// ページが替わった時の字幕
function pageLine() {
  const n = S.list.length, per = perOf(V.view), a = S.page * per + 1, b = Math.min(n, S.page * per + per);
  return V.view === 'table' ? `${a}〜${b}か所目、全${n}か所を出しました。` : `${a}〜${b}本目、全${n}本を出しました。`;
}

// キーで動いてページをまたいだ時は、履歴を積まずに置き換える
function showIndex(i, { focus = false } = {}) {
  const p = Math.floor(i / S.per);
  S.active = i;
  if (p !== S.page) {
    pageTo(p);
    renderShelf({ hold: false });
    writeURL(false);
    announce(pageLine());
  } else {
    syncShelf();
  }
  if (focus) focusSlot(i);
}

function focusSlot(i) {
  const a = el.shelf.querySelector(`a.slot[data-i="${i}"]`);
  if (a) a.focus();
}

// 前と次のボタン: 履歴を積む。表を出している間は表のページを送る
function turnPage(d) {
  const p = S.page + d;
  if (!S.list.length || p < 0 || p > lastPage()) return;
  const onNext = document.activeElement === el.next;
  pageTo(p);
  if (V.view === 'table') {
    S.tActive = p * T_PER;
    S.tReveal = 'top';
  } else S.active = p * S.per;
  renderShelf({ hold: false });
  renderTable({ hold: false });
  writeURL(true);
  announce(pageLine());
  // 最後のページで次のボタンが消えたら、前のボタンへ
  if (onNext && el.next.hidden) el.prev.focus();
}

// 列の数は窓の幅と缶の幅（5rem）から。横に並べる幅（1024 以上）は、段の数を窓の高さから決めて
// 上の帯から字幕の帯までを最初の画面に収め、1ページを 列×段 にする。1列に組み替える幅は36本のまま縦に送る
const WIDE = matchMedia('(min-width: 1024px)');
const TALL = 880; // これより低い窓は、上下の帯をいつも詰める
const px = (v) => parseFloat(v) || 0;
const remPx = () => px(getComputedStyle(document.documentElement).fontSize) || 16;

// 段の数。1段は 13.375rem から数える。2段に足りない低い窓は 13.125rem まで詰めて2段にし（帽子と見張りの札は段の中に収まる）、
// それでも入らない時は1段にする（index.html の head の script と同じ式）
function rowsOf(h) {
  const R = remPx(), n = Math.floor((h + 1) / (13.375 * R));
  if (n >= 2) return Math.min(6, n);
  return h + 1 >= 2 * 13.125 * R ? 2 : 1;
}

// 今の上下の帯で、棚に使える高さ h と、そこに入る段の数 n
function rowsFit() {
  const m = getComputedStyle(el.machine);
  const gap = px(getComputedStyle(el.front).rowGap);
  const room = innerHeight - el.top.offsetHeight - el.foot.offsetHeight - px(m.paddingTop) - px(m.paddingBottom)
    - el.bar.offsetHeight - el.pager.offsetHeight - 2 * gap;
  return { n: rowsOf(room), h: room };
}

// 段の数・1段の高さ・棚に使える高さ・詰めるかは html に書く。1段は 13.375rem から 20rem まで伸ばして、使える高さを埋める（棚と下の段の間を空けない）。
// 棚が1段しか入らない低い窓では、段を使える高さいっぱいにし、缶・値札・ボタンを 15.5rem の段と同じ割合で大きく描く（--can-k 倍。style.css の data-rows="1"）。
// 列の数は大きくした缶の幅で数え直すので、1ページの本数は減る。表は段の高さに関わらず、棚に使える高さ（--shelf-h）を全部使う
function fitRows() {
  const d = document.documentElement;
  if (!WIDE.matches) {
    S.k = 1;
    d.style.removeProperty('--can-k');
    delete d.dataset.fit;
    d.style.removeProperty('--rows');
    d.style.removeProperty('--row-h');
    d.style.removeProperty('--shelf-h');
    delete d.dataset.rows;
    return 3;
  }
  d.dataset.fit = 'tight';
  let f = rowsFit();
  if (innerHeight > TALL) {
    delete d.dataset.fit;
    const loose = rowsFit();
    if (loose.n >= f.n) f = loose;
    else d.dataset.fit = 'tight';
  }
  const rows = f.n;
  const R = remPx();
  // 1段の時の缶の倍率。字を2倍にした時は掛けない
  const k = rows === 1 && !d.classList.contains('look-big') ? Math.max(1, f.h / (15.5 * R)) : 1;
  const rowH = k > 1 ? f.h : Math.max(13.125 * R, Math.min(f.h / rows, (rows === 1 ? 15.5 : 20) * R));
  if (k > 1) d.style.setProperty('--can-k', k.toFixed(4));
  else d.style.removeProperty('--can-k');
  S.k = k;
  d.style.setProperty('--rows', String(rows));
  // 棚に使える高さは段の高さの合計を下回らない（字を2倍にした時などに使える高さが足りなくても、表が潰れない）
  d.style.setProperty('--shelf-h', `${Math.max(f.h, rows * rowH)}px`);
  d.style.setProperty('--row-h', `${rowH}px`);
  d.dataset.rows = String(rows);
  return rows;
}

function measureCols() {
  const w = el.glass.clientWidth;
  if (!w) return; // 見張りの画面か、狭い幅の1件の画面を出している間
  const wide = WIDE.matches;
  // 段の数と缶の倍率を先に決め、列は倍率を掛けた缶の幅（5rem × 倍率）で数える
  const rows = fitRows();
  const cols = Math.max(1, Math.min(18, Math.floor(w / (5 * remPx() * (wide ? S.k : 1)))));
  // 列の数は毎回書く（初めの値と同じ時に書かずに抜けると、CSS の既定の列で描かれる）
  document.documentElement.style.setProperty('--cols', String(cols));
  el.shelf.style.setProperty('--cols', String(cols));
  const per = wide ? cols * rows : 36;
  S.rows = rows;
  S.cols = cols;
  if (per !== S.per) {
    S.per = per;
    if (!S.list.length) return;
    // 表のページは100行のまま。缶へ戻る時に、同じ先頭の位置からページを出し直す
    if (V.view === 'table') {
      S.shelfDirty = true;
      return;
    }
    // 見る人の決めた先頭の位置（S.anchor）の載るページを出し直す。位置そのものは替えない。缶にフォーカスがある時はその缶のページ
    const inShelf = el.shelf.contains(document.activeElement);
    S.page = V.p = Math.min(lastPage(), Math.floor((inShelf ? S.active : S.anchor || 0) / per));
    const start = S.page * per;
    if (S.active < start || S.active >= start + per) S.active = Math.min(start, S.list.length - 1);
    renderShelf({ hold: false });
    if (inShelf) focusSlot(S.active);
    writeURL(false);
    return;
  }
  // 見えない間に描かずに飛ばした棚は、缶の画面へ戻った時に描く
  if (S.shelfDirty && S.list.length && V.view !== 'table' && !el.shelf.hidden) renderShelf();
}

// ---------- 一覧（表） ----------
function rowHTML(s, W) {
  const w = W.get(s.id) || null;
  const alt = s.alt != null ? `${s.alt}m` : numHTML('–', '分からない');
  const sn = S.snowLost ? numHTML('–', '取れませんでした')
    : !s.snow ? numHTML('–', '測っていない')
      : s.snow.st === 'ok' ? `${s.snow.v}cm`
        : `<span class="t-x">${s.snow.st === 'rest' ? '休止中' : '欠測'}</span>`;
  const wt = w ? `${wtagHTML(s, w)}<span class="vh">${sayWatch(w)}${isOut(s, w) ? `　${outSay(w)}` : ''}</span>` : numHTML('–', 'なし');
  const sw = s.st === 'ok' ? `<span class="t-sw ${tierOf(s)}" aria-hidden="true"></span>` : '';
  return `<tr data-id="${esc(s.id)}" data-i="${s.i}" aria-rowindex="${s.i + 2}">` +
    `<th scope="row" class="c-name"><a class="t-a" href="${esc(openURL(s.id))}" tabindex="-1" aria-label="${esc(ariaName(s, w))}">${esc(s.name)}</a></th>` +
    `<td class="c-pref">${esc(s.pref)}</td>` +
    `<td class="c-alt num">${alt}</td>` +
    `<td class="c-temp num">${sw}${tempHTML(s)}</td>` +
    `<td class="c-snow num">${sn}</td>` +
    `<td class="c-watch">${wt}</td></tr>`;
}

// 表も1ページ100行で送る。行はページか一覧か値か見張りが替わった時だけ作り直す
function renderTable({ hold = true } = {}) {
  if (el.tbl.hidden) return;
  const n = S.list.length;
  const start = S.page * T_PER;
  const ae = document.activeElement;
  const tr0 = hold && el.tbody.contains(ae) ? ae.closest('tr') : null;
  if (S.tDirty || S.tDrawn !== start) {
    const W = watchMap();
    el.tbody.innerHTML = S.list.slice(start, start + T_PER).map((s) => rowHTML(s, W)).join('');
    el.grid.setAttribute('aria-rowcount', String(n + 1));
    el.grid.tHead.rows[0].setAttribute('aria-rowindex', '1');
    S.tDirty = false;
    S.tDrawn = start;
  }
  if (tr0) {
    const s = S.byId.get(tr0.dataset.id);
    S.tActive = s && s.i >= 0 ? s.i : +tr0.dataset.i;
  }
  syncTable();
  if (tr0 && !el.tbody.contains(document.activeElement)) focusRow(S.tActive);
  if (S.tReveal && el.tbody.rows.length) {
    if (!tr0) {
      if (S.tReveal === 'top') el.tbl.scrollTop = 0;
      else revealRow(S.tActive);
    }
    S.tReveal = null;
  }
}

// 一覧の位置 i の行（描いているページの中だけ）
const rowOf = (i) => el.tbody.querySelector(`tr[data-i="${i}"]`);

// 行が枠の外なら、枠の中だけを送って真ん中あたりに出す。ページは動かさない
function revealRow(i) {
  const tr = rowOf(i);
  const box = el.tbl;
  if (!tr || box.scrollHeight <= box.clientHeight) return;
  const head = box.querySelector('thead').getBoundingClientRect().height;
  const b = box.getBoundingClientRect(), r = tr.getBoundingClientRect();
  const top = r.top - b.top - box.clientTop + box.scrollTop;
  const bottom = top + r.height;
  if (top >= box.scrollTop + head && bottom <= box.scrollTop + box.clientHeight) return;
  box.scrollTop = Math.max(0, top - head - (box.clientHeight - head - r.height) / 2);
}

function syncTable() {
  if (el.tbl.hidden || S.tDirty) return;
  const rows = el.tbody.rows;
  if (!rows.length) return;
  const start = S.tDrawn;
  S.tActive = Math.max(start, Math.min(S.tActive, start + rows.length - 1));
  for (const a of el.tbody.querySelectorAll('a[tabindex="0"]')) a.tabIndex = -1;
  rowOf(S.tActive).querySelector('a').tabIndex = 0;
  for (const tr of el.tbody.querySelectorAll('tr.sel')) {
    tr.classList.remove('sel');
    tr.querySelector('a').removeAttribute('aria-current');
  }
  const s = V.s && S.byId.get(V.s);
  const tr = s && s.i >= 0 ? rowOf(s.i) : null;
  if (tr) {
    tr.classList.add('sel');
    tr.querySelector('a').setAttribute('aria-current', 'true');
  }
}

function focusRow(i) {
  const tr = rowOf(i);
  if (tr) tr.querySelector('a').focus();
}

// キーで行を動く。ページの端を越えたら、そのページを出してから行へ（履歴は置き換える）
function showRow(j) {
  const p = Math.floor(j / T_PER);
  S.tActive = j;
  if (p !== S.page) {
    pageTo(p);
    renderShelf({ hold: false });
    renderTable({ hold: false });
    writeURL(false);
    announce(pageLine());
  } else syncTable();
  focusRow(j);
}

// ---------- 1件 ----------
const lcdNum = (v) => `<span aria-hidden="true">${fmtDot(v)}<span class="lcd-u">℃</span></span><span class="vh">${say(v)}</span>`;

function setLcd(s) {
  el.lcdV.innerHTML = s.st === 'ok' ? lcdNum(s.v) : `<span class="lcd-w">${s.st === 'rest' ? '休止中' : '欠測'}</span>`;
}

// 積雪は測っている所だけ出す。値の時刻は正時の版。積雪の版を取れなかった間は、行を消さずにそう出す
function setSnowRow(s) {
  if (S.snowLost) {
    el.snowRow.hidden = false;
    el.snow.textContent = '取れませんでした';
    return;
  }
  el.snowRow.hidden = !s.snow;
  if (!s.snow) return;
  const tm = S.snowMs != null ? `<span class="tm">${clock(timeOf(S.snowMs))}</span>` : '';
  el.snow.innerHTML = s.snow.st === 'ok' ? `${s.snow.v}cm${tm}` : s.snow.st === 'rest' ? '休止中' : '欠測';
}

// 横に並べる幅で、名前が「リンクを写す」の横の1行に入らない時は、名前の字を小さくする（1.5rem まで）
function fitTitle() {
  const h = el.name;
  h.style.fontSize = '';
  if (!WIDE.matches || el.copy.hidden || !h.clientWidth) return;
  const head = h.parentElement;
  const cs = getComputedStyle(head);
  const room = head.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight) - el.copy.offsetWidth - px(cs.columnGap) - 1;
  // 名前の字の幅そのもの（箱の幅は行の残りに伸びるので使わない）
  h.style.whiteSpace = 'nowrap';
  const range = document.createRange();
  range.selectNodeContents(h);
  const need = Math.ceil(range.getBoundingClientRect().width);
  h.style.whiteSpace = '';
  if (need <= room) return;
  const fs = px(getComputedStyle(h).fontSize);
  h.style.fontSize = `${Math.max(1.5 * remPx(), Math.floor((fs * room) / need))}px`;
}

// いまの絞り込みの名前（条件の札と探す字）。絞っていなければ ''
const condText = () => [...FILTERS.filter((k) => V.f.has(k)).map((k) => FLABEL[k]), ...(V.q ? [`「${V.q}」`] : [])].join('・');

// 選ぶ前の表示窓の見出し。棚の先頭の所を、並びの言い方で呼ぶ
const IDLE = {
  temp: ['いちばん寒い', 'いちばん暖かい'],
  alt: ['標高がいちばん低い', '標高がいちばん高い'],
  snow: ['積雪がいちばん少ない', '積雪がいちばん多い'],
  watch: ['知らせる温度がいちばん低い', '知らせる温度がいちばん高い'],
};
// 並べた値を持っているか。値の無い所は後ろに並ぶので、先頭が持っていなければ1つも無い
const hasKey = (s, key) => (key === 'temp' ? s.st === 'ok'
  : key === 'alt' ? s.alt != null
    : key === 'snow' ? !!(s.snow && s.snow.st === 'ok')
      : key === 'watch' ? !!keep.watchOf(s.id) : true);

// 選ぶ前は、いまの並びと絞り込みで棚の先頭に来る所の気温。値の時刻は上の帯だけに出す
function renderIdle() {
  S.shown = null;
  S.line = null;
  el.panel.classList.add('idle');
  el.name.textContent = '観測所を選ぶと、ここに出ます';
  el.name.style.fontSize = '';
  el.copy.hidden = true;
  el.copyUrl.hidden = true;
  el.hint.hidden = false;
  el.body.hidden = true;
  const { key, desc } = sortNow();
  const cond = condText();
  const label = `${cond ? `${cond}で` : ''}${IDLE[key] ? IDLE[key][desc ? 1 : 0] : `${ORDER[key][desc ? 1 : 0]}の先頭`}`;
  const top = S.list[0];
  if (top && hasKey(top, key)) {
    el.lcdK.textContent = `${label}　${top.name}`;
    setLcd(top);
  } else {
    el.lcdK.textContent = label;
    el.lcdV.innerHTML = '<span aria-hidden="true">--.-</span>';
  }
  renderWatchBox();
}

// 絞り込みの外の観測所を開いている時は、一覧に出ていないと断り、外すボタンを出す
function setOut(s) {
  const cond = condText();
  const show = !!(s && s.i < 0 && cond);
  // 出さない時も中身は入れておく（fitInfo が出た時の高さで測る。hidden の間は読み上げにも出ない）
  const html = `<span class="d-out-t"><span class="d-out-c">いまの</span>絞り込み<span class="d-out-c">（${esc(cond)}）</span>から外れています</span><button type="button" class="d-clear">絞り込みを外す</button>`;
  el.dOut.hidden = !show;
  if (el.dOut.innerHTML !== html) el.dOut.innerHTML = html;
}

function renderPanel(s) {
  S.shown = s.id;
  S.line = null;
  el.panel.classList.remove('idle');
  el.name.textContent = s.name;
  el.copy.hidden = false;
  el.copyUrl.hidden = true;
  fitTitle();
  el.hint.hidden = true;
  el.body.hidden = false;
  el.lcdK.textContent = `いまの気温　${s.name}`;
  setLcd(s);
  el.yomi.textContent = s.kana;
  el.where.textContent = s.alt != null ? `${s.pref}　標高 ${s.alt}m` : s.pref;
  el.min.textContent = '…';
  el.max.textContent = '…';
  setSnowRow(s);
  el.chart.innerHTML = '<p class="msg">線を取っています</p>';
  renderWatchBox();
}

// page: 缶の並びのページを、その缶の載るページにする（表・取り出し口・見張りの画面から開く時）
function select(id, { focus = false, page = false } = {}) {
  if (!S.byId.has(id)) return;
  go(page ? { s: id, screen: 'obs', p: null } : { s: id, screen: 'obs' });
  if (focus) el.name.focus();
}

// ---------- 過去24時間（point） ----------
// point を最大9本（3時間ごと）。取った物は jma.js が持ち、伸びている版だけ値の時刻が進んだら取り直す
async function loadPoints(s) {
  const t = S.t;
  if (!t) return;
  const end = t.ms;
  const start = end - 24 * HOUR;
  // きょうの最低と最高は、その日の0時10分以降の版から取る（0時00分の版は前の日の値）
  const today = jst(end);
  const from = Date.UTC(today.Y, today.M - 1, today.D, 0, 10) - 9 * HOUR;
  const blocks = await Promise.all(blockStarts(end).map((b) => getPoint(s.id, b, end)));
  if (S.shown !== s.id || S.t !== t) return;

  const pts = [];
  let last = null;
  for (const blk of blocks) {
    if (!blk) continue;
    for (const [k, o] of Object.entries(blk)) {
      if (!/^\d{14}$/.test(k) || !o) continue;
      const ms = keyMs(k);
      if (ms <= start || ms > end) continue;
      const r = readVal(o.temp);
      if (r.st === 'ok') pts.push({ ms, v: r.v });
      if (o.minTemp && o.maxTemp && ms >= from && (!last || ms > last.ms)) last = { ms, o };
    }
  }
  pts.sort((a, b) => a.ms - b.ms);

  if (end < from) {
    el.min.textContent = '0時10分の値から出ます';
    el.max.textContent = '0時10分の値から出ます';
  } else if (last) {
    el.min.innerHTML = extreme(last.o.minTemp, last.o.minTempTime);
    el.max.innerHTML = extreme(last.o.maxTemp, last.o.maxTempTime);
  } else {
    el.min.textContent = '取れませんでした';
    el.max.textContent = '取れませんでした';
  }
  fitInfo();
  if (pts.length >= 2) drawLine(pts, s, start, end);
  else el.chart.innerHTML = '<p class="msg">24時間の値を取れませんでした</p>';
}

function extreme(a, tm) {
  const r = readVal(a);
  if (r.st !== 'ok') return r.st === 'rest' ? '休止中' : '欠測';
  // minTempTime と maxTempTime は世界時。9時間足して日本の時刻にする
  const ok = tm && Number.isInteger(tm.hour) && Number.isInteger(tm.minute);
  const t = ok ? `<span class="tm"><span class="vh">、</span>${(tm.hour + 9) % 24}時${pad(tm.minute)}分</span>` : '';
  return numHTML(`${fmt(r.v)}℃`, say(r.v)) + t;
}

// 線の枠の高さ（px）。枠の縦横比は style.css が窓の高さで決める。
// viewBox を枠の px にそろえ、字の大きさが枠と一緒に伸びないようにする
// 低い窓では枠が 3.5rem まで縮む。描く高さの下限も同じ 56px にし、縮めて字を小さく見せない
function chartH() {
  const r = el.chart.getBoundingClientRect();
  return r.height ? Math.max(56, Math.round(r.height)) : 108;
}

// 線の字の大きさ（.ax は 0.75rem）。字を2倍にした時は目盛りの間と下の余白も一緒に広げる
const axPx = () => Math.max(12, Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.75)) || 12;

// L は左の余白。目盛りの字が枠に触れる時（字の間を広げた時など）は、測った分だけ広げて描き直す
function drawLine(pts, s, x0, x1, L = 52) {
  const fs = axPx();
  const W = Math.round(el.chart.clientWidth) || 336, H = chartH(), R = 10, T = 10, B = fs + 10;
  S.line = { pts, id: s.id, x0, x1, H, W };
  const vs = pts.map((p) => p.v);
  const vmin = Math.min(...vs), vmax = Math.max(...vs);
  let lo = vmin, hi = vmax;
  if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const padV = (hi - lo) * 0.08;
  lo -= padV; hi += padV;
  const X = (ms) => L + ((ms - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const f = (n) => n.toFixed(1);

  let d = '';
  let prev = null;
  for (const p of pts) {
    const gap = !prev || p.ms - prev.ms > 20 * 60e3;
    d += `${gap ? 'M' : 'L'}${f(X(p.ms))} ${f(Y(p.v))}`;
    prev = p;
  }
  const lastP = pts[pts.length - 1];
  // 目盛りの字は字の高さより近ければ重ねない（低い方と 0 を落とす）
  const yMax = Y(vmax), yMin = Y(vmin);
  const tick = (y, txt) => `<text x="${L - 8}" y="${f(y + fs / 3)}" text-anchor="end" class="ax ax-y">${txt}</text>`;
  const showMin = Math.abs(yMin - yMax) >= fs;
  const showZero = Math.abs(Y(0) - yMax) >= fs && (!showMin || Math.abs(Y(0) - yMin) >= fs);
  const zero = lo < 0 && hi > 0
    ? `<line x1="${L}" x2="${W - R}" y1="${f(Y(0))}" y2="${f(Y(0))}" stroke="#151515" stroke-width="1" stroke-dasharray="4 3"/>${showZero ? tick(Y(0), '0') : ''}`
    : '';
  // 見張っている時は境目の高さに実線。線の範囲の外なら上か下の端に寄せる
  const w = keep.watchOf(s.id);
  let th = '', thText = '';
  if (w) {
    const y = Math.max(T, Math.min(H - B, Y(w.th)));
    // 境目の線は破線の墨で、値の線（実線）と見分ける。両端に小さな印を付けて、線のある高さを目で拾わせる
    th = `<line x1="${L}" x2="${W - R}" y1="${f(y)}" y2="${f(y)}" stroke="#151515" stroke-width="2.5" stroke-dasharray="8 4"/>` +
      `<path d="M${L - 6} ${f(y - 5)}L${L} ${f(y)}L${L - 6} ${f(y + 5)}Z" fill="#151515"/>`;
    // 知らせる温度の字（0℃ など）は、気温の線と右端の丸に重ならない所へ置く。右の上・右の下・左の上・左の下の順に、
    // 線の点が字の箱（幅は数字を 0.62 字、℃ を1字で数える・高さは字の高さと周り 3px）に入らない所を選ぶ。どこも重なる時は右に置き、白い縁で読ませる
    const thLab = textTh(w.th);
    const TW = Math.ceil(fs * (0.62 * (thLab.length - 1) + 1)) + 2;
    const spots = [];
    for (const side of ['right', 'left']) {
      const x0 = side === 'right' ? W - R - 12 - TW : L + 6;
      if (y - T >= fs + 2) spots.push({ x0, base: y - 4 });
      if (y + fs + 4 <= H - B + 4) spots.push({ x0, base: y + fs + 2 });
    }
    const free = (sp) => !pts.some((p) => {
      const px = X(p.ms), py = Y(p.v);
      return px >= sp.x0 - 3 && px <= sp.x0 + TW + 3 && py >= sp.base - fs - 1 && py <= sp.base + 5;
    });
    const sp = spots.find(free) || { x0: W - R - 12 - TW, base: y - T < fs + 2 ? y + fs + 2 : y - 4 };
    thText = `<text x="${f(sp.x0)}" y="${f(sp.base)}" class="ax" paint-order="stroke" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round">${thLab}</text>`;
  }
  // いまの値が欠測の時は、最後に測れた時刻で言い、丸は白抜きにする
  const isNow = s.st === 'ok' && lastP.ms === x1;
  const color = s.st === 'ok' && s.v >= WARM ? '#D8261C' : '#1456B8';
  const last = isNow ? `いま${say(lastP.v)}` : `最後の値は${clock(timeOf(lastP.ms))}の${say(lastP.v)}`;
  const label = `過去24時間の気温の線。いちばん低い${say(vmin)}、いちばん高い${say(vmax)}、${last}`;
  const end = timeOf(x1);
  el.chart.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" focusable="false">` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="#FFFFFF" stroke="#151515" stroke-width="2" rx="4"/>` +
    `<line x1="${L}" x2="${W - R}" y1="${f(yMax)}" y2="${f(yMax)}" stroke="#151515" stroke-opacity=".18" stroke-width="1"/>` +
    `<line x1="${L}" x2="${W - R}" y1="${f(yMin)}" y2="${f(yMin)}" stroke="#151515" stroke-opacity=".18" stroke-width="1"/>` +
    zero + th +
    tick(yMax, fmt(vmax)) +
    (showMin ? tick(yMin, fmt(vmin)) : '') +
    `<path d="${d}" fill="none" stroke="#151515" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<circle cx="${f(X(lastP.ms))}" cy="${f(Y(lastP.v))}" r="4.5" fill="${isNow ? color : '#FFFFFF'}" stroke="#151515" stroke-width="2"/>` +
    thText +
    `<text x="${L}" y="${H - 6}" class="ax">24時間前</text>` +
    `<text x="${f((L + W - R) / 2)}" y="${H - 6}" text-anchor="middle" class="ax">12時間前</text>` +
    `<text x="${W - R}" y="${H - 6}" text-anchor="end" class="ax">${pad(end.h)}:${pad(end.mi)}</text>` +
    `</svg>`;
  // 目盛りの字の左の端が枠から 6px より近ければ、その分だけ左の余白を広げて描き直す
  if (L < 200 && el.chart.clientWidth) {
    let minX = Infinity;
    for (const t of el.chart.querySelectorAll('.ax-y')) {
      const b = t.getBBox();
      if (b.width) minX = Math.min(minX, b.x);
    }
    if (minX < 6) drawLine(pts, s, x0, x1, L + Math.ceil(6 - minX));
  }
}

// ---------- 見張り（1件の中） ----------
// 見張っていない時は「見張る」、見張っている時は境目と向きと「外す」、外した直後は「外しました　元に戻す」
// 横に並べる幅で1件の欄に中身が入らない時（積雪の行・見張りの箱・絞り込みの外の断りが重なった時や、低い窓）は、
// 過去24時間の線の枠がふだんの下限（4.5rem）まで縮んで受け、それでも入らない時は fitInfo がこの順に段を足す（style.css の data-sq）。
// 線の枠を 3.5rem まで → よみ → 線の見出し → 最低・最高と積雪の並べ方（「きょう」を頭に1つだけ残す） → 行の間を詰める。
// 字を隠しても高さが減らない段は足さない（よみが所在地と同じ行に載る時など）。減らした字も読み上げには残す。
// 見張りの今の状態の行と表示窓の温度は、どの窓でも消さず縮めない
const SQ = ['chart', 'yomi', 'cap', 'place', 'tight'];
// 段は、その観測所で一番高くなる形（見張っていて、絞り込みの外の断りも出ている時）で決める。
// 見張る・境目・向き・絞り込みを押しても、押した所と関わりの無い行が消えたり戻ったりしない（伸び縮みは線の枠だけが受ける）。
// フォーカスの居る「見張る」と「元に戻す」は隠さず、出したままその分を足して測る。
// 段を全部足しても入らない時（窓の高さが 640 未満）だけ、線を下限の高さのまま残して欄の中を送る。
// 入る時は欄の送りを止めておく（線を描き直す前の一瞬に送りの棒が出ると、欄の幅が減って行が折り返し、そのまま余りが残るため）
function fitInfo() {
  if (!el.copyUrl.hidden) placeCopyUrl();
  const p = el.panel, box = el.info;
  const on = WIDE.matches && !p.classList.contains('idle') && !document.documentElement.matches('.look-big, .look-wide, .rem-big');
  const sq = [];
  if (p.dataset.sq) delete p.dataset.sq;
  if (!on || !box.clientHeight) {
    box.style.removeProperty('overflow-y');
    return 0;
  }
  const sh = el.wctl.hidden, oh = el.dOut.hidden;
  // 測る間は欄の送りを止める（送りの棒の幅で行が折り返し、測った高さが本当より伸びるのを防ぐ）
  box.style.overflowY = 'hidden';
  if (sh) el.wctl.hidden = false;
  el.dOut.hidden = false;
  const alt = sh ? [el.watchBtn, el.wUndo].find((e) => !e.hidden) : null;
  const more = alt ? alt.getBoundingClientRect().height + (parseFloat(getComputedStyle(el.wbox).rowGap) || 0) : 0;
  // 入らない量（中身の高さ − 欄の中の高さ）。段を足して減らない時は、その段を足さない
  const excess = () => {
    const cs = getComputedStyle(box);
    const room = box.getBoundingClientRect().height - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) + more;
    return el.body.getBoundingClientRect().height - room;
  };
  const over = () => excess() > 0.01;
  const put = () => { if (sq.length) p.dataset.sq = sq.join(' '); else delete p.dataset.sq; };
  for (const s of SQ) {
    const e0 = excess();
    if (e0 <= 0.01) break;
    sq.push(s);
    put();
    if (excess() > e0 - 0.5) {
      sq.pop();
      put();
    }
  }
  const still = over();
  if (sh) el.wctl.hidden = true;
  el.dOut.hidden = oh;
  box.style.overflowY = still ? 'auto' : 'hidden';
  return sq.length;
}

function renderWatchBox() {
  boxFill();
  fitInfo();
}
function boxFill() {
  const id = S.shown;
  const s = id && S.byId.get(id);
  let w = s ? keep.watchOf(id) : null;
  // ほかのタブで見張り直した時は「元に戻す」を出さない
  const undo = !w && !!(s && S.undo && S.undo.from === 'panel' && S.undo.w.id === id);
  el.watchBtn.hidden = !!w || undo;
  if (s) el.watchBtn.removeAttribute('aria-disabled');
  else el.watchBtn.setAttribute('aria-disabled', 'true');
  el.wctl.hidden = !w;
  el.wUndo.hidden = !undo;
  setOut(s);
  // 見張っていない時も、隠した箱に「見張る」の1回で出来る形（0℃・下回ったら）を入れておく（fitInfo が一番高い形を測る）
  if (!s) return;
  if (!w) w = { id, th: 0, dir: 'below' };
  const out = isOut(s, w);
  el.wTag.textContent = `${out ? '●' : ''}${tagText(w)}`;
  el.wTag.classList.toggle('is-out', out);
  el.wTag.classList.toggle('is-new', keep.unreadOf(w.id) > 0);
  el.wTxt.innerHTML = `${numHTML(textTh(w.th), sayTh(w.th))}を${dirText(w.dir)}知らせます`;
  const inSay = w.dir === 'below' ? 'いまは下回っていません' : 'いまは上回っていません';
  el.wNow.textContent = s.st !== 'ok' ? 'いまは値がありません' : out ? outSay(w) : inSay;
  el.wNow.classList.toggle('is-out', out);
  el.wDown.setAttribute('aria-disabled', String(w.th <= -TH_MAX));
  el.wUp.setAttribute('aria-disabled', String(w.th >= TH_MAX));
  for (const b of el.wDirs) b.setAttribute('aria-pressed', String(b.dataset.dir === w.dir));
}

// 取り出し口: 見張っている缶を、境目の外の物を先に、その中では新しい順に3つ。4つ目からは「すべて」へ回す
function renderTray() {
  const ws = keep.watches().reverse();
  el.trayCount.textContent = ws.length ? `${ws.length}か所` : '';
  if (!ws.length) {
    if (!el.trayIn.querySelector('.tray-empty')) el.trayIn.innerHTML = TRAY_EMPTY;
    S.trayIn = null;
    return;
  }
  const outs = ws.filter((w) => isOut(S.byId.get(w.id), w));
  const rows = [...outs, ...ws.filter((w) => !outs.includes(w))].slice(0, 3).map((w) => {
    const s = S.byId.get(w.id);
    const nw = keep.unreadOf(w.id) > 0;
    const cls = `tray-row tray-li${isOut(s, w) ? ' is-out' : ''}${nw ? ' is-new' : ''}${S.trayIn === w.id ? ' is-in' : ''}`;
    if (!s) {
      // 開けないので、リンクにしない。値を取れていない間は一覧に無いとは言わない
      const why = S.t ? '気象庁の一覧にありません' : S.loading || el.retry.hidden ? '値を取っています' : '値を取れていません';
      return `<li class="${cls}"><span class="tray-a" data-k="${w.id}"><span class="tray-cap tx" aria-hidden="true"></span>` +
        `<span class="tray-n">${esc(nameOf(w.id, w))}</span><span class="vh">　</span><span class="tray-v">${why}</span>` +
        `${wtagHTML(null, w)}<span class="vh">　${sayWatch(w)}知らせる${nw ? '　新しい知らせあり' : ''}</span></span></li>`;
    }
    return `<li class="${cls}"><a class="tray-a" href="${esc(openURL(w.id))}" data-k="${w.id}" aria-label="${esc(ariaName(s, w))}">` +
      `<span class="tray-cap ${s.st === 'ok' ? `t${tOf(s.v)}` : 'tx'}" aria-hidden="true"></span><span class="tray-n">${esc(s.name)}</span>` +
      `<span class="tray-v" aria-hidden="true">${textTemp(s)}</span>${wtagHTML(s, w)}</a></li>`;
  });
  S.trayIn = null;
  while (rows.length < 3) rows.push('<li class="tray-row tray-ghost" aria-hidden="true"></li>');
  const ae = document.activeElement;
  const k = el.trayIn.contains(ae) && ae.dataset.k;
  el.trayIn.innerHTML = `<ul class="tray-ul">${rows.join('')}</ul>`;
  if (k) {
    const a = el.trayIn.querySelector(`a[data-k="${k}"]`);
    if (a) a.focus();
    else el.trayAll.focus();
  }
}

// 境目か向きか見張りの有る無しが替わった時: 缶の札・表・1件・取り出し口・見張りの画面を一度に替える
function watchChanged() {
  if (sortOf(V.sort).key === 'watch' && S.t) {
    derive();
    const keepP = Math.min(S.page, lastPage());
    if (keepP !== S.page) pageTo(keepP);
    S.active = Math.min(S.active, Math.max(0, S.list.length - 1));
    const sel = V.s && S.byId.get(V.s);
    if (sel && sel.i >= 0) S.tActive = sel.i;
    writeURL(false);
  }
  S.tDirty = true;
  renderShelf();
  renderTable();
  renderWatchBox();
  renderTray();
  if (V.screen === 'watch' && S.t) renderRoom();
  // 線の境目を引き直す
  const L = S.line;
  if (L && L.id === S.shown && S.byId.has(L.id)) drawLine(L.pts, S.byId.get(L.id), L.x0, L.x1);
  syncNav();
}

// 見張る・外す・元に戻すの直後 400ms は、見張りの操作を受けない（移ったフォーカスの上で二度押しが別の操作にならないように）
const tooSoon = () => performance.now() - S.movedAt < 400;

function addW() {
  if (tooSoon()) return;
  const s = S.shown && S.byId.get(S.shown);
  if (!s) return;
  const w = keep.addWatch(s.id, Date.now(), s.name);
  if (!w) return;
  S.movedAt = performance.now();
  S.trayIn = s.id;
  watchChanged();
  announce(`${s.name}が${sayWatch(w)}知らせます。`);
  el.wTxt.focus();
}

// 境目と向き。1件の中からと、見張りの画面の行から（id）
function changeW(patch, id = S.shown) {
  if (tooSoon() || !id || !keep.watchOf(id)) return;
  const w = keep.changeWatch(id, patch);
  watchChanged();
  announce(`${nameOf(id)}は、${sayWatch(w)}知らせます。`);
}

// 外す: 確かめの窓は出さず、外した所に「元に戻す」を出してフォーカスを移す
function removeW(id, from) {
  if (tooSoon()) return;
  const name = nameOf(id);
  const gone = keep.removeWatch(id);
  if (!gone) return;
  S.movedAt = performance.now();
  S.undo = { ...gone, from };
  watchChanged();
  announce(`${name}の知らせをやめました。`);
  const b = from === 'panel' ? el.wUndoB : el.wList.querySelector(`[data-k="${id}"] [data-act="undo"]`);
  if (b) b.focus();
}

function undoW() {
  const u = S.undo;
  if (!u || tooSoon()) return;
  S.undo = null;
  S.movedAt = performance.now();
  const w = keep.restoreWatch(u);
  watchChanged();
  if (w) announce(`${nameOf(w.id, w)}の知らせを元に戻しました。`);
  if (u.from === 'panel') (el.wctl.hidden ? el.watchBtn : el.wOff).focus();
  else (el.wList.querySelector(`[data-k="${u.w.id}"] [data-act="off"]`) || el.roomH).focus();
}

// 「元に戻す」は次の操作まで残す。ほかの所を押したら消す
function dropUndo() {
  S.undo = null;
  renderWatchBox();
  if (V.screen === 'watch' && S.t) renderRoom();
}

// ---------- 画面（観測所か見張りか、缶か表か） ----------
function renderScreen() {
  const w = V.screen === 'watch' && !!S.t; // 取れていない時は、取れなかった文のある観測所の画面のまま
  const tbl = V.view === 'table' && !!S.t;
  document.body.dataset.screen = w ? 'watch' : 'obs';
  document.body.dataset.view = tbl ? 'table' : 'can';
  const ae = document.activeElement;
  let lost = false;
  const pane = !w && V.s && S.t ? 'item' : 'list';
  let toTop = false, toList = false;
  if (document.body.dataset.pane !== pane) {
    document.body.dataset.pane = pane;
    if (!WIDE.matches) {
      // 狭い幅の1件の画面では、一覧と取り出し口を出さない
      lost = pane === 'item' ? el.front.contains(ae) || el.tray.contains(ae) : el.panel.contains(ae);
      toTop = pane === 'item';
      toList = pane === 'list';
    }
  }
  if (el.machine.hidden !== w) {
    lost = lost || (w ? el.machine : el.room).contains(ae);
    el.machine.hidden = w;
    el.room.hidden = !w;
  }
  if (el.tbl.hidden === tbl) {
    lost = lost || (tbl ? el.shelf : el.tbl).contains(ae);
    el.tbl.hidden = !tbl;
    el.shelf.hidden = tbl;
    if (tbl) S.tReveal = 'sel';
    else fitNames();
  }
  if (tbl) renderTable();
  if (!w) S.roomNew = null; // 見張りの画面を出たら、知らせの新しい印は消す
  if (w) renderRoom();
  setOut(S.shown && S.byId.get(S.shown));
  if (toList && !tbl && !w) fitNames(); // 隠れていた間は名前の幅を測れない
  if (!w) fitTitle();
  fitInfo(); // 見張りの画面から戻った時は、隠れていた間に測れなかった1件の欄を測り直す
  if (toTop) window.scrollTo(0, 0);
  if (lost) focusHome();
}

// 狭い幅では、選んでいる間は1件の画面、選んでいない間は一覧の画面（style.css の data-pane）
const itemPane = () => !WIDE.matches && document.body.dataset.pane === 'item';

// フォーカスのあった所が消えた時の行き先: 見張りの画面なら見出し、狭い幅の1件の画面なら名前、
// 観測所なら止まる1か所の缶か行
function focusHome() {
  if (!el.room.hidden) el.roomH.focus();
  else if (itemPane()) el.name.focus();
  else if (!el.tbl.hidden && el.tbody.rows.length) focusRow(S.tActive);
  else if (el.shelf.querySelector('a.slot')) focusSlot(S.active);
  else if (WIDE.matches) el.name.focus();
  else el.segs[0].focus();
}

// 狭い幅の1件の画面から一覧へ。外した缶か行にフォーカスを戻す
function backToList() {
  const sp = pageOfId(V.s);
  go({ s: null, p: sp != null ? sp : V.p });
  if (isLost()) focusHome();
}

const isLost = () => {
  const a = document.activeElement;
  return !a || a === document.body || !a.isConnected || !a.getClientRects().length;
};

// 見張りの画面: 左に缶、右に名前・いまの値・境目・越えているか・境目と向きの操作・外す
const BADGE = { below: ['下回っていない', '下回っている'], above: ['上回っていない', '上回っている'] };
function roomRow(w, fresh = false) {
  const s = S.byId.get(w.id);
  const name = esc(nameOf(w.id, w));
  const out = isOut(s, w);
  const can = s ? `<span class="rw-can ${kindOf(s)}" aria-hidden="true">${slotHTML(s, w)}</span>` : '<span class="rw-can" aria-hidden="true"></span>';
  // 新しい知らせのある見張りは、取り出し口と同じ言い方で読ませる（缶の札の琥珀の点は読み上げに出ない）
  const nw = fresh ? '<span class="vh">　新しい知らせあり</span>' : '';
  const nm = s ? `<a class="room-a r-name" href="${esc(openURL(w.id))}" data-act="name">${name}${nw}</a>` : `<span class="r-name">${name}${nw}</span>`;
  const pref = s ? `<span class="r-pref">${esc(s.pref)}</span>` : '';
  const now = s ? tempHTML(s) : numHTML('–', '値なし');
  const badge = !s || s.st !== 'ok' ? '<span class="badge badge-none"></span>'
    : `<span class="badge${out ? ' is-out' : ''}">${BADGE[w.dir][out ? 1 : 0]}</span>`;
  const dis = (b) => (b ? ' aria-disabled="true"' : '');
  return `<li class="room-row rw${out ? ' is-out' : ''}" data-k="${w.id}">${can}<div class="rw-main">` +
    `<p class="rw-head">${nm}${pref}</p>` +
    `<p class="rw-say"><span class="r-now"><span class="r-k">いま</span>${now}</span>` +
    `<span class="r-th"><span class="r-k">知らせる温度</span>${numHTML(textTh(w.th), sayTh(w.th))}</span>${badge}</p>` +
    `<div class="rw-ctl"><div class="w-grp" role="group" aria-label="${name}の知らせる温度">` +
    `<button type="button" class="w-b" data-act="down"${dis(w.th <= -TH_MAX)}><span class="vh">知らせる温度を</span>−1℃</button>` +
    `<button type="button" class="w-b" data-act="up"${dis(w.th >= TH_MAX)}><span class="vh">知らせる温度を</span>+1℃</button></div>` +
    `<div class="w-grp" role="group" aria-label="${name}の向き">` +
    `<button type="button" class="w-b" data-act="below" aria-pressed="${w.dir === 'below'}">下回ったら</button>` +
    `<button type="button" class="w-b" data-act="above" aria-pressed="${w.dir === 'above'}">上回ったら</button></div>` +
    `<button type="button" class="w-b r-off" data-act="off"><span class="vh">${name}は</span>知らせない</button></div></div></li>`;
}

const aKey = (a) => `${a.id}|${a.t}|${a.th}|${a.dir}`;

function renderRoom() {
  const ae = document.activeElement;
  let fk = null, fa = null;
  if (el.wList.contains(ae)) {
    const r = ae.closest('[data-k]');
    fk = r && r.dataset.k;
    fa = ae.dataset.act || null;
  }
  const ak = el.aList.contains(ae) ? ae.dataset.k : null;
  // 見張りの画面を出している時は、まだ見ていなかった知らせに印を付けてから見たことにする。印はこの画面を出ている間残す
  const seeing = V.screen === 'watch' && !el.room.hidden;
  const fresh = keep.unread();
  if (seeing) {
    S.roomNew = S.roomNew || new Set();
    for (const a of fresh) S.roomNew.add(aKey(a));
  }
  const isNew = seeing ? S.roomNew : new Set(fresh.map(aKey));
  const as = keep.alerts();
  const newIds = new Set(as.filter((a) => isNew.has(aKey(a))).map((a) => a.id));
  const rows = keep.watches().reverse().map((w) => roomRow(w, newIds.has(w.id)));
  const u = S.undo && S.undo.from === 'room' ? S.undo : null;
  if (u) {
    // 作った順の i 番目を外したので、新しい順では（残りの数 − i）番目に置く
    const pos = Math.max(0, Math.min(rows.length, rows.length - u.i));
    rows.splice(pos, 0, `<li class="room-row r-undo" data-k="${u.w.id}"><span class="undo-t">${esc(nameOf(u.w.id, u.w))}の知らせをやめました</span>` +
      '<button type="button" class="undo-b" data-act="undo">元に戻す</button></li>');
  }
  // 空の時は取り出し口と同じ形: 破線の缶の行を3つ置き、1行目にだけ字を入れる（破線は「まだ何も無い所」）
  el.wList.innerHTML = rows.length ? rows.join('') :
    '<li class="room-row rw-ghost"><span class="rw-can rw-can-x" aria-hidden="true"></span><p class="rw-empty-t">知らせる観測所はまだありません。</p></li>' +
    '<li class="room-row rw-ghost" aria-hidden="true"><span class="rw-can rw-can-x"></span></li>'.repeat(2);
  el.aList.innerHTML = as.length
    ? as.map((a) => {
      const j = jst(a.t);
      const nm = esc(nameOf(a.id));
      const n = S.byId.has(a.id)
        ? `<a class="room-a a-n" href="${esc(openURL(a.id))}" data-act="name" data-k="${a.id}">${nm}</a>`
        : `<span class="a-n">${nm}</span>`;
      const nw = isNew.has(aKey(a));
      return `<li class="room-row ra${nw ? ' is-new' : ''}"><span class="a-t">${nw ? '<span class="vh">新しい知らせ　</span>' : ''}${j.M}月${j.D}日 ${j.h}時${pad(j.mi)}分</span>${n}` +
        `<span class="a-v">${numHTML(`${fmt(a.v)}℃`, say(a.v))}</span>` +
        `<span class="a-x">${numHTML(textTh(a.th), sayTh(a.th))}を${a.dir === 'below' ? '下回りました' : '上回りました'}</span></li>`;
    }).join('')
    : '<li class="room-row room-empty">まだ知らせはありません。</li>';
  if (seeing && fresh.length) {
    keep.markSeen();
    syncNav();
  }
  if (fk) {
    const t = el.wList.querySelector(`[data-k="${fk}"] [data-act="${fa}"]`) || el.wList.querySelector(`[data-k="${fk}"] [data-act]`);
    (t || el.roomH).focus();
  } else if (ak) (el.aList.querySelector(`a[data-k="${ak}"]`) || el.roomH).focus();
}

// 取り直しやほかのタブの書き換えで、フォーカスのあった部品が消えた時だけ戻す。
// 見る人がどこにもフォーカスを置いていなかった時は動かさない
function rescue(was) {
  if (!was || was === document.body || !isLost()) return;
  if (el.panel.contains(was)) {
    if (!el.wctl.hidden) el.wOff.focus();
    else if (!el.wUndo.hidden) el.wUndoB.focus();
    else if (!el.watchBtn.hidden && !off(el.watchBtn)) el.watchBtn.focus();
    else el.name.focus();
  } else focusHome();
}

// ---------- キーの札 ----------
// キー（Tab か矢印）で初めて一覧に入った時だけ、フォーカスの近くに出す。マウスで触った人には出さない。
// 出すのはページを開いている間に1回。フォーカスが一覧を出るか、Esc か、マウスで押したら消す。
// 読み上げは、初めに入った缶か行の説明として1回だけ（動くたびには読ませない）
const NAV_KEYS = new Set(['Tab', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);
const KH = { key: '', done: false, on: false, at: null };
const listItem = (t) => (t && t.closest ? t.closest('#shelf a.slot, #tbody a.t-a') : null);

function placeKeys(t) {
  if (KH.at) {
    KH.at.removeAttribute('aria-describedby');
    KH.at = null;
  }
  if (!KH.on || !t) return;
  // 缶か行のすぐ下に置き、窓の下にはみ出す時は上に置く。左右は窓の中に収める
  const g = el.glass.getBoundingClientRect();
  const r = (t.closest('tr') || t).getBoundingClientRect();
  const w = el.keys.offsetWidth, h = el.keys.offsetHeight, gap = 6;
  let top = r.bottom - g.top + gap;
  if (top + h > g.height) top = r.top - g.top - h - gap;
  const left = Math.max(0, Math.min(r.left - g.left, g.width - w));
  el.keys.style.top = `${Math.round(top)}px`;
  el.keys.style.left = `${Math.round(left)}px`;
}

function showKeys(t) {
  KH.done = true;
  KH.on = true;
  // 表の行は上下にだけ動く
  el.keyMove.textContent = t.closest('#tbody') ? '上下の矢印で行' : '矢印で隣';
  el.keys.hidden = false;
  placeKeys(t);
  t.setAttribute('aria-describedby', 'keyhint');
  KH.at = t;
}

function hideKeys() {
  if (!KH.on) return;
  KH.on = false;
  el.keys.hidden = true;
  placeKeys(null);
}

document.addEventListener('keydown', (e) => { KH.key = e.key; }, true);
document.addEventListener('pointerdown', () => {
  KH.key = '';
  hideKeys();
}, true);
document.addEventListener('focusin', (e) => {
  const t = listItem(e.target);
  if (!t) hideKeys();
  else if (!KH.done && NAV_KEYS.has(KH.key)) showKeys(t);
  else if (KH.on) placeKeys(t);
});
document.addEventListener('focusout', (e) => {
  if (KH.on && !listItem(e.relatedTarget)) hideKeys();
});
el.tbl.addEventListener('scroll', () => { if (KH.on) placeKeys(listItem(document.activeElement)); }, { passive: true });
// 狭い幅では表が横にはみ出す。半分だけ見えている見出しのボタンや名前に Tab で来た時、ブラウザは送らないので、枠の中だけを横に送って全部見せる
el.tbl.addEventListener('focusin', (e) => {
  const box = el.tbl;
  const b = box.getBoundingClientRect();
  const r = e.target.getBoundingClientRect();
  const lo = b.left + box.clientLeft + 8;
  const hi = b.left + box.clientLeft + box.clientWidth - 8;
  if (r.right > hi) box.scrollLeft += Math.min(r.right - hi, r.left - lo);
  else if (r.left < lo) box.scrollLeft -= lo - r.left;
});
window.addEventListener('resize', () => { if (KH.on) placeKeys(listItem(document.activeElement)); });

// ---------- 操作 ----------
el.shelf.addEventListener('click', (e) => {
  const a = e.target.closest('a.slot');
  if (!a || !noMod(e)) return;
  e.preventDefault();
  const s = S.list[+a.dataset.i];
  if (s) select(s.id, { focus: true });
});

el.shelf.addEventListener('keydown', (e) => {
  const a = e.target.closest('a.slot');
  if (!a || e.altKey || e.ctrlKey || e.metaKey) return;
  const i = +a.dataset.i;
  const n = S.list.length;
  let j;
  switch (e.key) {
    case 'ArrowRight': j = i + 1; break;
    case 'ArrowLeft': j = i - 1; break;
    case 'ArrowDown': j = i + S.cols; break;
    case 'ArrowUp': j = i - S.cols; break;
    case 'Home': j = 0; break;
    case 'End': j = n - 1; break;
    case 'PageDown': j = i + S.per; break;
    case 'PageUp': j = i - S.per; break;
    default: return;
  }
  e.preventDefault();
  j = Math.max(0, Math.min(n - 1, j));
  if (j !== i) showIndex(j, { focus: true });
});

// 一覧の外から Tab で入る時は、止まる1か所を今の窓の中に置く
el.shelf.addEventListener('focusin', (e) => {
  const a = e.target.closest('a.slot');
  if (a && +a.dataset.i !== S.active) {
    S.active = +a.dataset.i;
    syncShelf();
  }
});

// 表: 行の名前を押すと1件を開く。上下の矢印・Home・End・PageUp・PageDown で行を動く
el.tbody.addEventListener('click', (e) => {
  const a = e.target.closest('a.t-a');
  if (!a || !noMod(e)) return;
  e.preventDefault();
  const tr = a.closest('tr');
  S.tActive = +tr.dataset.i;
  select(tr.dataset.id, { focus: true, page: true });
});

el.tbody.addEventListener('keydown', (e) => {
  const a = e.target.closest('a.t-a');
  if (!a || e.altKey || e.ctrlKey || e.metaKey) return;
  const i = +a.closest('tr').dataset.i;
  const n = S.list.length;
  let j;
  // Home と End は一覧全体の先頭と末尾、PageUp と PageDown は1ページ（100行）
  switch (e.key) {
    case 'ArrowDown': j = i + 1; break;
    case 'ArrowUp': j = i - 1; break;
    case 'Home': j = 0; break;
    case 'End': j = n - 1; break;
    case 'PageDown': j = i + T_PER; break;
    case 'PageUp': j = i - T_PER; break;
    default: return;
  }
  e.preventDefault();
  j = Math.max(0, Math.min(n - 1, j));
  if (j === i) return;
  showRow(j);
});

el.tbody.addEventListener('focusin', (e) => {
  const tr = e.target.closest('tr');
  if (tr && +tr.dataset.i !== S.tActive) {
    S.tActive = +tr.dataset.i;
    syncTable();
  }
});

// 表の見出しのボタンで並べ替え。同じ列をもう一度押すと向きが替わる
el.tbl.querySelector('thead').addEventListener('click', (e) => {
  const b = e.target.closest('.sort-b');
  if (!b || !S.t || off(b)) return;
  const k = b.dataset.key;
  const cur = sortNow();
  const desc = cur.key === k ? !cur.desc : FIRST_DESC.has(k);
  go({ sort: sortName(k, desc) });
  announce(listLine());
});

// 条件の札
for (const b of el.chips) {
  b.addEventListener('click', () => {
    if (off(b) || !S.t) return;
    const k = b.dataset.chip;
    if (k === 'sort') {
      const { key, desc } = sortNow();
      go({ sort: key === 'temp' && !desc ? 'warm' : 'cold' });
    } else {
      const f = new Set(V.f);
      if (f.has(k)) f.delete(k);
      else f.add(k);
      go({ f });
    }
    announce(listSay());
  });
}

// 見方の切り替え（缶か表）
for (const b of el.segs) {
  b.addEventListener('click', () => {
    if (off(b) || !S.t) return;
    const view = b.dataset.view === 'table' ? 'table' : 'can';
    if (view === V.view) return;
    go({ view });
    announce(`${view === 'table' ? '表にしました。' : '缶の並びにしました。'}${listLine()}`);
  });
}

// 探す欄: 打つ手が止まって200ms たったら絞る（履歴は置き換える）。Enter で先頭へ、Esc で空にする
function findNow() {
  clearTimeout(S.findT);
  S.findT = 0;
  const q = el.find.value.trim().slice(0, 20);
  if (!S.t || q === V.q) return;
  S.tReveal = 'top';
  go({ q, p: 0 }, { replace: true });
  announce(listSay());
}
const findSoon = () => {
  clearTimeout(S.findT);
  S.findT = setTimeout(findNow, 200);
};
// かな漢字の変換の途中は絞らず、決めた時に絞る
el.find.addEventListener('input', (e) => { if (!e.isComposing) findSoon(); });
el.find.addEventListener('compositionend', findSoon);
el.find.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    findNow();
    if (!S.t || !S.list.length) return;
    if (V.view === 'table') showRow(0);
    else showIndex(0, { focus: true });
  } else if (e.key === 'Escape') {
    if (!el.find.value && !V.q) return;
    e.preventDefault();
    el.find.value = '';
    findNow();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // 一覧の中ではキーの札だけを閉じる
  if (KH.on && listItem(document.activeElement)) {
    hideKeys();
    return;
  }
  // 検定の札が開いていて、フォーカスがその中か札にある時は閉じる
  if (!el.sealBox.hidden && (el.sealBox.contains(document.activeElement) || document.activeElement === el.seal)) {
    e.preventDefault();
    setSeal(false);
    el.seal.focus();
    return;
  }
  // 取り出し口は1件の札の隣（狭い幅では同じ画面）なので、札の中と同じに扱う
  const ae = document.activeElement;
  if (!V.s || !(el.panel.contains(ae) || el.tray.contains(ae))) return;
  const s = S.byId.get(V.s);
  if (!s) return;
  e.preventDefault();
  // 狭い幅の1件の画面では、一覧の画面へ戻る
  if (itemPane()) backToList();
  else if (!el.tbl.hidden) {
    // 選んだ行が別のページにある時は、そのページを出してから行へ
    if (s.i >= 0) showRow(s.i);
    else {
      syncTable();
      focusRow(S.tActive);
    }
  } else if (s.i >= 0) showIndex(s.i, { focus: true });
  else focusSlot(S.active);
});

el.back.addEventListener('click', (e) => {
  if (!S.t || !noMod(e)) return;
  e.preventDefault();
  backToList();
});

el.prev.addEventListener('click', () => { if (!off(el.prev)) turnPage(-1); });
el.next.addEventListener('click', () => { if (!off(el.next)) turnPage(1); });
el.retry.addEventListener('click', () => { if (!off(el.retry)) load(); });

// 1件の中
el.watchBtn.addEventListener('click', () => { if (!off(el.watchBtn)) addW(); });
el.wDown.addEventListener('click', () => {
  const w = S.shown && keep.watchOf(S.shown);
  if (w && !off(el.wDown)) changeW({ th: w.th - 1 });
});
el.wUp.addEventListener('click', () => {
  const w = S.shown && keep.watchOf(S.shown);
  if (w && !off(el.wUp)) changeW({ th: w.th + 1 });
});
for (const b of el.wDirs) {
  b.addEventListener('click', () => {
    const w = S.shown && keep.watchOf(S.shown);
    if (w && w.dir !== b.dataset.dir) changeW({ dir: b.dataset.dir });
  });
}
el.wOff.addEventListener('click', () => { if (S.shown) removeW(S.shown, 'panel'); });
el.wUndoB.addEventListener('click', undoW);

// 見張る・外す・元に戻すは、キーの押しっぱなしで繰り返さない（−1℃と+1℃は繰り返してよい）
document.addEventListener('keydown', (e) => {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  if (e.target.closest && e.target.closest('#watch-btn, #w-off, #w-undo-b, .r-off, .undo-b')) e.preventDefault();
});

// 絞り込みを外す（絞り込みの外の観測所を開いている時）
el.dOut.addEventListener('click', (e) => {
  if (!S.t || !e.target.closest('.d-clear')) return;
  go({ f: new Set(), q: '', p: null });
  el.name.focus();
  announce(listLine());
});

// リンクをコピー: 選んだ1件だけの URL（並びや絞り込みは付けない）。コピーできない時は、選んだ状態の URL の欄を出す
el.copy.addEventListener('click', async () => {
  const s = S.shown && S.byId.get(S.shown);
  if (!s) return;
  const url = new URL(build({ s: s.id, q: '', sort: 'cold', f: new Set(), view: 'can', at: null, p: null, screen: 'obs' }), location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    el.copyUrl.hidden = true;
    announce(`${s.name}のリンクをコピーしました。`);
  } catch {
    el.copyUrl.value = url;
    el.copyUrl.hidden = false;
    placeCopyUrl();
    el.copyUrl.focus();
    el.copyUrl.select();
    el.copyUrl.scrollLeft = 0;
    announce('リンクをコピーできませんでした。');
  }
});
// コピーできなかった時の欄は、横に並べる幅では名前の札の行に重ねて「リンクをコピー」の左に出す（名前の字の上下も覆い、下の行を押し下げず、減らす段も替えない）。
// 狭い幅と見え方のスイッチを使っている時は、名前の札の次の行に出す
function placeCopyUrl() {
  const st = el.copyUrl.style;
  st.cssText = '';
  if (!WIDE.matches || document.documentElement.matches('.look-big, .look-wide, .rem-big')) return;
  const n = el.name, c = el.copy;
  const top = Math.min(n.offsetTop, c.offsetTop);
  const bottom = Math.max(n.offsetTop + n.offsetHeight, c.offsetTop + c.offsetHeight);
  const gap = px(getComputedStyle(c.parentElement).columnGap);
  st.cssText = `left:${n.offsetLeft}px;top:${top}px;width:${c.offsetLeft - gap - n.offsetLeft}px;height:${bottom - top}px`;
}
// フォーカスが離れたら閉じる。Esc でも閉じて「リンクをコピー」へ戻る（1件の札の Esc には渡さない）
el.copyUrl.addEventListener('blur', () => { el.copyUrl.hidden = true; });
el.copyUrl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  el.copy.focus();
});

// 取り出し口
el.trayIn.addEventListener('click', (e) => {
  const a = e.target.closest('a.tray-a');
  if (!a || !noMod(e) || !S.byId.has(a.dataset.k)) return;
  e.preventDefault();
  select(a.dataset.k, { focus: true, page: true });
});

// 見張りの画面
el.wList.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const k = t.closest('[data-k]').dataset.k;
  const act = t.dataset.act;
  if (act === 'name') {
    if (!noMod(e) || !S.byId.has(k)) return;
    e.preventDefault();
    select(k, { focus: true, page: true });
  } else if (act === 'off') removeW(k, 'room');
  else if (act === 'undo') undoW();
  else if (act === 'down' || act === 'up') {
    const w = keep.watchOf(k);
    if (w && !off(t)) changeW({ th: w.th + (act === 'up' ? 1 : -1) }, k);
  } else if (act === 'below' || act === 'above') {
    const w = keep.watchOf(k);
    if (w && w.dir !== act) changeW({ dir: act }, k);
  }
});
el.aList.addEventListener('click', (e) => {
  const t = e.target.closest('a[data-act="name"]');
  if (!t || !noMod(e) || !S.byId.has(t.dataset.k)) return;
  e.preventDefault();
  select(t.dataset.k, { focus: true, page: true });
});

for (const [a, screen] of [[el.navObs, 'obs'], [el.navWatch, 'watch'], [el.trayAll, 'watch']]) {
  a.addEventListener('click', (e) => {
    // 値を取れていない間は、普通のリンクとして開き直す
    if (!S.t || !noMod(e)) return;
    e.preventDefault();
    if (V.screen === screen) window.scrollTo(0, 0);
    else {
      go({ screen });
      // ページを移るのと同じに、移った先の見出しか止まる1か所へフォーカスを移す（読み上げで画面が替わったと分かる）
      focusHome();
    }
  });
}

// 検定の札
function setSeal(open) {
  el.seal.setAttribute('aria-expanded', String(open));
  el.sealBox.hidden = !open;
  // 狭い幅では箱が下の段の下に開くので、見える所まで送る
  if (open && !WIDE.matches) el.sealBox.scrollIntoView({ block: 'nearest' });
}
el.seal.addEventListener('click', () => setSeal(el.seal.getAttribute('aria-expanded') !== 'true'));
// 箱の外を押したら閉じる。箱の中にあったフォーカスは札へ戻す
document.addEventListener('click', (e) => {
  if (el.sealBox.hidden || el.sealBox.contains(e.target) || el.seal.contains(e.target)) return;
  setSeal(false);
  if (isLost()) el.seal.focus();
});

// 見え方を試すスイッチ: ページ全体に当て、もう一度押すと戻す
for (const b of el.looks) {
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    document.documentElement.classList.toggle(`look-${b.dataset.look}`, on);
    // 字の間や大きさが替わると、線の枠が同じ大きさでも目盛りの字の幅が替わるので、線は必ず描き直す
    relayout(true);
    fitNames();
    // 字が大きくなって押したボタンが窓の外へ出たら、見える所まで送る
    requestAnimationFrame(() => b.scrollIntoView({ block: 'nearest' }));
  });
}

window.addEventListener('popstate', () => {
  if (!S.t) return;
  const ae = document.activeElement;
  const inList = el.shelf.contains(ae) || el.tbody.contains(ae);
  const onUndo = ae === el.wUndoB;
  const was = V;
  S.undo = null;
  apply(parse(location.search));
  // 何が替わったかを1文で言う
  if (was.screen !== V.screen) announce(V.screen === 'watch' ? '知らせの画面にしました。' : `観測所の画面にしました。${listLine()}`);
  else if (was.view !== V.view) announce(`${V.view === 'table' ? '表にしました。' : '缶の並びにしました。'}${listLine()}`);
  else if (was.sort !== V.sort || !sameF(was.f, V.f) || was.q !== V.q) announce(listSay());
  else if (V.s && was.s !== V.s) announce(`${S.byId.get(V.s).name}を開きました。`);
  else if (was.s && !V.s) announce(`${nameOf(was.s)}を閉じました。`);
  // 「元に戻す」は消えたので、見張りのボタンへ
  if (onUndo && el.panel.contains(el.wOff) && !el.wctl.hidden) el.wOff.focus();
  else if (onUndo && !el.watchBtn.hidden) el.watchBtn.focus();
  if (el.machine.hidden) return;
  if (inList || isLost() || (was.s && !V.s && el.panel.contains(document.activeElement))) {
    focusHome();
    if (!WIDE.matches && document.body.dataset.pane === 'list' && !isLost()) document.activeElement.scrollIntoView({ block: 'center' });
  }
});

el.auto.checked = keep.auto();
el.auto.addEventListener('change', () => {
  keep.setAuto(el.auto.checked);
  setNote();
  if (el.auto.checked) wake();
  else schedule();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) schedule();
  else wake();
});

// ほかのタブが見張り・知らせ・入り切りを書き換えた時
window.addEventListener('storage', (e) => {
  let mine = false;
  try { mine = e.storageArea === localStorage; } catch { /* 持てない所 */ }
  if (!mine || !keep.isKeepKey(e.key)) return;
  const was = document.activeElement;
  keep.reload();
  // ほかのタブで見張り直した物は、元に戻すの対象から外す
  if (S.undo && keep.watchOf(S.undo.w.id)) S.undo = null;
  if (el.auto.checked !== keep.auto()) {
    el.auto.checked = keep.auto();
    setNote();
    if (keep.auto()) wake();
    else schedule();
  }
  if (S.t) watchChanged();
  else syncNav();
  rescue(was);
});

// 「元に戻す」はほかの所を押した時に消す（押した操作の後で、その時と同じ物なら）
document.addEventListener('click', (e) => {
  // 外した直後の二度押しが、詰まって下に来た線や余白に当たった時は、出たばかりの「元に戻す」を消さない
  const ctl = e.target.closest && e.target.closest('a, button, input, select, textarea, label');
  if (!S.undo || (tooSoon() && !ctl) || (e.target.closest && e.target.closest('.undo-b'))) return;
  const u = S.undo;
  setTimeout(() => { if (S.undo === u) dropUndo(); }, 0);
}, true);
// 同じ二度押しで、フォーカスが「元に戻す」から外れて頁の先頭へ飛ばないようにする
document.addEventListener('mousedown', (e) => {
  if (S.undo && tooSoon() && !(e.target.closest && e.target.closest('a, button, input, select, textarea, label'))) e.preventDefault();
}, true);

// 押せない間の部品は押しても何もしない
document.addEventListener('click', (e) => {
  const t = e.target.closest('[aria-disabled="true"]');
  if (t) e.preventDefault();
});

// 窓の高さで段の数と線の枠の高さが替わる。幅が 1024 をまたぐと、一覧と1件を1画面に並べるか分けるかが替わる
function relayout(force = false) {
  measureCols();
  fitTitle();
  fitInfo();
  redrawLine(force);
}
// 線は高さか幅が替わった時（force の時はいつも）描き直す
function redrawLine(force = false) {
  const L = S.line;
  if (L && L.id === S.shown && S.byId.has(L.id) && (force === true || chartH() !== L.H || (Math.round(el.chart.clientWidth) || 336) !== L.W)) {
    drawLine(L.pts, S.byId.get(L.id), L.x0, L.x1);
  }
}
// 窓の大きさが同じでも、1件の欄の中身（見張る・絞り込みの外の断り）で線の枠の高さが替わる。その時も1フレームに1回描き直す
new ResizeObserver(() => {
  if (S.lineRaf) return;
  S.lineRaf = requestAnimationFrame(() => { S.lineRaf = 0; redrawLine(); });
}).observe(el.chart);
// 書体が届くたびの測り直しは1フレームに1回にまとめる。棚が見えていない時は名前を測らない
document.fonts.addEventListener('loadingdone', () => {
  if (S.fontRaf) return;
  S.fontRaf = requestAnimationFrame(() => {
    S.fontRaf = 0;
    if (!el.shelf.hidden && el.glass.clientWidth) fitNames();
    fitTitle();
    measureCols();
    fitInfo();
  });
});
// 起動時に1回だけ、書体がそろったら名前を測り直す
document.fonts.ready.then(() => { if (!el.shelf.hidden && el.glass.clientWidth) fitNames(); });
new ResizeObserver(measureCols).observe(el.glass);
// 字の大きさが既定より大きい時（字を2倍、ブラウザの字の大きさの設定）は、上の段・札・出典を1行に詰める決まりを外す
const remProbe = document.createElement('div');
remProbe.setAttribute('aria-hidden', 'true');
remProbe.style.cssText = 'position:absolute;top:0;left:0;width:10rem;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
document.body.append(remProbe);
new ResizeObserver(() => document.documentElement.classList.toggle('rem-big', remPx() > 16.5)).observe(remProbe);
window.addEventListener('resize', relayout);
WIDE.addEventListener('change', () => {
  relayout();
  if (isLost()) focusHome();
});
measureCols();
setNote();
syncNav();
syncChips();
renderTray();
load();

// 確かめの道具が使う入口（画面からは呼ばない）
export const dev = {
  refresh,
  go,
  net: () => ({ snowLost: S.snowLost, shelfDirty: S.shelfDirty, same: S.same, loading: S.loading, failed: S.failed, snow: S.snow.size }),
  state: () => ({ V: { ...V, f: [...V.f] }, t: S.t && S.t.key, n: S.list.length, page: S.page, per: S.per, cols: S.cols, rows: S.rows, fit: document.documentElement.dataset.fit || '', pane: document.body.dataset.pane || '', active: S.active, tActive: S.tActive, snowMs: S.snowMs, timer: !!S.timer, failed: S.failed, undo: S.undo && { id: S.undo.w.id, from: S.undo.from } }),
};
