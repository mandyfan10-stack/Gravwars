import { MAX_HP } from '../../shared/combat';
import { TICK_DT } from '../../shared/constants';
import { faceByUp } from '../../shared/map';
import { CRYSTAL_AMMO_FRAC, CRYSTAL_AMMO_INTERVAL, CRYSTAL_ZONE_RADIUS, killRewardFor, scaleReward } from '../../shared/match';
import { upOf } from '../../shared/math';
import { INFINITE_MONEY_BALANCE } from '../../shared/net/hostGear';
import { JETPACK } from '../../shared/sim';
import { getTeam, TeamId } from '../../shared/teams';
import { consumeJetpackFuel, refillAmmo, totalFuelAmmo, WeaponId } from '../../shared/weapons';
import { teamHex } from '../hud';
import { icon } from '../icons';
import { gameLog } from '../logger';
import type { MatchRuntime, MatchSessionOptions } from './types';

/** Connects cross-module simulation, audio, FX, UI, and network callbacks for a match. */
export function wireMatchCallbacks(rt: MatchRuntime, opts: MatchSessionOptions) {
  const { gfx, input, audio, music, chat, isNetworkMatch, isHostPlayer } = opts;
  const { camera } = gfx;
  const {
    sim, combat, blocks, props, match, bots, pickups,
    fx, viewModel, hud, player, botView, build, eco, pockets, hands, spectator, stats,
  } = rt;

  botView.onDeath = (pos) => {
    fx.blood(pos);
    const audioPos = spectator.active ? camera.position : sim.state.pos;
    audio.gore(pos.distanceTo(audioPos));
  };
  fx.bleeds = (id) => {
    const n = combat.target(id)?.npc;
    return n === 'car' ? 0 : n ? 0.45 : 1;
  };
  blocks.onBreak = (b) => {
    fx.blockBreak(b);
    const audioPos = spectator.active ? camera.position : sim.state.pos;
    audio.blockBreak(b.material, b.center.distanceTo(audioPos));
  };
  blocks.onRemove = (b) => {
    pickups.wakeNear(b.center, Math.max(b.half.x, b.half.y, b.half.z) + 1.5);
  };
  props.onBreak = (_i, pos, up, kind) => {
    pickups.wakeNear(pos, 2.5);
    pickups.dropCrateLoot(pos, up);
    fx.crateBreak(pos, kind);
    const audioPos = spectator.active ? camera.position : sim.state.pos;
    audio.blockBreak(kind === 'crate' ? 'wood' : 'metal', pos.distanceTo(audioPos));
  };
  build.onPlace = () => viewModel.dig();
  eco.onArmorChange = () => {
    player.me.armor = eco.has('armor');
    hud.setArmor(eco.has('armor'));
  };
  player.me.onArmorBreak = () => eco.breakArmor();
  blocks.onDoorToggle = (b) => audio.door(b.open, b.center.distanceTo(camera.position));
  hands.hookFilter = combat.notCharacter;
  hands.onHook = (thrown) => {
    if (!thrown) return;
    audio.hookFire();
    viewModel.hookShot();
  };

  match.onReviveAll = (crystalTeam) => {
    bots.reviveAll(crystalTeam);
    if (!player.me.alive && crystalTeam === sim.team.id) {
      sim.respawn('manual');
      player.reset();
      hud.toast('Кристалл воскресил всех павших!', '#7cf5ff', 2.4);
    }
  };
  player.canRespawn = () => match.onDeath();
  player.onDeath = (pos, up) => {
    pockets.spill(pos, up, false);
    music.playDeathMusic();
  };
  player.onRespawn = () => {
    music.playRespawnMusic();
  };
  player.onRecoil = (pitch, yaw) => {
    input.pitch = Math.max(-1.55, Math.min(1.55, input.pitch + pitch));
    input.yaw -= yaw;
  };
  player.onFrag = (killer, victim, head) => {
    if (!isNetworkMatch || isHostPlayer) stats.frag(killer, victim, head);
  };
  player.onCombatEvent = (e) => rt.netMatch?.onHostCombatEvent(e);
  player.onKill = (tg) => {
    if (tg.npc) return;
    if (isNetworkMatch && !isHostPlayer) return;
    const reward = scaleReward(killRewardFor(rt.map.mode));
    match.wallet.cash += reward;
    if (rt.map.mode === 'skirmish') hud.toast(`+${reward}$ за убийство`, '#ffd966', 1.2);
  };

  chat.onSendMatch = (text) => {
    if (rt.netMatch) rt.netMatch.sendChat(text);
    else chat.pushMatchMessage('Ты', text, sim.team.id);
  };
}

/** Binds the 64-Hz local simulation tick and discrete player events (land, splash, jetpack, gravity, void, hook). */
export function bindLocalPlayerLoop(rt: MatchRuntime, opts: MatchSessionOptions) {
  const { input, audio, music, cfg, isNetworkMatch, isHostPlayer } = opts;
  const {
    map, sim, local, combat, props, match, bots, npcs, throws,
    fx, hud, player, eco, cursor, pockets, hands, spectator, stats,
  } = rt;

  let crystalAmmoT = 0;
  local.onTick = () => {
    player.me.vel = sim.state.vel;
    player.me.quiet = local.input.crouch;
    player.me.crouched = local.input.crouch;
    sim.hasJetpack = eco.has('jetpack');
    sim.hasJetpackFuel = totalFuelAmmo(player.weapons) > 0;
    if (cfg.infiniteMoney && (!isNetworkMatch || isHostPlayer)) {
      match.wallet.cash = INFINITE_MONEY_BALANCE;
      match.wallet.crystal = INFINITE_MONEY_BALANCE;
    }
    if (!match.result) {
      if (!isNetworkMatch || isHostPlayer) {
        gameLog.setStage('tick:bots');
        bots.tick(TICK_DT);
        gameLog.setStage('tick:npcs');
        npcs.tick(TICK_DT);
      }
    }
    gameLog.setStage('tick:net');
    rt.netMatch?.tickHostClients(TICK_DT);
    rt.netMatch?.onLocalTick();
    gameLog.setStage('tick:throws');
    throws.tick(TICK_DT);
    if (!isNetworkMatch || isHostPlayer) {
      gameLog.setStage('tick:props');
      props.tick(TICK_DT);
    }
    gameLog.setStage('tick:player');
    player.tick(!hands.tool && !cursor.active && !spectator.active && input.locked && input.down('Mouse0'));
    gameLog.setStage('tick:match');
    match.tick(TICK_DT, sim.state.pos, player.me.alive);
    if ((!isNetworkMatch || isHostPlayer) && !match.result) {
      match.checkCoopEliminated(player.me.alive);
    }
    if (!isNetworkMatch || isHostPlayer) {
      crystalAmmoT -= TICK_DT;
      if (crystalAmmoT <= 0 && player.me.alive) {
        const ownBed = match.bed(sim.team.id);
        if (ownBed.alive && sim.state.pos.distanceTo(ownBed.pos) < CRYSTAL_ZONE_RADIUS) {
          crystalAmmoT = CRYSTAL_AMMO_INTERVAL;
          if (refillAmmo(player.weapons, CRYSTAL_AMMO_FRAC)) {
            audio.pickup();
            hud.toast('Патроны пополнены у кристалла', '#ffe082', 0.9);
          }
        } else {
          crystalAmmoT = 0.25;
        }
      }
    }
  };

  local.onEvent = (e) => {
    if (e.type === 'land') { if (player.me.alive) combat.fall(player.me, e.speed); return; }
    if (e.type === 'splash') { audio.splash(); fx.waterSplash(e.pos, e.speed); return; }
    if (e.type === 'jetpackFuel') { consumeJetpackFuel(player.weapons, 1); return; }
    if (e.type === 'jetpackExplode') {
      if (isNetworkMatch && !isHostPlayer) return; // Host authoritatively resolves jetpack overheat explosions
      audio.explosion();
      fx.handle({ type: 'explode', pos: e.pos.clone(), radius: JETPACK.explodeRadius });
      hud.toast('Перегрев ранца! Взрыв!', '#ff7050', 2.2);
      const selfDmg = (player.me.maxHp ?? MAX_HP) * JETPACK.explodeSelfFrac;
      combat.damage(player.me, selfDmg, 0, false, e.pos, { raw: true, noPush: true, cause: 'jetpack', weapon: 'jetpack' });
      combat.triggerExplosion(e.pos, 0, player.me.team, JETPACK.explodeRadius, JETPACK.explodeDamageOther, 12, 60, 0, true, 'jetpack', e.pos);
      return;
    }
    if (e.type === 'gravity') {
      const face = faceByUp(map, upOf(sim.state.frame));
      if (!face?.team) hud.toast('Гравитация: нейтральная грань', '#e8e2d0');
      else {
        const t = getTeam(face.team as TeamId);
        hud.toast(`Гравитация: ${t.name}`, teamHex(t.color));
      }
    } else if (e.type === 'respawn' && e.reason === 'manual') player.reset();
    else if (e.type === 'respawn' && e.reason === 'void') {
      if (isNetworkMatch && !isHostPlayer) return;
      if (player.death) return;
      stats.deaths++;
      pockets.spill(sim.state.pos, upOf(sim.state.frame), true);
      player.die('void', undefined, undefined, false, !match.bed(sim.team.id).alive);
      music.playDeathMusic();
    } else if (e.type === 'hook') {
      if (e.what === 'attach') audio.hookBite(sim.hook ? sim.hook.anchor.distanceTo(sim.state.pos) : 0);
      else if (e.what === 'release') audio.hookRelease();
    }
  };
}

/** Exposes `window.__game` handle for E2E tests and diagnostic scripts. */
export function createDebugHandle(rt: MatchRuntime, opts: MatchSessionOptions, reusedBackdrop: boolean): Record<string, unknown> {
  const { gfx, input, audio, music } = opts;
  const { renderer, scene, camera } = gfx;
  const {
    sim, local, combat, props, deathScreen, player, fx, blocks, build, match, bots, npcs, map, hud,
    eco, pockets, pickups, ui, hands, throws, cursor, npcView, ambient, ambience, spectator, intro,
  } = rt;

  return {
    sim, local, input, camera, renderer, scene, gfx, combat, props, deathScreen, weapons: player.weapons, fx,
    blocks, build, match, bots, npcs, map, hud, icon, eco, pockets, pickups, ui, hands, throws, cursor, player,
    npcView, ambient, ambience, audio, spectator, music, reusedBackdrop, ready: true,
    shoot(ticks = 1, weapon?: WeaponId) {
      if (weapon) player.pendingSelect = weapon;
      player.forceFire = ticks;
    },
    play() { input.setLocked(true); },
    skipIntro() { intro.skip(); },
    look(yaw: number, pitch: number) { input.yaw = yaw; input.pitch = pitch; },
  };
}
