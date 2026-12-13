// 見ている状態と URL の行き来。
// s 選んだ観測所、q 探す字（名前や都道府県、20字まで）、
// sort 並び（無しで寒い順、warm で暖かい順、表の列で並べた時は列の名前で、- を頭に付けると逆向き）、
// f 絞り込み（frz 氷点下・snow 雪のある所・high 標高1000m以上を . でつなぐ）、
// view 表示形式（table で表）、from 一覧の先頭が何か所目か（1から。窓の大きさが違っても同じ所を指す）、
// screen 画面（watch で見張り）。
// 前の版の p（缶の並びのページ、1から）は読むだけ残し、1ページ36本で先頭の位置に換える

export const FILTERS = ['frz', 'snow', 'high'];

// 並べる物。temp は気温で、URL では cold（寒い順）と warm（暖かい順）と書く
export const SORT_KEYS = ['name', 'pref', 'alt', 'temp', 'snow', 'watch'];
const SORTS = new Set(['cold', 'warm', ...SORT_KEYS.filter((k) => k !== 'temp').flatMap((k) => [k, `-${k}`])]);

export function sortOf(sort) {
  if (sort === 'warm') return { key: 'temp', desc: true };
  if (!sort || sort === 'cold') return { key: 'temp', desc: false };
  const desc = sort.startsWith('-');
  return { key: desc ? sort.slice(1) : sort, desc };
}

export function sortName(key, desc) {
  if (key === 'temp') return desc ? 'warm' : 'cold';
  return `${desc ? '-' : ''}${key}`;
}

const Q_MAX = 20; // 探す字の長さ
const OLD_PER = 36; // 前の版の p の1ページの数
const AT_MAX = 9998; // from に書ける先頭の位置（from は4桁まで）

// 探す字をそろえる: 前後の空きを除いて20字まで。対になっていない代理の字は U+FFFD に替える（URL に書けないため）
function qOf(x) {
  const cs = [...(typeof x === 'string' ? x.trim() : '')].slice(0, Q_MAX);
  return cs.map((c) => (c.length === 1 && c >= '\uD800' && c <= '\uDFFF' ? '�' : c)).join('').trimEnd();
}

// 一覧の先頭の位置（0から）。from（1から）が無ければ前の版の p を換える。どちらも無ければ null（選んだ所のページ）
function atOf(from, p) {
  if (from && /^\d{1,4}$/.test(from) && +from >= 1) return +from - 1;
  if (p && /^\d{1,3}$/.test(p) && +p >= 1) return Math.min((+p - 1) * OLD_PER, AT_MAX);
  return null;
}

export function parse(search) {
  const u = new URLSearchParams(search);
  const s = u.get('s');
  const sort = u.get('sort');
  return {
    s: s && /^\d{5}$/.test(s) ? s : null,
    sort: sort && SORTS.has(sort) ? sort : 'cold',
    f: new Set((u.get('f') || '').split('.').filter((k) => FILTERS.includes(k))),
    view: u.get('view') === 'table' ? 'table' : 'can',
    at: atOf(u.get('from'), u.get('p')),
    q: qOf(u.get('q')),
    screen: u.get('screen') === 'watch' ? 'watch' : 'obs',
  };
}

// sAt は選んだ所が載るページの先頭の位置（載らなければ null）。先頭がそれと同じなら from を書かない。
// at が null（選んだ所のページ）の時も書かない
export function build(v, sAt = null) {
  const q = [];
  if (v.s) q.push(`s=${v.s}`);
  const word = qOf(v.q);
  if (word) q.push(`q=${encodeURIComponent(word)}`);
  if (v.sort && v.sort !== 'cold') q.push(`sort=${v.sort}`);
  const f = FILTERS.filter((k) => v.f.has(k));
  if (f.length) q.push(`f=${f.join('.')}`);
  if (v.view === 'table') q.push('view=table');
  const at = Number.isInteger(v.at) && v.at >= 0 ? v.at : null;
  if (at != null && (v.s && sAt != null ? at !== sAt : at > 0)) q.push(`from=${at + 1}`);
  if (v.screen === 'watch') q.push('screen=watch');
  return q.length ? `?${q.join('&')}` : '';
}

export const sameF = (a, b) => a.size === b.size && [...a].every((k) => b.has(k));
