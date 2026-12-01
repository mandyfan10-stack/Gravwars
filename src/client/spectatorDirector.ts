import { Quaternion, Vector3 } from 'three';
import type { BotManager } from '../shared/bots';
import { MAX_HP } from '../shared/combat';
import { escapeHtml } from '../shared/escape';
import { MATCH_RULES } from '../shared/lobby';
import { BED_HP, Match } from '../shared/match';
import type { NpcManager } from '../shared/npcs';
import { getTeam, TeamId } from '../shared/teams';
import { WeaponId, WEAPONS } from '../shared/weapons';
import { teamHex } from './hud';

export interface SpectatorHumanTarget {
  team: TeamId;
  alive: boolean;
  pos: Vector3;
  up: Vector3;
  frame: Quaternion;
  yaw: number;
  pitch: number;
  hp: number;
  maxHp?: number;
  name: string;
  weapon: string;
}

export interface ActorView {
  key: string;
  team: TeamId;
  titleHtml: string;
  pos: Vector3;
  up: Vector3;
  frame: Quaternion;
  yaw: number;
  pitch: number;
  hp: number;
  maxHp: number;
  weapon: WeaponId;
  ammoText: string;
  status: string;
  taskKind: string;
  fishing: boolean;
  attacking: boolean;
}

export interface DirectorEvent {
  kind: 'crystal' | 'assault' | 'duel' | 'npc' | 'raid' | 'shop' | 'fish' | 'loot';
  score: number;
  rawScore: number;
  title: string;
  subtitle: string;
  focusPos: Vector3;
  lookPos: Vector3;
  up: Vector3;
  team?: TeamId;
  actorKey?: string;
}

/** Collects unified views of all living human players and bots. */
export function collectLivingActors(bots: BotManager, getHumanTargets?: () => SpectatorHumanTarget[]): ActorView[] {
  const out: ActorView[] = [];
  const humans = getHumanTargets?.() ?? [];
  const defaultMaxHp = Math.max(10, Math.round(MAX_HP * MATCH_RULES.playerHp));
  for (const h of humans) {
    if (!h.alive) continue;
    const t = getTeam(h.team);
    const w: WeaponId = h.weapon in WEAPONS ? (h.weapon as WeaponId) : 'fists';
    const key = `h:${h.team}:${h.name}`;
    out.push({
      key,
      team: h.team,
      titleHtml: `<span style="color:${teamHex(t.color)}">${t.name}</span> · ${escapeHtml(h.name)}`,
      pos: h.pos,
      up: h.up,
      frame: h.frame,
      yaw: h.yaw,
      pitch: h.pitch,
      hp: h.hp,
      maxHp: h.maxHp ?? defaultMaxHp,
      weapon: w,
      ammoText: '',
      status: 'в бою',
      taskKind: 'fight',
      fishing: false,
      attacking: true,
    });
  }
  bots.bots.forEach((b, idx) => {
    if (!b.target.alive || b.out) return;
    const t = getTeam(b.team);
    const roleLabel = b.role === 'defend' ? 'Защитник' : 'Рейдер';
    out.push({
      key: `b:${b.id}`,
      team: b.team,
      titleHtml: `<span style="color:${teamHex(t.color)}">${t.name}</span> · Бот #${idx + 1} (${roleLabel}) · <span style="color:#7cf5ff">${b.wallet.cash}$</span>`,
      pos: b.sim.state.pos,
      up: b.target.up,
      frame: b.sim.state.frame,
      yaw: b.sim.state.yaw,
      pitch: b.sim.state.pitch,
      hp: b.target.hp,
      maxHp: b.target.maxHp ?? defaultMaxHp,
      weapon: b.weapons.current,
      ammoText: ` (${b.weapons.ammo[b.weapons.current]}/${b.weapons.reserve[b.weapons.current]})`,
      status: b.status || 'продвижение',
      taskKind: b.task.kind,
      fishing: b.fishing,
      attacking: b.role === 'attack' || b.task.kind === 'raid',
    });
  });
  return out;
}

export function formatDirectorBanner(ev: DirectorEvent): { badge: string; color: string } {
  const pts = Math.round(ev.rawScore);
  const badge = ev.kind === 'crystal' ? `🔥 АТАКА КРИСТАЛЛА · ${pts} б.`
    : ev.kind === 'assault' ? `⚡ ШТУРМ БАЗЫ · ${pts} б.`
    : ev.kind === 'duel' ? `⚔️ ПЕРЕСТРЕЛКА · ${pts} б.`
    : ev.kind === 'npc' ? `💥 СТЫЧКА В ГОРОДЕ · ${pts} б.`
    : ev.kind === 'raid' ? `🚀 РЕЙД · ${pts} б.`
    : ev.kind === 'shop' ? `🛒 ЗАКУПКА · ${pts} б.`
    : ev.kind === 'fish' ? `🎣 РЫБАЛКА · ${pts} б.`
    : `🍎 ЛУТ И ОБЗОР · ${pts} б.`;
  const color = ev.kind === 'crystal' ? '#ff5a5a'
    : ev.kind === 'assault' ? '#ff9248'
    : ev.kind === 'duel' ? '#ffd23b'
    : ev.kind === 'npc' ? '#ff70c0'
    : '#2ff3e0';
  return { badge, color };
}

/** Weighted-priority esports auto-director choosing real non-phantom match events to follow. */
export class SpectatorDirector {
  private specClock = 0;
  private holdT = 0;
  private elapsed = 0;
  private readonly prevActorHp = new Map<string, number>();
  private readonly recentCombatUntil = new Map<string, number>();
  private readonly eventCooldownUntil = new Map<string, number>();
  private currentEvent: DirectorEvent | null = null;

  reset() {
    this.holdT = 0;
    this.elapsed = 0;
  }

  resetHold() {
    this.holdT = 0;
  }

  /** Track real recent damage/skirmishes so the director reacts only to genuine action. */
  trackDamage(actors: ActorView[], dt: number) {
    this.specClock += dt;
    for (const a of actors) {
      const prev = this.prevActorHp.get(a.key);
      if (prev !== undefined && a.hp < prev - 0.5) {
        this.recentCombatUntil.set(a.key, this.specClock + 3.2);
      }
      this.prevActorHp.set(a.key, a.hp);
    }
  }

  pickAndAdvance(actors: ActorView[], dt: number, match: Match, npcs?: NpcManager): DirectorEvent | null {
    this.holdT -= dt;
    this.elapsed += dt;

    const best = this.pickBestEvent(actors, match, npcs);
    const livingKeys = this.currentEvent?.actorKey ? new Set(actors.map((a) => a.key)) : null;
    const staleSwitch = this.elapsed >= 9.5;
    const interrupt = best && this.currentEvent && this.elapsed >= 2.2 && best.rawScore >= this.currentEvent.rawScore + 12;
    const targetGone = this.currentEvent?.actorKey && this.currentEvent.kind !== 'npc' && !livingKeys?.has(this.currentEvent.actorKey);

    if (!this.currentEvent || staleSwitch || interrupt || (this.holdT <= 0 && best && best.actorKey !== this.currentEvent.actorKey) || targetGone) {
      if (best) {
        if (this.currentEvent?.actorKey && staleSwitch) {
          this.eventCooldownUntil.set(this.currentEvent.actorKey, this.specClock + 15);
        }
        this.currentEvent = best;
        this.holdT = 4.5;
        this.elapsed = 0;
      }
    } else if (best && best.kind === this.currentEvent.kind && best.actorKey === this.currentEvent.actorKey) {
      // Refresh live coordinates of the same event
      this.currentEvent.focusPos.copy(best.focusPos);
      this.currentEvent.lookPos.copy(best.lookPos);
      this.currentEvent.up.copy(best.up);
      this.currentEvent.rawScore = best.rawScore;
      this.currentEvent.title = best.title;
      this.currentEvent.subtitle = best.subtitle;
    }

    return this.currentEvent;
  }

  private pickBestEvent(living: ActorView[], match: Match, npcs?: NpcManager): DirectorEvent | null {
    let best: DirectorEvent | null = null;
    const consider = (ev: Omit<DirectorEvent, 'score'> & { score?: number }) => {
      const cooldown = ev.actorKey && (this.eventCooldownUntil.get(ev.actorKey) ?? 0) > this.specClock ? -22 : 0;
      const weighted: DirectorEvent = { ...ev, score: ev.rawScore + cooldown };
      if (!best || weighted.score > best.score) best = weighted;
    };

    // 1. Real crystal attacks / Stage-1 detonation ONLY when crystal actually took damage recently or is detonating (40–65 pts)
    for (const bed of match.beds) {
      if (!bed.alive) continue;
      const t = getTeam(bed.team);
      const maxHp = bed.maxHp ?? BED_HP;
      if (bed.invulnT > 0) {
        consider({
          kind: 'crystal',
          rawScore: 52 + (10 - bed.invulnT) * 1.4,
          title: `Кристалл <span style="color:${teamHex(t.color)}">${t.name}</span> детонирует!`,
          subtitle: `Взрыв I стадии и возрождение через ${Math.ceil(bed.invulnT)} с`,
          focusPos: bed.pos.clone(),
          lookPos: bed.pos.clone().addScaledVector(bed.up, 1.5),
          up: bed.up.clone(),
          team: bed.team,
          actorKey: `crystal:${bed.team}`,
        });
      } else if (bed.hp < maxHp - 0.5 && bed.calm < 2.8) {
        const pct = Math.max(1, Math.min(99, Math.ceil((bed.hp / maxHp) * 100)));
        consider({
          kind: 'crystal',
          rawScore: 42 + (1 - bed.hp / maxHp) * 15,
          title: `Урон по кристаллу: <span style="color:${teamHex(t.color)}">${t.name}</span>`,
          subtitle: `Стадия ${bed.stage === 1 ? 'I' : 'II'} · Осталось ${pct}% прочности`,
          focusPos: bed.pos.clone(),
          lookPos: bed.pos.clone().addScaledVector(bed.up, 1.2),
          up: bed.up.clone(),
          team: bed.team,
          actorKey: `crystal:${bed.team}`,
        });
      }

      // 2. Genuine Base Storm (20 pts): enemy ACTUALLY inside 15 m of a living enemy crystal! (Never phantom!)
      for (const a of living) {
        if (a.team === bed.team) continue;
        if (a.pos.distanceTo(bed.pos) < 15) {
          const aTeam = getTeam(a.team);
          consider({
            kind: 'assault',
            rawScore: 20 + ((this.recentCombatUntil.get(a.key) ?? 0) > this.specClock ? 4 : 0),
            title: `<span style="color:${teamHex(aTeam.color)}">${aTeam.name}</span> штурмует базу <span style="color:${teamHex(t.color)}">${t.name}</span>`,
            subtitle: `Атакующий в ${Math.round(a.pos.distanceTo(bed.pos))} м от кристалла · ${WEAPONS[a.weapon].name}`,
            focusPos: a.pos.clone(),
            lookPos: bed.pos.clone().addScaledVector(bed.up, 1.0),
            up: bed.up.clone(),
            team: bed.team,
            actorKey: `assault:${bed.team}:${a.key}`,
          });
        }
      }
    }

    // 3. Firefights / Duels (15–30 pts) & Raiders / Shops / Fishing (2 pts) / Looting (1 pt)
    for (const b of living) {
      const bTeam = getTeam(b.team);
      let nearestEnemy: ActorView | null = null;
      let nearestDist = 26;
      for (const other of living) {
        if (other.team === b.team) continue;
        const d = b.pos.distanceTo(other.pos);
        if (d < nearestDist) {
          nearestDist = d;
          nearestEnemy = other;
        }
      }
      const inActiveShot = (this.recentCombatUntil.get(b.key) ?? 0) > this.specClock;
      if (nearestEnemy) {
        const eTeam = getTeam(nearestEnemy.team);
        const mid = b.pos.clone().lerp(nearestEnemy.pos, 0.5);
        const enemyHurt = (this.recentCombatUntil.get(nearestEnemy.key) ?? 0) > this.specClock;
        const lowHpBonus = (200 - b.hp - nearestEnemy.hp) * 0.04;
        const fireBonus = inActiveShot || enemyHurt ? 6 : 0;
        const rawScore = Math.min(30, 15 + (26 - nearestDist) * 0.35 + fireBonus + lowHpBonus);
        consider({
          kind: 'duel',
          rawScore,
          title: `<span style="color:${teamHex(bTeam.color)}">${bTeam.name}</span> vs <span style="color:${teamHex(eTeam.color)}">${eTeam.name}</span>`,
          subtitle: `Перестрелка (${Math.round(nearestDist)} м) · ${WEAPONS[b.weapon].name} и ${WEAPONS[nearestEnemy.weapon].name}`,
          focusPos: mid,
          lookPos: mid.clone().addScaledVector(b.up, 0.7),
          up: b.up.clone(),
          team: b.team,
          actorKey: b.key,
        });
      } else if (b.attacking) {
        consider({
          kind: 'raid',
          rawScore: b.weapon !== 'fists' ? 8 : 6,
          title: `Рейд: <span style="color:${teamHex(bTeam.color)}">${bTeam.name}</span> (${WEAPONS[b.weapon].name})`,
          subtitle: `${b.status} · HP ${Math.round(b.hp)}%`,
          focusPos: b.pos.clone(),
          lookPos: b.pos.clone().addScaledVector(b.up, 0.8),
          up: b.up.clone(),
          team: b.team,
          actorKey: b.key,
        });
      } else if (b.taskKind === 'shop') {
        consider({
          kind: 'shop',
          rawScore: 3,
          title: `Лавка команды <span style="color:${teamHex(bTeam.color)}">${bTeam.name}</span>`,
          subtitle: `${b.status} · ${WEAPONS[b.weapon].name}`,
          focusPos: b.pos.clone(),
          lookPos: b.pos.clone().addScaledVector(b.up, 0.8),
          up: b.up.clone(),
          team: b.team,
          actorKey: b.key,
        });
      } else if (b.fishing) {
        consider({
          kind: 'fish',
          rawScore: 2,
          title: `Рыбалка: <span style="color:${teamHex(bTeam.color)}">${bTeam.name}</span>`,
          subtitle: 'Ловля рыбы на берегу для заработка',
          focusPos: b.pos.clone(),
          lookPos: b.pos.clone().addScaledVector(b.up, 0.7),
          up: b.up.clone(),
          team: b.team,
          actorKey: b.key,
        });
      } else {
        consider({
          kind: 'loot',
          rawScore: 1,
          title: `<span style="color:${teamHex(bTeam.color)}">${bTeam.name}</span> · Сбор и разведка`,
          subtitle: `${b.status} · HP ${Math.round(b.hp)}%`,
          focusPos: b.pos.clone(),
          lookPos: b.pos.clone().addScaledVector(b.up, 0.8),
          up: b.up.clone(),
          team: b.team,
          actorKey: b.key,
        });
      }
    }

    // 4. City bandit / street skirmishes (10–13 pts)
    if (npcs) {
      for (const n of npcs.npcs) {
        if (!n.target.alive || n.state !== 'combat' || !n.foe?.alive) continue;
        const pos = n.sim.state.pos;
        const up = new Vector3(0, 1, 0).applyQuaternion(n.sim.state.frame);
        consider({
          kind: 'npc',
          rawScore: 12,
          title: 'Зачистка в городе · Бандиты в бою',
          subtitle: 'Уличная перестрелка с вооружённой бандой',
          focusPos: pos.clone(),
          lookPos: pos.clone().addScaledVector(up, 0.8),
          up,
          actorKey: `npc:${n.target.id}`,
        });
        break;
      }
    }

    return best;
  }
}
