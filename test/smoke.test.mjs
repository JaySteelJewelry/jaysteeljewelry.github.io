// node --test test/smoke.test.mjs — offline checks for scripts/smoke.mjs.
// No network is used: a fake fetch serves a small site for each origin, so the sitemap-driven checks
// can be exercised against both the production origin and a different SMOKE_ORIGIN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check, originFromEnv } from '../scripts/smoke.mjs';

const PROD = 'https://jaysteeljewelry.github.io';
const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const HOME = rd('index.html');
const NOT_FOUND = rd('404.html');
const FEED = rd('data/events.json');
const APPROVED = rd('data/approved_events.json');
const ICS = rd('season.ics');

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
    if (path === '/404.html') return html(NOT_FOUND);
    if (path === '/sitemap.xml') return reply(sitemap, 'application/xml; charset=utf-8');
    if (path === '/links/') return reply('not found', 'text/plain; charset=utf-8', 404);
    if (path === '/data/events.json') return reply(FEED, 'application/json; charset=utf-8');
    if (path === '/data/approved_events.json') return reply(APPROVED, 'application/json; charset=utf-8');
    if (path === '/season.ics') return reply(ICS, 'text/calendar; charset=utf-8');
    if (path.startsWith('/assets/') || path === '/ptr.js') return reply('ok', path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
    if (pages.includes(path)) return html('<!doctype html><title>JAY STEEL JEWELRY</title><p>JAY STEEL</p>');
    return reply('not found', 'text/plain; charset=utf-8', 404);
  };
  return { fetchImpl, requested };
}

test('sitemap checks pass against the production origin and skip pages the sitemap leaves out', async () => {
  const origin = originFromEnv({});
  assert.equal(origin, PROD);
  const site = fakeSite({
    origin,
    sitemap: sitemapXml(canonical('/', '/markets/', '/privacy/')),
    pages: ['/markets/', '/privacy/'],
  });
  const bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, []);
  assert.ok(site.requested.every((u) => u.startsWith(PROD + '/')), 'every request goes to the production origin');
  for (const path of ['/', '/404.html', '/sitemap.xml', '/markets/', '/privacy/', '/links/', '/data/events.json', '/season.ics']) {
    assert.ok(site.requested.includes(PROD + path), 'requests ' + path);
  }
  // An unpublished page is absent from the sitemap, so smoke must not demand it.
  assert.ok(!site.requested.some((u) => u.includes('/collection/')), 'does not request a page left out of the sitemap');
});

test('with a different SMOKE_ORIGIN, sitemap <loc>s stay canonical but every page is fetched from SMOKE_ORIGIN', async () => {
  const origin = originFromEnv({ SMOKE_ORIGIN: 'https://preview.example///' });
  assert.equal(origin, 'https://preview.example', 'trailing slashes are trimmed');
  const site = fakeSite({
    origin,
    sitemap: sitemapXml(canonical('/', '/markets/', '/collection/')),
    pages: ['/markets/', '/collection/'],
  });
  const bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, []);
  assert.ok(site.requested.every((u) => u.startsWith('https://preview.example/')), 'every request goes to SMOKE_ORIGIN');
  for (const path of ['/sitemap.xml', '/markets/', '/collection/', '/404.html', '/links/', '/data/events.json', '/season.ics']) {
    assert.ok(site.requested.includes('https://preview.example' + path), 'requests ' + path + ' on SMOKE_ORIGIN');
  }
  assert.ok(!site.requested.some((u) => u.includes('jaysteeljewelry.github.io')), 'never requests the canonical production origin when SMOKE_ORIGIN is set');
});

test('a page listed in the sitemap must answer on the tested origin, not just exist as a canonical URL', async () => {
  const origin = originFromEnv({ SMOKE_ORIGIN: 'http://127.0.0.1:8787' });
  const site = fakeSite({
    origin,
    sitemap: sitemapXml(canonical('/', '/markets/', '/collection/')),
    pages: ['/markets/'], // /collection/ is in the sitemap but missing on this origin
  });
  const bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/collection/ -> HTTP 404']);
  assert.ok(site.requested.includes('http://127.0.0.1:8787/collection/'));
});

test('sitemap entries outside the canonical site origin or not valid URLs are rejected without fetching them', async () => {
  const origin = originFromEnv({});
  const foreign = 'https://other.example/markets/';
  let site = fakeSite({ origin, sitemap: sitemapXml([...canonical('/'), foreign]) });
  let bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, [`/sitemap.xml lists ${foreign}, outside the site origin ${PROD}`]);
  assert.ok(!site.requested.some((u) => u.startsWith('https://other.example')), 'the foreign URL is not requested');
  assert.ok(!site.requested.some((u) => u === origin + '/markets/'), 'its path is not requested on ORIGIN');

  site = fakeSite({ origin, sitemap: sitemapXml(['not a url', ...canonical('/')]) });
  bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml has an invalid <loc>: not a url']);
});

test('sitemap checks fail when /links/ is listed or the landing page is missing', async () => {
  const origin = originFromEnv({});
  let site = fakeSite({ origin, sitemap: sitemapXml(canonical('/', '/links/')) });
  let bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml still lists the retired /links/']);

  site = fakeSite({ origin, sitemap: sitemapXml(canonical('/privacy/')), pages: ['/privacy/'] });
  bad = await check({ origin, fetchImpl: site.fetchImpl });
  assert.deepEqual(bad, ['/sitemap.xml does not list the landing page']);
});
