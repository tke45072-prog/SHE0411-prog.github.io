/**
 * 画面上中部近距大字强提示横幅 (js/ui/cursor.js)
 * V1.6：按 jayce 要求去掉白色掌心圆环光标，只保留近距大字提示横幅。
 * - 只驱动 opacity（严禁 backdrop-filter 与大模糊）
 * - 驱动 #near-prompt-banner（20–24px 高对比上中部大字 + 边缘柔和暗金/暖橙光晕）
 */
export class NearPromptBannerView {
  constructor(bannerEl = document.getElementById('near-prompt-banner')) {
    this.bannerEl = bannerEl;
    this.bannerTextEl = bannerEl?.querySelector('.near-banner__text');
    this.bannerVisible = false;
    this.curBannerText = '';
  }

  update(gesture) {
    const wantBanner = Boolean(gesture.enabled && gesture.banner?.active && gesture.banner?.text);
    if (!this.bannerEl) return;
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
}
