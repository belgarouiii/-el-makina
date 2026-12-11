/* El Makina — browser client */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };

  // ---------- identity & language ----------
  let pid = store.get('em_pid');
  if (!pid) { pid = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('em_pid', pid); }
  let lang = store.get('em_lang') || 'en';
  const D = () => window.I18N[lang];
  const fmt = (s, v = {}) => String(s ?? '').replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));
  const t = (k, v) => fmt(D().ui[k] ?? k, v);
  const roleName = (r) => D().roles[r] || r || '';
  const ACTION_ROLE = { business: 'business', thief: 'thief', terrorist: 'terrorist', colonel: 'colonel', police: 'police', politician: 'politician' };
  const COST = { coup: 7, terrorist: 2, colonel: 4 };
  const ROLES = Object.keys(window.ROLE_STYLE);

  // ---------- state ----------
  let S = null;          // last state from server
  let clockOffset = 0;   // server time - local time
  const ui = { promptId: null, sel: null, sentFor: null, totals: {} };

  const socket = io({ transports: ['websocket', 'polling'] });

  function toast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg; el.classList.remove('hidden');
    clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.add('hidden'), ms);
  }
  function show(screen) {
    for (const s of ['home', 'lobby', 'game']) $(s).classList.toggle('hidden', s !== screen);
  }
  function applyStatic() {
    document.documentElement.lang = lang === 'en' ? 'en' : 'ar-TN';
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    $('langBtn').textContent = lang === 'en' ? '🇹🇳 Derja' : '🇬🇧 English';
    const chars = ROLES.map((r) => `<li>${window.ROLE_STYLE[r].icon} <b>${esc(roleName(r))}</b> — ${esc(D().powers[r])}</li>`).join('');
    $('rulesContent').innerHTML = t('rulesHtml').replace('{chars}', chars);
  }

  // ---------- home / lobby actions ----------
  const params = new URLSearchParams(location.search);
  $('nameInput').value = store.get('em_name') || '';
  if (params.get('room')) $('codeInput').value = params.get('room').toUpperCase().slice(0, 4);

  function getName() {
    const n = $('nameInput').value.trim();
    if (!n) { $('nameInput').focus(); $('homeErr').textContent = t('yourName') + '…'; return null; }
    store.set('em_name', n);
    return n;
  }
  function entered(res, errEl) {
    if (!res || !res.ok) { errEl.textContent = t('err_' + (res && res.error) ) || ''; return; }
    store.set('em_room', res.code);
    history.replaceState(null, '', '?room=' + res.code);
    errEl.textContent = '';
  }
  $('createBtn').onclick = () => {
    const name = getName(); if (!name) return;
    socket.emit('create', { name, pid }, (r) => entered(r, $('homeErr')));
  };
  $('joinBtn').onclick = () => {
    const name = getName(); if (!name) return;
    const code = $('codeInput').value.trim().toUpperCase();
    if (code.length !== 4) { $('codeInput').focus(); return; }
    socket.emit('join', { code, name, pid }, (r) => entered(r, $('homeErr')));
  };
  $('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
  $('startBtn').onclick = () => socket.emit('start', null, (r) => { if (!r.ok) $('lobbyErr').textContent = t('err_' + r.error); });
  $('copyBtn').onclick = async () => {
    const link = location.origin + '/?room=' + S.code;
    try { await navigator.clipboard.writeText(link); toast(t('copied')); }
    catch { prompt(t('copyLink'), link); }
  };
  function leaveRoom() {
    socket.emit('leave');
    store.set('em_room', null); S = null;
    history.replaceState(null, '', '/');
    $('roomTag').classList.add('hidden');
    show('home');
  }
  $('leaveBtn').onclick = leaveRoom;
  $('langBtn').onclick = () => { lang = lang === 'en' ? 'dj' : 'en'; store.set('em_lang', lang); applyStatic(); render(); };
  $('rulesBtn').onclick = () => $('rulesModal').classList.remove('hidden');
  $('closeRules').onclick = () => $('rulesModal').classList.add('hidden');
  $('rulesModal').onclick = (e) => { if (e.target.id === 'rulesModal') $('rulesModal').classList.add('hidden'); };

  // ---------- socket ----------
  socket.on('connect', () => {
    const room = store.get('em_room');
    if (room) {
      socket.emit('join', { code: room, pid }, (r) => {
        if (!r.ok) { store.set('em_room', null); show('home'); if (r.error !== 'noroom') $('homeErr').textContent = t('err_' + r.error); }
      });
    } else show('home');
  });
  socket.on('disconnect', () => toast(t('err_conn'), 4000));
  socket.on('kicked', () => { toast(t('kicked'), 5000); });
  socket.on('state', (st) => {
    S = st;
    clockOffset = st.now - Date.now();
    render();
  });

  function respond(answer) {
    const p = S && S.game && S.game.pending;
    if (!p) return;
    ui.sentFor = p.id;
    socket.emit('respond', { promptId: p.id, answer }, (r) => { if (!r.ok) { ui.sentFor = null; render(); } });
    ui.sel = null;
    render();
  }

  // ---------- rendering ----------
  const nameOf = (id) => {
    if (!S || !id) return '';
    const p = (S.game && S.game.players.find((x) => x.id === id)) || S.members.find((x) => x.id === id);
    return p ? p.name : '?';
  };
  const coinTxt = (n) => `🪙 ${n}`;

  function cardHTML(c, size, extra = '') {
    if (c.hidden) return `<div class="card ${size} back" ${extra}></div>`;
    const st = window.ROLE_STYLE[c.role];
    if (size === 'sm') return `<div class="card sm ${c.dead ? 'dead' : ''}" style="--c:${st.color}" title="${esc(roleName(c.role))}" ${extra}>${st.icon}</div>`;
    return `<div class="card lg ${c.dead ? 'dead' : ''}" style="--c:${st.color}" ${extra}>
      <div class="icon">${st.icon}</div><div class="name">${esc(roleName(c.role))}</div>
      <div class="power">${esc(D().powers[c.role])}</div></div>`;
  }

  function render() {
    if (!S) return;
    $('roomTag').textContent = S.code;
    $('roomTag').classList.remove('hidden');
    if (S.phase === 'lobby') return renderLobby();
    show('game');
    renderGame();
  }

  function renderLobby() {
    show('lobby');
    $('bigCode').textContent = S.code;
    $('countTag').textContent = `(${S.members.length}/6)`;
    $('memberList').innerHTML = S.members.map((m) => `<li><span>${esc(m.name)}${m.id === S.you ? ` <span class="muted">(${t('you')})</span>` : ''}</span>
      <span class="tag">${m.id === S.hostId ? '★ ' + t('host') : m.connected ? '' : t('offline')}</span></li>`).join('');
    const isHost = S.hostId === S.you;
    const online = S.members.filter((m) => m.connected).length;
    $('startBtn').classList.toggle('hidden', !isHost);
    $('startBtn').disabled = online < 2;
    $('lobbyHint').textContent = isHost ? (online < 2 ? t('needTwo') : '') : t('waitHost');
  }

  function renderGame() {
    const g = S.game;
    const me = g.players.find((p) => p.id === S.you);
    const pend = g.pending;
    if (!pend || pend.id !== ui.promptId) { ui.promptId = pend ? pend.id : null; ui.sel = null; }
    if (pend && !ui.totals[pend.id]) ui.totals[pend.id] = Math.max(1000, pend.deadline - (Date.now() + clockOffset));
    const mine = pend && pend.mine && ui.sentFor !== pend.id;
    const waitingOn = (id) => pend && pend.players.includes(id) && !pend.responded.includes(id);
    const member = (id) => S.members.find((m) => m.id === id);

    // opponents, in seat order starting after me
    const idx = g.players.findIndex((p) => p.id === S.you);
    const others = g.players.slice(idx + 1).concat(g.players.slice(0, Math.max(idx, 0))).filter((p) => p.id !== S.you);
    $('opponents').innerHTML = others.map((p) => {
      const targetable = ui.sel && !ui.sel.target && p.alive;
      const off = member(p.id) && !member(p.id).connected;
      return `<div class="opp ${g.turn === p.id && !g.winner ? 'turn' : ''} ${p.alive ? '' : 'dead'} ${targetable ? 'targetable' : ''}" data-id="${p.id}">
        <div class="opp-head"><span class="opp-name">${esc(p.name)}</span><span class="coins">${coinTxt(p.coins)}</span></div>
        <div class="opp-cards">${p.cards.map((c) => cardHTML(c, 'sm')).join('')}</div>
        <div class="thinking ${waitingOn(p.id) ? 'on' : ''}">${off ? `<span class="off">${t('offline')}</span>` : ''}</div>
      </div>`;
    }).join('');
    document.querySelectorAll('.opp.targetable').forEach((el) => {
      el.onclick = () => {
        const target = el.dataset.id;
        if (ui.sel.action === 'colonel') { ui.sel.target = target; render(); }
        else respond({ action: ui.sel.action, target });
      };
    });

    // my area
    const pickCard = mine && (pend.type === 'lose' || pend.type === 'show');
    $('me').className = 'me' + (g.turn === S.you && !g.winner ? ' turn' : '');
    $('me').innerHTML = me ? `<div class="me-info"><div class="nm">${esc(me.name)} <span class="muted">(${t('you')})</span></div>
        <span class="coins">${coinTxt(me.coins)}</span>
        <div class="muted" style="font-size:12px;margin-top:4px">${t('deck')}: ${g.deck}</div></div>
      <div class="me-cards">${me.cards.map((c, i) => cardHTML(c, 'lg', pickCard && !c.dead ? `data-idx="${i}"` : '')).join('')}</div>` : '';
    if (pickCard) {
      document.querySelectorAll('.me-cards .card[data-idx]').forEach((el) => {
        el.classList.add('pickable');
        el.onclick = () => respond({ idx: Number(el.dataset.idx) });
      });
    }

    // status / prompt / actions
    const status = $('status'), promptEl = $('prompt'), actions = $('actions');
    promptEl.classList.add('hidden'); actions.classList.add('hidden');
    const timer = pend ? `<div class="timer"><div data-deadline="${pend.deadline}" data-total="${ui.totals[pend.id]}"></div></div>` : '';

    if (g.winner) {
      const isHost = S.hostId === S.you;
      status.innerHTML = `<div class="winner-box"><div class="big">${g.winner === S.you ? t('youWin') : esc(t('winner', { p: nameOf(g.winner) }))}</div>
        <div style="margin-top:12px;display:flex;gap:8px;justify-content:center">
        ${isHost ? `<button class="btn primary small" id="againBtn">${t('again')}</button>` : `<span class="muted">${t('waitAgain')}</span>`}
        <button class="btn ghost small" id="leaveGame">${t('leave')}</button></div></div>`;
      if ($('againBtn')) $('againBtn').onclick = () => socket.emit('again');
      $('leaveGame').onclick = leaveRoom;
    } else if (mine && pend.type === 'action') {
      status.innerHTML = t('yourTurn') + timer;
      actions.classList.remove('hidden');
      actions.innerHTML = actionPanel(me, others);
      wireActions();
    } else if (mine) {
      status.innerHTML = '';
      promptEl.classList.remove('hidden');
      promptEl.innerHTML = promptHTML(pend) + timer;
      wirePrompt(pend);
    } else if (pend) {
      const d = pend.data || {};
      const vars = { p: nameOf(d.claimant || d.actor || pend.players[0]), t: nameOf(d.target || pend.players[0]), role: roleName(d.role) };
      if (pend.type === 'police') vars.p = nameOf(pend.players[0]);
      let txt = t('w_' + pend.type, vars);
      const left = pend.players.filter((id) => !pend.responded.includes(id));
      if (pend.players.length > 1 && left.length) txt += `<div class="muted" style="font-size:13px;font-weight:400;margin-top:4px">${t('waitingFor')}: ${left.map((id) => esc(nameOf(id))).join(', ')}</div>`;
      if (me && !me.alive) txt = `<div class="muted" style="font-size:14px">${t('youOut')}</div>` + txt;
      if (ui.sentFor === pend.id && pend.players.includes(S.you)) txt = `<div class="muted" style="font-size:13px">✓ ${t('sent')}</div>` + txt;
      status.innerHTML = txt + timer;
    } else {
      status.innerHTML = esc(t('turnOf', { p: nameOf(g.turn) }));
    }

    // log
    $('log').innerHTML = g.log.slice().reverse().map((e) => {
      const txt = fmt(D().log[e.k] || e.k, { p: nameOf(e.p), t: nameOf(e.t), role: roleName(e.role), guess: roleName(e.guess), n: e.n });
      const cls = ['win', 'truth', 'colhit'].includes(e.k) ? 'hl' : ['out', 'lost', 'bluff'].includes(e.k) ? 'bad' : '';
      return `<li class="${cls}">${esc(txt)}</li>`;
    }).join('');
    tick();
  }

  function actionPanel(me, others) {
    if (ui.sel) {
      if (ui.sel.target) {
        return `<div class="status" style="margin-bottom:8px">${esc(t('pickGuess', { t: nameOf(ui.sel.target) }))}</div>
          <div class="guess-grid">${ROLES.map((r) => `<button class="act" data-guess="${r}" style="--c:${window.ROLE_STYLE[r].color}"><span class="ic">${window.ROLE_STYLE[r].icon}</span><b>${esc(roleName(r))}</b></button>`).join('')}</div>
          <button class="btn ghost small" id="cancelSel">${t('cancel')}</button>`;
      }
      return `<div class="status" style="margin-bottom:8px">👆 ${t('pickTarget')}</div><button class="btn ghost small" id="cancelSel">${t('cancel')}</button>`;
    }
    const hasTargets = others.some((p) => p.alive);
    const btn = (action, icon, title, sub, color) => {
      const cost = COST[action] || 0;
      const needsTarget = ['coup', 'thief', 'terrorist', 'colonel', 'police'].includes(action);
      const dis = me.coins < cost || (needsTarget && !hasTargets);
      return `<button class="act" data-action="${action}" ${dis ? 'disabled' : ''} style="${color ? `--c:${color}` : ''}">
        <span class="ic">${icon}</span><span><b>${esc(title)}</b><small>${esc(sub)}</small></span></button>`;
    };
    const chars = Object.keys(ACTION_ROLE).map((a) => {
      const r = ACTION_ROLE[a], st = window.ROLE_STYLE[r];
      return btn(a, st.icon, roleName(r), t('act_' + a), st.color);
    }).join('');
    return `<h4>${t('general')}</h4><div class="act-grid">
      ${btn('income', '🪙', t('income'), '+1')}
      ${btn('loan', '💰', t('loan'), t('loanSub'))}
      ${btn('coup', '⚔️', t('coup'), t('coupSub'), '#7b1e22')}
      </div><h4>${t('characters')}</h4><div class="act-grid">${chars}</div>`;
  }

  function wireActions() {
    document.querySelectorAll('.act[data-action]').forEach((el) => {
      el.onclick = () => {
        const a = el.dataset.action;
        if (['coup', 'thief', 'terrorist', 'colonel', 'police'].includes(a)) { ui.sel = { action: a }; render(); }
        else respond({ action: a });
      };
    });
    document.querySelectorAll('.act[data-guess]').forEach((el) => {
      el.onclick = () => respond({ action: 'colonel', target: ui.sel.target, guess: el.dataset.guess });
    });
    if ($('cancelSel')) $('cancelSel').onclick = () => { ui.sel = null; render(); };
  }

  function promptHTML(p) {
    const d = p.data || {};
    const b = (id, cls, label) => `<button class="btn ${cls}" data-ans="${id}">${esc(label)}</button>`;
    switch (p.type) {
      case 'challenge':
        return `<div class="q">${esc(t('q_challenge', { p: nameOf(d.claimant), role: roleName(d.role) }))}</div>
          <div class="btns">${b('ch', 'danger', t('challenge'))}${b('ok', '', t('allow'))}</div>`;
      case 'block':
        return `<div class="q">${esc(t('q_block', { p: nameOf(d.actor), action: roleName(ACTION_ROLE[d.action]) }))}</div>
          <div class="btns">${b('bl', 'primary', t('block', { role: roleName(d.role) }))}${b('nb', '', t('noBlock'))}</div>`;
      case 'taxclaim':
        return `<div class="q">${esc(t(d.action === 'loan' ? 'q_tax_loan' : 'q_tax_business', { p: nameOf(d.actor) }))}</div>
          <div class="btns">${b('tx', 'primary', '🧾 ' + t('imTax'))}${b('ps', '', t('pass'))}</div>`;
      case 'lose':
        return `<div class="q">👇 ${esc(t('q_lose'))}</div>`;
      case 'show':
        return `<div class="q">👇 ${esc(t('q_show', { p: nameOf(d.actor) }))}</div>`;
      case 'police':
        return `<div class="q">${esc(t('q_police', { t: nameOf(d.target) }))}</div>
          <div style="display:flex;justify-content:center;margin-bottom:12px">${cardHTML({ role: d.role }, 'lg')}</div>
          <div class="btns">${b('sw', 'primary', t('swap'))}${b('kp', '', t('keep'))}</div>`;
    }
    return '';
  }

  function wirePrompt() {
    const map = {
      ch: { challenge: true }, ok: { challenge: false }, bl: { block: true }, nb: { block: false },
      tx: { claim: true }, ps: { claim: false }, sw: { swap: true }, kp: { swap: false },
    };
    document.querySelectorAll('#prompt [data-ans]').forEach((el) => { el.onclick = () => respond(map[el.dataset.ans]); });
  }

  // timer bars
  function tick() {
    document.querySelectorAll('.timer > div').forEach((el) => {
      const left = Number(el.dataset.deadline) - (Date.now() + clockOffset);
      el.style.width = Math.max(0, Math.min(100, (left / Number(el.dataset.total)) * 100)) + '%';
    });
  }
  setInterval(tick, 250);

  applyStatic();
})();
