import type { FogExp2 } from 'three';
import { BuiltWorld, freeSceneObject } from '../menuBackdrop';
import type { MatchRuntime, MatchSessionOptions } from './types';

/**
 * Releases all match resources (listeners, Rapier world, Three.js scene objects, HUD DOM, lil-gui).
 * When `preserveWorld` is true, keeps `mapView`/`propView` attached so `MenuBackdrop` can orbit them smoothly.
 */
export function disposeMatchRuntime(
  rt: MatchRuntime,
  opts: MatchSessionOptions,
  preserveWorld: boolean,
): BuiltWorld | null {
  const { gfx, input, audio, chat, baseSceneChildren } = opts;

  if (rt.spectator.active) rt.spectator.disable();
  rt.invUi.close();
  if (rt.ui.shopOpen) rt.ui.toggleShop();
  rt.keys.dispose();
  rt.gui.destroy();

  audio.loop('wind', 0);
  audio.loop('scrape', 0);
  audio.loop('jetpack', 0);

  input.mouseHooks.length = 0;
  input.onWheel = () => false;
  input.typing = false;
  chat.onSendMatch = undefined;
  chat.clearMatch();

  // Reset HUD & transient DOM elements
  for (const id of ['markers', 'feed', 'result', 'toast', 'prompt', 'objective']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  for (const id of ['scoreboard', 'shop', 'inv', 'build-radial', 'cursor', 'intro-cap', 'spectator-hud', 'jetpack-center', 'zone-badge', 'guard', 'armor-badge', 'jp-row']) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
  const buildHud = document.getElementById('build-hud');
  if (buildHud) buildHud.style.display = 'none';
  const speedEl = document.getElementById('speedlines');
  if (speedEl) { speedEl.style.opacity = '0'; speedEl.style.transform = ''; }
  const resultEl = document.getElementById('result');
  if (resultEl) resultEl.className = '';
  document.body.classList.remove('spectating', 'playing', 'intro', 'dead', 'debug', 'building');
  document.getElementById('hud')?.setAttribute('style', '');

  // Detach overlays & restore fog
  gfx.overlay.enabled = false;
  gfx.overlay.scene = null;
  gfx.overlay.camera = null;
  gfx.xray.scene = null;
  gfx.xray.camera = null;
  (gfx.scene.fog as FogExp2).density = rt.baseFogDensity;

  // Free Three.js GPU buffers, per-match materials, and textures
  for (const child of [...gfx.scene.children]) {
    if (baseSceneChildren.has(child)) continue;
    if (preserveWorld && (child === rt.mapView.group || child === rt.propView)) continue;
    gfx.scene.remove(child);
    freeSceneObject(child);
  }
  rt.fx.dispose();
  freeSceneObject(rt.viewModel.scene);
  rt.outline.dispose();
  rt.gizmo.dispose();

  // Free Rapier WASM physics world
  try { rt.world.free(); } catch {}

  const win = window as unknown as Record<string, unknown>;
  if (win.__game === rt.debugHandle) delete win.__game;

  if (preserveWorld) {
    rt.mapView.group.visible = true;
    rt.propView.visible = true;
    return { map: rt.map, mapView: rt.mapView, propView: rt.propView as unknown as BuiltWorld['propView'] };
  }
  return null;
}
