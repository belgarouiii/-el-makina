'use strict';
// Hand-made situations with rigged cards to check specific rules.
const assert = require('assert');
const { Game } = require('../game');

// Build a game, rig the hands, and script the answers: script(pend, g) -> {pid: answer}
function setup(hands, script) {
  const members = hands.map((_, i) => ({ id: 'p' + i, name: 'P' + i }));
  let g;
  g = new Game(members, () => {
    const pend = g.pending;
    if (!pend || pend.handled) return;
    pend.handled = true;
    setImmediate(() => {
      const ans = script(pend, g) || {};
      for (const [pid, a] of Object.entries(ans)) g.respond(pid, pend.id, a);
    });
  }, { timers: { react: 20, choice: 20, turn: 20, offline: 20 } });
  g.players.sort((a, b) => a.id.localeCompare(b.id));
  hands.forEach((h, i) => { g.players[i].cards = h.map((role) => ({ role, dead: false })); });
  return g;
}
const C = (g, id) => g.get(id).coins;

async function test(name, fn) { await fn(); console.log('✓', name); }

(async () => {
  await test('Business Woman taxed by 3 Tax Men (one bluffing and caught)', async () => {
    const g = setup([['business', 'thief'], ['taxman', 'police'], ['taxman', 'colonel'], ['thief', 'police']], (pend) => {
      if (pend.type === 'challenge' && pend.data.role === 'business') return {};          // nobody challenges
      if (pend.type === 'taxclaim') return { p1: { claim: true }, p2: { claim: true }, p3: { claim: true } };
      if (pend.type === 'challenge' && pend.data.claimant === 'p3') return { p0: { challenge: true } };
      if (pend.type === 'challenge') return {};
      if (pend.type === 'lose') return { [pend.players[0]]: { idx: 0 } };
    });
    await g.doAction(g.get('p0'), { action: 'business' });
    assert.strictEqual(C(g, 'p0'), 2 + 4 - 2);
    assert.strictEqual(C(g, 'p1'), 3);
    assert.strictEqual(C(g, 'p2'), 3);
    assert.strictEqual(C(g, 'p3'), 2);                       // bluffer got nothing…
    assert.strictEqual(g.liveCards(g.get('p3')).length, 1); // …and lost a card
  });

  await test('Take 2 coins cancelled by a real Tax Man', async () => {
    const g = setup([['thief', 'police'], ['taxman', 'colonel']], (pend) => {
      if (pend.type === 'taxclaim') return { p1: { claim: true } };
      if (pend.type === 'challenge') return { p0: { challenge: true } };
      if (pend.type === 'lose') return { [pend.players[0]]: { idx: 0 } };
    });
    await g.doAction(g.get('p0'), { action: 'loan' });
    assert.strictEqual(C(g, 'p0'), 2);
    assert.strictEqual(g.liveCards(g.get('p0')).length, 1);      // wrong challenge costs a card
    assert.strictEqual(g.liveCards(g.get('p1')).length, 2);      // Tax Man keeps both (one replaced)
  });

  await test('Colonel blocks Terrorist — Terrorist still loses his 2 coins', async () => {
    const g = setup([['terrorist', 'thief'], ['colonel', 'police']], (pend) => {
      if (pend.type === 'block') return { p1: { block: true } };
      return {};
    });
    await g.doAction(g.get('p0'), { action: 'terrorist', target: 'p1' });
    assert.strictEqual(C(g, 'p0'), 0);
    assert.strictEqual(g.liveCards(g.get('p1')).length, 2);
  });

  await test('Colonel guesses right / wrong', async () => {
    const g = setup([['colonel', 'thief'], ['police', 'business']], () => ({}));
    g.get('p0').coins = 8;
    await g.doAction(g.get('p0'), { action: 'colonel', target: 'p1', guess: 'taxman' });
    assert.strictEqual(g.liveCards(g.get('p1')).length, 2);
    await g.doAction(g.get('p0'), { action: 'colonel', target: 'p1', guess: 'business' });
    assert.deepStrictEqual(g.liveCards(g.get('p1')).map((c) => c.role), ['police']);
    assert.strictEqual(C(g, 'p0'), 0);
  });

  await test('Thief steals 2 and is blocked by a Thief', async () => {
    const g = setup([['thief', 'police'], ['business', 'thief']], (pend) => {
      if (pend.type === 'block' && g.blockNow) return { p1: { block: true } };
      return {};
    });
    await g.doAction(g.get('p0'), { action: 'thief', target: 'p1' });
    assert.strictEqual(C(g, 'p0'), 4); assert.strictEqual(C(g, 'p1'), 0);
    g.blockNow = true;
    await g.doAction(g.get('p0'), { action: 'thief', target: 'p1' });
    assert.strictEqual(C(g, 'p0'), 4);
  });

  await test('Police sees a card and forces a swap; others cannot see it', async () => {
    let seenRole, otherView;
    const g = setup([['police', 'thief'], ['business', 'colonel']], (pend, gg) => {
      if (pend.type === 'show') return { p1: { idx: 1 } };
      if (pend.type === 'police') {
        seenRole = gg.view('p0').pending.data.role;
        otherView = gg.view('p1').pending.data;
        return { p0: { swap: true } };
      }
      return {};
    });
    await g.doAction(g.get('p0'), { action: 'police', target: 'p1' });
    assert.strictEqual(seenRole, 'colonel');
    assert.strictEqual(otherView.role, undefined);
    assert.strictEqual(g.deck.length + 4, 21);
  });

  await test('Politician gets a new hand of the same size; hidden cards stay hidden', async () => {
    const g = setup([['politician', 'thief'], ['business', 'colonel']], () => ({}));
    g.get('p0').cards[1].dead = true;
    await g.doAction(g.get('p0'), { action: 'politician' });
    assert.strictEqual(g.liveCards(g.get('p0')).length, 1);
    const v = g.view('p1');
    assert(v.players[0].cards.every((c) => c.hidden || c.dead));
  });

  await test('Paying 7 removes a card and nobody can block it', async () => {
    const g = setup([['thief', 'police'], ['business', 'colonel']], (pend) =>
      pend.type === 'lose' ? { p1: { idx: 1 } } : {});
    g.get('p0').coins = 7;
    await g.doAction(g.get('p0'), { action: 'coup', target: 'p1' });
    assert.strictEqual(C(g, 'p0'), 0);
    assert.deepStrictEqual(g.liveCards(g.get('p1')).map((c) => c.role), ['business']);
  });

  console.log('All scenario tests passed.');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
