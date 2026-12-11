import type { Lang } from '../../shared/i18n';

/**
 * Search and share metadata for the public pages (landing, wiki, playtest guide). Each page has one address that
 * follows the visitor's language, plus ?lang=en and ?lang=th versions for search engines (hreflang, sitemap.xml).
 * The static <head> of each page holds the English text, the absolute og:image and the hreflang links; this keeps
 * the title, description, og:locale and canonical address in step with the language on screen.
 */
export const SITE_URL = 'https://playmochimoon.com';

/** ?lang=th / ?lang=en in the address, else null */
export function urlLang(): Lang | null {
  const v = new URLSearchParams(location.search).get('lang');
  return v === 'th' || v === 'en' ? v : null;
}

function setMeta(attr: 'name' | 'property', key: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.append(el);
  }
  el.content = value;
}

/** the page's language changed (or it first rendered): title, description, og:*, twitter:*, canonical */
export function setPageMeta(lang: Lang, path: string, title: string, description: string) {
  document.documentElement.lang = lang;
  document.title = title;
  setMeta('name', 'description', description);
  setMeta('property', 'og:title', title);
  setMeta('property', 'og:description', description);
  setMeta('property', 'og:locale', lang === 'th' ? 'th_TH' : 'en_US');
  setMeta('property', 'og:locale:alternate', lang === 'th' ? 'en_US' : 'th_TH');
  setMeta('name', 'twitter:title', title);
  setMeta('name', 'twitter:description', description);
  // the language version in the address is its own page; the plain address stays the canonical one otherwise
  const canon = SITE_URL + path + (urlLang() ? `?lang=${lang}` : '');
  document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', canon);
  setMeta('property', 'og:url', canon);
}

/** the visitor switched language on a ?lang= address: keep the address in step (a reload shows the same language) */
export function followLangInUrl(lang: Lang) {
  if (!urlLang()) return;
  const q = new URLSearchParams(location.search);
  q.set('lang', lang);
  history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
}
