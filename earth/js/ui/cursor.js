/**
 * 28px 掌心圆环光标与距离提示 (js/ui/cursor.js)
 * - 只驱动 transform 与 opacity
 * - 张掌抓住时收紧变实；握拳收缩为小实心点；无手淡出；过远/过近在光标旁提示「靠近一点 / 远一点」
 */
export class HandCursorView {
  constructor(el) {
    this.el = el;
    this.ringEl = el.querySelector('.hand-cursor__ring');
    this.hintEl = el.querySelector('.hand-cursor__hint');
    this.visible = false;
    this.curState = '';
    this.curHint = '';
  }

  update(gesture, viewportW, viewportH) {
    if (!gesture.enabled || gesture.state === 'NO_HAND' || !gesture.landmarks) {
      if (this.visible) {
        this.el.style.opacity = '0';
        this.visible = false;
      }
      return;
    }

    if (!this.visible) {
      this.el.style.opacity = '1';
      this.visible = true;
    }

    const px = Math.round(gesture.palmPos.x * viewportW * 2) / 2;
    const py = Math.round(gesture.palmPos.y * viewportH * 2) / 2;
    this.el.style.transform = `translate3d(${px}px, ${py}px, 0)`;

    if (this.curState !== gesture.state) {
      this.curState = gesture.state;
      this.ringEl.dataset.state = gesture.state.toLowerCase();
    }

    const hint = gesture.hintText || '';
    if (this.curHint !== hint) {
      this.curHint = hint;
      this.hintEl.textContent = hint;
      this.hintEl.style.opacity = hint ? '1' : '0';
    }
  }
}
