// click-report.test.mjs — the click report counts HUMAN clicks first and
// says where every other row went. Runs summarize() and formatReport() from
// scripts/click-report.mjs over fixture rows of link_clicks_classified.
//
// What it pins: the headline is the human count, not the row count; a row
// is human only when the view says human = true (a missing field is not
// human); renderer-check rows count nowhere; per-partner numbers lead with
// human; the top five non-human user agents, most first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, formatReport } from './click-report.mjs';

const L1 = 'aaaaaaaa-0000-0000-0000-000000000001';
const L2 = 'aaaaaaaa-0000-0000-0000-000000000002';
const partners = new Map([[L1, 'awin-optics-planet'], [L2, 'awin-olight']]);
const row = (o) => ({ link_id: L1, product_id: null, user_agent: 'Chrome', reason: null, human: true, source: null, ...o });

const rows = [
  row({}), row({}), row({ link_id: L2 }),
  row({ link_id: null, product_id: 'p1' }),
  row({ human: false, reason: 'burst-ua', user_agent: 'Sweeper/1' }),
  row({ human: false, reason: 'burst-ua', user_agent: 'Sweeper/1' }),
  row({ human: false, reason: 'no-sec-fetch', user_agent: 'Chrome/131' }),
  row({ human: false, reason: 'unknown', user_agent: null }),
  row({ human: undefined, reason: null }),                 // no verdict is not human
  row({ source: 'renderer-check' }),                       // test traffic: nowhere
];

test('human is the headline; every other row is accounted for by reason', () => {
  const s = summarize(rows, partners);
  assert.equal(s.total, 9);
  assert.equal(s.human, 4);
  assert.equal(s.bot, 5);
  assert.deepEqual(s.byReason, { 'burst-ua': 2, 'no-sec-fetch': 1, unknown: 2 });
  assert.deepEqual(s.byPartner['awin-optics-planet'], { human: 2, total: 7 });
  assert.deepEqual(s.byPartner['awin-olight'], { human: 1, total: 1 });
  assert.deepEqual(s.byPartner['(maker link)'], { human: 1, total: 1 });
  assert.deepEqual(s.topBotAgents[0], { user_agent: 'Sweeper/1', clicks: 2 });
  assert.ok(s.topBotAgents.length <= 5);
});

test('the printed report opens with the human number', () => {
  const out = formatReport(summarize(rows, partners), 30);
  assert.match(out.split('\n')[0], /^Human clicks, last 30 days: 4$/);
  assert.match(out, /Human clicks by partner:/);
});
