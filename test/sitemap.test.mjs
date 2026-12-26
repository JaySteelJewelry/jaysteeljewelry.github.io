// node --test test/sitemap.test.mjs — the sitemap is generated, so it cannot quietly age.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSitemap, lastmods, readShipped } from '../scripts/sitemap.mjs';
import { clone } from './helpers.mjs';

const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('sitemap.xml is what the shipped data says, not what somebody typed', () => {
  // The season once carried a hand-typed <lastmod> for a fortnight while the feed moved on. This is the
  // check that makes the date arithmetic: edit data/events.json or a page flag and forget `npm run sitemap` and it fails.
  assert.equal(rd('sitemap.xml'), buildSitemap(readShipped()), 'run `npm run sitemap`');
});

test('the sitemap lists only published indexable pages, dated by the data each one renders', () => {
  const feed = { updated: '2026-11-09' };
  const post = { latest: { date: '2026-11-11T18:09:04Z' } };
  const collection = { updated: '2026-12-21' };
  const byPath = Object.fromEntries(lastmods({ feed, post, collection }).map((d) => [d.path, d.lastmod]));
  assert.deepEqual(byPath, {
    '/': '2026-11-09',
    '/collection/': '2026-12-21',
    '/markets/': '2026-11-09',
    '/circuit/': '2026-11-09',
    '/privacy/': '',
  });

  const sm = buildSitemap({ feed, post, collection });
  assert.equal((sm.match(/<loc>/g) || []).length, 5, 'home, collection, markets, circuit, privacy');
  assert.ok(!sm.includes('/links/'), '/links/ is gone');
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/<\/loc>\n    <lastmod>2026-11-09<\/lastmod>/);
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/collection\/<\/loc>\n    <lastmod>2026-12-21<\/lastmod>/);
  assert.match(sm, /<loc>https:\/\/jaysteeljewelry\.github\.io\/markets\/<\/loc>\n    <lastmod>2026-11-09<\/lastmod>/);
  // A new post is stored for later but no public page shows it, so it does not date any URL.
  const newer = { latest: { date: '2026-12-24T09:00:00Z' } };
  assert.doesNotMatch(buildSitemap({ feed, post: newer, collection }), /2026-12-24/);
  // The collection page has no post or feed dependency: its date comes from the lookbook only.
  assert.doesNotMatch(buildSitemap({ feed: {}, post, collection: {} }), /\/collection\/<\/loc>\n    <lastmod>/);

  // Unpublished pages are left out; publishing them brings them back.
  const pages = {
    home: { published: true, menu: false },
    collection: { published: false, menu: false },
    markets: { published: true, menu: true },
    circuit: { published: false, menu: false },
    privacy: { published: true, menu: false },
    shop: { published: true, menu: false },
    notfound: { published: true, menu: false },
  };
  const hidden = buildSitemap({ feed, post, collection, pages });
  assert.ok(!hidden.includes('/collection/'));
  assert.ok(!hidden.includes('/circuit/'));
  assert.match(hidden, /\/markets\//);
  assert.match(hidden, /\/privacy\//);
  assert.match(hidden, /<loc>https:\/\/jaysteeljewelry\.github\.io\/<\/loc>/);

  // The committed sitemap agrees with the committed page flags.
  const content = JSON.parse(rd('data/content.json'));
  const shipped = rd('sitemap.xml');
  for (const [key, path] of [['home', '/'], ['collection', '/collection/'], ['markets', '/markets/'], ['circuit', '/circuit/'], ['privacy', '/privacy/']]) {
    const loc = 'https://jaysteeljewelry.github.io' + path;
    assert.equal(shipped.includes('<loc>' + loc + '</loc>'), content.pages[key].published !== false, key + ' sitemap entry matches its published flag');
  }
  const c2 = clone(content);
  c2.pages.collection.published = false;
  assert.ok(!buildSitemap({ feed, post, collection, pages: c2.pages }).includes('/collection/'));
});

test('a page whose data carries no date gets no lastmod, not a remembered one', () => {
  const sm = buildSitemap({ feed: {}, post: null, collection: null });
  assert.equal((sm.match(/<loc>/g) || []).length, 5, 'the pages are still listed');
  assert.equal((sm.match(/<lastmod>\d/g) || []).length, 0, '<lastmod> is optional; a guess is not');
  const missing = Object.fromEntries(lastmods({ feed: {}, post: {}, collection: {} }).map((d) => [d.path, d.missing]));
  assert.deepEqual(missing['/'], ['feed']);
  assert.deepEqual(missing['/markets/'], ['feed']);
  assert.deepEqual(missing['/circuit/'], ['feed']);
  assert.deepEqual(missing['/privacy/'], [], 'privacy has no data source to be missing');
  // /shop/ is noindex and /jaysteel-hq/ is disallowed, so neither appears in the sitemap.
  const locs = (sm.match(/<loc>[^<]+<\/loc>/g) || []).join('\n');
  assert.doesNotMatch(locs, /\/(shop|jaysteel-hq|jaysteel-market-logistics-app|links)\//);
});
