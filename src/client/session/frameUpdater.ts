import { Color, FogExp2, Quaternion, Vector3 } from 'three';
import { MAX_HP } from '../../shared/combat';
import { faceByUp, faceOfTeam, MapData } from '../../shared/map';
import { CRYSTAL_ZONE_RADIUS } from '../../shared/match';
import { upOf } from '../../shared/math';
import { moveBasis, viewQuat } from '../../shared/movement';
import { JETPACK } from '../../shared/sim';
import type { TeamId } from '../../shared/teams';
import { isGun, REVOLVER_COCK_TIME, totalFuelAmmo } from '../../shared/weapons';
import { gameLog } from '../logger';
import { CHAR_LOD } from '../render/playerModel';
import { cullPropView } from '../render/propView';
import { formatTime } from '../stats';
import type { MatchRuntime, MatchSessionOptions } from './types';

const STEP_LEN = 2.3;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The door of the team's hall behind `eye` (world points at eye height), for the start flight. */
export function doorBehind(map: MapData, team: TeamId, eye: { pos: Vector3; quat: Quaternion }) {
  const face = faceOfTeam(map, team);
  const doors = face && map.nav[face.id]?.doors;
  if (!face || !doors?.length) return null;
  const origin = new Vector3(...face.origin), q = new Quaternion(...face.quat), up = new Vector3(...face.up);
  const h = eye.pos.clone().sub(origin).dot(up);
  const world = ([x, z]: [number, number]) => new Vector3(x, h, z).applyQuaternion(q).add(origin);
  const back = new Vector3(0, 0, 1).applyQuaternion(eye.quat);
  const all = doors.map((d) => ({ out: world(d.out), in: world(d.in) }));
  return all.reduce((a, b) => (b.in.clone().sub(eye.pos).dot(back) > a.in.clone().sub(eye.pos).dot(back) ? b : a));
}

function nearest(pts: ArrayLike<number>[] | { pos: ArrayLike<number> }[], p: Vector3) {
  let best = Infinity;
  for (const it of pts) {
    const a = 'pos' in it ? it.pos : it;
    const d = (a[0] - p.x) ** 2 + (a[1] - p.y) ** 2 + (a[2] - p.z) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Runs the per-frame update, event draining, render, and HUD refresh loop for a live match. */
export class MatchFrameLoop {
  private rafId = 0;
  private resultTimer: number | null = null;

  private readonly cityPts: MapData['boxes'];
  private readonly speedEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly viewQ = new Quaternion();
  private readonly _wf = new Vector3();
  private readonly _wr = new Vector3();
  private readonly frameParts: Record<string, number> = { local: 0, ui: 0, views: 0, outline: 0, render: 0, hud: 0 };

  private ambientT = 0;
  private sprintT = 0;
  private zoomT = 0;
  private fovNow = 0;
  private scoreT = 0;
  private last = 0;
  private time = 0;
  private lastYaw: number;
  private lastPitch: number;
  private frameErrors = 0;

  constructor(private readonly rt: MatchRuntime, private readonly opts: MatchSessionOptions) {
    this.cityPts = rt.map.boxes.filter((b) => b.mat === 'window' && b.half[1] > 4);
    this.speedEl = document.getElementById('speedlines')!;
    this.scoreEl = document.getElementById('scoreboard')!;
    this.lastYaw = opts.input.yaw;
    this.lastPitch = opts.input.pitch;
  }

  start() {
    this.last = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resultTimer !== null) {
      clearTimeout(this.resultTimer);
      this.resultTimer = null;
    }
  }

  private introFrame(dt: number, t: number) {
    const { gfx, input, settings } = this.opts;
    const { camera } = gfx;
    const { intro, eye, baseFogDensity, mapView, propView, generators, keepers, botView, npcView, local } = this.rt;
    const fog = gfx.scene.fog as FogExp2;

    gameLog.setStage('intro', { mode: 'intro' });
    if (input.take('Space') || input.take('Enter') || input.take('Mouse0')) intro.skip();
    intro.update(dt, camera);
    camera.updateMatrixWorld();
    CHAR_LOD.eye.copy(camera.position);
    const far = intro.active ? Infinity : settings.drawDistance;
    mapView.cull(camera.position, far, camera);
    cullPropView(propView, camera.position, far, camera);
    const d = camera.position.distanceTo(eye.pos);
    fog.density = intro.active ? baseFogDensity * Math.min(1, Math.max(0.22, 1 - (d - 40) / 500)) : baseFogDensity;
    generators.update(t);
    keepers.update(dt, t);
    botView.update(dt, local.alpha);
    npcView.update(dt, local.alpha, camera);
    mapView.update(t, dt);
    gfx.overlay.enabled = false;
    gfx.render(dt);
    input.endFrame();
  }

  private updateAmbience(dt: number, specActive: boolean) {
    const { gfx } = this.opts;
    const { map, sim, ambient, ambience } = this.rt;
    this.ambientT -= dt;
    if (this.ambientT <= 0) {
      this.ambientT = 0.5;
      const pos = specActive ? gfx.camera.position : sim.state.pos;
      const base = clamp01(1 - (nearest(map.statues.map((t) => t.bed), pos) - 14) / 8);
      let trees = 0;
      for (const t of map.trees) if (t.kind === 'tree' && (t.pos[0] - pos.x) ** 2 + (t.pos[1] - pos.y) ** 2 + (t.pos[2] - pos.z) ** 2 < 25 * 25) trees++;
      ambient.base = base;
      ambient.forest = clamp01((trees - 6) / 8) * (1 - base);
      ambient.park = clamp01(1 - nearest(map.trees, pos) / 22) * (1 - ambient.forest) * (1 - base);
      const face = faceByUp(map, upOf(sim.state.frame));
      ambient.city = Math.max(face && !face.team ? 0.7 : 0, clamp01(1 - (nearest(this.cityPts, pos) - 15) / 60)) * (1 - base * 0.7);
      ambient.water = clamp01(1 - nearest(map.ponds, pos) / 16);
    }
    ambience.update(ambient, dt);
  }

  private updateMotionAudioAndFov(dt: number, specActive: boolean) {
    const { gfx, input, audio, toggles } = this.opts;
    const { camera } = gfx;
    const { sim, player, cursor, hands } = this.rt;
    const st = sim.state, upv = upOf(st.frame);
    const planar = Math.sqrt(Math.max(0, st.vel.lengthSq() - st.vel.dot(upv) ** 2));
    const fast = !specActive && st.sprinting && planar > sim.cfg.maxSpeed * 1.1 ? Math.min(1, (planar - sim.cfg.maxSpeed) / (sim.cfg.maxSpeed * 0.5)) : 0;
    this.sprintT += (fast - this.sprintT) * Math.min(1, dt * (fast > this.sprintT ? 6 : 3));
    const fall = specActive ? 0 : Math.max(0, -st.vel.dot(upv));
    audio.loop('wind', Math.min(1, Math.max(0, fall - 9) / 18));
    audio.loop('scrape', !specActive && st.wallSlide ? 1 : 0);
    audio.loop('jetpack', !specActive && !player.death && sim.jetpackActive ? 0.55 + (sim.jetpackHeat / JETPACK.maxFlight) * 0.45 : 0);

    const wantZoom = input.locked && !cursor.active && !player.death && !specActive
      && (input.down('KeyX') || (hands.held === 'crossbow' && input.down('Mouse2')));
    this.zoomT += ((wantZoom ? 1 : 0) - this.zoomT) * Math.min(1, dt * 10);
    input.sensitivity = toggles.sensitivity * (1 - 0.45 * this.zoomT);

    const fov = (toggles.fov + 12 * this.sprintT) * (1 - 0.5 * this.zoomT);
    if (Math.abs(fov - this.fovNow) > 0.05) { this.fovNow = fov; camera.fov = fov; camera.updateProjectionMatrix(); }
    this.speedEl.style.opacity = (this.sprintT * 0.9).toFixed(3);
    if (this.sprintT > 0.01) {
      this.speedEl.style.transform = `rotate(${(Math.random() * 6).toFixed(2)}deg) scale(${(1.02 + Math.random() * 0.04).toFixed(3)})`;
    }
  }

  private drainMatchEvents() {
    const { gfx, input, audio, isNetworkMatch, isHostPlayer, onShowResult } = this.opts;
    const { camera } = gfx;
    const { match, ui, stats, fx, mapView, netMatch } = this.rt;

    for (const e of match.events.splice(0)) {
      if (!isNetworkMatch || isHostPlayer) netMatch?.onHostMatchEvent(e);
      ui.onEvent(e);
      if (e.type === 'bedBroken' && e.byPlayer) stats.crystals++;
      if (e.type === 'win' || e.type === 'lose') {
        const title = e.type === 'win' ? `Победа · ${formatTime(e.time)}` : 'Поражение';
        if (this.resultTimer !== null) clearTimeout(this.resultTimer);
        this.resultTimer = window.setTimeout(() => {
          this.resultTimer = null;
          if (this.rt.disposed) return;
          onShowResult(title);
          if (document.pointerLockElement) document.exitPointerLock();
          else input.setLocked(false);
        }, 2500);
      }
      if (e.type === 'bedStageBlast') {
        const bedPos = match.bed(e.team).pos;
        fx.handle({ type: 'explode', pos: bedPos.clone(), radius: 10 });
        audio.crystalBlast(bedPos.distanceTo(camera.position));
      }
      if (e.type === 'bedBroken') {
        mapView.setBedAlive(e.team, false);
        fx.handle({ type: 'explode', pos: match.bed(e.team).pos.clone(), radius: 3 });
        audio.explosion();
      }
    }
  }

  private drainWorldEvents(dt: number) {
    const { camera } = this.opts.gfx;
    const { audio } = this.opts;
    const { throws, thrownView, npcs, fx, hud } = this.rt;

    for (const e of throws.events.splice(0)) {
      if (e.type === 'shatter') {
        audio.shatter(e.pos.distanceTo(camera.position));
        fx.burst(e.pos, null, 16, 3.2, new Color(0.45, 0.9, 0.5), 0.45);
        if (e.stunned) hud.hitmarker(false, false);
      } else if (e.type === 'land') audio.thud(e.pos.distanceTo(camera.position));
    }
    thrownView.update(dt);
    for (const e of npcs.events.splice(0)) {
      const d = e.pos.distanceTo(camera.position);
      if (e.type === 'windup') { if (e.grenade) audio.pin(d); else audio.cock(d); }
      else if (e.type === 'throw') { if (d < 25) audio.toss(); }
      else if (e.type === 'meleeSpark') { fx.meleeSpark(e.pos); audio.spark(d); }
      else if (e.type === 'meleeStrike') { fx.meleeStrike(e.pos, e.dir); audio.meleeDash(d); }
      else if (e.type === 'carExplode') { audio.carExplode(d); }
      else if (e.type === 'carAlarm') { audio.carAlarm(d); }
      else if (e.type === 'carVanish') { fx.carVanish(e.pos); }
    }
  }

  private updateViewModel(dt: number, pUp: Vector3) {
    const { gfx, input } = this.opts;
    const { camera } = gfx;
    const { sim, player, hands, pockets, viewModel } = this.rt;
    const invCam = camera.quaternion.clone().invert();
    viewModel.update(dt, {
      speed: sim.state.vel.clone().addScaledVector(pUp, -sim.state.vel.dot(pUp)).length(),
      lookDX: this.lastYaw - input.yaw, lookDY: input.pitch - this.lastPitch, reload: player.reloadProgress,
      empty: isGun(player.weapons.current) && player.weapons.ammo[player.weapons.current] === 0,
      charge: player.weapons.current === 'crossbow' ? Math.min(1, player.weapons.chargeT / 3) : 0,
      cock: player.weapons.current === 'revolver' ? player.weapons.revolverCockT / REVOLVER_COCK_TIME : 0,
      spin: player.weapons.revolverSpinT > 0 ? player.weapons.revolverSpinT / 0.65 : 0,
      shell: player.weapons.current === 'shotgun' && player.weapons.reloadT > 0 ? 1 - player.weapons.shotgunShellT / 0.45 : undefined,
      eatProgress: hands.appleEatProgress,
      sunCam: gfx.sunDir.clone().applyQuaternion(invCam), upCam: gfx.upDir.clone().applyQuaternion(invCam),
      aspect: camera.aspect,
    });
    this.lastYaw = input.yaw;
    this.lastPitch = input.pitch;
    viewModel.bite = pockets.fishing.phase === 'bite' ? 1 : 0;
  }

  private updateHudAndScoreboard(dt: number, dead: boolean, specActive: boolean, pUp: Vector3) {
    const { gfx, input } = this.opts;
    const { renderer, camera } = gfx;
    const { sim, local, combat, match, map, hud, player, hands, eco, gizmo, ui, invUi, stats, botsLabel, statsHtml } = this.rt;

    const w = combat.wind.felt(combat.time, pUp.clone().negate());
    moveBasis(sim.state.frame, input.yaw, this._wf, this._wr);
    hud.setWind(Math.atan2(w.dot(this._wr), w.dot(this._wf)) - Math.PI / 2, w.length(), 0);
    hud.setWeapon(player.weapons, hands.tool, eco.items);
    hud.setKick(player.kickCooldown);
    viewQuat(local.renderFrame, input.yaw, input.pitch, this.viewQ);
    gizmo.render(renderer, this.viewQ, faceByUp(map, pUp)?.id ?? '');
    hud.setSpread(hands.tool ? null : player.nextSpread, camera.fov);
    hud.setGuard(player.me.guard && player.me.alive ? player.me.guard.t : null);
    hud.setHp(player.me.hp, player.me.maxHp ?? MAX_HP);
    hud.setArmor(eco.has('armor'));
    const ownBed = match.bed(sim.team.id);
    hud.setCrystalZone(!specActive && !dead && player.me.alive && ownBed.alive && sim.state.pos.distanceTo(ownBed.pos) < CRYSTAL_ZONE_RADIUS);
    const jetpackFlying = !specActive && !dead && player.me.alive && sim.jetpackActive;
    hud.setJetpack(eco.has('jetpack'), jetpackFlying, sim.jetpackHeat / JETPACK.maxFlight, totalFuelAmmo(player.weapons), sim.jetpackOverheatCd);
    hud.update(dt, sim, `${(Math.hypot(...sim.state.pos.toArray())).toFixed(0)} м от центра`);
    stats.trackCash(match.wallet.cash);

    const showScore = input.locked && !ui.shopOpen && !invUi.open && input.down('Tab');
    this.scoreEl.hidden = !showScore;
    this.scoreT -= dt;
    if (showScore && this.scoreT <= 0) {
      this.scoreT = 0.25;
      this.scoreEl.innerHTML = `<h3>Счёт<span>${botsLabel}</span></h3>${statsHtml()}`;
    }
  }

  private readonly frame = (now: number) => {
    if (this.rt.disposed) return;
    const fStart = performance.now();
    let keepRunning = true;
    const { gfx, input, audio, settings } = this.opts;
    const { camera } = gfx;
    const {
      sim, local, combat, blocks, props, match, bots, npcs, fx, viewModel, outline,
      player, botView, remotePlayers, npcView, build, cursor, ui, pockets, hands, invUi,
      hookView, deathScreen, pickupView, grenadeWarn, fishingView, keepers, generators,
      guide, spectator, keys, mapView, propView, pickups, netMatch, intro,
    } = this.rt;

    try {
      const dt = Math.max(0, Math.min((now - this.last) / 1000, 0.1));
      this.last = Math.max(this.last, now);
      this.time += dt;
      const sp = sim.state.pos;
      gameLog.setStage('frame:start', {
        mode: spectator.active ? 'spectator' : 'play',
        pos: `${sp.x.toFixed(1)},${sp.y.toFixed(1)},${sp.z.toFixed(1)}`,
        bots: bots.bots.length,
        npcs: npcs.npcs.length,
        fps: dt > 0.0001 ? Math.round(1 / dt) : 60,
      });
      if (intro.active) {
        this.introFrame(dt, this.time);
        gameLog.heartbeat(now);
        return;
      }
      const specActive = spectator.active;
      if (!specActive) keys.update();
      local.frozen = !!player.death || specActive;
      const t0 = performance.now();
      gameLog.setStage('frame:local');
      local.update(dt);
      const t1 = performance.now();
      this.frameParts.local = t1 - t0;

      if (!specActive && local.landed) { audio.land(local.landed); local.landed = 0; local.stride = 0; }
      if (!specActive && local.stride > STEP_LEN) {
        local.stride = 0;
        if (!local.input.crouch) audio.step(false);
      }
      this.updateAmbience(dt, specActive);
      this.updateMotionAudioAndFov(dt, specActive);
      local.applyCamera(camera);
      const dead = specActive ? false : deathScreen.update(player.death, camera, dt);
      spectator.update(dt, camera);

      if (input.locked && !ui.shopOpen && !dead && !specActive && input.down('KeyE')) {
        pockets.pickupFrontRadius(camera);
      }

      CHAR_LOD.eye.copy(camera.position);
      mapView.cull(camera.position, settings.drawDistance, camera);
      cullPropView(propView, camera.position, settings.drawDistance, camera);
      if (!input.locked || dead || specActive) invUi.close();
      const click = cursor.update();
      if (!build.active && !cursor.active && !dead && !specActive && !hands.tool && player.weapons.current === 'revolver' && input.locked && input.take('Mouse2')) {
        player.spinRevolver();
      }
      hands.update(dt, camera, input.locked && !cursor.active && !dead && !specActive && input.down('Mouse0'), click);
      invUi.update(click, camera.getWorldDirection(this._wf));
      if (cursor.active || specActive) build.active = false;
      build.update(dt, camera);
      gfx.updateLighting(local.renderFrame, this.time);

      for (const b of match.beds) mapView.setBedStage(b.team, b.stage, b.invulnT);
      const sight = dead || specActive ? null : match.bedInSight(camera.position, camera.getWorldDirection(this._wf));
      this.drainMatchEvents();

      if (pockets.rod && input.locked && !cursor.active && !specActive && input.take('Mouse0')) pockets.useRod(camera);
      const pocketPrompt = pockets.update(dt, camera, () => viewModel.cast());
      let extraPrompt = pocketPrompt;
      if (!extraPrompt && !dead && !specActive) {
        const door = blocks.aimedDoor(camera.position, camera.getWorldDirection(this._wf), 4.2);
        if (door && (door.block.team === sim.team.id || door.block.team === null)) {
          const what = door.block.kind === 'floor' ? 'люк' : 'дверь';
          extraPrompt = `<b>E</b> ${door.block.open ? 'закрыть' : 'открыть'} ${what}`;
        }
      }
      const actionProgress = hands.appleEatProgress > 0
        ? hands.appleEatProgress
        : player.weapons.current === 'crossbow' && player.weapons.chargeT > 0
        ? Math.min(1, player.weapons.chargeT / 3)
        : 0;
      const actionColor = hands.appleEatProgress > 0 ? '#7dff8a' : '#66f7ff';
      const tUi0 = performance.now();
      gameLog.setStage('frame:ui');
      ui.update(match.nearShop(sim.state.pos), sight, extraPrompt, click, actionProgress, actionColor);
      const tUi1 = performance.now();
      this.frameParts.ui = tUi1 - tUi0;

      this.drainWorldEvents(dt);
      generators.update(this.time);
      pickupView.update(this.time, pockets.near);
      keepers.update(dt, this.time);
      guide.update(camera);

      netMatch?.updateFrame(dt, this.time);
      botView.update(dt, local.alpha);
      npcView.update(dt, local.alpha, camera);
      grenadeWarn.update(camera, sim.state.pos);
      fx.down.copy(gfx.upDir).negate();
      if (!specActive && !dead && sim.jetpackActive) {
        fx.jetpackThrust(sim.state.pos, fx.down, sim.state.vel, sim.jetpackHeat / JETPACK.maxFlight, dt);
      }
      fx.update(dt, combat, this.time);
      mapView.update(this.time, dt);
      if (!dead && !specActive) player.applyCameraKick(camera, dt);
      for (const i of props.moved) mapView.setCrate(i, props.pos(i), props.quat(i), props.present(i));
      props.moved.clear();

      fishingView.update(this.time, pockets.rod && !specActive ? viewModel.rodTipWorld(camera) : null);
      viewModel.hookOut = !!sim.hook;
      hookView.update(sim.hook && !dead && !specActive ? viewModel.hookClawWorld(camera) : null, fx.down);
      const pUp = upOf(sim.state.frame);
      this.updateViewModel(dt, pUp);
      const tViews1 = performance.now();
      this.frameParts.views = tViews1 - tUi1;
      gfx.overlay.enabled = !dead && !specActive;
      gameLog.setStage('frame:outline');
      outline.update({
        playerTeam: sim.team.id,
        spectator: specActive,
        match,
        bots,
        npcs,
        pickups,
        remotePlayers: remotePlayers.getSnapshots(),
      }, camera, this.time);
      const tOut1 = performance.now();
      this.frameParts.outline = tOut1 - tViews1;
      gameLog.setStage('frame:render');
      gfx.render(dt);
      const tRen1 = performance.now();
      this.frameParts.render = tRen1 - tOut1;

      this.updateHudAndScoreboard(dt, dead, specActive, pUp);
      this.frameParts.hud = performance.now() - tRen1;
      this.frameErrors = 0;
      const totalMs = performance.now() - fStart;
      gameLog.recordFrameTiming(totalMs, this.frameParts);
      gameLog.heartbeat(now);
    } catch (err) {
      this.frameErrors++;
      gameLog.error('frame', err);
      if (this.frameErrors >= 20) {
        keepRunning = false;
        gameLog.error('frame', new Error('Aborting frame loop after 20 consecutive frame errors'));
      }
    } finally {
      input.endFrame();
      if (keepRunning && !this.rt.disposed) this.rafId = requestAnimationFrame(this.frame);
    }
  };
}
