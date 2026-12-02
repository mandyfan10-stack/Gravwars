import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { BotManager } from '../shared/bots';
import type { Combat } from '../shared/combat';
import { EYE_OFFSET } from '../shared/constants';
import type { Match } from '../shared/match';
import { frameForUp } from '../shared/math';
import { viewQuat } from '../shared/movement';
import type { NpcManager } from '../shared/npcs';
import { getTeam, TEAMS, TeamId } from '../shared/teams';
import { WEAPONS } from '../shared/weapons';
import { teamHex } from './hud';
import type { Input } from './input';
import {
  collectLivingActors, formatDirectorBanner, SpectatorDirector, SpectatorHumanTarget,
} from './spectatorDirector';
import { SpectatorHud } from './spectatorHud';

export type SpectatorMode = 'player' | 'free' | 'auto';
export type { SpectatorHumanTarget };

const _fwd = new Vector3();
const _right = new Vector3();
const _up = new Vector3();
const _wantPos = new Vector3();
const _lookAt = new Vector3();
const _tmp = new Vector3();

/**
 * Spectator system with 3 modes:
 * 1. `player` — Follow living players/bots (1st or 3rd-person orbit camera, switch with LMB/RMB or Q/E, 4–8 for teams).
 * 2. `free`   — Free flight (WASD + Space/Ctrl + Shift boost, [G] aligns gravity to nearest cube face / [R] resets).
 * 3. `auto`   — Weighted priority Esports Auto-Director switching at least every ~10s with real non-phantom events.
 */
export class SpectatorController {
  active = false;
  mode: SpectatorMode = 'auto';
  private targetIdx = 0;
  private firstPerson = false;
  private previousWheelHandler?: Input['onWheel'];
  private freeSpeed = 26;
  private readonly camPos = new Vector3(0, 40, 0);
  private readonly camLook = new Vector3(0, 0, 0);
  private readonly camUp = new Vector3(0, 1, 0);
  private readonly freeUp = new Vector3(0, 1, 0);
  private readonly freeFrame = new Quaternion();
  private readonly freeVel = new Vector3();
  private orbitAngle = 0;

  private readonly director = new SpectatorDirector();
  private readonly hud = new SpectatorHud();

  constructor(
    private input: Input,
    private combat: Combat,
    private match: Match,
    private bots: BotManager,
    private getHumanTargets?: () => SpectatorHumanTarget[],
    private npcs?: NpcManager,
  ) {}

  enable(initialMode?: SpectatorMode, startPos?: Vector3, startUp?: Vector3) {
    if (initialMode) this.mode = initialMode;
    if (!this.active) {
      this.previousWheelHandler = this.input.onWheel;
      this.active = true;
      if (startPos) this.camPos.copy(startPos);
      if (startUp) {
        this.camUp.copy(startUp).normalize();
        this.freeUp.copy(this.camUp);
        this.freeFrame.copy(frameForUp(this.freeUp));
      }
      this.director.reset();
    }
    this.input.onWheel = (dy) => {
      if (this.active && this.mode === 'free') {
        this.freeSpeed = Math.max(8, Math.min(120, this.freeSpeed - Math.sign(dy) * 6));
        return true;
      }
      return false;
    };
    this.hud.setActive(true);
  }

  disable() {
    if (!this.active) return;
    this.active = false;
    if (this.previousWheelHandler) this.input.onWheel = this.previousWheelHandler;
    this.previousWheelHandler = undefined;
    this.hud.setActive(false);
  }

  setMode(m: SpectatorMode) {
    if (this.mode === m) return;
    this.mode = m;
    this.director.resetHold();
    this.hud.invalidate();
  }

  private livingActors() {
    return collectLivingActors(this.bots, this.getHumanTargets);
  }

  cycleTarget(step: 1 | -1) {
    const list = this.livingActors();
    if (!list.length) return;
    this.targetIdx = (this.targetIdx + step + list.length) % list.length;
    this.hud.invalidate();
  }

  switchToTeam(team: TeamId) {
    const list = this.livingActors();
    const idx = list.findIndex((a) => a.team === team);
    if (idx >= 0) {
      this.mode = 'player';
      this.targetIdx = idx;
      this.hud.invalidate();
    }
  }

  update(dt: number, camera: PerspectiveCamera) {
    if (!this.active) {
      this.hud.setVisible(false);
      return;
    }
    this.hud.setVisible(true);
    const actors = this.livingActors();
    this.director.trackDamage(actors, dt);

    // Mode hotkeys while spectating
    if (this.input.locked) {
      if (this.input.take('Digit1')) this.setMode('player');
      if (this.input.take('Digit2')) this.setMode('free');
      if (this.input.take('Digit3')) this.setMode('auto');
      if (this.input.take('KeyV')) {
        this.firstPerson = !this.firstPerson;
        this.hud.invalidate();
      }
      if (this.mode === 'free') {
        if (this.input.take('KeyG')) this.alignFreeGravity(camera);
        if (this.input.take('KeyR')) {
          this.freeUp.set(0, 1, 0);
          this.freeFrame.copy(frameForUp(this.freeUp));
        }
      }
      for (let i = 0; i < TEAMS.length; i++) {
        if (this.input.take(`Digit${4 + i}`)) this.switchToTeam(TEAMS[i].id);
      }
      if (this.mode === 'player') {
        if (this.input.take('Mouse0') || this.input.take('KeyE') || this.input.take('ArrowRight')) this.cycleTarget(1);
        if (this.input.take('Mouse2') || this.input.take('KeyQ') || this.input.take('ArrowLeft')) this.cycleTarget(-1);
      }
    }

    if (this.mode === 'free') {
      this.updateFreeFlight(dt, camera);
    } else if (this.mode === 'player') {
      this.updateFollowPlayer(dt, camera, actors);
    } else {
      this.updateAutoDirector(dt, camera, actors);
    }
  }

  /** Align free-flight camera gravity UP vector to the cube face under/ahead of the camera. */
  private alignFreeGravity(camera: PerspectiveCamera) {
    _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const hit = this.combat.rayWorld(this.camPos, this.camPos.clone().addScaledVector(_fwd, 60));
    const v = hit ? hit.normal.clone() : this.camPos.clone().negate();
    const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
    if (ax >= ay && ax >= az) this.freeUp.set(Math.sign(v.x) || 1, 0, 0);
    else if (ay >= az) this.freeUp.set(0, Math.sign(v.y) || 1, 0);
    else this.freeUp.set(0, 0, Math.sign(v.z) || 1);
    this.freeFrame.copy(frameForUp(this.freeUp));
  }

  private refreshTeamsBar(activeTeam?: TeamId) {
    this.hud.updateTeamsBar(this.match, this.bots, this.getHumanTargets?.() ?? [], activeTeam, (t) => this.switchToTeam(t));
  }

  private updateFreeFlight(dt: number, camera: PerspectiveCamera) {
    this.camUp.lerp(this.freeUp, Math.min(1, dt * 8)).normalize();
    viewQuat(frameForUp(this.camUp), this.input.yaw, this.input.pitch, camera.quaternion);
    camera.up.copy(this.camUp);

    _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _up.copy(this.camUp);

    const moveF = this.input.locked ? this.input.axis('KeyW', 'KeyS') : 0;
    const moveR = this.input.locked ? this.input.axis('KeyD', 'KeyA') : 0;
    const moveU = this.input.locked
      ? (this.input.down('Space') || this.input.down('KeyE') ? 1 : 0) - (this.input.down('ControlLeft') || this.input.down('KeyC') ? 1 : 0)
      : 0;
    const boost = this.input.locked && (this.input.down('ShiftLeft') || this.input.down('ShiftRight'))
      ? this.freeSpeed * 2.5
      : this.input.locked && (this.input.down('ControlLeft') || this.input.down('KeyC'))
      ? this.freeSpeed * 0.4
      : this.freeSpeed;

    _wantPos.set(0, 0, 0)
      .addScaledVector(_fwd, moveF * boost)
      .addScaledVector(_right, moveR * boost)
      .addScaledVector(_up, moveU * boost);

    this.freeVel.lerp(_wantPos, Math.min(1, dt * 8));
    this.camPos.addScaledVector(this.freeVel, dt);
    camera.position.copy(this.camPos);
    camera.updateMatrixWorld();

    this.refreshTeamsBar();
    this.hud.renderBanner(
      this.mode,
      'СВОБОДНЫЙ ПОЛЁТ',
      'Свободная камера обзора арены',
      `Скорость: ${Math.round(this.freeVel.length())} м/с · [G] Гравитация грани · [R] Мир +Y · WASD + Колёсико`,
      '#8af5ff',
    );
  }

  private updateFollowPlayer(dt: number, camera: PerspectiveCamera, list: ReturnType<typeof collectLivingActors>) {
    if (!list.length) {
      this.updateFreeFlight(dt, camera);
      return;
    }
    this.targetIdx = ((this.targetIdx % list.length) + list.length) % list.length;
    const actor = list[this.targetIdx];
    const up = actor.up.clone().normalize();

    if (this.firstPerson) {
      _lookAt.copy(actor.pos).addScaledVector(up, EYE_OFFSET);
      camera.position.copy(_lookAt);
      viewQuat(actor.frame, actor.yaw, actor.pitch, camera.quaternion);
      camera.up.copy(up);
      camera.updateMatrixWorld();
    } else {
      this.camUp.lerp(up, Math.min(1, dt * 7)).normalize();

      const ref = Math.abs(this.camUp.y) < 0.9 ? _tmp.set(0, 1, 0) : _tmp.set(1, 0, 0);
      _right.crossVectors(ref, this.camUp).normalize();
      _fwd.crossVectors(this.camUp, _right).normalize();

      const yaw = this.input.yaw;
      const pitch = Math.max(-0.9, Math.min(0.85, this.input.pitch));
      const cosP = Math.cos(pitch);
      const dir = new Vector3()
        .addScaledVector(_fwd, Math.cos(yaw) * cosP)
        .addScaledVector(_right, Math.sin(yaw) * cosP)
        .addScaledVector(this.camUp, -Math.sin(pitch))
        .normalize();

      _lookAt.copy(actor.pos).addScaledVector(up, 0.75);
      _wantPos.copy(_lookAt).addScaledVector(dir, -5.2).addScaledVector(up, 1.3);

      const hit = this.combat.rayWorld(_lookAt, _wantPos);
      if (hit && hit.t < 1) {
        _wantPos.lerpVectors(_lookAt, _wantPos, Math.max(0.15, hit.t - 0.15));
      }

      this.camPos.lerp(_wantPos, Math.min(1, dt * 12));
      this.camLook.lerp(_lookAt, Math.min(1, dt * 15));
      camera.position.copy(this.camPos);
      camera.up.copy(this.camUp);
      camera.lookAt(this.camLook);
      camera.updateMatrixWorld();
    }

    const team = getTeam(actor.team);
    const hpPct = Math.max(0, Math.min(100, Math.round((actor.hp / Math.max(1, actor.maxHp)) * 100)));
    const wName = WEAPONS[actor.weapon].name;
    const viewLabel = this.firstPerson ? '1-Е ЛИЦО' : '3-Е ЛИЦО';
    this.refreshTeamsBar(actor.team);
    this.hud.renderBanner(
      this.mode,
      `НАБЛЮДЕНИЕ · ${viewLabel}`,
      actor.titleHtml,
      `HP: ${hpPct}% · Оружие: ${wName}${actor.ammoText} · [V] 1-е/3-е лицо · [ЛКМ/ПКМ] следующий`,
      teamHex(team.color),
    );
  }

  private updateAutoDirector(dt: number, camera: PerspectiveCamera, actors: ReturnType<typeof collectLivingActors>) {
    if (this.match.result) {
      const winner = this.match.beds.find((b) => b.alive || this.match.membersAlive(b.team) > 0);
      const wTeam = winner ? getTeam(winner.team) : null;
      this.refreshTeamsBar();
      this.hud.renderBanner(
        this.mode,
        '🏆 МАТЧ ЗАВЕРШЁН',
        wTeam ? `Победа команды <span style="color:${teamHex(wTeam.color)}">${wTeam.name}</span>!` : 'Матч окончен!',
        'Все вражеские кристаллы и бойцы повержены',
        wTeam ? teamHex(wTeam.color) : '#ffd700',
      );
      return;
    }

    this.orbitAngle += dt * 0.32;
    const ev = this.director.pickAndAdvance(actors, dt, this.match, this.npcs);
    if (!ev) {
      this.updateFreeFlight(dt, camera);
      return;
    }

    const up = ev.up.clone().normalize();
    this.camUp.lerp(up, Math.min(1, dt * 4.5)).normalize();

    const ref = Math.abs(this.camUp.y) < 0.9 ? _tmp.set(0, 1, 0) : _tmp.set(1, 0, 0);
    _right.crossVectors(ref, this.camUp).normalize();
    _fwd.crossVectors(this.camUp, _right).normalize();

    const dist = ev.kind === 'crystal' || ev.kind === 'assault' ? 9.5 : ev.kind === 'duel' || ev.kind === 'npc' ? 7.2 : 6.0;
    const height = ev.kind === 'crystal' || ev.kind === 'assault' ? 4.2 : 2.8;
    _wantPos.copy(ev.focusPos)
      .addScaledVector(_fwd, Math.cos(this.orbitAngle) * dist)
      .addScaledVector(_right, Math.sin(this.orbitAngle) * dist)
      .addScaledVector(up, height);

    const hit = this.combat.rayWorld(ev.lookPos, _wantPos);
    if (hit && hit.t < 1) {
      _wantPos.lerpVectors(ev.lookPos, _wantPos, Math.max(0.2, hit.t - 0.12));
    }

    this.camPos.lerp(_wantPos, Math.min(1, dt * 4.0));
    this.camLook.lerp(ev.lookPos, Math.min(1, dt * 6.5));

    camera.position.copy(this.camPos);
    camera.up.copy(this.camUp);
    camera.lookAt(this.camLook);
    camera.updateMatrixWorld();

    const { badge, color } = formatDirectorBanner(ev);
    this.refreshTeamsBar(ev.team);
    this.hud.renderBanner(this.mode, badge, ev.title, ev.subtitle, color);
  }
}
