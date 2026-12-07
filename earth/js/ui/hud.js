/**
 * 左上角写实克制 HUD 模块 (js/ui/hud.js)
 * - 纯色半透明底（不使用 backdrop-filter）
 * - 等宽数字 (font-variant-numeric: tabular-nums)，250ms 刷新一次防抖动
 * - 仅展示真实可溯源数据：标题「此时此刻」、本地时间、视角中心经纬度、缩放倍数、控制状态、太阳直射点经纬度、月相
 */
import { formatLatLonZh } from '../astro.js';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatLocalTime(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export class HudView {
  constructor(rootEl) {
    this.rootEl = rootEl;
    this.elTime = rootEl.querySelector('[data-hud="time"]');
    this.elViewCoord = rootEl.querySelector('[data-hud="view-coord"]');
    this.elZoom = rootEl.querySelector('[data-hud="zoom"]');
    this.elMode = rootEl.querySelector('[data-hud="mode"]');
    this.elSun = rootEl.querySelector('[data-hud="sun"]');
    this.elMoon = rootEl.querySelector('[data-hud="moon"]');

    this.lastUpdateMs = -1000;
  }

  showIntro() {
    this.rootEl.classList.add('is-visible');
  }

  update(nowMs, { viewState, astroState, controlLabel }) {
    if (nowMs - this.lastUpdateMs < 250) return;
    this.lastUpdateMs = nowMs;

    const nowDate = new Date();
    if (this.elTime) this.elTime.textContent = formatLocalTime(nowDate);
    if (this.elViewCoord && viewState) {
      this.elViewCoord.textContent = formatLatLonZh(viewState.latDeg, viewState.lonDeg, 1);
    }
    if (this.elZoom && viewState) {
      this.elZoom.textContent = `${viewState.zoomFactor.toFixed(2)}×`;
    }
    if (this.elMode) {
      this.elMode.textContent = controlLabel || '触控 / 鼠标';
    }
    if (this.elSun && astroState) {
      this.elSun.textContent = formatLatLonZh(astroState.sunSubLatDeg, astroState.sunSubLonDeg, 1);
    }
    if (this.elMoon && astroState) {
      this.elMoon.textContent = `${astroState.moonPhaseName} · ${astroState.moonIllumPct}%`;
    }
  }
}
