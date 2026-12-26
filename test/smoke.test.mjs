// node --test test/smoke.test.mjs — offline checks for scripts/smoke.mjs.
// No network is used: a fake fetch serves a small site for each origin, so the sitemap-driven checks
// can be exercised against both the production origin and a different SMOKE_ORIGIN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../scripts/smoke.mjs';

const PROD = 'https://jaysteeljewelry.github.io';
const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const HOME = rd('index.html');
const FEED = rd('data/events.json');
const APPROVED = rd('data/approved_events.json');
const ICS = rd('season.ics');
const PAGE = '<!doctype html><title>JAY STEEL JEWELRY</title><p>JAY STEEL</p>';

const sitemapXml = (locs) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  locs.map((loc) => `  <url><loc>${loc}</loc></url>`).join('\n') +
  '\n</urlset>\n';
const canonical = (...paths) => paths.map((p) => PROD + p);

/** A fake site on `origin`: the repo's landing page, feed and calendar, plus the listed HTML pages. */
function fakeSite({ origin, sitemap, pages = [] }) {
  const requested = [];
  const reply = (body, type, status = 200) => new Response(body, { status, headers: { 'content-type': type } });
  const html = (body) => reply(body, 'text/html; charset=utf-8');
  const fetchImpl = async (url) => {
    requested.push(url);
    const u = new URL(url);
    // A request to any origin other than ORIGIN is a bug in the smoke test itself.
    if (u.origin !== origin) return reply('wrong origin: ' + u.origin, 'text/plain; charset=utf-8', 500);
    const path = u.pathname;
    if (path === '/') return html(HOME);
    if (path === '/404.html') return html(PAGE);
    if (path === '/sitemap.xml') return reply(sitemap, 'application/xml; charset=utf-8');
    if (path === '/links/') return reply('not found', 'text/plain; charset=utf-8', 404);
    if (path === '/data/events.json') return reply(FEED, 'application/json; charset=utf-8');
    if (path === '/data/approved_events.json') return reply(APPROVED, 'application/json; charset=utf-8');
    if (path === '/season.ics') return reply(ICS, 'text/calendar; charset=utf-8');
    if (path.startsWith('/assets/') || path === '/ptr.js') return reply('ok', path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
    if (pages.includes(path)) return html(PAGE);
    return reply('not found', 'text/plain; charset=utf-8', 404);
  };
  return { fetchImpl, requested };
}

test('sitemap checks pass at the production origin and skip pages the sitemap leaves out', async () => {
  const site = fakeSite({ origin: PROD, sitemap: sitemapXml(canonical('/', '/markets/', '/privacy/')), pages: ['/markets/', '/privacy/'] });
  const bad = await check({ env: {}, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, []);
  assert.ok(site.requested.every((u) => u.startsWith(PROD + '/')), 'every request goes to the production origin');
  for (const path of ['/sitemap.xml', '/markets/', '/privacy/']) {
    assert.ok(site.requested.includes(PROD + path), 'requests ' + path);
  }
  // An unpublished page is absent from the sitemap, so smoke must not demand it.
  assert.ok(!site.requested.some((u) => u.includes('/collection/')), 'does not request a page left out of the sitemap');
});

test('with a different SMOKE_ORIGIN, sitemap <loc>s stay canonical but every request goes to SMOKE_ORIGIN', async () => {
  const origin = 'https://preview.example';
  const site = fakeSite({ origin, sitemap: sitemapXml(canonical('/', '/markets/', '/collection/')), pages: ['/markets/', '/collection/'] });
  const bad = await check({ env: { SMOKE_ORIGIN: origin + '///' }, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, []);
  assert.ok(site.requested.every((u) => u.startsWith(origin + '/')), 'every request goes to SMOKE_ORIGIN');
  for (const path of ['/sitemap.xml', '/markets/', '/collection/']) {
    assert.ok(site.requested.includes(origin + path), 'requests ' + path + ' on SMOKE_ORIGIN');
  }
});

test('a sitemap page that 404s on SMOKE_ORIGIN fails even when its canonical URL exists', async () => {
  const origin = 'http://127.0.0.1:8787';
  const site = fakeSite({ origin, sitemap: sitemapXml(canonical('/', '/markets/', '/collection/')), pages: ['/markets/'] });
  const bad = await check({ env: { SMOKE_ORIGIN: origin }, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/collection/ -> HTTP 404']);
});

test('sitemap entries outside the canonical site origin or not valid URLs are rejected', async () => {
  const foreign = 'https://other.example/markets/';
  let site = fakeSite({ origin: PROD, sitemap: sitemapXml([...canonical('/'), foreign]) });
  let bad = await check({ env: {}, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, [`/sitemap.xml lists ${foreign}, outside the site origin ${PROD}`]);

  site = fakeSite({ origin: PROD, sitemap: sitemapXml(['not a url', ...canonical('/')]) });
  bad = await check({ env: {}, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml has an invalid <loc>: not a url']);
});

test('sitemap checks fail when /links/ is listed or the landing page is missing', async () => {
  let site = fakeSite({ origin: PROD, sitemap: sitemapXml(canonical('/', '/links/')) });
  let bad = await check({ env: {}, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml still lists the retired /links/']);

  site = fakeSite({ origin: PROD, sitemap: sitemapXml(canonical('/privacy/')), pages: ['/privacy/'] });
  bad = await check({ env: {}, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml does not list the landing page']);
});
