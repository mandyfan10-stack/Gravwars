import type { BotManager } from '../shared/bots';
import { BED_HP, Match } from '../shared/match';
import { getTeam, TeamId } from '../shared/teams';
import { teamHex } from './hud';
import type { SpectatorHumanTarget } from './spectatorDirector';

/** Manages the spectator overlay DOM: mode banner, target title/subtitle, and clickable team chips bar. */
export class SpectatorHud {
  private readonly hudEl: HTMLElement;
  private readonly modeBadgeEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly teamsBarEl: HTMLElement | null;
  private htmlKey = '';

  constructor() {
    this.hudEl = document.getElementById('spectator-hud')!;
    this.modeBadgeEl = document.getElementById('spec-mode-badge')!;
    this.titleEl = document.getElementById('spec-title')!;
    this.subEl = document.getElementById('spec-sub')!;
    this.teamsBarEl = document.getElementById('spec-teams-bar');
  }

  setActive(active: boolean) {
    document.body.classList.toggle('spectating', active);
    this.hudEl.hidden = !active;
  }

  setVisible(visible: boolean) {
    this.hudEl.hidden = !visible;
  }

  invalidate() {
    this.htmlKey = '';
  }

  renderBanner(mode: string, badge: string, titleHtml: string, subText: string, accent: string) {
    const key = `${mode}|${badge}|${titleHtml}|${subText}|${accent}`;
    if (key === this.htmlKey) return;
    this.htmlKey = key;
    this.modeBadgeEl.textContent = badge;
    this.modeBadgeEl.style.setProperty('--spec-c', accent);
    this.titleEl.innerHTML = titleHtml;
    this.subEl.textContent = subText;
  }

  updateTeamsBar(
    match: Match,
    bots: BotManager,
    humans: SpectatorHumanTarget[],
    activeTeam: TeamId | undefined,
    onSelectTeam: (team: TeamId) => void,
  ) {
    if (!this.teamsBarEl) return;
    let html = '';
    for (const bed of match.beds) {
      const t = getTeam(bed.team);
      const livingBots = bots.bots.filter((b) => b.team === bed.team && b.target.alive && !b.out).length;
      const totalBots = bots.bots.filter((b) => b.team === bed.team).length;
      const livingHumans = humans.filter((h) => h.team === bed.team && h.alive).length;
      const totalHumans = humans.filter((h) => h.team === bed.team).length;
      const living = livingBots + livingHumans;
      const total = totalBots + totalHumans;
      const isOut = !bed.alive && living === 0;
      const isActive = activeTeam === bed.team;
      const color = teamHex(t.color);
      const maxHp = bed.maxHp ?? BED_HP;
      const bedText = !bed.alive
        ? '❌ Разрушен'
        : bed.invulnT > 0
        ? `💥 ${Math.ceil(bed.invulnT)}с`
        : `💎 ${Math.min(100, Math.ceil((bed.hp / maxHp) * 100))}%`;
      html += `<div class="spec-team-chip ${isActive ? 'active' : ''} ${isOut ? 'out' : ''}" style="--chip-c:${color}" data-team="${bed.team}">
        <span class="dot"></span>
        <span>${t.name}</span>
        <span class="bed-status">${bedText}</span>
        <span style="opacity:0.75">👥${living}/${total}</span>
      </div>`;
    }
    if (this.teamsBarEl.innerHTML !== html) {
      this.teamsBarEl.innerHTML = html;
      this.teamsBarEl.querySelectorAll('.spec-team-chip').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const team = (el as HTMLElement).dataset.team as TeamId;
          if (team) onSelectTeam(team);
        });
      });
    }
  }
}
