// まくりラボの中継役。持ち主ひとりのために、締切が近いレースの展示と、締切6分前のオッズ（1レース1回）、いま見ているレースのオッズだけを取りに行く。
// ・最初に「つなぐ」を押した人だけが使える（鍵は中継役の中で作り、ほかの人には出さない）
// ・公式への負担を小さくするため、1分に最大6ページ。取れたレースは二度と見に行かない
// ・公式に断られたら（403・429）すぐ止めて、30分は行かない。回り道はしない
import { DurableObject } from 'cloudflare:workers';
import { oddsOf, slim, windOf, hasEx, closesOf, planOf, pick, pickOdds, jst } from './core.js';

const APP = 'https://tekubu.github.io', APPURL = APP + '/yacht/kyotei/';
const FEED = 'https://raw.githubusercontent.com/BoatraceOpenAPI/api/gh-pages/docs/v1/today.json';
const OFFICIAL = 'https://www.boatrace.jp/owpc/pc/race/';
const CORS = { 'access-control-allow-origin': APP, 'access-control-allow-headers': 'x-k', 'access-control-max-age': '86400', vary: 'origin' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });
const page = b => new Response(`<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>まくりラボの中継役</title><style>body{background:#050a0f;color:#eaf4f8;font:17px/1.8 system-ui;margin:0;padding:28px 20px;max-width:560px}h1{font-size:22px}button,a.b{display:block;width:100%;box-sizing:border-box;text-align:center;padding:16px;border:0;border-radius:10px;background:#22d2ff;color:#00161f;font:900 18px system-ui;text-decoration:none}</style>${b}</html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    return env.RELAY.get(env.RELAY.idFromName('main')).fetch(req);
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(env.RELAY.get(env.RELAY.idFromName('main')).tick()); }
};

export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql; this.tried = {}; this.oc = {}; this.busy = false;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ex(id TEXT PRIMARY KEY, day TEXT, at INTEGER, body TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS od(id TEXT PRIMARY KEY, day TEXT, at INTEGER, close INTEGER, body TEXT)');
  }
  get(k) { const r = [...this.sql.exec('SELECT v FROM kv WHERE k=?', k)][0]; return r ? JSON.parse(r.v) : null; }
  put(k, v) { this.sql.exec('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
  has(id) { return [...this.sql.exec('SELECT 1 AS n FROM ex WHERE id=?', id)].length > 0; }

  // 公式の1ページを読む。断られたら30分止まる
  async official(path, jcd, rno, day) {
    const b = this.get('block'); if (b && Date.now() < b.until) return null;
    const q = await fetch(`${OFFICIAL}${path}?rno=${rno}&jcd=${String(jcd).padStart(2, '0')}&hd=${day}`, { headers: { 'user-agent': 'makuri-relay/1.0 (personal use, single user)', 'accept-language': 'ja' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!q.ok) { this.put('last', { at: Date.now(), status: q.status }); if (q.status === 403 || q.status === 429) this.put('block', { until: Date.now() + 18e5, status: q.status }); await q.body?.cancel(); return null; }
    this.put('last', { at: Date.now(), status: 200 }); return q.text();
  }
  async plan(day) {
    let p = this.get('plan'); if (p && p.day === day && Date.now() - p.at < 3 * 36e5) return p;
    try { const q = await fetch(FEED); if (q.ok) { const v = planOf(await q.text(), day); if (Object.keys(v).length) { p = { day, at: Date.now(), v }; this.put('plan', p); } } } catch (e) {}
    return p && p.day === day ? p : null;
  }
  async getEx(jcd, rno, day, p) {
    const id = jcd + '-' + rno, h = await this.official('beforeinfo', jcd, rno, day); if (!h) return false;
    const rows = slim(h), c = closesOf(rows); if (p && c) { p.v[jcd] = c; this.put('plan', p); }
    if (!hasEx(rows)) return false;
    this.sql.exec('INSERT OR REPLACE INTO ex(id,day,at,body) VALUES(?,?,?,?)', day + ':' + id, day, Date.now(), JSON.stringify({ i: id, rows: rows.filter(r => r.length < 12), w: windOf(h) })); return true;
  }
  hasOd(id) { return [...this.sql.exec('SELECT 1 AS n FROM od WHERE id=?', id)].length > 0; }
  async getOdds(jcd, rno, day, c) {
    const h = await this.official('odds3t', jcd, rno, day); if (!h) return null;
    const o = oddsOf(slim(h)), t = /オッズ更新時間[^0-9]{0,40}(\d{1,2}:\d\d)/.exec(h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')), d = { at: Date.now(), i: jcd + '-' + rno, day, t: t ? t[1] : '締切', o: o.length === 120 ? o : [] };
    if (c && d.o.length) this.sql.exec('INSERT OR REPLACE INTO od(id,day,at,close,body) VALUES(?,?,?,?,?)', day + ':' + d.i, day, d.at, c, JSON.stringify(d)); return d;
  }
  async tick() {
    if (!this.get('key') || this.busy) return; this.busy = true;
    try {
      const { day, min } = jst(); if (this.day !== day) { this.day = day; this.tried = {}; this.sql.exec('DELETE FROM ex WHERE day<>?', day); this.sql.exec('DELETE FROM od WHERE day<>?', day); }
      const p = await this.plan(day); this.put('tick', { at: Date.now(), plan: p ? Object.keys(p.v).length : 0 }); if (!p) return;
      const a = pick(p.v, min, this.tried, id => this.has(day + ':' + id)); for (const x of a) this.tried[x.id] = min;
      // 残りの枠で、締切6分前からのオッズを1レース1回だけ
      const b = pickOdds(p.v, min, 6 - a.length, id => this.tried['o' + id] || this.hasOd(day + ':' + id)); for (const x of b) this.tried['o' + x.id] = 1;
      await Promise.allSettled([...a.map(x => this.getEx(x.jcd, x.rno, day, p)), ...b.map(x => this.getOdds(x.jcd, x.rno, day, x.c))]);
    } finally { this.busy = false; }
  }
  async fetch(req) {
    const u = new URL(req.url), key = this.get('key');
    if (u.pathname === '/claim' && req.method === 'POST' && !key) {
      const k = [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join(''); this.put('key', k); this.ctx.waitUntil(this.tick());
      return page(`<h1>できました</h1><p>下を押すと、まくりラボとつながります。この画面は1回しか出ません。</p><a class="b" href="${APPURL}#w=${encodeURIComponent(u.origin + '|' + k)}">まくりラボとつなぐ</a>`);
    }
    if (u.pathname === '/') return key ? page('<h1>まくりラボの中継役</h1><p>もうつながっています。このページは閉じて大丈夫です。</p>') : page('<h1>まくりラボの中継役</h1><p>まだ誰ともつながっていません。最初に押した人だけの専用になります。</p><form method="post" action="/claim"><button>自分専用にする</button></form>');
    if (!key || req.headers.get('x-k') !== key) return json({ err: 'key' }, 401);
    const { day, min } = jst(), m = /^(\d{1,2})-(\d{1,2})$/.exec(u.searchParams.get('i') || ''), ok = m && +m[1] >= 1 && +m[1] <= 24 && +m[2] >= 1 && +m[2] <= 12;
    if (u.pathname === '/ex') {
      const s = +u.searchParams.get('since') || 0, b = this.get('block');
      // いま開いているレースがまだなら、順番を待たずに見に行く（20秒に1回まで）
      if (ok && !this.has(day + ':' + m[1] + '-' + m[2]) && Date.now() - (this.oc['x' + m[0]] || 0) > 2e4) { this.oc['x' + m[0]] = Date.now(); try { await this.getEx(+m[1], +m[2], day, await this.plan(day)); } catch (e) {} }
      return json({ day, now: Date.now(), last: this.get('last'), tick: this.get('tick'), block: b && Date.now() < b.until ? b : null, items: [...this.sql.exec('SELECT at,body FROM ex WHERE day=? AND at>? ORDER BY at', day, s)].map(r => ({ at: r.at, ...JSON.parse(r.body) })), od: [...this.sql.exec('SELECT body FROM od WHERE day=? AND at>? AND close>=? ORDER BY at', day, s, min)].map(r => JSON.parse(r.body)) });
    }
    if (u.pathname === '/odds' && ok) {
      const c = this.oc[m[0]]; if (c && Date.now() - c.at < 25e3) return json(c);
      const d = await this.getOdds(+m[1], +m[2], day, 0); if (!d) return json({ err: 'official', last: this.get('last') }, 502);
      this.oc[m[0]] = d; return json(d);
    }
    return json({ err: 'path' }, 404);
  }
}
