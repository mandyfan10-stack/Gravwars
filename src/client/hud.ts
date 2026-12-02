import { Vector3 } from 'three';
import { HU } from '../shared/constants';
import { STAMINA } from '../shared/movement';
import { HOOK, PlayerSim } from '../shared/sim';
import { ITEMS } from '../shared/economy';
import { hasActiveReloadZone, isGun, reloadProgressOf, WEAPONS, WeaponState } from '../shared/weapons';
import { faceByUp } from '../shared/map';
import { getTeam, TeamId } from '../shared/teams';
import { icon, IconName } from './icons';
import type { ViewTool } from './render/viewmodel';

const $ = (id: string) => document.getElementById(id)!;
const _down = new Vector3();
const _up = new Vector3();

export class Hud {
  constructor() {
    document.querySelector('#hp .hp-ic')!.innerHTML = icon('heart');
    document.querySelector('#kick .k-ic')!.innerHTML = icon('kick');
    document.querySelector('#wind .wind-ic')!.innerHTML = icon('wind');
  }

  private speed = $('speed-val');
  private gravDot = $('grav-dot');
  private gravName = $('grav-name');
  private info = $('info');
  private toastEl = $('toast');
  private toastTimer = 0;
  private fps = 60;
  private lastTeam = '';

  private hpVal = $('hp-val');
  private hpBar = $('hp-bar');
  private armorBadge = $('armor-badge');
  private jpRow = $('jp-row');
  private jpLabel = $('jp-label');
  private jpBar = $('jp-bar');
  private jpCenter = document.getElementById('jetpack-center');
  private jpCenterState = document.getElementById('jp-center-state');
  private jpCenterFuel = document.getElementById('jp-center-fuel');
  private jpCenterBar = document.getElementById('jp-center-bar');
  private zoneBadge = document.getElementById('zone-badge');
  private reloadSvg = document.getElementById('reload-ring') as unknown as SVGSVGElement;
  private reloadZoneCircle = document.querySelector('#reload-ring .zone') as SVGCircleElement;
  private reloadProgCircle = document.querySelector('#reload-ring .prog') as SVGCircleElement;
  private stEl = $('st');
  private stBar = $('st-bar');
  private guardEl = $('guard');
  private wName = $('weapon-name');
  private ammo = $('ammo');
  private windArrow = $('wind-arrow');
  private windVal = $('wind-val');
  private hit = $('hitmarker');
  private hurtEl = $('hurt');
  private feed = $('feed');

  /** Publishes the local player's team colour to CSS (`--team-c`) for HUD / inventory highlights. */
  setPlayerTeam(team: TeamId) {
    document.documentElement.style.setProperty('--team-c', teamHex(getTeam(team).color));
  }
  private hitT = 0;
  private hurtT = 0;
  private lastGuardKey: number | null | undefined = undefined;
  private lastHpVal = '';
  private lastHpPct = '';
  private lastHpBg = '';
  private lastArmor: boolean | null = null;
  private lastJpShow: boolean | null = null;
  private lastJpKey = '';
  private lastZone: boolean | null = null;
  private lastReloadShow: boolean | null = null;
  private lastReloadKey = '';
  private lastWName = '';
  private lastAmmoHtml = '';
  private lastWindKey = '';
  private lastCrossGun: boolean | null = null;
  private lastCrossGap = '';
  private lastSpeed = '';
  private lastStWidth = '';
  private lastStDry: boolean | null = null;
  private lastStFull: boolean | null = null;
  private lastInfo = '';
  private lastHurt = '';

  /** Spawn protection indicator (seconds left, or null = none). */
  setGuard(t: number | null) {
    const key = t === null ? null : Math.ceil(t);
    if (key === this.lastGuardKey) return;
    this.lastGuardKey = key;
    this.guardEl.hidden = key === null;
    if (key !== null) this.guardEl.textContent = `Защита после спавна · ${key}`;
  }

  setHp(hp: number, maxHp = 100) {
    const val = String(Math.ceil(hp));
    if (val !== this.lastHpVal) {
      this.lastHpVal = val;
      this.hpVal.textContent = val;
    }
    const pctNum = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    const pct = `${pctNum.toFixed(1)}%`;
    if (pct !== this.lastHpPct) {
      this.lastHpPct = pct;
      this.hpBar.style.width = pct;
    }
    const bg = pctNum > 50 ? 'var(--hp)' : pctNum > 25 ? '#ffc94a' : '#ff5a5a';
    if (bg !== this.lastHpBg) {
      this.lastHpBg = bg;
      this.hpBar.style.background = bg;
    }
  }

  /** Armor vest badge near HP bar. */
  setArmor(hasArmor: boolean) {
    if (hasArmor === this.lastArmor) return;
    this.lastArmor = hasArmor;
    this.armorBadge.hidden = !hasArmor;
    if (hasArmor && !this.armorBadge.innerHTML) {
      this.armorBadge.innerHTML = `${icon('armor')}<span>Бронежилет</span>`;
    }
  }

  /** Jetpack heat/fuel HUD bar (shown strictly while flying with the jetpack). */
  setJetpack(owned: boolean, active: boolean, heatRatio: number, fuel: number, overheatCd = 0) {
    const show = owned && active;
    if (show !== this.lastJpShow) {
      this.lastJpShow = show;
      this.jpRow.hidden = !show;
      if (this.jpCenter) this.jpCenter.hidden = !show;
    }
    if (!show) return;
    const hot = heatRatio > 0.72 || overheatCd > 0;
    const pct = `${Math.max(0, Math.min(100, (overheatCd > 0 ? 1 : heatRatio) * 100)).toFixed(1)}%`;
    const overSec = overheatCd > 0 ? Math.ceil(overheatCd) : 0;
    const key = `${hot ? 1 : 0}|${active ? 1 : 0}|${pct}|${fuel}|${overSec}`;
    if (key === this.lastJpKey) return;
    this.lastJpKey = key;
    this.jpRow.classList.toggle('hot', hot);
    this.jpRow.classList.toggle('flying', active);
    this.jpLabel.textContent = active ? `Ранец · ${fuel}` : `Ранец (${fuel})`;
    this.jpBar.style.width = pct;
    if (this.jpCenter) {
      this.jpCenter.classList.toggle('flying', active);
      this.jpCenter.classList.toggle('hot', hot);
      this.jpCenter.classList.toggle('overheat', overSec > 0);
      if (this.jpCenterBar) this.jpCenterBar.style.width = pct;
      if (this.jpCenterFuel) this.jpCenterFuel.textContent = `${fuel} пат.`;
      if (this.jpCenterState) {
        this.jpCenterState.textContent = overSec > 0
          ? `ПЕРЕГРЕВ · ${overSec}с`
          : active ? 'ПОЛЁТ' : 'РАНЕЦ';
      }
    }
  }

  /** Shows badge when standing inside own team's crystal regen & ammo zone. */
  setCrystalZone(active: boolean) {
    if (active === this.lastZone) return;
    this.lastZone = active;
    if (this.zoneBadge) this.zoneBadge.hidden = !active;
  }

  /** Active reload progress ring around crosshair (green sweet spot 60..90%, green/red feedback). */
  setReload(ws: WeaponState) {
    const show = ws.reloadT > 0 || ws.reloadFlashT > 0;
    if (show !== this.lastReloadShow) {
      this.lastReloadShow = show;
      this.reloadSvg.toggleAttribute('hidden', !show);
    }
    if (!show) return;
    const C = 2 * Math.PI * 24;
    const p = ws.reloadT > 0 ? reloadProgressOf(ws) : 1;
    const prog = `${(p * C).toFixed(2)} ${C.toFixed(2)}`;
    const showZone = ws.reloadT > 0 && ws.reloadStatus === 'ready' && ws.reloadZoneWidth > 0 && hasActiveReloadZone(ws.current);
    const key = `${prog}|${showZone ? 1 : 0}|${ws.reloadZoneWidth}|${ws.reloadZoneStart}|${ws.reloadStatus}`;
    if (key === this.lastReloadKey) return;
    this.lastReloadKey = key;
    this.reloadProgCircle.style.strokeDasharray = prog;
    this.reloadZoneCircle.style.display = showZone ? '' : 'none';
    if (showZone) {
      this.reloadZoneCircle.style.strokeDasharray = `${(ws.reloadZoneWidth * C).toFixed(2)} ${C.toFixed(2)}`;
      this.reloadZoneCircle.style.strokeDashoffset = `${(-ws.reloadZoneStart * C).toFixed(2)}`;
    }
    this.reloadSvg.classList.toggle('ok', ws.reloadStatus === 'success');
    this.reloadSvg.classList.toggle('fail', ws.reloadStatus === 'fail');
  }

  private readonly weaponIc = document.getElementById('weapon-ic')!;
  private iconKey = '';

  /** Weapon / ammo panel: what is in the hands. `items`: pocket counts (for an item in hand). */
  setWeapon(ws: WeaponState, tool: ViewTool, items: Record<string, number>) {
    this.setReload(ws);
    const active = tool ?? ws.current;
    if (active !== this.iconKey) {
      this.iconKey = active;
      const ic: Record<string, IconName> = {
        fists: 'fist', pistol: 'pistol', revolver: 'revolver', shotgun: 'shotgun', rifle: 'rifle', crossbow: 'crossbow', rocket: 'rocket', grenade: 'grenade', shotgun_shell: 'shotgun', build: 'shovel', hook: 'hook',
        rod: 'rod', apple: 'apple', bottle: 'bottle', fish: 'fish', medkit: 'heart',
      };
      this.weaponIc.innerHTML = icon(ic[active]);
    }
    let wName: string;
    let ammoHtml: string;
    if (tool && tool in ITEMS) {
      const it = ITEMS[tool as keyof typeof ITEMS];
      wName = it.name;
      const hint = tool === 'medkit' ? 'ЛКМ — вылечиться' : tool === 'apple' ? 'Зажать ЛКМ (1 с) — съесть' : it.heal ? 'ЛКМ — съесть' : 'ЛКМ — бросить';
      ammoHtml = `${items[tool] ?? 0}<small> ${hint}</small>`;
    } else if (tool === 'build') {
      wName = 'Строительство';
      ammoHtml = '<small>ЛКМ — строить</small>';
    } else if (tool === 'rod') {
      wName = 'Удочка';
      ammoHtml = '<small>ЛКМ — забросить в пруд</small>';
    } else if (tool === 'hook') {
      wName = 'Крюк-кошка';
      ammoHtml = `<small>ЛКМ — крюк (${HOOK.range} м) / отпустить</small>`;
    } else {
      const w = ws.current;
      const def = WEAPONS[w];
      wName = def.name;
      if (w === 'fists') ammoHtml = '<small>ЛКМ — удар</small>';
      else if (w === 'crossbow') {
        const total = ws.ammo.crossbow + ws.reserve.crossbow;
        if (ws.reloadT > 0) {
          ammoHtml = `<span class="reload">перезарядка ${ws.reloadT.toFixed(1)} с…</span>`;
        } else if (ws.chargeT > 0) {
          const lvl = Math.min(3, Math.floor(ws.chargeT));
          ammoHtml = `<span style="color:#66f7ff">Ур. ${lvl}</span><small> · ${total}</small>`;
        } else {
          ammoHtml = `<span class="${total === 0 ? 'empty' : ''}">${total}</span><small> · ПКМ зум</small>`;
        }
      } else if (isGun(w)) {
        if (ws.reloadT > 0) {
          const hint = ws.reloadStatus === 'ready' ? ' · [R] в зелёной зоне!'
            : ws.reloadStatus === 'fail' ? ' · замедлено!' : '';
          ammoHtml = `<span class="reload">перезарядка${hint}</span>`;
        } else {
          const extra = w === 'revolver' ? ' <small>· ПКМ крутить</small>'
            : ws.reloadLockout > 0 ? ` <small style="color:#ff8080">КД быстр. ${Math.ceil(ws.reloadLockout)}с</small>` : '';
          ammoHtml = `<span class="${ws.ammo[w] === 0 ? 'empty' : ''}">${ws.ammo[w]}</span><small>/${ws.reserve[w]}</small>${extra}`;
        }
      } else {
        ammoHtml = `<div class="pips">${'<i></i>'.repeat(ws.ammo.grenade)}${'<i class="empty"></i>'.repeat(def.mag - ws.ammo.grenade)}</div>`;
      }
    }
    if (wName !== this.lastWName) { this.lastWName = wName; this.wName.textContent = wName; }
    if (ammoHtml !== this.lastAmmoHtml) { this.lastAmmoHtml = ammoHtml; this.ammo.innerHTML = ammoHtml; }
  }

  private readonly kickEl = $('kick');
  private readonly kickBar = $('kick').querySelector('i')!;
  private kickKey = -1;
  /** Kick (V) readiness: 0 = ready, else the share of the cooldown left. */
  setKick(left: number) {
    const k = Math.round(left * 50);
    if (k === this.kickKey) return;
    this.kickKey = k;
    this.kickEl.classList.toggle('cd', left > 0);
    this.kickBar.style.width = `${((1 - left) * 100).toFixed(0)}%`;
  }

  /** angle: radians, 0 = blowing forward (away from you), positive = to the right. */
  setWind(angle: number, strength: number, vertical: number) {
    const aQ = Math.round(angle * 100) / 100;
    const sStr = strength.toFixed(1);
    const arrow = Math.abs(vertical) > 0.5 ? (vertical > 0 ? ' ↑' : ' ↓') : '';
    const key = `${aQ}|${sStr}|${arrow}`;
    if (key === this.lastWindKey) return;
    this.lastWindKey = key;
    const k = Math.min(strength / 7, 1);
    this.windArrow.style.transform = `rotate(${aQ}rad) scale(${(0.6 + k * 0.6).toFixed(3)})`;
    this.windArrow.style.opacity = (0.35 + k * 0.65).toFixed(3);
    this.windVal.textContent = `${sStr}${arrow}`;
  }

  hitmarker(kill: boolean, head: boolean) {
    this.hit.className = kill ? 'show kill' : head ? 'show head' : 'show';
    this.hitT = kill ? 0.35 : 0.15;
  }

  hurt(amount: number) {
    this.hurtT = Math.min(1, this.hurtT + amount / 40);
  }

  private readonly cross = document.getElementById('crosshair')!;
  private crossGap = 6;
  /** Spread ticks around the crosshair: `cone` rad at this vertical FOV (deg); null hides them. */
  setSpread(cone: number | null, fovDeg: number) {
    const gun = cone !== null;
    if (gun !== this.lastCrossGun) {
      this.lastCrossGun = gun;
      this.cross.classList.toggle('gun', gun);
    }
    if (cone === null) return;
    const px = Math.tan(cone) / Math.tan((fovDeg * Math.PI) / 360) * (window.innerHeight / 2);
    // ease, so the ticks breathe instead of jumping
    this.crossGap += (Math.max(3, px) - this.crossGap) * 0.35;
    const gap = `${this.crossGap.toFixed(1)}px`;
    if (gap !== this.lastCrossGap) {
      this.lastCrossGap = gap;
      this.cross.style.setProperty('--gap', gap);
    }
  }

  killfeed(html: string) {
    const el = document.createElement('div');
    el.innerHTML = html;
    this.feed.prepend(el);
    setTimeout(() => el.remove(), 5000);
    while (this.feed.children.length > 5) this.feed.lastChild!.remove();
  }

  toast(text: string, color = '#fff', time = 1.6) {
    this.toastEl.textContent = text;
    this.toastEl.style.setProperty('--c', color);
    this.toastEl.classList.add('show');
    this.toastTimer = time;
  }

  update(dt: number, sim: PlayerSim, extra: string) {
    this.fps += (1 / Math.max(dt, 1e-4) - this.fps) * 0.05;
    const s = sim.state;
    _up.set(0, 1, 0).applyQuaternion(s.frame);
    const vUp = s.vel.dot(_up);
    const planar = _down.copy(s.vel).addScaledVector(_up, -vUp).length();
    const spdStr = String(Math.round(planar / HU));
    if (spdStr !== this.lastSpeed) {
      this.lastSpeed = spdStr;
      this.speed.textContent = spdStr;
    }
    // the face whose gravity you have: a team's base or a neutral city
    const face = faceByUp(sim.map, _up);
    const team = face?.team ? getTeam(face.team as TeamId) : null;
    const id = face?.id ?? '';
    if (id !== this.lastTeam) {
      this.lastTeam = id;
      this.gravDot.style.color = team ? '#' + team.color.toString(16).padStart(6, '0') : '#e8e2d0';
      this.gravName.textContent = `Гравитация: ${team ? team.name : 'нейтральная грань'}`;
    }
    // sprint stamina: hidden while full
    const st = s.stamina / STAMINA.max;
    const stWidth = `${(st * 100).toFixed(1)}%`;
    if (stWidth !== this.lastStWidth) { this.lastStWidth = stWidth; this.stBar.style.width = stWidth; }
    if (s.exhausted !== this.lastStDry) { this.lastStDry = s.exhausted; this.stBar.classList.toggle('dry', s.exhausted); }
    const stFull = st >= 0.999;
    if (stFull !== this.lastStFull) { this.lastStFull = stFull; this.stEl.classList.toggle('full', stFull); }
    const infoStr =
      `${Math.round(this.fps)} fps\n` +
      `${s.noclip ? 'NOCLIP' : s.onGround ? 'на земле' : 'в воздухе'}\n` +
      `верт. ${(vUp / HU).toFixed(0)} u/s\n` + extra;
    if (infoStr !== this.lastInfo) {
      this.lastInfo = infoStr;
      this.info.textContent = infoStr;
    }
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0) this.hit.className = '';
    }
    this.hurtT = Math.max(0, this.hurtT - dt * 1.2);
    const hurtStr = this.hurtT > 0.001 ? this.hurtT.toFixed(3) : '0';
    if (hurtStr !== this.lastHurt) {
      this.lastHurt = hurtStr;
      this.hurtEl.style.opacity = hurtStr;
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }
}

export function teamHex(color: number) {
  return '#' + color.toString(16).padStart(6, '0');
}