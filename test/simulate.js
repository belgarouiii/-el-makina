'use strict';
// Plays many full games with random bots and checks the rules never break.
const assert = require('assert');
const { Game, ROLES, ACTIONS } = require('../game');

const pick = (a) => a[Math.floor(Math.random() * a.length)];

function checkInvariants(g) {
  const inHands = g.players.reduce((n, p) => n + p.cards.length, 0);
  assert.strictEqual(inHands + g.deck.length, 21, 'card count');
  const counts = {};
  for (const r of [...g.deck, ...g.players.flatMap((p) => p.cards.map((c) => c.role))]) counts[r] = (counts[r] || 0) + 1;
  for (const r of ROLES) assert.strictEqual(counts[r], 3, 'copies of ' + r);
  for (const p of g.players) {
    assert(p.coins >= 0, 'negative coins');
    assert.strictEqual(p.alive, p.cards.some((c) => !c.dead), 'alive flag');
  }
}

function botAnswer(g, pid, pend) {
  const me = g.get(pid);
  switch (pend.type) {
    case 'action': {
      const opts = Object.keys(ACTIONS).filter((a) => me.coins >= ACTIONS[a].cost);
      const action = pick(opts);
      const targets = g.alive().filter((x) => x !== me);
      return { action, target: pick(targets).id, guess: pick(ROLES) };
    }
    case 'challenge': return { challenge: Math.random() < 0.25 };
    case 'block': return { block: Math.random() < 0.4 };
    case 'taxclaim': return { claim: Math.random() < 0.3 };
    case 'lose': case 'show': return { idx: pick(g.liveCards(me)).i };
    case 'police': return { swap: Math.random() < 0.5 };
  }
}

async function playOne(n, stats) {
  return new Promise((resolve, reject) => {
    const members = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
    let g;
    let lastSeq = -1;
    const onChange = () => {
      try { checkInvariants(g); } catch (e) { reject(e); }
      const pend = g.pending;
      if (!pend || pend.id === lastSeq) return;
      lastSeq = pend.id;
      setImmediate(() => {
        if (g.pending !== pend) return;
        for (const pid of [...pend.players].sort(() => Math.random() - 0.5)) {
          if (g.pending !== pend) break;
          if (Math.random() < 0.05) continue; // sometimes let it time out
          // also try an invalid answer — must be rejected
          assert.strictEqual(g.respond(pid, pend.id, { action: 'nope', idx: 99 }), false, 'bad answer accepted');
          g.respond(pid, pend.id, botAnswer(g, pid, pend));
        }
      });
    };
    g = new Game(members, onChange, { timers: { react: 5, choice: 5, turn: 5, offline: 5 } });
    g.run().then(() => {
      checkInvariants(g);
      assert(g.winner && g.alive().length === 1, 'one winner');
      for (const e of g.log) stats[e.k] = (stats[e.k] || 0) + 1;
      resolve();
    }, reject);
  });
}

(async () => {
  const stats = {};
  const N = Number(process.argv[2] || 600);
  for (let i = 0; i < N; i++) await playOne(2 + (i % 5), stats);
  console.log(`OK: ${N} games finished, every rule check passed.`);
  console.log(Object.entries(stats).sort().map(([k, v]) => `${k}=${v}`).join('  '));
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
