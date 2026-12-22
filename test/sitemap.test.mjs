// node --test test/sitemap.test.mjs — the sitemap is generated, so it cannot quietly age.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSitemap, lastmods, readShipped } from '../scripts/sitemap.mjs';

const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('sitemap.xml is what the shipped data says, not what somebody typed', () => {
  // The season once carried a hand-typed <lastmod> for a fortnight while the feed moved on. This is the
  // check that makes the date arithmetic: edit data/events.json and forget `npm run sitemap` and it fails.
  assert.equal(rd('sitemap.xml'), buildSitemap(readShipped()), 'run `npm run sitemap`');
});

test('every page is dated by the data it renders', () => {
  const feed = { updated: '2026-11-09' };
  const post = { latest: { date: '2026-11-11T18:09:04Z' } };
  const collection = { updated: '2026-12-21' };
  const byPath = Object.fromEntries(lastmods({ feed, post, collection }).map((d) => [d.path, d.lastmod]));
  assert.deepEqual(byPath, {
    '/': '2026-12-21',
    '/collection/': '2026-12-21',
    '/markets/': '2026-11-09',
    '/links/': '2026-11-09',
    '/circuit/': '2026-11-09',
    '/privacy/': '',
  });

  // The home page is the newest of its three sources: a new post moves it even when the season has not.
  const newer = { latest: { date: '2026-12-24T09:00:00Z' } };
  const sm = buildSitemap({ feed, post: newer, collection });
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/<\/loc>\n    <lastmod>2026-12-24<\/lastmod>/);
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/collection\/<\/loc>\n    <lastmod>2026-12-21<\/lastmod>/);
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/markets\/<\/loc>\n    <lastmod>2026-11-09<\/lastmod>/);
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/links\/<\/loc>\n    <lastmod>2026-11-09<\/lastmod>/);
  // A post alone does not date /links/: that page shows the season, not the post.
  assert.match(buildSitemap({ feed, post: null, collection: null }), /<loc>https:\/\/jaysteeljewelry\.github\.io\/<\/loc>\n    <lastmod>2026-11-09<\/lastmod>/);
  // The collection page has no post or feed dependency: its date comes from the lookbook only.
  assert.doesNotMatch(buildSitemap({ feed: {}, post, collection: {} }), /\/collection\/<\/loc>\n    <lastmod>/);
});

test('a page whose data carries no date gets no lastmod, not a remembered one', () => {
  const sm = buildSitemap({ feed: {}, post: null, collection: null });
  assert.equal((sm.match(/<loc>/g) || []).length, 6, 'the pages are still listed');
  assert.equal((sm.match(/<lastmod>\d/g) || []).length, 0, '<lastmod> is optional; a guess is not');
  const missing = Object.fromEntries(lastmods({ feed: {}, post: {}, collection: {} }).map((d) => [d.path, d.missing]));
  assert.ok(missing['/'].includes('feed'));
  assert.ok(missing['/'].includes('post'));
  assert.ok(missing['/'].includes('collection'));
  assert.deepEqual(missing['/privacy/'], [], 'privacy has no data source to be missing');
  // /shop/ is noindex and /jaysteel-hq/ is disallowed, so neither appears in the sitemap.
  const locs = (sm.match(/<loc>[^<]+<\/loc>/g) || []).join("\n");
  assert.doesNotMatch(locs, /\/(shop|jaysteel-hq|jaysteel-market-logistics-app)\//);
});
