/**
 * 28px 掌心圆环光标与画面上中部近距大字强提示横幅 (js/ui/cursor.js)
 * V1.1 升级：
 * - 只驱动 transform 与 opacity（严禁 backdrop-filter 与大模糊）
 * - 支持 FROZEN_HOLD 保持态平滑半透明提示，不突兀跳闪
 * - 同步驱动 #near-prompt-banner（20–24px 高对比上中部大字 + 边缘柔和暗金/暖橙光晕）
 */
export class HandCursorView {
  constructor(el, bannerEl = document.getElementById('near-prompt-banner')) {
    this.el = el;
    this.ringEl = el?.querySelector('.hand-cursor__ring');
    this.hintEl = el?.querySelector('.hand-cursor__hint');
    this.bannerEl = bannerEl;
    this.bannerTextEl = bannerEl?.querySelector('.near-banner__text');

    this.visible = false;
    this.curState = '';
    this.curHint = '';
    this.bannerVisible = false;
    this.curBannerText = '';
  }

  update(gesture, viewportW, viewportH) {
    // 1. 更新上中部近距大字强提示 + 边缘光晕（即便手已经因太近掉出画面，banner 也会在空帧 95ms 弹出！）
    const wantBanner = Boolean(gesture.enabled && gesture.banner?.active && gesture.banner?.text);
    if (this.bannerEl) {
      if (wantBanner) {
        if (this.curBannerText !== gesture.banner.text) {
          this.curBannerText = gesture.banner.text;
          if (this.bannerTextEl) this.bannerTextEl.textContent = this.curBannerText;
        }
        if (!this.bannerVisible) {
          this.bannerVisible = true;
          this.bannerEl.classList.add('is-visible');
        }
      } else if (this.bannerVisible) {
        this.bannerVisible = false;
        this.bannerEl.classList.remove('is-visible');
      }
    }

    // 2. 更新掌心圆环光标
    if (!this.el) return;
    const showCursor =
      gesture.enabled &&
      gesture.state !== 'NO_HAND' &&
      (gesture.landmarks || gesture.state === 'FROZEN_HOLD');

    if (!showCursor) {
      if (this.visible) {
        this.el.style.opacity = '0';
        this.visible = false;
      }
      return;
    }

    const targetOpacity = gesture.state === 'FROZEN_HOLD' ? '0.52' : '1';
    if (!this.visible || this.el.style.opacity !== targetOpacity) {
      this.el.style.opacity = targetOpacity;
      this.visible = true;
    }

    const px = Math.round(gesture.palmPos.x * viewportW * 2) / 2;
    const py = Math.round(gesture.palmPos.y * viewportH * 2) / 2;
    this.el.style.transform = `translate3d(${px}px, ${py}px, 0)`;

    if (this.curState !== gesture.state) {
      this.curState = gesture.state;
      if (this.ringEl) this.ringEl.dataset.state = gesture.state.toLowerCase();
    }

    const hint = !wantBanner ? (gesture.hintText || '') : '';
    if (this.curHint !== hint && this.hintEl) {
      this.curHint = hint;
      this.hintEl.textContent = hint;
      this.hintEl.style.opacity = hint ? '1' : '0';
    }
  }
}
