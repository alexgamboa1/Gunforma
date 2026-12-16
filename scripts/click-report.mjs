#!/usr/bin/env node
// click-report.mjs — outbound clicks for the last N days, HUMAN CLICKS FIRST.
// -----------------------------------------------------------------------------
// The one place a click number is reported from (CLAUDE.md, "Which clicks
// are real": no report existed before this, and the rule lived in prose).
// It reads link_clicks_classified — every row, with the reason it is not
// human — so the headline is the human count and the rest says where the
// other rows went. Rows from renderer-check (the Field Notes fixture, a 404
// on production) are excluded from every count, as that section says.
//
//   node scripts/click-report.mjs                 human clicks, last 30 days
//   node scripts/click-report.mjs --days 7
//   node scripts/click-report.mjs --json          the summary as JSON
//
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment: the
// views are service_role only, like the table. The key is never printed.
// Without the views (…_go_bot_gate.sql not applied) it says so and exits 1.
//
// Not a build check: it reads the live database. scripts/click-report.test.mjs
// runs summarize() over fixture rows on every deploy.

const PAGE = 1000;

// rows: link_clicks_classified rows (link_id, product_id, user_agent,
// reason, human, source). partnerOf: link id → partner slug.
// Returns the counts every report prints; human is the default number.
export function summarize(rows, partnerOf = new Map()) {
  const out = {
    total: 0, human: 0, bot: 0,
    byReason: {},
    byPartner: {},          // partner → { human, total }
    topBotAgents: [],       // [{ user_agent, clicks }] — five, most first
  };
  const agents = new Map();
  for (const r of rows) {
    if (r.source === 'renderer-check') continue;
    out.total++;
    const partner = r.link_id ? (partnerOf.get(r.link_id) || '(unknown link)') : '(maker link)';
    const p = out.byPartner[partner] || (out.byPartner[partner] = { human: 0, total: 0 });
    p.total++;
    if (r.human === true) {
      out.human++;
      p.human++;
    } else {
      out.bot++;
      const why = r.reason || 'unknown';
      out.byReason[why] = (out.byReason[why] || 0) + 1;
      const ua = r.user_agent || '(no user agent)';
      agents.set(ua, (agents.get(ua) || 0) + 1);
    }
  }
  out.topBotAgents = [...agents.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 5)
    .map(([user_agent, clicks]) => ({ user_agent, clicks }));
  return out;
}

export function formatReport(s, days) {
  const lines = [];
  lines.push(`Human clicks, last ${days} days: ${s.human}`);
  lines.push(`  (all rows ${s.total}, flagged bot or unknown ${s.bot})`);
  lines.push('');
  lines.push('Human clicks by partner:');
  for (const [p, v] of Object.entries(s.byPartner).sort((a, b) => b[1].human - a[1].human)) {
    lines.push(`  ${p.padEnd(24)} ${String(v.human).padStart(6)}   (of ${v.total})`);
  }
  lines.push('');
  lines.push('Not counted, by reason:');
  for (const [r, n] of Object.entries(s.byReason).sort((a, b) => b[1] - a[1])) {
    lines.push(`  ${r.padEnd(24)} ${String(n).padStart(6)}`);
  }
  lines.push('');
  lines.push('Top user agents not counted:');
  for (const a of s.topBotAgents) lines.push(`  ${String(a.clicks).padStart(6)}  ${a.user_agent.slice(0, 110)}`);
  return lines.join('\n');
}

async function readAll(base, key, path) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`${base}/rest/v1/${path}&limit=${PAGE}&offset=${offset}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`${res.status} ${text.slice(0, 200)}`);
      err.body = text;
      throw err;
    }
    const page = JSON.parse(text);
    if (!Array.isArray(page)) throw new Error('not an array: ' + text.slice(0, 120));
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function main(argv) {
  const i = argv.indexOf('--days');
  const days = i >= 0 && Number(argv[i + 1]) > 0 ? Number(argv[i + 1]) : 30;
  const base = process.env.SUPABASE_URL || 'https://lagjjcpclvzrjlrswojt.supabase.co';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    console.error('click-report: SUPABASE_SERVICE_ROLE_KEY is not set (the click views are service_role only).');
    process.exit(1);
  }
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  let rows;
  try {
    rows = await readAll(base, key,
      `link_clicks_classified?select=id,link_id,product_id,user_agent,reason,human,source&ts=gte.${encodeURIComponent(since)}&order=id.asc`);
  } catch (e) {
    if (/PGRST205|42P01/.test(e.body || e.message)) {
      console.error('click-report: link_clicks_classified does not exist yet — apply supabase/migrations/20261216120000_go_bot_gate.sql.');
    } else {
      console.error('click-report: read failed: ' + e.message);
    }
    process.exit(1);
  }
  const links = await readAll(base, key, 'affiliate_links?select=id,partners(slug)&order=id.asc');
  const partnerOf = new Map(links.map((l) => [l.id, (l.partners && l.partners.slug) || '(no partner)']));
  const s = summarize(rows, partnerOf);
  if (argv.includes('--json')) console.log(JSON.stringify({ days, ...s }, null, 2));
  else console.log(formatReport(s, days));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
