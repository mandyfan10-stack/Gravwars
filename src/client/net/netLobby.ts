import {
  activeTeams,
  canSeatPlayer,
  DEFAULT_MULTIPLIERS,
  DEFAULT_SEED,
  firstFreeSeat,
  humanTeams,
  LobbyConfig,
  normalizeSeed,
  playerTeam,
  randomMapSeed,
  removePlayerSeat,
  seatPlayer,
} from '../../shared/lobby';
import type { LobbyMessage, NetworkPlayerInfo } from '../../shared/net/protocol';
import { parseClientLobbyMessage, RateLimiter } from '../../shared/net/validate';
import { TEAMS, type TeamId } from '../../shared/teams';
import type { Lobby } from '../lobby';
import type { P2PTransport } from './p2p';

export interface NetLobbyCallbacks {
  onStartMatch: (
    seed: number,
    config: LobbyConfig,
    activeTeams: TeamId[],
    myPlayerId: string,
    isHost: boolean,
    mapTeam: TeamId,
    skipFortTeams: TeamId[],
    spectate: boolean,
  ) => void;
  onPlayersChange?: (players: NetworkPlayerInfo[]) => void;
  onStatusMessage?: (text: string, isError?: boolean) => void;
  onChat?: (sender: string, text: string, team?: TeamId) => void;
  onRejected?: (reason: string) => void;
  onHostLeave?: (reason: string) => void;
}

function cleanPlayerName(raw: string | undefined, fallback: string): string {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return s || fallback;
}

/**
 * Handles multiplayer synchronization for the pre-match lobby.
 */
export class NetLobbyController {
  players: NetworkPlayerInfo[] = [];
  myPlayerId = '';
  myName: string;
  isHost = false;
  matchStarted = false;
  private readonly limiters = new Map<string, RateLimiter>();

  private limiterFor(peerId: string): RateLimiter {
    let lim = this.limiters.get(peerId);
    if (!lim) {
      lim = new RateLimiter();
      this.limiters.set(peerId, lim);
    }
    return lim;
  }

  private applyHostConfig(cfg: LobbyConfig | undefined) {
    if (!cfg || typeof cfg !== 'object' || !cfg.seats) return;
    this.lobby.config.seats = cfg.seats;
    this.lobby.config.mode = cfg.mode === 'sandbox' || cfg.mode === 'duel' || cfg.mode === 'skirmish' ? cfg.mode : 'standard';
    this.lobby.config.seatCount = cfg.seatCount;
    this.lobby.config.seed = normalizeSeed(cfg.seed);
    this.lobby.config.infiniteMoney = cfg.infiniteMoney === true;
    this.lobby.config.multipliers = { ...DEFAULT_MULTIPLIERS, ...(cfg.multipliers ?? {}) };
  }

  constructor(
    readonly net: P2PTransport,
    readonly lobby: Lobby,
    readonly callbacks: NetLobbyCallbacks,
    playerName = 'Игрок',
  ) {
    this.isHost = net.isHost;
    this.myName = cleanPlayerName(playerName, 'Игрок');
    this.setupNetwork();
  }

  private setupNetwork() {
    this.net.events.onMessage = (peerId, packet) => {
      if (packet.kind !== 'lobby') return;
      this.handleLobbyMessage(peerId, packet.data);
    };

    this.net.events.onPeerRtt = (peerId, rttMs) => {
      const p = this.players.find((pl) => pl.id === peerId);
      if (p) {
        p.pingMs = rttMs;
        this.callbacks.onPlayersChange?.(this.players);
      }
    };

    if (this.isHost) {
      this.myPlayerId = this.net.myId;
      const hostTeam: TeamId = playerTeam(this.lobby.config, this.myPlayerId) ?? 'red';
      // Clear ALL previous player seats (stale local/remote seats from prior rooms or reloads)
      for (const t of TEAMS) {
        this.lobby.config.seats[t.id] = this.lobby.config.seats[t.id].map((s) =>
          s?.kind === 'player' ? null : s,
        );
      }
      const hostLabel = `${this.myName} (Хост)`;
      this.players = [{
        id: this.myPlayerId,
        name: hostLabel,
        team: hostTeam,
        seatIndex: 0,
        isHost: true,
        pingMs: 0,
      }];

      seatPlayer(this.lobby.config, hostTeam, 0, this.myPlayerId, hostLabel);
      this.lobby.render();
      this.callbacks.onPlayersChange?.(this.players);

      this.net.events.onPeerJoin = (peerId) => {
        if (!this.matchStarted) {
          this.callbacks.onStatusMessage?.(`Подключается игрок ${peerId.slice(-4)}...`);
        }
      };

      this.net.events.onPeerLeave = (peerId) => {
        const leaving = this.players.find((p) => p.id === peerId);
        this.limiters.delete(peerId);
        this.players = this.players.filter((p) => p.id !== peerId);
        removePlayerSeat(this.lobby.config, peerId);
        this.lobby.render();
        this.broadcastLobbyUpdate();
        this.callbacks.onPlayersChange?.(this.players);
        if (leaving && !this.matchStarted) {
          this.callbacks.onStatusMessage?.(`Игрок ${leaving.name} отключился`);
        }
      };
    } else {
      this.myPlayerId = this.net.myId;
      this.net.events.onPeerLeave = () => {
        if (!this.matchStarted) {
          this.callbacks.onHostLeave?.('Хост закрыл комнату или потеряна связь');
        }
      };
      this.net.sendToHost({
        kind: 'lobby',
        data: { type: 'lobby:join', name: this.myName },
      });
    }
  }

  private findJoinSeat() {
    return firstFreeSeat(this.lobby.config);
  }

  private handleLobbyMessage(peerId: string, rawMsg: LobbyMessage) {
    if (this.isHost) {
      const msg = parseClientLobbyMessage(rawMsg);
      if (!msg) return;
      const now = performance.now() / 1000;
      const lim = this.limiterFor(peerId);
      if (msg.type === 'lobby:join') {
        if (this.matchStarted) {
          this.net.sendTo(peerId, {
            kind: 'lobby',
            data: { type: 'lobby:rejected', reason: 'Матч уже идёт, присоединиться нельзя' },
          });
          return;
        }
        const seat = this.findJoinSeat();
        if (!seat) {
          this.net.sendTo(peerId, {
            kind: 'lobby',
            data: { type: 'lobby:rejected', reason: 'Комната переполнена (нет свободных мест)' },
          });
          return;
        }

        const safeName = cleanPlayerName(msg.name, `Игрок ${peerId.slice(-4)}`);
        const newPlayer: NetworkPlayerInfo = {
          id: peerId,
          name: safeName,
          team: seat.team,
          seatIndex: seat.seatIndex,
          isHost: false,
          pingMs: this.net.getPeerRtt(peerId),
        };

        this.players = this.players.filter((p) => p.id !== peerId).concat(newPlayer);
        seatPlayer(this.lobby.config, seat.team, seat.seatIndex, peerId, safeName);
        this.lobby.render();

        this.net.sendTo(peerId, {
          kind: 'lobby',
          data: {
            type: 'lobby:welcome',
            yourId: peerId,
            players: this.players,
            config: this.lobby.config,
          },
        });

        this.broadcastLobbyUpdate();
        this.callbacks.onPlayersChange?.(this.players);
        this.callbacks.onStatusMessage?.(`Игрок ${safeName} вошёл в комнату (${this.players.length})`);
      } else if (msg.type === 'lobby:name') {
        if (this.matchStarted || !lim.allow('name', 0.25, now)) return;
        const p = this.players.find((pl) => pl.id === peerId);
        if (!p) return;
        p.name = cleanPlayerName(msg.name, `Игрок ${peerId.slice(-4)}`);
        const s = this.lobby.config.seats[p.team]?.[p.seatIndex];
        if (s?.kind === 'player' && s.id === peerId) s.name = p.name;
        this.lobby.render();
        this.broadcastLobbyUpdate();
        this.callbacks.onPlayersChange?.(this.players);
      } else if (msg.type === 'lobby:seat') {
        if (this.matchStarted || !lim.allow('seat', 0.15, now)) return;
        if (!canSeatPlayer(this.lobby.config, msg.team, msg.seatIndex, peerId)) {
          this.net.sendTo(peerId, {
            kind: 'lobby',
            data: { type: 'lobby:update', players: this.players, config: this.lobby.config },
          });
          return;
        }
        const p = this.players.find((pl) => pl.id === peerId);
        seatPlayer(this.lobby.config, msg.team, msg.seatIndex, peerId, p?.name);
        if (p) {
          p.team = msg.team;
          p.seatIndex = msg.seatIndex;
        }
        this.lobby.render();
        this.broadcastLobbyUpdate();
        this.callbacks.onPlayersChange?.(this.players);
      } else if (msg.type === 'lobby:chat') {
        if (!lim.allow('chat', 0.4, now)) return;
        const cleanText = msg.text.replace(/\s+/g, ' ').trim().slice(0, 140);
        if (!cleanText) return;
        const sender = this.players.find((pl) => pl.id === peerId);
        const safeSender = sender?.name ?? cleanPlayerName(msg.sender, `Игрок ${peerId.slice(-4)}`);
        const out: LobbyMessage = { type: 'lobby:chat', senderId: peerId, sender: safeSender, team: sender?.team, text: cleanText };
        this.net.broadcast({ kind: 'lobby', data: out }, peerId);
        this.callbacks.onChat?.(safeSender, cleanText, sender?.team);
      }
      return;
    }

    // Client handling
    const msg = rawMsg;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'lobby:rejected') {
      this.callbacks.onRejected?.(typeof msg.reason === 'string' ? msg.reason : 'Вход отклонён');
    } else if (msg.type === 'lobby:welcome') {
      this.myPlayerId = msg.yourId;
      this.players = Array.isArray(msg.players) ? msg.players : [];
      this.applyHostConfig(msg.config);
      this.lobby.render();
      this.callbacks.onPlayersChange?.(this.players);
      this.callbacks.onStatusMessage?.(`Подключено к комнате (игроков: ${this.players.length})`);
    } else if (msg.type === 'lobby:update') {
      this.players = Array.isArray(msg.players) ? msg.players : this.players;
      this.applyHostConfig(msg.config);
      this.lobby.render();
      this.callbacks.onPlayersChange?.(this.players);
    } else if (msg.type === 'lobby:chat') {
      if (typeof msg.text === 'string' && typeof msg.sender === 'string') {
        this.callbacks.onChat?.(msg.sender, msg.text, msg.team);
      }
    } else if (msg.type === 'lobby:start') {
      this.matchStarted = true;
      this.applyHostConfig(msg.config);
      const seed = normalizeSeed(msg.seed) ?? DEFAULT_SEED;
      const mapTeam = msg.mapTeam ?? msg.activeTeams[0] ?? 'red';
      const skipFortTeams = msg.skipFortTeams ?? humanTeams(msg.config);
      this.callbacks.onStartMatch(seed, msg.config, msg.activeTeams, this.myPlayerId, false, mapTeam, skipFortTeams, false);
    }
  }

  /** Updates local player's nickname in the lobby before match starts. */
  setMyName(name: string) {
    this.myName = cleanPlayerName(name, 'Игрок');
    if (this.matchStarted) return;
    if (this.isHost) {
      const label = `${this.myName} (Хост)`;
      const p = this.players.find((pl) => pl.id === this.myPlayerId);
      if (p) {
        p.name = label;
        const s = this.lobby.config.seats[p.team]?.[p.seatIndex];
        if (s?.kind === 'player' && s.id === this.myPlayerId) s.name = label;
      }
      this.lobby.render();
      this.broadcastLobbyUpdate();
      this.callbacks.onPlayersChange?.(this.players);
    } else {
      this.net.sendToHost({
        kind: 'lobby',
        data: { type: 'lobby:name', name: this.myName },
      });
    }
  }

  /** Host or Client requests to sit in a team seat. */
  requestSeat(team: TeamId, seatIndex: number) {
    if (this.matchStarted) return;
    if (this.isHost) {
      if (!canSeatPlayer(this.lobby.config, team, seatIndex, this.myPlayerId)) return;
      seatPlayer(this.lobby.config, team, seatIndex, this.myPlayerId, `${this.myName} (Хост)`);
      const p = this.players.find((pl) => pl.id === this.myPlayerId);
      if (p) {
        p.team = team;
        p.seatIndex = seatIndex;
      }
      this.lobby.render();
      this.broadcastLobbyUpdate();
      this.callbacks.onPlayersChange?.(this.players);
    } else {
      this.net.sendToHost({
        kind: 'lobby',
        data: { type: 'lobby:seat', team, seatIndex },
      });
    }
  }

  /** Send a chat message in the pre-match lobby room. */
  sendChat(text: string) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!clean || this.matchStarted) return;
    if (this.isHost) {
      const me = this.players.find((p) => p.id === this.myPlayerId);
      const label = me?.name ?? `${this.myName} (Хост)`;
      this.net.broadcast({
        kind: 'lobby',
        data: { type: 'lobby:chat', senderId: this.myPlayerId, sender: label, team: me?.team, text: clean },
      });
      this.callbacks.onChat?.(label, clean, me?.team);
    } else {
      const me = this.players.find((p) => p.id === this.myPlayerId);
      const label = me?.name ?? this.myName;
      this.net.sendToHost({
        kind: 'lobby',
        data: { type: 'lobby:chat', senderId: this.myPlayerId, sender: label, team: me?.team, text: clean },
      });
      this.callbacks.onChat?.(label, clean, me?.team);
    }
  }

  /** Broadcasts updated lobby config & players. */
  broadcastLobbyUpdate() {
    if (!this.isHost || this.matchStarted) return;
    this.net.broadcast({
      kind: 'lobby',
      data: {
        type: 'lobby:update',
        players: this.players,
        config: this.lobby.config,
      },
    });
  }

  /** Host initiates match start for everyone. */
  startMatch(fallbackSeed?: number, spectate = false) {
    if (!this.isHost || this.matchStarted) return;
    this.matchStarted = true;
    const seed = normalizeSeed(this.lobby.config.seed) ?? normalizeSeed(fallbackSeed) ?? randomMapSeed();
    const active = activeTeams(this.lobby.config);
    const mapTeam = playerTeam(this.lobby.config, this.myPlayerId) ?? active[0] ?? 'red';
    const skipFortTeams = humanTeams(this.lobby.config);

    this.net.broadcast({
      kind: 'lobby',
      data: {
        type: 'lobby:start',
        seed,
        config: this.lobby.config,
        activeTeams: active,
        mapTeam,
        skipFortTeams,
      },
    });

    this.callbacks.onStartMatch(seed, this.lobby.config, active, this.myPlayerId, true, mapTeam, skipFortTeams, spectate);
  }
}
