/**
 * 左上角写实克制 HUD 模块 (js/ui/hud.js)
 * - 纯色半透明底（不使用 backdrop-filter）
 * - 等宽数字 (font-variant-numeric: tabular-nums)，250ms 刷新一次防抖动
 * - 仅展示真实可溯源数据：标题「此时此刻」、本地时间、视角中心经纬度、缩放倍数、控制状态、太阳直射点经纬度、月相
 */
import { formatLatLonZh } from '../astro.js';
import { CONFIG } from '../config.js';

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

const GESTURE_STATES = {
  touch: ['touch', '触控模式 · 手势未开启'],
  pointer: ['touch', '触控 / 鼠标控制中'],
  loading: ['camera', '正在打开摄像头…'],
  error: ['near', ''],
  'no-hand': ['frame', '把手放进镜头里'],
  ready: ['palm', '已检测到手 · 张掌抓取'],
  rotate: ['rotate', '抓取旋转中'],
  zoom: ['zoom', '推拉缩放中'],
  fist: ['fist', '握拳松开 · 可换位'],
  peace: ['peace', 'V 字姿态 · 晃动切换航线'],
  'peace-grabbed': ['peace', 'V 字姿态 · 请先握拳松开'],
  pinch: ['pinch', '捏合姿态 · 切换昼夜'],
  'pinch-grabbed': ['pinch', '捏合姿态 · 请先握拳松开'],
  near: ['near', '手太近 · 往后一点'],
  far: ['frame', '手偏远 · 靠近一点'],
  frozen: ['palm', '保持姿态 · 等待手恢复'],
};

export class GestureStatusView {
  constructor(rootEl) {
    this.stateEl = rootEl.querySelector('.gesture-status__state');
    this.icon = this.stateEl.querySelector('use');
    this.label = this.stateEl.querySelector('[data-status-text]');
    this.currentIcon = 'touch';
    this.iconCooling = false;
    this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.cooldowns = Array.from(rootEl.querySelectorAll('[data-cooldown]'), (el) => ({
      el,
      type: el.dataset.cooldown,
      label: el.querySelector('span'),
      bar: el.querySelector('i'),
      deadline: 0,
      animation: null,
    }));
  }

  update(nowMs, gesture, handStatus) {
    const error = !handStatus.running && !handStatus.initializing && handStatus.errorReason;
    const state = handStatus.initializing ? 'loading' : error ? 'error' : gesture.getStatusKey(nowMs);
    const [icon, text] = GESTURE_STATES[state];
    const label = error ? `${error} · 触控仍可用` : text;

    if (this.currentIcon !== icon) {
      this.icon.setAttribute('href', `#icon-${icon}`);
      this.currentIcon = icon;
    }
    if (this.currentLabel !== label) {
      this.label.textContent = label;
      this.currentLabel = label;
      this.stateAnimation?.cancel();
      if (!this.motion.matches) {
        this.stateAnimation = this.stateEl.animate([
          { opacity: 0.65, transform: 'translateY(2px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 140, easing: 'ease-out' });
      }
    }

    const iconCooling = gesture.enabled && (
      (icon === 'peace' && gesture.peaceCooldownUntilMs > nowMs) ||
      (icon === 'pinch' && gesture.pinchCooldownUntilMs > nowMs)
    );
    if (iconCooling !== this.iconCooling) {
      this.iconCooling = iconCooling;
      this.stateEl.classList.toggle('is-cooling', iconCooling);
    }

    for (const item of this.cooldowns) {
      const until = item.type === 'peace' ? gesture.peaceCooldownUntilMs : gesture.pinchCooldownUntilMs;
      const deadline = gesture.enabled && until > nowMs ? until : 0;
      if (item.deadline === deadline) continue;
      item.deadline = deadline;
      item.animation?.cancel();
      item.el.hidden = !deadline;
      if (!deadline) continue;

      const result = item.type === 'peace'
        ? (gesture.routesVisible ? '航线已显示' : '航线已隐藏')
        : (gesture.dayNightOn ? '昼夜已开启' : '昼夜已关闭');
      item.label.textContent = `${result} · 冷却中`;
      const remaining = deadline - nowMs;
      item.animation = item.bar.animate([
        { transform: `scaleX(${Math.min(1, remaining / CONFIG.gesture.toggleCooldownMs)})` },
        { transform: 'scaleX(0)' },
      ], { duration: remaining, fill: 'forwards' });
    }
  }
}
