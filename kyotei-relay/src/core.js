// 日本時間の日付と、0時からの分
export const jst = (t = Date.now()) => { const d = new Date(t + 324e5); return { day: d.toISOString().slice(0, 10).replace(/-/g, ''), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', yen: '¥' };
const text = s => s.replace(/<[^>]*>/g, ' ').replace(/&(#\d+|\w+);/g, (m, k) => k[0] === '#' ? String.fromCharCode(+k.slice(1)) : ENT[k] ?? ' ').replace(/[\s\u3000]+/g, ' ').trim();
// 表を、行と欄の文字だけにする
export function slim(h) {
  const o = []; h = h.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/gi, '');
  for (const t of h.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) { const c = [...t[1].matchAll(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map(x => text(x[2])); if (c.some(Boolean)) o.push(c); } return o;
}
const isEx = r => r.length >= 8 && /^[1-6]$/.test(r[0]) && /^\d\.\d\d$/.test(r[4] || '');
export const hasEx = rows => rows.filter(isEx).length >= 4;
// 風向の番号、風速、波高
export const windOf = h => { const p = text(h.slice(Math.max(0, h.indexOf('水面気象'))).slice(0, 12000)), n = x => (x.exec(p) || [])[1] || ''; return [(/is-wind(\d+)/.exec(h) || [])[1] || '', n(/風速\s*(\d+)\s*m/), n(/波高\s*(\d+)\s*cm/)]; };
// その場の12レースの締切
export const closesOf = rows => { const r = rows.find(x => /締切予定時刻/.test(x[0] || '')); if (!r) return null; const a = r.slice(1).map(v => { const m = /^(\d{1,2}):(\d\d)$/.exec(v); return m ? m[1] * 60 + +m[2] : 0; }); return a.some(Boolean) ? a : null; };
// 公開データから、今日の場と締切
export function planOf(t, day) {
  const v = {}, d = day.replace(/(....)(..)(..)/, '$1-$2-$3');
  for (const m of t.matchAll(/"date":\s*"([\d-]+)",\s*"stadium_number":\s*(\d+),\s*"race_number":\s*(\d+),\s*"closed_at":\s*"[\d-]+ (\d\d):(\d\d)/g)) if (m[1] === d) (v[m[2]] ??= Array(12).fill(0))[m[3] - 1] = m[4] * 60 + +m[5]; return v;
}
// いま見に行くレース。締切が近い順に6つまで。12分より前は2分おき、そこからは1分おき
export function pick(v, min, tried, has) {
  const a = []; for (const j in v) v[j].forEach((c, i) => { const l = c - min, id = j + '-' + (i + 1); if (!c || l < 1 || l > 22 || has(id)) return; if (min - (tried[id] ?? -9) < (l > 12 ? 2 : 1)) return; a.push({ id, jcd: +j, rno: i + 1, l }); }); return a.sort((x, y) => x.l - y.l).slice(0, 6);
}
// 3連単オッズ120通り。表の見出し（選手名の行も12欄ある）は数えず、最初の18欄の行から読む
export function oddsOf(rows) {
  const o = []; for (const r of rows) { if (r.length === 18) r.forEach((v, i) => i % 3 === 2 && o.push(v)); else if (r.length === 12 && o.length && /^[1-6]$/.test(r[0])) r.forEach((v, i) => i % 2 && o.push(v)); } return o;
}
// 締切6分前になったレースのオッズ。近い順に、空いている枠の数だけ
export function pickOdds(v, min, n, has) {
  const a = []; for (const j in v) v[j].forEach((c, i) => { const l = c - min, id = j + '-' + (i + 1); if (c && l >= 1 && l <= 6 && !has(id)) a.push({ id, jcd: +j, rno: i + 1, c, l }); }); return a.sort((x, y) => x.l - y.l).slice(0, Math.max(0, n));
}
