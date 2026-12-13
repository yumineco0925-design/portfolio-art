// 見る人の手元に持つ物（localStorage）: 見張り、知らせ、知らせを最後に見た時刻、10分ごとの取り直しの入り切り。
// 持てない時（閉じた窓、容量）も、この画面を開いている間は同じに動く。

const KEY = { watch: 'ondo.watch.v1', alert: 'ondo.alert.v1', auto: 'ondo.auto.v1', seen: 'ondo.seen.v1' };
const ALERT_MAX = 200; // 知らせは新しい方から200件まで持つ
const STEP = 10 * 60e3;
const TH_MAX = 60; // 境目の温度の幅（±60℃）
const NAME_MAX = 40; // 見張りに添える観測所の名前の長さ

const isId = (x) => typeof x === 'string' && /^\d{5}$/.test(x);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isDir = (d) => d === 'below' || d === 'above';

function read(key) {
  try {
    const s = localStorage.getItem(key);
    return s == null ? null : JSON.parse(s);
  } catch {
    return null;
  }
}
function write(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 持てなくても、開いている間は手元の写しで動く
  }
}

// 見張り: 観測所・境目の温度・向き（below 下回ったら／above 上回ったら）・作った時刻。
// n は観測所の名前で、気象庁の表を取れない時と、表から外れた時に使う（前の版の保存値には無い）
function cleanWatch(w) {
  if (!w || !isId(w.id) || !isNum(w.th) || Math.abs(w.th) > TH_MAX || !isDir(w.dir) || !isNum(w.at)) return null;
  const out = { id: w.id, th: Math.round(w.th), dir: w.dir, at: w.at };
  if (typeof w.n === 'string' && w.n) out.n = w.n.slice(0, NAME_MAX);
  return out;
}
// 知らせ: 観測所・値の時刻・値・その時の境目・向き・残した時刻（未読を数える。前の版の保存値は 0）
function cleanAlert(a) {
  if (!a || !isId(a.id) || !isNum(a.t) || !isNum(a.v) || !isNum(a.th) || !isDir(a.dir)) return null;
  return { id: a.id, t: a.t, v: a.v, th: a.th, dir: a.dir, at: isNum(a.at) && a.at > 0 ? a.at : 0 };
}
const alertKey = (a) => `${a.id}|${a.t}|${a.th}|${a.dir}`;

let W = []; // 作った順
let A = []; // 新しい順
let AUTO = true;
let SEEN = 0; // 最後に見張りの画面で知らせを見た時刻（ms）

// 持っている物を読み直す（開いた時と、ほかのタブが書き換えた時）
export function reload() {
  const ids = new Set();
  const w = read(KEY.watch);
  W = (Array.isArray(w) ? w : []).map(cleanWatch).filter((x) => x && !ids.has(x.id) && ids.add(x.id));
  const keys = new Set();
  const a = read(KEY.alert);
  A = (Array.isArray(a) ? a : []).map(cleanAlert).filter((x) => x && !keys.has(alertKey(x)) && keys.add(alertKey(x)));
  A.sort((x, y) => y.t - x.t);
  A = A.slice(0, ALERT_MAX);
  AUTO = read(KEY.auto) !== false;
  const seen = read(KEY.seen);
  SEEN = isNum(seen) ? seen : 0;
}
reload();

export const isKeepKey = (k) => k == null || Object.values(KEY).includes(k);

// ---------- 10分ごとの取り直し ----------
export const auto = () => AUTO;
export function setAuto(on) {
  AUTO = !!on;
  write(KEY.auto, AUTO);
}

// ---------- 見張り ----------
export const watches = () => W.map((w) => ({ ...w }));
export function watchOf(id) {
  const w = W.find((x) => x.id === id);
  return w ? { ...w } : null;
}

// 「見張る」の1回で作る既定の形: 境目 0℃・下回ったら。n は観測所の名前（無くてもよい）
export function addWatch(id, at = Date.now(), n = '') {
  if (!isId(id)) return null;
  const had = W.find((x) => x.id === id);
  if (had) return { ...had };
  const w = { id, th: 0, dir: 'below', at };
  if (typeof n === 'string' && n) w.n = n.slice(0, NAME_MAX);
  W.push(w);
  write(KEY.watch, W);
  return { ...w };
}

export function changeWatch(id, patch) {
  const w = W.find((x) => x.id === id);
  if (!w || !patch) return null;
  if (isNum(patch.th)) w.th = Math.max(-TH_MAX, Math.min(TH_MAX, Math.round(patch.th)));
  if (isDir(patch.dir)) w.dir = patch.dir;
  write(KEY.watch, W);
  return { ...w };
}

// 外した物と元の位置を返す。元に戻す時にそのまま渡す
export function removeWatch(id) {
  const i = W.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [w] = W.splice(i, 1);
  write(KEY.watch, W);
  return { w: { ...w }, i };
}

export function restoreWatch(gone) {
  const w = gone && cleanWatch(gone.w);
  if (!w || W.some((x) => x.id === w.id)) return null;
  W.splice(Math.max(0, Math.min(gone.i | 0, W.length)), 0, w);
  write(KEY.watch, W);
  return { ...w };
}

// ---------- 知らせ ----------
export const alerts = () => A.map((a) => ({ ...a }));

// 残した時刻の無い物（judge の返す物）には、いまの時刻を入れる
export function addAlerts(list) {
  const have = new Set(A.map(alertKey));
  const add = [];
  const now = Date.now();
  for (const x of list || []) {
    const a = cleanAlert(x);
    if (a && !have.has(alertKey(a))) {
      if (!a.at) a.at = now;
      have.add(alertKey(a));
      add.push(a);
    }
  }
  if (!add.length) return [];
  A = [...add, ...A].sort((x, y) => y.t - x.t).slice(0, ALERT_MAX);
  write(KEY.alert, A);
  return add;
}

// まだ見ていない知らせ: 最後に見張りの画面で見た時より後に残した物
export const unread = () => A.filter((a) => a.at > SEEN).map((a) => ({ ...a }));
export const unreadOf = (id) => A.filter((a) => a.id === id && a.at > SEEN).length;
export function markSeen() {
  SEEN = Date.now();
  write(KEY.seen, SEEN);
}

// ---------- 判定 ----------
// いま境目の外か。持たずに、その時の値から出す
export const outside = (w, v) => (w.dir === 'below' ? v < w.th : v > w.th);

// 続いた2つの時刻（10分違い）の値で、境目の内から外へまたいだ見張りだけを知らせにする。
// 間が空いた時、前の値が無い時（開いた直後）、どちらかが欠測の時は出さない
export function judge(prevT, nextT, list, prevById, nextById) {
  if (!prevT || !nextT || nextT.ms - prevT.ms !== STEP) return [];
  const out = [];
  for (const w of list) {
    const a = prevById.get(w.id), b = nextById.get(w.id);
    if (!a || !b || a.st !== 'ok' || b.st !== 'ok') continue;
    if (!outside(w, a.v) && outside(w, b.v)) out.push({ id: w.id, t: nextT.ms, v: b.v, th: w.th, dir: w.dir });
  }
  return out;
}
