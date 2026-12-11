'use strict';
// El Makina — web server: serves the website and runs game rooms over Socket.io.
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 6;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map();

function newCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => L[crypto.randomInt(L.length)]).join(''); } while (rooms.has(c));
  return c;
}
const cleanName = (n) => String(n || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Player';
const cleanId = (s) => String(s || '').slice(0, 64);

class Room {
  constructor(code) {
    this.code = code;
    this.members = [];   // {id, name, socketId, connected}
    this.hostId = null;
    this.game = null;
    this.queued = false;
    this.lastActive = Date.now();
  }
  member(id) { return this.members.find((m) => m.id === id); }
  phase() { return !this.game ? 'lobby' : this.game.winner ? 'ended' : 'playing'; }
  broadcast() {
    if (this.queued) return;
    this.queued = true;
    setImmediate(() => {
      this.queued = false;
      for (const m of this.members) if (m.connected) io.to(m.socketId).emit('state', this.view(m.id));
    });
  }
  view(pid) {
    return {
      code: this.code, you: pid, hostId: this.hostId, phase: this.phase(), now: Date.now(),
      members: this.members.map((m) => ({ id: m.id, name: m.name, connected: m.connected })),
      game: this.game ? this.game.view(pid) : null,
    };
  }
  fixHost() {
    if (this.member(this.hostId)?.connected) return;
    const next = this.members.find((m) => m.connected) || this.members[0];
    this.hostId = next ? next.id : null;
  }
  remove(id) {
    this.members = this.members.filter((m) => m.id !== id);
    this.fixHost();
  }
  start() {
    const room = this;
    this.game = new Game(this.members.map((m) => ({ id: m.id, name: m.name })), () => room.broadcast(), {
      isConnected: (id) => !!room.member(id)?.connected,
    });
    this.game.run().catch((e) => console.error('game error', e));
  }
}

io.on('connection', (socket) => {
  const err = (ack, msg) => typeof ack === 'function' && ack({ ok: false, error: msg });
  const current = () => {
    const room = rooms.get(socket.data.code);
    return room && room.member(socket.data.pid) ? room : null;
  };

  function attach(room, pid, name, ack) {
    let m = room.member(pid);
    if (m) {
      if (m.connected && m.socketId !== socket.id) io.to(m.socketId).emit('kicked'); // opened in another tab
      m.socketId = socket.id; m.connected = true;
      if (room.phase() === 'lobby' && name) m.name = name;
    } else {
      if (room.phase() !== 'lobby') return err(ack, 'started');
      if (room.members.length >= MAX_PLAYERS) return err(ack, 'full');
      m = { id: pid, name, socketId: socket.id, connected: true };
      room.members.push(m);
    }
    if (socket.data.code && socket.data.code !== room.code) leave();
    socket.data.code = room.code;
    socket.data.pid = pid;
    room.fixHost();
    room.lastActive = Date.now();
    if (typeof ack === 'function') ack({ ok: true, code: room.code });
    room.broadcast();
  }

  function leave() {
    const room = current();
    if (!room) return;
    const m = room.member(socket.data.pid);
    if (room.phase() === 'playing') { m.connected = false; room.fixHost(); room.game.nudge(); }
    else room.remove(m.id);
    socket.data.code = null;
    room.broadcast();
  }

  socket.on('create', ({ name, pid } = {}, ack) => {
    pid = cleanId(pid);
    if (!pid) return err(ack, 'bad');
    const room = new Room(newCode());
    rooms.set(room.code, room);
    room.hostId = pid;
    attach(room, pid, cleanName(name), ack);
  });

  socket.on('join', ({ code, name, pid } = {}, ack) => {
    pid = cleanId(pid);
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return err(ack, 'noroom');
    if (!pid) return err(ack, 'bad');
    attach(room, pid, name ? cleanName(name) : null, ack);
  });

  socket.on('start', (_, ack) => {
    const room = current();
    if (!room || room.hostId !== socket.data.pid) return err(ack, 'nothost');
    if (room.phase() !== 'lobby') return err(ack, 'started');
    const online = room.members.filter((m) => m.connected);
    if (online.length < 2) return err(ack, 'needtwo');
    room.members = online;
    room.start();
    if (typeof ack === 'function') ack({ ok: true });
    room.broadcast();
  });

  socket.on('respond', ({ promptId, answer } = {}, ack) => {
    const room = current();
    if (!room || !room.game) return err(ack, 'nogame');
    const ok = room.game.respond(socket.data.pid, promptId, answer);
    room.lastActive = Date.now();
    if (typeof ack === 'function') ack({ ok });
  });

  // back to the lobby with the same people (host only, after a game ends)
  socket.on('again', (_, ack) => {
    const room = current();
    if (!room || room.hostId !== socket.data.pid) return err(ack, 'nothost');
    if (room.phase() !== 'ended') return err(ack, 'notended');
    room.game.stop();
    room.game = null;
    room.members = room.members.filter((m) => m.connected);
    if (typeof ack === 'function') ack({ ok: true });
    room.broadcast();
  });

  socket.on('leave', (_, ack) => { leave(); if (typeof ack === 'function') ack({ ok: true }); });

  socket.on('disconnect', () => {
    const room = current();
    if (!room) return;
    const m = room.member(socket.data.pid);
    if (m.socketId !== socket.id) return;
    m.connected = false;
    if (room.phase() === 'lobby') {
      // give a refreshing player a few seconds to come back before removing them
      setTimeout(() => {
        if (!m.connected && room.phase() === 'lobby') { room.remove(m.id); room.broadcast(); }
      }, 8000);
    } else if (room.game) room.game.nudge();
    room.fixHost();
    room.broadcast();
  });
});

// remove rooms nobody has used for 30 minutes
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [code, room] of rooms) {
    if (!room.members.some((m) => m.connected) && room.lastActive < cutoff) {
      if (room.game) room.game.stop();
      rooms.delete(code);
    }
  }
}, 60 * 1000).unref();

server.listen(PORT, () => console.log(`El Makina running on http://localhost:${PORT}`));
