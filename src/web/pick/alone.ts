/** /pick/ on the dev server: the Hex screen without the game around it. ?seed= &hero= &lang= are for tests. */
import { initLang, setLang } from '../i18n/lang';
import { openPick } from './pick';

const q = new URLSearchParams(location.search);
initLang();
const lang = q.get('lang');
if (lang === 'th' || lang === 'en') setLang(lang);
void openPick({}, { hero: q.get('hero') ?? undefined, ...(q.has('seed') ? { seed: Number(q.get('seed')) || 1 } : {}) });
