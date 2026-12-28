// Pick mode (src/sim/pick/): its fight effects do what they say, and its rules hold
// over many random games of all 10 heroes. (tests/pick-golden.ts: ordinary fights are untouched by it.)
import { PICK_NUM } from '../src/sim/combat';
import { Rng, hashSeed } from '../src/sim/rng';
import { SKILLS, SKILL_LIST, VARIANTS } from '../src/sim/skills';
import { MOCK_ICONS, mockIcon } from '../src/web/pick/mockIcons';
import { HEROES } from '../src/sim/heroes';
import * as P from '../src/sim/pick/run';

let bad = 0;
const ok = (c: unknown, m: string) => {
  if (c) return;
  bad++;
  if (bad < 15) console.error(`FAIL ${m}`);
};

// every upgrade step has its own mock picture
for (const d of SKILL_LIST) {
  const pics = VARIANTS.filter((v) => v).map((v) => mockIcon(d.id, v));
  ok(pics.every(Boolean) && new Set(pics).size === 6 && MOCK_ICONS[d.id].split(' ').length === 6, `${d.id} has 6 different pictures`);
}

// the board: 19 places, touching goes both ways, the inner 7 touch six others
ok(P.HEXES.length === 19 && new Set(P.HEXES.map(String)).size === 19, 'the board has 19 different hexagons');
P.TOUCH.forEach((t, i) => {
  ok(new Set(t).size === t.length && (i < 7 ? t.length === 6 : t.length === 3 || t.length === 4), `hexagon ${i} touches ${t}`);
  for (const j of t) {
    ok(P.TOUCH[j].includes(i), `${i} touches ${j} but not back`);
    const [a, b] = [P.HEXES[i], P.HEXES[j]];
    const [dq, dr] = [a[0] - b[0], a[1] - b[1]];
    ok(Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) === 1, `${i} and ${j} are not next to each other`);
  }
});
// the market is open from round 1, and 3 coins buy the hero's own first trait
for (const h of P.PICK_HEROES) {
  const s = P.newPickRun(h, 1);
  s.coins = 99;
  ok(P.buyUnique(s) === null && s.uniques === 1, `${h}: the first hero trait can be bought in round 1`);
  ok(P.UNIQUE_COST[0] <= P.COINS_ROUND, 'round 1 coins pay for the first hero trait');
  s.market[0] = { id: 'wage', cost: 6 };
  ok(P.buyUnique(s) === 'sold' && P.buyOffer(s, 0) === null && P.buyOffer(s, 0) === 'sold', `${h}: a bought trait is out of stock`);
  ok(P.buyGift(s, 'blind') === null && (s.hand !== null || P.buyGift(s, 'blind') === 'sold'), `${h}: Blind Five is out of stock after one`);
  while (s.hand) P.passBlind(s);
  while (s.picks > 0) P.skipPick(s);
  P.fight(s);
  ok(s.round === 2 && !s.out.length && s.market.every((o) => !o.sold) && P.buyUnique(s) === null, `${h}: new stock in round 2`);
  for (const id of ['more', 'corrupted', 'cursed', 'tier2', 'tier3', 'packBlood', 'packStar'] as const) ok(P.samples(s, { id, line: 'burn' }).length === 3, `${h}: ${id} shows 3 examples`);
}
// an empty board with no picks left can still fight, so a game never gets stuck
{
  const s = P.newPickRun('pyro', 1);
  ok(P.fight(s) === 'empty', 'no fight before the first skill');
  while (s.picks > 0) P.skipPick(s);
  ok(typeof P.fight(s) === 'object' && s.round === 2, 'an empty board with no picks can fight');
}
// one Combo per skill, and some skill can always give it
for (const d of SKILL_LIST) {
  const c = P.comboOf(d.id);
  ok(c.want === 'any' || SKILL_LIST.some((x) => x.id !== d.id && !x.hero && x.line === c.want), `${d.id}: nothing can make its Combo`);
}

/** one random game; `style` = how often it goes to the market. Every step keeps the rules. */
function play(hero: string, seed: number, style: number) {
  const s = P.newPickRun(hero, seed);
  const rng = new Rng(hashSeed(seed, 'player'));
  const log: string[] = [];
  let ultRound = 0;
  // a special card already on the table stays when its trait is removed
  const had = new Set<string>();
  const check = (w: string) => {
    log.push(w);
    for (const t of s.traits) had.add(t.id === 'unique' ? P.nextFx(s, t.n!) : t.id);
    const own = s.board.filter((k) => !!k);
    ok(s.coins >= 0, `${w}: coins ${s.coins}`);
    ok(s.picks >= 0, `${w}: picks ${s.picks}`);
    ok(new Set(own.map((k) => k!.id)).size === own.length, `${w}: a skill twice`);
    ok(own.length <= P.HEXES.length && s.traits.length <= P.MAX_TRAITS, `${w}: too many`);
    ok(s.board.every((k, i) => !k || P.isOpen(s, i)), `${w}: a skill on a closed hexagon`);
    ok(P.links(s).length === new Set(P.links(s).map((l) => l.from)).size, `${w}: two Combos on one skill`);
    if (s.phase === 'pick') {
      ok(s.market.length === P.SHELF && P.KINDS.every((k) => s.market.some((o) => P.TRAITS[o.id].kind === k || o.id === 'more')), `${w}: shelf ${s.market.map((o) => o.id)}`);
      ok(s.deals.length <= P.MAX_DEALS && s.deals.every((d) => d.left >= 1 && d.left <= P.NUM.rounds), `${w}: deals ${JSON.stringify(s.deals)}`);
      ok(s.traits.every((t) => t.id === 'unique' || P.TRAITS[t.id].kind !== 'luck' || t.from! > 1), `${w}: luck that works at once`);
      ok(s.hp > 0 && s.blood >= 0 && s.bleeds >= 0, `${w}: hp ${s.hp}, blood ${s.blood}`);
      ok(new Set(s.market.map((o) => o.id + (o.line ?? ''))).size === s.market.length, `${w}: the same trait twice in the market`);
      const [lo, hi] = [had.has('twoOfThree') && s.round % 3 === 0 ? 2 : 3, had.has('wideShuffle') || had.has('wide') ? 4 : 3];
      ok(s.offer.length >= lo && s.offer.length <= hi && new Set(s.offer.map((c) => c.id)).size === s.offer.length, `${w}: offer ${s.offer.map((c) => c.id)}`);
      for (const c of s.offer) {
        ok(c.up === undefined ? !own.some((k) => k!.id === c.id) : s.board[c.up]?.id === c.id && s.board[c.up]?.v === c.v, `${w}: card ${c.id} does not fit`);
        if (c.kind === 'skill' && SKILLS[c.id].hero) ok(SKILLS[c.id].hero === hero, `${w}: ${c.id} of another hero`);
        if (c.special === 'corrupted') ok(had.has('corrupted') || (had.has('corruptOwn') && P.typeOf(c) === 'burn'), `${w}: corrupted without its trait`);
        if (c.special === 'cursed') ok(had.has('cursed'), `${w}: cursed without its trait`);
        if (c.kind === 'passive') ok(P.TIER[c.id] === 1 || had.has(P.packOf(c.id) ?? `tier${P.TIER[c.id]}`), `${w}: passive ${c.id} not unlocked`);
      }
    }
  };
  /** empty the hand, whatever it asks for */
  const settle = () => {
    for (let n = 0; s.hand && n < 40; n++) {
      if (s.hand.do === 'discard') {
        const h = s.hand;
        const can = s.board.map((k, i) => (k && (h.free !== 'own' || P.typeOf(k) === P.lineOf(s)) ? i : -1)).filter((i) => i >= 0);
        if (can.length) P.discardAt(s, rng.pick(can));
        else P.cancelHand(s);
      } else if (P.freeHexes(s).length) P.placeAt(s, P.bestHex(s, s.hand.do === 'blind' ? s.hand.now : s.hand.card)!.hex);
      else if (s.hand.do === 'blind') rng.next() < 0.5 ? P.passBlind(s) : P.discardAt(s, rng.pick(s.board.map((k, i) => (k ? i : -1)).filter((i) => i >= 0)));
      else ok(false, 'a card in the hand and no hexagon for it');
      check('settle');
    }
    ok(!s.hand, 'the hand never empties');
  };
  check('start');
  for (let guard = 0; s.phase === 'pick' && guard < 60; guard++) {
    for (let step = 0; step < 24 && (s.picks > 0 || step < 4); step++) {
      if (rng.next() < style) {
        const a = rng.int(10);
        if (a === 0) P.discardRandom(s);
        else if (a === 1) P.discardRandom(s, true);
        else if (a === 2) P.startDiscard(s);
        else if (a === 3) P.startDiscard(s, true);
        else if (a <= 5) P.buyUnique(s);
        else if (a === 6) rng.next() < 0.6 ? P.buyOffer(s, rng.int(s.market.length)) : P.buyGift(s, rng.next() < 0.5 ? 'blind' : 'randomSkill');
        else if (a === 7 && s.traits.length > 3) P.removeTrait(s, rng.int(s.traits.length));
        else if (a === 8) [P.shuffle, P.bleed][rng.int(2)](s);
        else if (a === 9) {
          P.keepCard(s, rng.int(s.offer.length));
          P.clean(s, rng.int(P.HEXES.length));
        }
        check(`market ${a}`);
        settle();
      } else if (s.picks > 0) {
        const i = rng.int(s.offer.length);
        const c = s.offer[i];
        const e = P.takeCard(s, i, c.paths?.[rng.int(2)]);
        if (e === 'full') {
          const up = s.offer.findIndex((x) => x.up !== undefined);
          if (up >= 0) P.takeCard(s, up, s.offer[up].paths![0]);
          else P.skipPick(s);
        }
        check(`take ${c.id}`);
        settle();
      }
      if (rng.next() < 0.1) {
        const at = s.offer.map((c) => c.id).join();
        P.moveSkill(s, rng.int(P.HEXES.length), rng.int(P.HEXES.length));
        ok(at === s.offer.map((c) => c.id).join(), 'a move changed the cards');
        check('move');
      }
    }
    if (P.ultOpen(s) && !ultRound) ultRound = s.round;
    if (typeof P.fight(s) === 'string') break;
    check(`round ${s.round}`);
  }
  return { s, ultRound, log };
}

const N = 20;
for (const hero of P.PICK_HEROES) {
  for (const [name, style] of [['skills', 0.1], ['market', 0.5]] as const) {
    let won = 0, rounds = 0, ult = 0, ultR = 0;
    for (let i = 0; i < N; i++) {
      const { s, ultRound } = play(hero, hashSeed('proto', hero, i), style);
      won += +(s.phase === 'won');
      rounds += s.round;
      if (ultRound) (ult++, (ultR += ultRound));
      ok(s.phase !== 'pick', `${hero} ${i}: the game never ends`);
    }
    console.log(`${hero.padEnd(9)} ${name}: cleared ${Math.round((won / N) * 100)}% · ${(rounds / N).toFixed(1)} rounds · Ultimate in ${Math.round((ult / N) * 100)}% (round ${ult ? (ultR / ult).toFixed(1) : '-'})`);
  }
}
// same seed, same choices = same game
const [a, b] = [play('pyro', 7, 0.3), play('pyro', 7, 0.3)];
ok(JSON.stringify(a.s) === JSON.stringify(b.s), 'the same seed gave two games');

// ---------------- all heroes, and each unique trait ----------------
ok(P.PICK_HEROES.length === HEROES.length && HEROES.every((h) => P.UNIQUES[h.id]?.length === 3), 'every hero has 3 unique traits');
/** a run in round `round` that owns the hero's first n traits and has this many coins */
const at = (hero: string, n: number, round = 1, coins = 50) => {
  const s = P.newPickRun(hero, 11);
  for (let i = 0; i < n; i++) s.traits.push({ id: 'unique', n: i });
  s.uniques = n;
  s.round = round - 1;
  s.coins = coins;
  s.picks = 0;
  P.beginRound(s);
  return s;
};
{
  let s = at('knight', 2);
  const c = s.coins;
  ok(P.discardCost(s, 'chosen') === 4 && P.buyGift(s, 'blind') === null && s.coins === c - 5 && P.price(s, 6) === 6, 'Knight: only the first buy of a round is 1 cheaper');
  s = at('knight', 3);
  s.board[0] = { id: 'strike', kind: 'skill', v: '', special: 'cursed' };
  s.board[1] = { id: 'shield', kind: 'skill', v: '', special: 'cursed' };
  const c2 = s.coins;
  ok(P.clean(s, 0) === null && s.coins === c2 && P.clean(s, 1) === null && s.coins < c2, 'Knight: one free clean a round');
  s = P.newPickRun('berserker', 3);
  s.traits = [0, 1, 2].map((n) => ({ id: 'unique' as const, n }));
  s.lastLost = true;
  s.coins = 0;
  P.beginRound(s);
  ok(s.coins === P.COINS_ROUND + 2 && s.picks === 4, 'Berserker: a loss gives 2 coins and a pick');
  s = at('sage', 3, 2, 12);
  ok(s.coins === 14 + P.COINS_ROUND, `Sage: 2 coins for 10 saved (${s.coins})`);
  ok(P.skipPick(s) === null && s.coins === 14 + P.COINS_ROUND + P.COINS_SKIP + 1, 'Sage: a skip gives 1 more');
  P.beginRound(s);
  ok(s.picks === 4, 'Sage: one unused pick moves on, not two');
  s = at('chrono', 3);
  ok(s.shuffles === 2 && P.shuffle(s) === null && s.offer.length === 4 && (s.shuffles as number) === 1, 'Wind Mage: 2 shuffles, 4 cards after one');
  s = at('duelist', 3, 3);
  const first = s.offer.map((x) => x.id);
  P.takeCard(s, 0);
  P.placeAt(s, 0);
  ok(s.picks === 3 && s.offer.map((x) => x.id).join() === first.slice(1).join(), 'Duelist: the first card of round 3 leaves the other two');
  P.takeCard(s, 0);
  P.placeAt(s, 1);
  ok((s.picks as number) === 2 && (s.offer.length as number) === 3, 'Duelist: the second one uses the pick');
  s = at('witch', 3);
  const i = s.offer.findIndex((x) => x.kind === 'skill');
  const id = s.offer[i].id;
  P.keepCard(s, i);
  P.skipPick(s);
  const k = s.offer.find((x) => x.id === id);
  ok(k && k.v.length === 1, 'Ice Witch: the kept card stays and is one level higher');
  s.picks = 1;
  P.keepCard(s, s.offer.findIndex((x) => x.id === id));
  P.skipPick(s);
  P.beginRound(s);
  ok(s.offer.some((x) => x.id === id && x.v.length === 1), 'Ice Witch: it waits for the next round');
  P.skipPick(s);
  ok(!s.offer.some((x) => x.id === id && x.v.length === 1), 'Ice Witch: it does not stay for ever');
  s = at('thornguard', 3);
  s.board[0] = { id: 'strike', kind: 'skill', v: '', special: 'cursed' };
  s.board[1] = { id: 'venom', kind: 'skill', v: '' };
  ok(P.linkOf(s.board, 0) === null && P.link(s, 0)?.to === 1, 'Venom Thornguard: a cursed skill makes its Combo');
}

// ---------------- the general traits ----------------
{
  /** a run with these traits, at the start of a round */
  const own = (traits: P.TraitId[], o: Partial<P.PickRun> = {}, hero = 'pyro') => {
    const s = P.newPickRun(hero, 21);
    s.traits = traits.map((id) => ({ id }));
    Object.assign(s, { coins: 0, picks: 0 }, o);
    P.beginRound(s);
    return s;
  };
  /** put one offer on the shelf and buy it */
  const buy = (s: P.PickRun, id: P.TraitId) => {
    s.market = [{ id, cost: P.TRAITS[id].cost }];
    return P.buyOffer(s, 0);
  };
  let s = own(['sale']);
  ok(P.price(s, 7) === 5 && P.price(s, 3) === 2 && P.price(s, 0) === 0, 'sale: 25% off, rounded down, free stays free');
  s = own(['sale', 'saleDrop', 'firstHalf']);
  ok(P.discardCost(s, 'again') === 1 && P.price(s, 7) === 2, 'the % traits add up one after the other, never under 1');
  s = own(['firstHalf'], { coins: 20 });
  ok(P.price(s, 6) === 3 && P.buyGift(s, 'blind') === null && P.price(s, 6) === 6, 'firstHalf: only the first buy of a round');
  s = own(['bloodPay']);
  s.coins = 1;
  ok(P.bloodFor(s, 3) === 2 && P.bloodFor(s, 4) === -1 && P.discardCost(s, 'random') === 3, 'bloodPay: 2 HP can stand in for 2 coins');
  s.board[0] = { id: 'strike', kind: 'skill', v: '' };
  const hp = s.hp;
  ok(typeof P.discardRandom(s) === 'object' && s.coins === 0 && s.hp === hp - 2 && s.blood === 0 && P.buyGift(s, 'randomSkill') === 'coins', 'bloodPay: paid, and used up for this round');
  s = own(['bloodPay'], { hp: 2 });
  s.coins = 1;
  ok(P.bloodFor(s, 3) === -1 && P.buyGift(s, 'randomSkill') === 'coins' && s.hp === 2, 'bloodPay never takes the last HP');
  s = own(['bloodPick']);
  ok(P.bleed(s) === null && s.picks === P.PICKS + 1 && s.hp === P.MAX_HP - 1 && P.bleed(s) === 'empty', 'bloodPick: 1 HP for 1 pick, once a round');
  s = own(['bloodPick'], { hp: 1 });
  ok(P.bleed(s) === 'hp' && s.hp === 1, 'bloodPick never takes the last HP');
  ok(own(['lastStand'], { hp: 6 }).picks === 4 && own(['lastStand'], { hp: 7 }).picks === 3, 'lastStand works at 6 HP or less');
  ok(own(['wide']).offer.length === 4 && own([]).offer.length === 3, 'wide: 4 cards for the first pick');
  s = own([]);
  ok(buy(s, 'heartSale') === null && s.hp === P.MAX_HP - 3 && s.coins === P.COINS_ROUND + P.NUM.heartCoins && !s.traits.length, 'heartSale: 3 HP for 8 coins, no trait place');
  s.hp = 3;
  ok(buy(s, 'heartSale') === 'hp' && s.hp === 3, 'heartSale cannot kill');
  s.hp = P.MAX_HP - 1;
  ok(buy(s, 'potion') === null && s.hp === P.MAX_HP, 'potion: not over the full HP');
  s = own(['darkPay', 'corrupted']);
  s.offer[0] = { id: 'strike', kind: 'skill', v: '', special: 'corrupted' };
  const c = s.coins;
  P.takeCard(s, 0);
  P.placeAt(s, 0);
  ok(s.coins === c + 2, 'darkPay: 2 coins for a corrupted card');
  // a round lost and a round won: softFall and bounty
  const end = (traits: P.TraitId[], foe: P.Team, o: Partial<P.PickRun> = {}) => { const r = own(traits, o); r.round = 9; r.coins = 0; r.board[0] = { id: 'strike', kind: 'skill', v: 'a1' }; return { f: P.fight(r, foe) as P.FightInfo, r }; };
  const strong: P.Team = { hero: 'pyro', ult: true, board: P.HEXES.map((_, i) => { const d = SKILL_LIST.filter((x) => !x.hero)[i]; return { id: d.id, kind: 'skill' as const, v: 'a1' }; }) };
  const weak: P.Team = { hero: 'pyro', ult: false, board: P.HEXES.map(() => null) };
  const [l0, l1] = [end([], strong).f, end(['softFall'], strong).f];
  ok(!l0.won && l0.lost > 1 && l1.lost === l0.lost - 1, `softFall: ${l0.lost} HP becomes ${l1.lost}`);
  ok(end(['bounty'], weak).r.coins === end([], weak).r.coins + P.NUM.bounty, 'bounty: more coin for a win');
  // the fight comes with all that is needed to play it again
  const { f } = end(['packBlood'], strong, { hp: 9 });
  ok(f.replay.a.scars === P.MAX_HP - 9 && P.teamFight(f.replay.a, f.replay.b, f.replay.seed, f.replay.round).winner === (f.won ? 0 : f.draw ? -1 : 1), 'the replay gives the same fight');
  // ---- luck starts with the next round, never in this one
  s = own([], { coins: 50 });
  ok(buy(s, 'shuffle') === null && s.shuffles === 0 && P.shuffle(s) === 'noPick' && !P.has(s, 'shuffle'), 'luck works in the round it was bought');
  P.beginRound(s);
  ok(P.has(s, 'shuffle') && s.shuffles === 1, 'luck does not start in the next round');
  for (const h of ['pyro', 'assassin', 'thornguard', 'berserker']) {
    s = own([], { coins: 90 }, h);
    for (let n = 0; n < 3; n++) { s.out = []; P.buyUnique(s); }
    const late = P.UNIQUES[h].filter((f) => ['moreOwn', 'corruptOwn', 'corrupted', 'cursed', 'firstUp'].includes(f));
    ok(late.length && late.every((f) => !P.fx(s, f)), `${h}: an own trait of luck works at once`);
    P.beginRound(s);
    ok(P.UNIQUES[h].every((f) => P.fx(s, f)), `${h}: own traits do not start`);
  }
  // ---- 2 rounds: this one and the next
  const some = (n: number) => SKILL_LIST.filter((d) => !d.hero).slice(0, n).map((d) => ({ id: d.id, kind: 'skill' as const, v: '' }));
  const stand = (r: P.PickRun, n: number) => { some(n).forEach((k, i) => { r.board[i] = k; }); return r; };
  const next = (r: P.PickRun, foe: P.Team = weak) => { r.picks = 0; r.hand = null; r.hp = P.MAX_HP; return P.fight(r, foe) as P.FightInfo; };
  s = stand(own([], { coins: 50 }), 3);
  ok(buy(s, 'freeDrop') === null && P.discardCost(s, 'random') === 0 && P.discardCost(s, 'chosen') === 5, 'freeDrop: a random discard is free');
  const c3 = s.coins;
  P.discardRandom(s);
  ok(s.coins === c3 && s.board.filter(Boolean).length === 2, 'freeDrop: nothing paid');
  next(s);
  ok(P.discardCost(s, 'random') === 0, 'freeDrop: still on in the next round');
  next(s);
  ok(P.discardCost(s, 'random') === 3 && !s.deals.length, 'freeDrop: over after 2 rounds');
  s = own([], { coins: 50 });
  ok(buy(s, 'halfOff') === null && P.price(s, 6) === 3 && buy(s, 'extraPick') === null && s.picks === 4 && buy(s, 'reshuffle') === null && s.shuffles === 2, 'deals start at once');
  ok(buy(s, 'safeNight') === 'deals' && s.deals.length === P.MAX_DEALS, 'no more than 3 deals');
  next(s);
  ok((s.picks as number) === 4 && s.shuffles === 2, 'deals in their second round');
  next(s);
  ok((s.picks as number) === 3 && s.shuffles === 0 && P.price(s, 6) === 6, 'deals end');
  s = stand(own([], { coins: 50, round: 8 }), 2);
  buy(s, 'safeNight');
  ok(next(s, strong).lost === 0 && !s.deals.length && next(s, strong).lost > 0, 'safeNight: one lost fight costs no HP');
  // ---- quests
  /** buy a quest and fight: [the first result, coins paid by the quest] */
  const quest = (id: P.TraitId, r: P.PickRun, foe: P.Team, folk?: P.Folk) => { r.market = [{ id, cost: 0, ...(folk ? { folk } : {}) }]; P.buyOffer(r, 0); const x = next(r, foe); return x.quests?.[0]; };
  const as = (hero: string): P.Team => ({ ...weak, hero });
  const q = quest('hunt', stand(own([]), 3), as('witch'), 'mage');
  ok(q?.done && q.coins === 20, 'hunt: a beaten mage pays 20');
  s = stand(own([]), 3);
  ok(quest('hunt', s, as('knight'), 'mage') === undefined && s.deals[0].left === 1, 'hunt: another hero does not count, one fight left');
  ok(next(s, as('knight')).quests?.[0].done === false && !s.deals.length, 'hunt: over after 2 fights');
  ok(quest('hunt', stand(own([], { round: 8 }), 1), { ...strong, hero: 'witch' }, 'mage') === undefined, 'hunt: a lost fight pays nothing');
  ok(P.PICK_HEROES.every((h) => Object.values(P.FOLK).filter((l) => l.includes(h)).length === 1), 'every hero is one of mage, fighter, trickster');
  s = stand(own([]), 3);
  ok(quest('streak', s, weak) === undefined && next(s).quests?.[0].coins === 14, 'streak: 2 wins');
  ok(quest('streak', stand(own([], { round: 8 }), 1), strong)?.done === false, 'streak: over with a loss');
  ok(quest('colors', stand(own([], { round: 8 }), 1), weak) === undefined, 'colors: 1 type is not enough');
  s = own([], { round: 8 });
  [...new Set(SKILL_LIST.filter((d) => !d.hero).map((d) => d.line))].slice(0, 6).forEach((l, i) => { s.board[i] = { id: SKILL_LIST.find((d) => !d.hero && d.line === l)!.id, kind: 'skill', v: '' }; });
  ok(quest('colors', s, strong)?.done, 'colors: 6 types, won or lost');
  s = stand(own([], { round: 8 }), 14);
  ok(P.links(s).length >= 5 && quest('combos', s, strong)?.done, 'combos: 5 on');
  s = stand(own([]), 3);
  s.board[0]!.special = 'cursed';
  ok(quest('darkWin', s, weak)?.done && quest('darkWin', stand(own([]), 3), weak) === undefined, 'darkWin: needs a dark skill');
  // ---- trades
  s = stand(own([]), 3);
  s.board[1]!.v = 'a1';
  const c4 = s.coins;
  ok(buy(s, 'skillSale') === null && s.hand?.do === 'discard' && P.cancelHand(s) && !s.market[0].sold && s.coins === c4, 'skillSale: can be called off');
  P.buyOffer(s, 0);
  ok(typeof P.discardAt(s, 1) === 'object' && s.coins === c4 + 9 && s.market[0].sold && !s.board[1], 'skillSale: 9 coins for a level 3');
  s = stand(own([]), 3);
  const p0 = s.picks;
  ok(typeof buy(s, 'skillPick') === 'object' && s.picks === p0 + 2 && s.board.filter(Boolean).length === 2, 'skillPick: a random skill for 2 picks');
  const c5 = s.coins;
  ok(buy(s, 'pickSale') === null && s.picks === p0 + 1 && s.coins === c5 + 4, 'pickSale: a pick for 4 coins');
  s.picks = 0;
  ok(buy(s, 'pickSale') === 'noPick', 'pickSale needs a pick');
  s = stand(own([]), 2);
  ok(buy(s, 'heartLevel') === null && s.hp === P.MAX_HP - 3 && s.board.filter((k) => k?.v.length === 1).length === 1, 'heartLevel: 3 HP for a level');
  s.hp = 3;
  ok(buy(s, 'heartLevel') === 'hp' && buy(own([]), 'skillSale') === 'empty' && buy(own([]), 'skillPick') === 'empty', 'trades that cannot be paid');
  ok(own(['wage']).coins === P.COINS_ROUND + 2, 'wage: 2 more coins a round');
  // ---- the board earns: Gold skills and Combos
  const golds = (r: P.PickRun, n: number) => { SKILL_LIST.filter((d) => !d.hero && d.line === 'gold').slice(0, n).forEach((d, i) => { r.board[[7, 9, 11, 13][i]] = { id: d.id, kind: 'skill', v: '' }; }); return r; };
  const paid = (r: P.PickRun) => { r.coins = 0; P.beginRound(r); return r.coins; };
  ok(paid(golds(own([]), 2)) === P.COINS_ROUND + 2 && paid(golds(own(['goldVein']), 2)) === P.COINS_ROUND + 4, 'Gold skills: 1 coin each a round, 2 with goldVein');
  s = stand(own([], { round: 8 }), 14);
  const pays = Math.min(3, Math.floor(P.links(s).length / 2));
  ok(pays > 0 && P.income(s).combo === pays, `Combos: 1 coin for 2 (${pays})`);
  s.traits = [{ id: 'comboPay' }];
  ok(P.income(s).combo === 2 * pays, 'comboPay doubles it');
  s = stand(own([], { coins: 50 }), 3);
  buy(s, 'invest');
  next(s);
  const c7 = s.coins;
  next(s);
  ok(s.coins - c7 >= 14 + P.COINS_ROUND && !s.deals.length, 'invest: 14 coins after 2 fights');
  s = stand(own([]), 3);
  s.coins = 12;
  ok(quest('saver', s, weak)?.coins === 8, 'saver: 12 coins left');
  s = stand(own([]), 3);
  s.coins = 5;
  ok(quest('saver', s, weak) === undefined, 'saver: coins won in the fight do not count');
  // ---- Lucky Cat's third trait: the first buy of a round costs 1 less
  s = at('luckycat', 3, 3, 20);
  ok(P.price(s, 4) === 3 && P.buyGift(s, 'randomSkill') === null && P.price(s, 4) === 4, 'Lucky Cat: only the first buy is cheaper');
  // every good is met in the market
  const met = new Set<string>();
  for (let i = 0; i < 600; i++) {
    const r = P.newPickRun('pyro', i);
    if (i % 2) stand(r, 4);
    if (i % 5 === 0) golds(r, 2);
    r.traits = (i % 3 ? ['tier2', 'corrupted'] as const : []).map((id) => ({ id }));
    Object.assign(r, { hp: 4 + (i % 13), round: i % 9 });
    P.beginRound(r);
    for (const o of r.market) met.add(o.id);
    ok(r.market.every((o) => o.id !== 'heartSale' || r.hp >= P.NUM.heartFrom), 'heartSale offered to a player with little HP');
    ok(r.market.every((o) => (o.id === 'hunt') === !!o.folk && (o.id === 'more') === !!o.line), 'an offer without its target');
  }
  ok(met.size === Object.keys(P.TRAITS).length, `never on sale: ${Object.keys(P.TRAITS).filter((id) => !met.has(id))}`);
}
// ---------------- the 6 passive skills of the packs, in the fight ----------------
{
  const t = (ids: string[], passive: string[] = [], o: Partial<P.Team> = {}): P.Team => ({ hero: 'assassin', ult: false, board: P.HEXES.map((_, i) => (ids[i] ? { id: ids[i], kind: 'skill' as const, v: 'a' } : passive[i - ids.length] ? { id: passive[i - ids.length], kind: 'passive' as const, v: '' } : null)), ...o });
  const pow = (x: P.Team) => P.sideOf(x).combo.map((k) => Math.round(k.power * 100));
  const [plain] = pow(t(['strike']));
  ok(pow(t(['strike'], ['scars'], { scars: 4 }))[0] === plain + 12 && pow(t(['strike'], ['scars'], { scars: 15 }))[0] === plain + 30, 'scars: 3% per HP, at most 30%');
  ok(pow(t(['strike'], ['bloodmoon']))[0] === plain + 20, 'bloodmoon: 20% stronger');
  const links = P.linksOf(t(['strike', 'venom']).board).length;
  ok(links > 0 && pow(t(['strike', 'venom'], ['starmap']))[0] === pow(t(['strike', 'venom']))[0] + 2 * links, 'starmap: 2% per Combo');
  // venom in the centre, with two skills beside it that want Poison
  const hub = ['venom', ...SKILL_LIST.filter((d) => !d.hero && d.id !== 'venom' && P.comboOf(d.id).want === 'poison').slice(0, 2).map((d) => d.id)];
  const at = P.linksOf(t(hub).board).filter((l) => l.to === 0).length;
  const [b1, b0] = [pow(t(hub, ['brightstar'])), pow(t(hub))];
  ok(at === 2 && b1[0] === b0[0] + 30 && b1[1] === b0[1], `brightstar: only the skill with ${at} links to it`);
  const foe = t(['strike', 'heavy', 'jab', 'venom']);
  const run = (p: string[]) => P.teamFight(t(['strike', 'jab'], p), foe, 3, 8);
  const heals = (p: string[]) => run(p).events.filter((e) => e.type === 'heal' && e.side === 0);
  ok(!heals([]).length && heals(['thirst']).length > 1, 'thirst: hits heal');
  const w = heals(['secondwind']);
  ok(w.length === 1 && w[0].type === 'heal' && w[0].amount === Math.round(run([]).maxHp[0] / 4), `secondwind: once, a quarter of max HP (${w.length})`);
  const moon = run(['bloodmoon']).events.filter((e) => e.type === 'damage' && e.src === 'bloodmoon' && e.side === 0);
  ok(moon.length > 1 && moon.every((e) => e.s.hp[0] > 0), 'bloodmoon: each cast costs its owner HP, never the last');
}
// ---------------- in the fight ----------------
const team = (hero: string, ids: string[], o: Partial<P.Team> & { special?: P.Special } = {}): P.Team => ({
  hero, ult: !!o.ult, board: P.HEXES.map((_, i) => (ids[i] ? { id: ids[i], kind: 'skill' as const, v: 'a', ...(o.special ? { special: o.special } : {}) } : null)), ...(o.cursedToo ? { cursedToo: true as const } : {}),
});
const own = (hero: string) => SKILL_LIST.filter((d) => (!d.hero || d.hero === hero) && d.line === P.heroLine(hero)).map((d) => d.id);
const other = SKILL_LIST.filter((d) => !d.hero ).map((d) => d.id);
{
  // strike (Hit) wants Poison: with venom beside it the hits are COMBO_DMG stronger, cursed or apart they are not
  const near = P.sideOf(team('assassin', ['strike', 'venom']));
  ok(near.combo[0].dmg === P.COMBO_DMG && near.combo[0].to === 1, 'a Combo reaches the fight');
  ok(P.sideOf(team('assassin', ['strike', 'venom'], { special: 'cursed' })).combo.every((c) => c.to === -1), 'cursed skills have none there');
  const dealt = (t: P.Team) => P.teamFight(t, team('knight', ['shield']), 5, 6).stats[0][0];
  const [a, b, c] = [dealt(team('assassin', ['strike', 'venom'])), dealt(team('assassin', ['strike', '', '', '', '', '', '', 'venom'])), dealt(team('assassin', ['strike'], { special: 'corrupted' }))];
  ok(a.d / a.c > b.d / b.c && c.d / c.c > b.d / b.c, `Combo and corruption hit harder (${[a, b, c].map((x) => (x.d / x.c).toFixed(1))})`);
  const r = P.teamFight(team('assassin', ['strike'], { special: 'corrupted' }), team('knight', ['shield']), 5, 6);
  const hurt = r.events.filter((e) => e.type === 'damage' && e.src === 'corrupted');
  ok(hurt.length > 0 && hurt.every((e) => e.type === 'damage' && e.side === 0 && e.s.hp[0] > 0), 'a corrupted cast hurts its owner and never kills');
  // engines fire the one skill they are linked to
  const eng = SKILL_LIST.find((d) => P.comboOf(d.id).e === 'fire')!.id;
  const chained = (ids: string[]) => P.teamFight(team('sage', ids), team('knight', ['shield']), 5, 6).stats[0].map((x) => x.tc);
  ok(chained([eng, 'strike', 'shield'])[1] > 0 && chained([eng, 'strike', 'shield'])[2] === 0, `${eng} fires its link and only it`);
  ok(chained([eng, '', '', '', '', '', '', 'strike'])[1] === 0, `${eng} alone fires nothing`);
}
/** what each Ultimate leaves on for the rest of the fight, looked for in the events after the cast */
const after: Record<string, (e: ReturnType<typeof P.teamFight>['events'][number]) => boolean> = {
  assassin: (e) => e.s.fx[1].dg > 0,
  berserker: (e) => e.s.fx[0].fr > 0 || e.s.fx[0].sl > 0,
};
const cast = Object.fromEntries(P.PICK_HEROES.map((h) => [h, 0]));
let locked = 0;
for (let i = 0; i < 700; i++) {
  const hero = P.PICK_HEROES[i % 10];
  const rng = new Rng(hashSeed('ult', i));
  const mix = (h: string) => { const pool = [...own(h), ...other.filter((x) => !own(h).includes(x))]; return Array.from({ length: 10 }, (_, j) => pool.splice(j < 5 ? 0 : rng.int(pool.length), 1)[0]); };
  const [me, foe] = [mix(hero), mix(P.PICK_HEROES[rng.int(10)])];
  const foeHero = P.PICK_HEROES.find((h) => foe.some((x) => SKILLS[x].hero === h)) ?? 'knight';
  const r = P.teamFight(team(hero, me, { ult: true }), team(foeHero, foe), i, 8);
  ok(!r.events.some((e) => e.type === 'ult' && e.side === 1), 'an Ultimate that is not unlocked is never cast');
  locked++;
  const from = r.events.findIndex((e) => e.type === 'ult' && e.side === 0);
  if (from < 0) continue;
  cast[hero]++;
  const late = r.events.slice(from + 1).filter((e) => e.t > r.events[from].t);
  if (after[hero]) ok(!late.some(after[hero]), `${hero}: the lasting effect does not hold (fight ${i})`);
  ok(JSON.stringify(r) === JSON.stringify(P.teamFight(team(hero, me, { ult: true }), team(foeHero, foe), i, 8)), `fight ${i} is not the same twice`);
}
ok(Object.values(cast).every((n) => n > 0), `some hero never casts: ${JSON.stringify(cast)}`);
console.log(`Ultimates cast in ${locked} fights: ${Object.entries(cast).map(([h, n]) => `${h} ${n}`).join(' · ')}`);
{
  // a cleanser cannot put out the fire after the Pyromancer's cast, but can before; Poison of the Thornguard does not run out
  const burnGone = (ult: boolean) => {
    let n = 0;
    for (let i = 0; i < 60; i++) {
      const r = P.teamFight(team('pyro', own('pyro').slice(0, 8), { ult }), team('sage', SKILL_LIST.filter((d) => !d.hero && Object.values(d.tree).some((x) => x.fx.some((e) => e.k === 'cleanse'))).map((d) => d.id).concat('shield')), i, 8);
      const from = ult ? r.events.findIndex((e) => e.type === 'ult') : 0;
      if (from < 0) continue;
      // a cleanse event whose Burn just before was higher
      r.events.forEach((e, j) => { if (j > from && e.type === 'status' && e.status === 'cleanse' && e.side === 1 && e.s.fx[1].b < r.events[j - 1].s.fx[1].b) n++; });
    }
    return n;
  };
  const [no, yes] = [burnGone(false), burnGone(true)];
  ok(no > 0 && yes === 0, `Burn removed by a cleanse: ${no} without the Ultimate, ${yes} after it`);
}

{
  // the other seven: how often each effect was seen after the cast, and that it never failed
  const cleansers = ['cleanse', 'feast', 'dispel', 'mend', 'shield', 'ignite', 'blaze', 'strike', 'heavy', 'jab'];
  type Ev = ReturnType<typeof P.teamFight>['events'];
  const watch = (hero: string, extra: string[], see: (e: Ev, j: number) => boolean | null, round = 9, ult = true, foe = cleansers) => {
    let seen = 0, broke = 0;
    for (let i = 0; i < 60; i++) {
      const r = P.teamFight(team(hero, [...own(hero), ...extra.filter((x) => !own(hero).includes(x))], { ult }), team('knight', foe), i, round);
      const from = ult ? r.events.findIndex((e) => e.type === 'ult') : 0;
      if (from >= 0) r.events.forEach((_, j) => { if (j <= from + 2) return; const x = see(r.events, j); if (x === true) seen++; if (x === false) broke++; });
    }
    return [seen, broke];
  };
  const holds = (hero: string, extra: string[], what: string, see: (e: Ev, j: number) => boolean | null, foe = cleansers) => {
    const [seen, broke] = watch(hero, extra, see, 9, true, foe);
    ok(seen > 0 && broke === 0, `${hero}: ${what}: held ${seen}, broke ${broke}`);
    const [, free] = watch(hero, extra, see, 9, false, foe);
    ok(free > 0, `${hero}: ${what}: this check cannot fail without the Ultimate either`);
  };
  holds('duelist', [], 'every dodge hits back', (e, j) => { const x = e[j]; if (x.type !== 'status' || x.status !== 'evade' || x.side !== 0 || x.s.hp[0] <= 0) return null; return e.slice(j + 1, j + 4).some((y) => y.t === x.t && y.type === 'damage' && y.side === 1 && y.kind === 'thorns') || (e[j + 1]?.type === 'damage' && e[j + 1].s.hp[0] <= 0 ? null : false); });
  holds('knight', [], 'Burn does not eat the shield', (e, j) => { const x = e[j]; return x.type !== 'damage' || x.kind !== 'burn' || x.side !== 0 || !e[j - 1].s.sh[0] ? null : x.s.sh[0] === e[j - 1].s.sh[0]; });
  holds('knight', [], 'the shield is not removed', (e, j) => { const x = e[j]; return x.type !== 'status' || x.status !== 'dispel' || x.side !== 0 || e[j - 1].s.sh[0] < 4 ? null : x.s.sh[0] === e[j - 1].s.sh[0]; }, ['dispel', 'cleanse', 'stoneskin']);
  holds('thornguard', [], 'Poison does not run out', (e, j) => { const x = e[j]; const p = e[j - 1].s.fx[1].p; if (!p || (x.type === 'status' && x.status === 'cleanse')) return null; return x.s.fx[1].p >= p; });
  holds('chrono', [], 'Slow is not cleansed', (e, j) => { const x = e[j]; return x.type !== 'status' || x.status !== 'cleanse' || x.side !== 1 || !e[j - 1].s.fx[1].slt || x.value === 0 ? null : x.s.fx[1].slt > 0; });
  holds('luckycat', [], 'Gold gives shield', (e, j) => { const x = e[j]; if (x.type !== 'cast' || x.side !== 0 || x.echo || SKILLS[x.skill].line !== 'gold') return null; for (let i = j + 1; i < e.length; i++) { const y = e[i]; if (y.type === 'cast' || y.type === 'end') break; if (y.type === 'shield' && y.side === 0) return true; if (y.s.hp[1] <= 0 || y.s.hp[0] <= 0) return null; } return false; });
  // a number in place of an event: the same fights with the bonus switched off must come out different
  const sumHits = () => { let n = 0; for (let i = 0; i < 40; i++) for (const e of P.teamFight(team('witch', own('witch'), { ult: true }), team('knight', cleansers), i, 9).events) if (e.type === 'damage' && e.side === 1 && e.kind === 'hit') n += e.amount + e.blocked; return n; };
  const full = sumHits();
  const was = PICK_NUM.shatter;
  PICK_NUM.shatter = 1_000_000;
  ok(sumHits() < full, 'witch: hits on a frozen enemy are not stronger');
  PICK_NUM.shatter = was;
  // Time stops growing at 24 s: only a long fight shows it, so both sides mostly shield
  const biggest = (ult: boolean) => { let n = 0; for (let i = 0; i < 20; i++) for (const e of P.teamFight(team('sage', ['tick', 'shield', 'cleanse', 'stoneskin', 'mend'], { ult }), team('knight', ['shield', 'stoneskin', 'cleanse', 'mend']), i, 30).events) if (e.type === 'damage' && e.src === 'tick' && e.t > 260) n = Math.max(n, e.amount + e.blocked); return n; };
  const [capped, free] = [biggest(false), biggest(true)];
  ok(capped > 0 && free > capped, `sage: Time still stops at 24 s (${capped} / ${free})`);
}

// ---------------- runes: shapes drawn by Combos ----------------
{
  const chain = (...h: number[]) => h.slice(1).map((to, i) => ({ from: h[i], to }));
  const ids = (l: { from: number; to: number }[]) => P.runesOf(l).map((x) => x.rune.id).join();
  ok(ids(chain(5, 0, 2)) === 'spear' && ids(chain(1, 0, 4)) === 'spear' && ids([{ from: 0, to: 5 }, { from: 0, to: 2 }]) === 'spear', 'Spear: 3 in a line, any direction, whichever skill has the Combo');
  ok(ids(chain(5, 0, 1)) === '' && ids(chain(5, 0)) === '' && ids([]) === '', 'a bend of 3, one Combo or none is no rune');
  ok(ids(chain(5, 0, 3, 11)) === 'bolt' && ids(chain(11, 3, 0, 5)) === 'bolt', 'Bolt: a zigzag of 4');
  ok(ids(chain(1, 2, 3, 4)) === 'crescent' && ids(chain(3, 4, 5, 6)) === 'crescent', 'Crescent: 4 around a hexagon');
  ok(ids([1, 3, 5].map((from) => ({ from, to: 0 }))) === 'star' && ids([2, 4, 6].map((from) => ({ from, to: 0 }))) === 'star', 'Star: 3 around 1');
  ok(ids(chain(1, 2, 3, 4, 5, 6, 1)) === 'crescent,fullmoon', 'Full Moon: a ring of 6, and the Crescent in it');
  // every rune anywhere: turning the whole board by a sixth changes nothing
  const spin = P.HEXES.map(([a, b]) => P.HEXES.findIndex(([c, d]) => c === -b && d === a + b));
  const rng = new Rng(hashSeed('runes'));
  let woke = 0, wrong = 0;
  for (let n = 0; n < 3000; n++) {
    const l = P.HEXES.flatMap((_, from) => (rng.next() < 0.6 ? [{ from, to: P.TOUCH[from][Math.floor(rng.next() * P.TOUCH[from].length)] }] : []));
    const a = ids(l);
    if (a) woke++;
    if (a !== ids(l.map((x) => ({ from: spin[x.from], to: spin[x.to] })))) wrong++;
  }
  ok(woke > 500 && wrong === 0, `a turned board has the same runes (${woke} awake, ${wrong} differ)`);
  // what they do in the fight: found on random boards of real skills
  const skills = SKILL_LIST.filter((d) => !d.hero).map((d) => d.id);
  const seen = new Set<string>();
  for (let n = 0; n < 6000 && seen.size < 4; n++) {
    const board = P.HEXES.map((_, i) => (i < 12 ? { id: skills[Math.floor(rng.next() * skills.length)], kind: 'skill' as const, v: '' } : null));
    const team = { hero: 'pyro', board, ult: false };
    const g = P.runeGains(P.runesOf(P.linksOf(board)));
    const side = P.sideOf(team);
    const first = P.comboOf(board[0]!.id).e, on = !!P.linkOf(board, 0);
    for (const x of P.runesOf(P.linksOf(board))) seen.add(x.rune.id);
    ok((side.hp ?? 0) === g.hp * 10_000 && (side.leech ?? 0) === g.leech * 10_000, 'a rune gives its max HP and lifesteal');
    ok(Math.abs(side.combo[0].haste - ((on && first === 'haste' ? 0.2 : 0) + g.haste / 100)) < 1e-9, 'a rune cuts every cooldown');
    ok(Math.abs(side.combo[0].power - ((on && first === 'power' ? 1.15 : 1) * (100 + g.power)) / 100) < 1e-9, 'a rune makes every skill stronger');
    if (g.hp && n < 400) {
      const none = { ...team, board: P.HEXES.map((_, i) => (i ? null : board[0])) };
      const f = P.teamFight(team, none, 1, 5);
      ok(Math.abs(f.maxHp[0] / f.maxHp[1] - (1 + g.hp / 100)) < 0.01, `more max HP in the fight (${f.maxHp})`);
    }
  }
  ok(seen.size >= 4, `random boards wake the four usual runes (${[...seen]})`);
}

// ---------------- whatever a client sends ----------------
{
  const s = P.newPickRun('pyro', 5);
  const junk: unknown[] = [-1, 1.5, 99, '0', null, undefined, NaN, {}, [], '__proto__', true];
  const was = JSON.stringify({ ...s, roll: 0 });
  for (const op of ['take', 'place', 'move', 'keep', 'discard', 'discardAt', 'buy', 'gift', 'removeTrait', 'clean', 'passBlind', 'bleed', 'constructor', 'x'])
    for (const x of junk) P.applyOp(s, { op, i: x, hex: x, from: x, to: x, how: x, id: x, path: x } as unknown as P.Op);
  ok(JSON.stringify({ ...s, roll: 0 }) === was, 'junk changed the run');
}
console.log(bad ? `pick mode: ${bad} problems` : 'pick mode: ok');
process.exit(bad ? 1 : 0);
