'use strict';
// El Makina — server-side game engine. The server is the only source of truth:
// clients only ever see their own cards plus whatever has been revealed.
const crypto = require('crypto');

const ROLES = ['taxman', 'business', 'police', 'terrorist', 'colonel', 'politician', 'thief'];
const COPIES = 3;          // 3 copies of each character -> 21 cards
const START_COINS = 2;
const MAX_TAX_CLAIMS = 3;  // at most 3 Tax Men can tax one Business Woman

const DEFAULT_TIMERS = {
  react: 15000,   // time to challenge / block / claim Tax Man
  choice: 30000,  // time to choose a card to lose / show / police decision
  turn: 90000,    // time to choose an action (then auto "take 1 coin")
  offline: 4000,  // shortened timer when everyone being waited on is offline
};

// cost: coins paid when the action is announced
// role: character that must be claimed
// target: needs a target player
// block: character the TARGET can claim to block it
const ACTIONS = {
  income:     { cost: 0 },
  loan:       { cost: 0 },                       // take 2, cancelled by a Tax Man
  coup:       { cost: 7, target: true },          // pay 7, remove a card, unblockable
  business:   { cost: 0, role: 'business' },
  thief:      { cost: 0, role: 'thief', target: true, block: 'thief' },
  terrorist:  { cost: 2, role: 'terrorist', target: true, block: 'colonel' },
  colonel:    { cost: 4, role: 'colonel', target: true },
  police:     { cost: 0, role: 'police', target: true, block: 'police' },
  politician: { cost: 0, role: 'politician' },
};

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const isObj = (v) => v !== null && typeof v === 'object';

class Game {
  /**
   * @param {{id:string,name:string}[]} members
   * @param {() => void} onChange  called whenever state changes
   * @param {{timers?:object, isConnected?:(id:string)=>boolean}} opts
   */
  constructor(members, onChange, opts = {}) {
    this.t = { ...DEFAULT_TIMERS, ...(opts.timers || {}) };
    this.isConnected = opts.isConnected || (() => true);
    this.onChange = onChange || (() => {});
    this.deck = shuffle(ROLES.flatMap((r) => Array(COPIES).fill(r)));
    this.players = shuffle(members.map((m) => ({
      id: m.id, name: m.name, coins: START_COINS, cards: [], alive: true,
    })));
    for (const p of this.players) p.cards = [this.draw(), this.draw()].map((role) => ({ role, dead: false }));
    this.turnIdx = 0;
    this.log = [];
    this.pending = null;
    this.winner = null;
    this.stopped = false;
    this.seq = 0;
  }

  // ---------- helpers ----------
  draw() { return this.deck.pop(); }
  get(id) { return this.players.find((p) => p.id === id); }
  alive() { return this.players.filter((p) => p.alive); }
  liveCards(p) { return p.cards.map((c, i) => ({ ...c, i })).filter((c) => !c.dead); }
  hasRole(p, role) { return p.cards.findIndex((c) => !c.dead && c.role === role); }
  changed() { this.onChange(); }
  addLog(k, args = {}) {
    this.log.push({ k, ...args });
    if (this.log.length > 300) this.log.shift();
    this.changed();
  }
  // put one card back in the deck, shuffle, draw a replacement
  replaceCard(p, idx) {
    this.deck.push(p.cards[idx].role);
    shuffle(this.deck);
    p.cards[idx].role = this.draw();
  }
  kill(p, idx) {
    p.cards[idx].dead = true;
    const out = !this.liveCards(p).length;
    if (out) { p.alive = false; p.coins = 0; }
    this.addLog('lost', { p: p.id, role: p.cards[idx].role });
    if (out) this.addLog('out', { p: p.id });
  }

  // ---------- waiting for player input ----------
  // Opens a prompt for some players; resolves with a Map(playerId -> answer)
  // in the order answers arrived. Missing answers get the default.
  waitFor({ type, players, data = {}, timeout, done = () => false, def, validate = () => true }) {
    return new Promise((resolve) => {
      const allOffline = players.every((id) => !this.isConnected(id));
      const ms = allOffline ? Math.min(timeout, this.t.offline) : timeout;
      const pend = {
        id: ++this.seq, type, players: [...players], data, responses: new Map(),
        deadline: Date.now() + ms, validate, done, def, resolve,
      };
      pend.timer = setTimeout(() => this.finish(pend), ms);
      this.pending = pend;
      this.changed();
    });
  }
  finish(pend) {
    if (this.pending !== pend) return;
    clearTimeout(pend.timer);
    for (const id of pend.players) {
      if (!pend.responses.has(id)) pend.responses.set(id, typeof pend.def === 'function' ? pend.def(id) : pend.def);
    }
    this.pending = null;
    this.changed();
    pend.resolve(pend.responses);
  }
  respond(pid, promptId, answer) {
    const pend = this.pending;
    if (!pend || pend.id !== promptId || !pend.players.includes(pid) || pend.responses.has(pid)) return false;
    if (!isObj(answer) || !pend.validate(pid, answer)) return false;
    pend.responses.set(pid, answer);
    if (pend.done(pend.responses) || pend.responses.size === pend.players.length) this.finish(pend);
    else this.changed();
    return true;
  }
  // a player went offline: if everyone we wait on is offline, hurry up
  nudge() {
    const pend = this.pending;
    if (!pend) return;
    const waiting = pend.players.filter((id) => !pend.responses.has(id));
    if (waiting.length && waiting.every((id) => !this.isConnected(id))) {
      const left = pend.deadline - Date.now();
      if (left > this.t.offline) {
        clearTimeout(pend.timer);
        pend.deadline = Date.now() + this.t.offline;
        pend.timer = setTimeout(() => this.finish(pend), this.t.offline);
        this.changed();
      }
    }
  }
  stop() {
    this.stopped = true;
    if (this.pending) { clearTimeout(this.pending.timer); this.pending = null; }
  }

  // ---------- main loop ----------
  async run() {
    this.addLog('start');
    while (!this.stopped) {
      const p = this.players[this.turnIdx];
      if (p.alive) await this.turn(p);
      if (this.stopped) return;
      if (this.alive().length <= 1) {
        this.winner = this.alive()[0] ? this.alive()[0].id : null;
        this.addLog('win', { p: this.winner });
        return;
      }
      this.turnIdx = (this.turnIdx + 1) % this.players.length;
    }
  }

  validAction(p, a) {
    const A = ACTIONS[a.action];
    if (!A) return false;
    if (p.coins < A.cost) return false;
    if (A.target) {
      const t = this.get(a.target);
      if (!t || !t.alive || t.id === p.id) return false;
    }
    if (a.action === 'colonel' && !ROLES.includes(a.guess)) return false;
    return true;
  }

  async turn(p) {
    const res = await this.waitFor({
      type: 'action', players: [p.id], timeout: this.t.turn,
      def: { action: 'income', auto: true }, validate: (_, a) => this.validAction(p, a),
    });
    if (this.stopped) return;
    await this.doAction(p, res.get(p.id));
  }

  async doAction(p, a) {
    const A = ACTIONS[a.action];
    const t = A.target ? this.get(a.target) : null;

    if (a.action === 'income') { p.coins += 1; this.addLog('income', { p: p.id }); return; }
    if (a.action === 'loan') return this.loan(p);
    if (a.action === 'coup') {
      p.coins -= 7;
      this.addLog('coup', { p: p.id, t: t.id });
      await this.loseCard(t);
      return;
    }

    // ---- character actions ----
    p.coins -= A.cost;
    this.addLog('claim_' + a.action, { p: p.id, t: t && t.id, guess: a.guess });

    const ch = await this.challenge(p, A.role);
    if (this.stopped) return;
    if (ch === 'bluff') {
      if (A.cost && p.alive) { p.coins += A.cost; this.addLog('refund', { p: p.id, n: A.cost }); }
      return;
    }
    if (t && !t.alive) { this.addLog('fizzle', { t: t.id }); return; }

    if (A.block && await this.blockWindow(t, p, A.block, a.action)) return;
    if (this.stopped) return;
    if (t && !t.alive) { this.addLog('fizzle', { t: t.id }); return; }

    switch (a.action) {
      case 'business': await this.business(p); break;
      case 'thief': {
        const n = Math.min(2, t.coins);
        t.coins -= n; p.coins += n;
        this.addLog('thief', { p: p.id, t: t.id, n });
        break;
      }
      case 'terrorist': await this.loseCard(t); break;
      case 'colonel': {
        const idx = this.hasRole(t, a.guess);
        if (idx >= 0) { this.addLog('colhit', { p: p.id, t: t.id }); this.kill(t, idx); }
        else this.addLog('colmiss', { p: p.id, t: t.id });
        break;
      }
      case 'police': await this.police(p, t); break;
      case 'politician': {
        const live = this.liveCards(p);
        for (const c of live) this.deck.push(c.role);
        shuffle(this.deck);
        for (const c of live) p.cards[c.i].role = this.draw();
        this.addLog('politician', { p: p.id });
        break;
      }
    }
  }

  // General move: take 2 coins unless someone claims Tax Man
  async loan(p) {
    this.addLog('loan', { p: p.id });
    const others = this.alive().filter((x) => x !== p);
    const res = await this.waitFor({
      type: 'taxclaim', players: others.map((x) => x.id), data: { actor: p.id, action: 'loan' },
      timeout: this.t.react, def: { claim: false }, validate: (_, a) => typeof a.claim === 'boolean',
      done: (r) => [...r.values()].some((v) => v.claim),
    });
    if (this.stopped) return;
    const cid = [...res].find(([, v]) => v.claim);
    if (!cid) { p.coins += 2; this.addLog('loanok', { p: p.id }); return; }
    const taxman = this.get(cid[0]);
    this.addLog('taxblock', { p: taxman.id, t: p.id });
    const ch = await this.challenge(taxman, 'taxman');
    if (this.stopped) return;
    if (ch === 'bluff' && p.alive) { p.coins += 2; this.addLog('loanok', { p: p.id }); }
    else this.addLog('loanblocked', { p: p.id });
  }

  // Business Woman: +4, then every Tax Man claimant (max 3) takes 1 coin
  async business(p) {
    p.coins += 4;
    this.addLog('business', { p: p.id });
    const others = this.alive().filter((x) => x !== p);
    if (!others.length) return;
    const res = await this.waitFor({
      type: 'taxclaim', players: others.map((x) => x.id), data: { actor: p.id, action: 'business' },
      timeout: this.t.react, def: { claim: false }, validate: (_, a) => typeof a.claim === 'boolean',
      done: (r) => [...r.values()].filter((v) => v.claim).length >= MAX_TAX_CLAIMS,
    });
    if (this.stopped) return;
    const claimants = [...res].filter(([, v]) => v.claim).map(([id]) => this.get(id)).slice(0, MAX_TAX_CLAIMS);
    for (const c of claimants) {
      if (!c.alive || !p.alive) continue;
      this.addLog('taxclaim', { p: c.id, t: p.id });
      const ch = await this.challenge(c, 'taxman');
      if (this.stopped) return;
      if (ch !== 'bluff' && c.alive && p.alive && p.coins > 0) {
        p.coins -= 1; c.coins += 1;
        this.addLog('taxtake', { p: c.id, t: p.id });
      }
    }
  }

  async police(p, t) {
    const live = this.liveCards(t);
    let idx = live[0].i;
    if (live.length > 1) {
      const res = await this.waitFor({
        type: 'show', players: [t.id], data: { actor: p.id }, timeout: this.t.choice,
        def: { idx: live[crypto.randomInt(live.length)].i },
        validate: (_, a) => live.some((c) => c.i === a.idx),
      });
      if (this.stopped) return;
      idx = res.get(t.id).idx;
    }
    this.addLog('policelook', { p: p.id, t: t.id });
    const res = await this.waitFor({
      type: 'police', players: [p.id], data: { target: t.id, role: t.cards[idx].role },
      timeout: this.t.choice, def: { swap: false }, validate: (_, a) => typeof a.swap === 'boolean',
    });
    if (this.stopped) return;
    if (res.get(p.id).swap) { this.replaceCard(t, idx); this.addLog('policeswap', { p: p.id, t: t.id }); }
    else this.addLog('policekeep', { p: p.id, t: t.id });
  }

  // Anyone may challenge a character claim. Returns 'none' | 'truth' | 'bluff'
  async challenge(claimant, role) {
    const others = this.alive().filter((x) => x !== claimant);
    if (!others.length || !claimant.alive) return 'none';
    const res = await this.waitFor({
      type: 'challenge', players: others.map((x) => x.id), data: { claimant: claimant.id, role },
      timeout: this.t.react, def: { challenge: false }, validate: (_, a) => typeof a.challenge === 'boolean',
      done: (r) => [...r.values()].some((v) => v.challenge),
    });
    if (this.stopped) return 'none';
    const hit = [...res].find(([, v]) => v.challenge);
    if (!hit) return 'none';
    const challenger = this.get(hit[0]);
    this.addLog('challenge', { p: challenger.id, t: claimant.id, role });
    const idx = this.hasRole(claimant, role);
    if (idx >= 0) {
      this.addLog('truth', { p: claimant.id, role });
      this.replaceCard(claimant, idx);
      await this.loseCard(challenger);
      return 'truth';
    }
    this.addLog('bluff', { p: claimant.id, role });
    await this.loseCard(claimant);
    return 'bluff';
  }

  // The target may block; the block itself can then be challenged by anyone.
  async blockWindow(target, actor, role, action) {
    const res = await this.waitFor({
      type: 'block', players: [target.id], data: { actor: actor.id, action, role },
      timeout: this.t.react, def: { block: false }, validate: (_, a) => typeof a.block === 'boolean',
    });
    if (this.stopped || !res.get(target.id).block) return false;
    this.addLog('block', { p: target.id, t: actor.id, role });
    const ch = await this.challenge(target, role);
    if (ch === 'bluff') return false;
    this.addLog('blocked', { p: actor.id });
    return true;
  }

  async loseCard(p) {
    const live = this.liveCards(p);
    if (!live.length) return;
    let idx = live[0].i;
    if (live.length > 1) {
      const res = await this.waitFor({
        type: 'lose', players: [p.id], timeout: this.t.choice,
        def: { idx: live[crypto.randomInt(live.length)].i },
        validate: (_, a) => live.some((c) => c.i === a.idx),
      });
      if (this.stopped) return;
      idx = res.get(p.id).idx;
    }
    this.kill(p, idx);
  }

  // ---------- what one player is allowed to see ----------
  view(pid) {
    const pend = this.pending;
    let pending = null;
    if (pend) {
      const mine = pend.players.includes(pid);
      let data = pend.data;
      if (pend.type === 'police' && !mine) data = { target: data.target }; // keep the peeked card secret
      pending = {
        id: pend.id, type: pend.type, players: pend.players, data,
        responded: [...pend.responses.keys()], deadline: pend.deadline,
        mine: mine && !pend.responses.has(pid),
      };
    }
    return {
      players: this.players.map((p) => ({
        id: p.id, name: p.name, coins: p.coins, alive: p.alive,
        cards: p.cards.map((c) => (p.id === pid || c.dead ? { role: c.role, dead: c.dead } : { hidden: true })),
      })),
      turn: this.players[this.turnIdx].id,
      deck: this.deck.length,
      log: this.log.slice(-80),
      winner: this.winner,
      pending,
    };
  }
}

module.exports = { Game, ROLES, ACTIONS };
