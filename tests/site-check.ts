// The site's address, search and share tags (2026-12-11, playmochimoon.com): the www → apex redirect and noindex
// rules, every public page's <head>, robots.txt, sitemap.xml and the web manifest with its icons. No server needed.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_URL, canonicalRedirect, noindex } from '../src/server/http/host';

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) {
    fails++;
    console.error(`FAIL ${what}`);
  }
};
const ROOT = join(import.meta.dirname, '..');
const WEB = join(ROOT, 'src/web');
const PUB = join(WEB, 'public');
const read = (p: string) => readFileSync(p, 'utf8');

// ---- redirect and noindex ----
check(canonicalRedirect('GET', 'www.playmochimoon.com', '/wiki?lang=th#seals', true) === `${SITE_URL}/wiki?lang=th#seals`, 'www page → apex, path and query kept');
check(canonicalRedirect('HEAD', 'WWW.PlayMochiMoon.com:443', '/', true) === `${SITE_URL}/`, 'host is case- and port-blind');
check(canonicalRedirect('POST', 'www.playmochimoon.com', '/api/fight', true) === null, 'no redirect for a POST');
check(canonicalRedirect('GET', 'www.playmochimoon.com', '/api/version', true) === null, 'no redirect for the API');
check(canonicalRedirect('GET', 'www.playmochimoon.com', '//evil.example/x', true) === `${SITE_URL}/`, 'no open redirect');
check(canonicalRedirect('GET', 'www.playmochimoon.com', '/', false) === null, 'WWW_REDIRECT=0 turns it off');
for (const h of ['playmochimoon.com', 'mochi-list-production.up.railway.app', 'localhost:18080', undefined]) {
  check(canonicalRedirect('GET', h, '/play', true) === null, `no redirect on ${h}`);
}
check(noindex('mochi-staging-production.up.railway.app', '/'), 'staging is noindex');
check(noindex('playmochimoon.com', '/admin'), '/admin is noindex');
check(noindex('playmochimoon.com', '/admin/'), '/admin/ is noindex');
check(!noindex('playmochimoon.com', '/'), 'the landing page is indexed');
check(!noindex('playmochimoon.com', '/administer'), 'only /admin itself');
check(!noindex('localhost:18080', '/wiki'), 'local is not noindex');

// ---- pages ----
const PUBLIC = { '/': 'index.html', '/play': 'play/index.html', '/wiki': 'wiki/index.html', '/playtest': 'playtest/index.html' };
const pub = (href: string) => join(PUB, href.split('?')[0]);
for (const [path, file] of Object.entries(PUBLIC)) {
  const html = read(join(WEB, file));
  const meta = (attr: string, key: string) => html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`))?.[1];
  const url = SITE_URL + path;
  check(/<html lang="(en|th)">/.test(html), `${file}: html lang`);
  check(/<title>[^<]{10,70}<\/title>/.test(html), `${file}: a title of 10-70 characters`);
  const desc = meta('name', 'description') ?? '';
  check(desc.length >= 50 && desc.length <= 200, `${file}: a description of 50-200 characters (${desc.length})`);
  check(html.includes(`<link rel="canonical" href="${url}" />`), `${file}: canonical ${url}`);
  check(meta('property', 'og:url') === url, `${file}: og:url`);
  check(meta('property', 'og:image') === `${SITE_URL}/assets/img/og.jpg`, `${file}: absolute og:image`);
  check(!!meta('property', 'og:site_name') && !!meta('property', 'og:locale') && !!meta('property', 'og:title'), `${file}: og:site_name, og:locale, og:title`);
  check(meta('name', 'twitter:card') === 'summary_large_image', `${file}: twitter card`);
  check(!!meta('name', 'theme-color'), `${file}: theme-color`);
  for (const href of html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/g)) check(existsSync(pub(href[1])), `${file}: ${href[1]} exists`);
  check(html.includes('href="/site.webmanifest"'), `${file}: manifest link`);
  if (path !== '/play') {
    for (const l of ['en', 'th']) check(html.includes(`<link rel="alternate" hreflang="${l}" href="${url}?lang=${l}" />`), `${file}: hreflang ${l}`);
    check(html.includes(`hreflang="x-default" href="${url}"`), `${file}: hreflang x-default`);
  }
}
const landing = read(join(WEB, 'index.html'));
const ld = JSON.parse(landing.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? '{}');
const types = (ld['@graph'] ?? []).map((x: { '@type': string }) => x['@type']);
check(types.includes('WebSite') && types.includes('VideoGame'), 'landing: JSON-LD WebSite + VideoGame');
check(/<noscript>[\s\S]*<a href="\/play">/.test(landing), 'landing: noscript text with a link to the game');
check(read(join(WEB, 'admin/index.html')).includes('content="noindex, nofollow"'), 'admin: noindex meta');

// ---- robots, sitemap, manifest, icons ----
const robots = read(join(PUB, 'robots.txt'));
check(/^Disallow: \/admin$/m.test(robots) && /^Disallow: \/api\/$/m.test(robots), 'robots.txt keeps /admin and /api out');
check(robots.includes(`Sitemap: ${SITE_URL}/sitemap.xml`), 'robots.txt names the sitemap');
const sitemap = read(join(PUB, 'sitemap.xml'));
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
for (const path of Object.keys(PUBLIC)) check(locs.includes(SITE_URL + path), `sitemap lists ${path}`);
check(locs.every((u) => u.startsWith(`${SITE_URL}/`) && !u.includes('/admin')), 'sitemap: the apex only, no /admin');
const mf = JSON.parse(read(join(PUB, 'site.webmanifest')));
check(!!mf.name && !!mf.short_name && !!mf.theme_color && !!mf.background_color && !!mf.start_url, 'manifest: names, colours, start_url');
for (const size of ['192x192', '512x512']) {
  check(mf.icons.some((i: { sizes: string; purpose: string }) => i.sizes === size && i.purpose === 'any'), `manifest: ${size} icon`);
  check(mf.icons.some((i: { sizes: string; purpose: string }) => i.sizes === size && i.purpose === 'maskable'), `manifest: ${size} maskable icon`);
}
for (const i of mf.icons as { src: string; sizes: string }[]) {
  const png = readFileSync(pub(i.src));
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  check(`${w}x${h}` === i.sizes, `${i.src} is ${i.sizes} (is ${w}x${h})`);
}
check(existsSync(join(PUB, 'favicon.ico')), 'favicon.ico');
const og = readFileSync(join(PUB, 'assets/img/og.jpg'));
// JPEG size: the first SOF0/SOF2 marker
let ogSize = '';
for (let i = 2; i < og.length - 9; ) {
  const marker = og[i + 1];
  if (marker === 0xc0 || marker === 0xc2) {
    ogSize = `${og.readUInt16BE(i + 7)}x${og.readUInt16BE(i + 5)}`;
    break;
  }
  i += 2 + og.readUInt16BE(i + 2);
}
check(ogSize === '1200x630', `og.jpg is 1200x630 (is ${ogSize})`);

if (fails) {
  console.error(`site-check: ${fails} failed`);
  process.exit(1);
}
console.log('site-check: ok (redirect, noindex, page heads, robots, sitemap, manifest, icons)');
