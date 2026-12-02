import { FogExp2, Quaternion, Vector3 } from 'three';
import { BlockSystem } from '../shared/blocks';
import { BotManager, DIFFICULTY_LABEL } from '../shared/bots';
import { Combat } from '../shared/combat';
import { Economy, Pickups } from '../shared/economy';
import { activeTeams, applyMatchRules, botRoster, humanTeams, playerTeam } from '../shared/lobby';
import { generateMap } from '../shared/map';
import { Match } from '../shared/match';
import { upOf } from '../shared/math';
import { NpcManager } from '../shared/npcs';
import { buildPhysicsWorld } from '../shared/physics';
import { Props } from '../shared/props';
import { PlayerSim } from '../shared/sim';
import { Throws } from '../shared/throwables';
import { WEAPONS } from '../shared/weapons';
import { Ambience, Area } from './ambience';
import { BlockController } from './blockController';
import { Cursor } from './cursor';
import { DeathScreen } from './deathScreen';
import { createDebugGui } from './debugGui';
import { GrenadeWarn } from './grenadeWarn';
import { Guide } from './guide';
import { Hands } from './hands';
import { Hud } from './hud';
import { Intro } from './intro';
import { InventoryUi } from './inventoryUi';
import { canUseDebugControls, createKeyHandler } from './keybinds';
import { LocalPlayer } from './localPlayer';
import { gameLog } from './logger';
import { MatchUi } from './matchUi';
import { backdropKey, BuiltWorld } from './menuBackdrop';
import { NetMatchController } from './net/netMatch';
import { RemotePlayerManager } from './net/remotePlayerManager';
import { PlayerCombat } from './playerCombat';
import { Pockets } from './pockets';
import { BotView } from './render/botView';
import { Fx } from './render/fx';
import { GeneratorView } from './render/generatorView';
import { GravityGizmo } from './render/gizmo';
import { HookView } from './render/hookView';
import { KeeperView } from './render/keeperView';
import { buildMapView } from './render/mapView';
import { NpcView } from './render/npcView';
import { OutlineSystem } from './render/outline';
import { FishingView, PickupView, ThrownView } from './render/pickupView';
import { buildPropView } from './render/propView';
import { ViewModel } from './render/viewmodel';
import { disposeMatchRuntime } from './session/dispose';
import { doorBehind, MatchFrameLoop } from './session/frameUpdater';
import type { MatchRuntime, MatchSessionOptions } from './session/types';
import { bindLocalPlayerLoop, createDebugHandle, wireMatchCallbacks } from './session/wiring';
import { SpectatorController } from './spectator';
import { MatchStats } from './stats';

export type { MatchSessionOptions };

/** Seconds of the start flight: from above the base into the player's eyes. */
const INTRO_LENGTH = 2.6;

/**
 * Self-contained live match runtime (simulation, rendering, HUD, network sync, and frame loop)
 * with explicit `dispose()` so matches can exit and restart in-process without reloading the page.
 */
export class MatchSession {
  readonly viewModel: ViewModel;
  readonly spectator: SpectatorController;
  readonly sim: PlayerSim;
  readonly netMatch: NetMatchController | null;
  readonly worldKey: string;
  readonly statsHtml: () => string;

  private readonly rt: MatchRuntime;
  private readonly frameLoop: MatchFrameLoop;

  constructor(private readonly opts: MatchSessionOptions, built: BuiltWorld | null, menuEye: { pos: Vector3; quat: Quaternion }) {
    const {
      R, assets, gfx, input, audio, chat, settings, toggles, cfg,
      startInSpectator, isNetworkMatch, isHostPlayer, myNetworkId, matchSeed,
      canonicalMapTeam, skipFortTeams, transport, applyToggles, onShowResult, onSpectateLabelChange,
    } = opts;
    const { renderer, scene, camera } = gfx;
    const mode = cfg.mode ?? 'standard';

    applyMatchRules(cfg.multipliers);
    const myTeam = playerTeam(cfg, myNetworkId) || playerTeam(cfg) || 'red';
    const mapTeam = isNetworkMatch ? canonicalMapTeam : myTeam;
    this.worldKey = backdropKey(matchSeed, mapTeam, activeTeams(cfg), mode);

    // --- simulation (shared with headless tests and dedicated server)
    const map = built?.map ?? generateMap(matchSeed, mapTeam, activeTeams(cfg), mode);
    gfx.setSunVisible(mode !== 'skirmish');
    const world = buildPhysicsWorld(R, map);
    const sim = (this.sim = new PlayerSim(R, world, map, myTeam));
    const combat = new Combat(R, world, map, [sim.mover.collider]);
    const blocks = new BlockSystem(R, world, sim.mover.collider);
    sim.gravity.blocks = () => blocks.floors;
    combat.onWorldDamage = (handle, damage) => { blocks.damageCollider(handle, damage); };
    combat.onExplosion = (pos, radius, damage) => blocks.explosion(pos, radius, damage);
    combat.materialOf = (handle) => blocks.byCollider(handle)?.material ?? null;
    const props = new Props(world, map);
    combat.props = props;
    const fortifySkip = isNetworkMatch ? (skipFortTeams.length ? skipFortTeams : humanTeams(cfg)) : undefined;
    const match = new Match(R, world, map, blocks, sim.team.id, sim.mover.collider, fortifySkip);
    match.attach(combat);
    const bots = new BotManager(R, world, map, combat, match, blocks, sim.team.id, 0, botRoster(cfg, startInSpectator && !isNetworkMatch));
    const pickups = new Pickups(R, world, map);
    bots.pickups = pickups;
    const npcs = new NpcManager(R, world, map, combat, pickups);
    const throws = new Throws(combat, pickups);
    blocks.characters.push(...npcs.colliders);

    // --- rendering
    const mapView = built?.mapView ?? buildMapView(map);
    const propView = built?.propView ?? buildPropView(map, assets);
    if (!built) scene.add(mapView.group, propView);
    mapView.group.visible = true;
    propView.visible = true;

    const fx = new Fx(scene);
    fx.ground = (pos, down) => {
      const hit = combat.rayWorld(pos, pos.clone().addScaledVector(down, 4));
      return hit ? { pos: pos.clone().addScaledVector(down, 4 * hit.t), normal: hit.normal } : null;
    };
    const viewModel = (this.viewModel = new ViewModel(sim.team.color, assets, sim.team.id));
    viewModel.environment = scene.environment;
    gfx.overlay.scene = viewModel.scene;
    gfx.overlay.camera = viewModel.camera;
    const outline = new OutlineSystem(settings.outline);
    gfx.xray.scene = outline.scene;
    gfx.xray.camera = camera;
    const gizmo = new GravityGizmo(map);

    // --- player, UI
    const hud = new Hud();
    hud.setPlayerTeam(sim.team.id);
    const player = new PlayerCombat(sim, combat, hud, fx, audio, viewModel);
    const botView = new BotView(scene, bots, assets);
    const remotePlayers = new RemotePlayerManager(scene, assets);
    const npcView = new NpcView(scene, npcs, assets);
    const build = new BlockController(sim, input, blocks, audio, hud, scene, sim.team.id);
    const eco = new Economy(match.wallet, blocks, player.weapons);
    eco.freeWeapons = map.mode === 'skirmish';
    const cursor = new Cursor(input);
    const ui = new MatchUi(match, eco, hud, audio, cursor);
    const pockets = new Pockets(eco, pickups, sim, player, hud, audio, map.ponds);
    const hands = new Hands(eco, player, build, pockets, throws, sim, audio, hud, viewModel, cursor);
    const invUi = new InventoryUi(eco, hands, cursor, audio, hud, sim, pickups);
    const hookView = new HookView(scene, sim);
    const deathScreen = new DeathScreen(combat);
    const pickupView = new PickupView(scene, pickups);
    const thrownView = new ThrownView(scene, throws);
    const grenadeWarn = new GrenadeWarn(combat);
    const fishingView = new FishingView(scene, pockets.fishing);
    const keepers = new KeeperView(scene, map, assets);
    const generators = new GeneratorView(scene, match);
    const guide = new Guide(match, bots, sim);

    this.spectator = new SpectatorController(
      input, combat, match, bots, () => this.netMatch?.getHumanSpectatorTargets() ?? [], npcs,
    );
    if (startInSpectator) {
      player.me.alive = false;
      player.me.guard = { t: Infinity, from: new Vector3() };
      const pIdx = combat.targets.indexOf(player.me);
      if (pIdx >= 0) combat.targets.splice(pIdx, 1);
      sim.state.noclip = true;
      this.spectator.enable('auto', camera.position, upOf(sim.state.frame));
      onSpectateLabelChange(true);
    }

    const stats = new MatchStats(match);
    const allies = bots.bots.filter((b) => b.team === myTeam);
    const alliesNow = () => allies.map((b, i) => ({
      name: `Бот ${i + 1}`, role: b.role === 'defend' ? 'защитник' : 'рейдер', status: b.status || '—',
      weapon: WEAPONS[b.weapons.current].name, cash: b.wallet.cash, alive: b.target.alive && !b.out,
    }));
    this.statsHtml = () => stats.teamsHtml(player.me.alive) + stats.alliesHtml(alliesNow()) + stats.personalHtml();

    const gui = createDebugGui(sim.cfg, sim.mover);
    const levels = [...new Set(Object.values(botRoster(cfg)).flat())];
    const botsLabel = !levels.length ? 'без ботов' : levels.length === 1 ? `боты: ${DIFFICULTY_LABEL[levels[0]].toLowerCase()}` : 'боты: разные';

    const local = new LocalPlayer(sim, input);

    const keys = createKeyHandler({
      input, sim, local, build, player, ui, inv: invUi, hands, pockets,
      nearShop: () => match.nearShop(sim.state.pos), camera, hud, toggles, applyToggles, gui,
      allowDebug: canUseDebugControls(mode, isNetworkMatch, import.meta.env.DEV),
      onOpenChat: () => chat.openMatchInput(),
    });

    const ambient: Area = { base: 0, forest: 0, park: 0, city: 0, water: 0 };
    const ambience = new Ambience(audio);

    // --- intro flight
    local.applyCamera(camera);
    const eye = { pos: camera.position.clone(), quat: camera.quaternion.clone() };
    const intro = new Intro(eye, upOf(sim.state.frame), built ? INTRO_LENGTH + 1.2 : INTRO_LENGTH + 0.4, {
      start: built ? menuEye : undefined, door: doorBehind(map, myTeam, eye) ?? undefined,
    });
    if (startInSpectator) intro.skip();
    else audio.whoosh();

    const baseFogDensity = (scene.fog as FogExp2).density;

    const rt: MatchRuntime = (this.rt = {
      world, map, mapView, propView, sim, local, combat, blocks, props, match, bots, pickups, npcs, throws,
      fx, viewModel, outline, gizmo, hud, player, botView, remotePlayers, npcView, build, eco, cursor, ui,
      pockets, hands, invUi, hookView, deathScreen, pickupView, thrownView, grenadeWarn, fishingView, keepers,
      generators, guide, spectator: this.spectator, stats, gui, keys, netMatch: null, ambient,
      ambience, intro, eye, baseFogDensity, myTeam, botsLabel, statsHtml: this.statsHtml,
      debugHandle: {}, disposed: false,
    });
    Object.assign(rt.debugHandle, createDebugHandle(rt, opts, !!built));
    (window as unknown as Record<string, unknown>).__game = rt.debugHandle;

    wireMatchCallbacks(rt, opts);
    this.netMatch = rt.netMatch = isNetworkMatch && transport
      ? new NetMatchController({
          transport, lobby: cfg, isHost: isHostPlayer, myId: myNetworkId || (isHostPlayer ? 'host' : transport.myId),
          R, world, map, sim, local, combat, blocks, props, match, bots, npcs, throws, pickups,
          eco, pockets, player, hands, build, ui, invUi, stats, hud, fx, audio, mapView, remotePlayers, camera,
          onHostDisconnect: () => {
            if (document.pointerLockElement) document.exitPointerLock();
            else input.setLocked(false);
            onShowResult('Соединение с хостом потеряно');
            hud.toast('Хост отключился — матч прерван', '#ff8080', 5);
          },
          onChat: (sender, text, team) => chat.pushMatchMessage(sender, text, team),
        })
      : null;
    bindLocalPlayerLoop(rt, opts);

    gameLog.setStage('prewarm-shaders');
    if (!navigator.webdriver) {
      try {
        renderer.compile(scene, camera);
        renderer.compile(outline.scene, camera);
        renderer.compile(viewModel.scene, viewModel.camera);
      } catch (err) {
        gameLog.error('prewarm', err);
      }
    }
    gameLog.setStage('match-ready', { mode: startInSpectator ? 'spectator' : 'play' });
    document.body.classList.remove('building');
    gfx.updateLighting(local.renderFrame);

    this.frameLoop = new MatchFrameLoop(rt, opts);
    this.frameLoop.start();
  }

  toggleSpectate(): boolean {
    if (this.spectator.active) {
      const { combat, player, sim, local, match, hud } = this.rt;
      // Only a spectator who started without a body needs to spawn into the match.
      if (!combat.targets.includes(player.me)) {
        if (!match.ownBedAlive || match.result) {
          hud.toast(match.result ? 'Матч уже завершён' : 'Кристалл команды разрушен — возродиться нельзя', '#ff8080', 2.4);
          return true;
        }
        combat.targets.push(player.me);
        sim.state.noclip = false;
        sim.respawn('manual');
        local.drainEvents();
      }
      this.spectator.disable();
      return false;
    }
    this.spectator.enable('auto', this.opts.gfx.camera.position, upOf(this.sim.state.frame));
    return true;
  }

  /**
   * Release all match resources (RAF, listeners, Rapier world, Three.js scene objects, HUD DOM, lil-gui).
   * When `preserveWorld` is true, keeps `mapView`/`propView` attached so `MenuBackdrop` can orbit them smoothly.
   */
  dispose(preserveWorld = false): BuiltWorld | null {
    if (this.rt.disposed) return null;
    this.rt.disposed = true;
    this.frameLoop.stop();
    return disposeMatchRuntime(this.rt, this.opts, preserveWorld);
  }
}
