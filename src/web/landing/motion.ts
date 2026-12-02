// What moves on the landing page besides the fight: gameplay clips (loaded and played only near the screen), the sky's
// parallax, the cast's taps. Everything is complete and readable without it (reduced motion, no observer, no video).

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** one AbortController per render: everything a render hooked up goes away together */
export interface Life {
  signal: AbortSignal;
  onEnd(fn: () => void): void;
}

/**
 * Gameplay clips. Each is a still (the poster) with an empty <video data-clip> over it. Near the screen the file is
 * fetched whole and played from a blob: our static server answers without byte ranges, and Safari will not play a video
 * URL without them. Off screen it pauses. Reduced motion, data saver and browsers without VP9 keep the still.
 */
export function clips(root: HTMLElement, life: Life) {
  const vids = [...root.querySelectorAll<HTMLVideoElement>('video[data-clip]')];
  if (!vids.length || reduced() || saveData() || !vids[0].canPlayType('video/webm; codecs="vp9"')) return;
  const near = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        near.unobserve(e.target);
        void load(e.target as HTMLVideoElement);
      }
    },
    { rootMargin: '60px 0px' },
  );
  const seen = new IntersectionObserver(
    (es) => {
      for (const e of es) {
        const v = e.target as HTMLVideoElement;
        if (e.isIntersecting) void v.play().catch(() => {});
        else v.pause();
      }
    },
    { threshold: 0.2 },
  );
  const urls: string[] = [];
  async function load(v: HTMLVideoElement) {
    try {
      const r = await fetch(v.dataset.clip!, { signal: life.signal });
      if (!r.ok) return;
      const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'video/webm' }));
      urls.push(url);
      v.addEventListener('playing', () => v.classList.add('on'), { once: true });
      v.src = url;
      seen.observe(v);
    } catch {
      /* the still stays */
    }
  }
  for (const v of vids) near.observe(v);
  life.onEnd(() => {
    near.disconnect();
    seen.disconnect();
    for (const u of urls) URL.revokeObjectURL(u);
  });
}

/** the sky, the ground and the fighters move by different amounts with the pointer (mouse only) and the scroll */
export function parallax(hero: HTMLElement, life: Life) {
  if (reduced()) return;
  let x = 0;
  let y = 0;
  let queued = false;
  const paint = () => {
    queued = false;
    if (scrollY > hero.offsetHeight + hero.offsetTop) return;
    hero.style.setProperty('--px', x.toFixed(3));
    hero.style.setProperty('--py', y.toFixed(3));
    hero.style.setProperty('--sy', `${Math.round(scrollY)}px`);
  };
  const ask = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(paint);
  };
  hero.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      x = (e.clientX / innerWidth) * 2 - 1;
      y = (e.clientY / innerHeight) * 2 - 1;
      ask();
    },
    { signal: life.signal },
  );
  addEventListener('scroll', ask, { passive: true, signal: life.signal });
}

/** a hover or a tap plays a monster's attack strip once (docs: tools/assets/landing_rigs.mjs) */
export function monsters(root: HTMLElement, life: Life) {
  for (const b of root.querySelectorAll<HTMLElement>('.mon')) {
    const act = b.querySelector<HTMLImageElement>('.act')!;
    const play = () => {
      if (reduced() || b.classList.contains('hit')) return;
      const go = () => b.classList.add('hit');
      if (!act.src) {
        act.addEventListener('load', go, { once: true });
        act.src = act.dataset.src!;
      } else if (act.complete) go();
    };
    act.addEventListener('animationend', () => b.classList.remove('hit'), { signal: life.signal });
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && play(), { signal: life.signal });
    b.addEventListener('click', play, { signal: life.signal });
  }
}

/** pauses CSS loops while their block is off screen */
export function pauseOffscreen(root: HTMLElement, life: Life) {
  const io = new IntersectionObserver((es) => {
    for (const e of es) e.target.classList.toggle('off', !e.isIntersecting);
  });
  for (const el of root.querySelectorAll('[data-loop]')) io.observe(el);
  life.onEnd(() => io.disconnect());
}
