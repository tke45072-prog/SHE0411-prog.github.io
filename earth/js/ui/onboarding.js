/**
 * 首次开启手势三步引导卡 (js/ui/onboarding.js)
 * - 只在首次开启手势时弹出一次（持久化于 localStorage 键名 ssck_onboard_v1）
 * - 一旦摄像头识别到手部关键点立即优雅淡出消失，也可手动点关闭
 */
import { CONFIG } from '../config.js';

export class OnboardingCard {
  constructor(el) {
    this.el = el;
    this.visible = false;
    const closeBtn = el?.querySelector('[data-action="close-onboard"]');
    closeBtn?.addEventListener('click', () => this.dismiss());
  }

  hasCompleted() {
    try {
      return localStorage.getItem(CONFIG.storageKeys.onboardingDone) === '1';
    } catch {
      return false;
    }
  }

  markCompleted() {
    try {
      localStorage.setItem(CONFIG.storageKeys.onboardingDone, '1');
    } catch {
      // ignore private mode error
    }
  }

  maybeShow() {
    if (!this.el || this.hasCompleted()) return;
    this.visible = true;
    this.el.classList.add('is-visible');
  }

  notifyHandDetected() {
    if (this.visible) {
      this.dismiss();
    }
  }

  dismiss() {
    if (!this.el) return;
    this.visible = false;
    this.el.classList.remove('is-visible');
    this.markCompleted();
  }
}
