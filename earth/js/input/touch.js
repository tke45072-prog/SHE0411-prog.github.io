/**
 * 鼠标、触摸屏（单指旋转 / 双指捏合缩放 / 双击复位）与键盘输入模块 (js/input/touch.js)
 * 任何指针按下立即调用 controller.beginPointerHold() 接管隔空手势。
 */
import { CONFIG } from '../config.js';

export function attachPointerAndKeyboardInput(domElement, controller, { onReset } = {}) {
  const pointers = new Map();
  let prevSingle = null;
  let prevPinchDist = 0;
  let prevMoveTime = 0;
  let lastTapTime = 0;
  let tapStartPos = null;
  let movedSinceDown = false;

  const triggerReset = () => {
    controller.resetToDefault();
    onReset?.();
  };

  function getSensitivityScale() {
    // 随拉近倍数自动变细，高倍下拖动依然精准跟手
    return 1 / Math.pow(Math.max(1, controller.zoom), 0.82);
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    domElement.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    prevMoveTime = performance.now();

    controller.beginPointerHold();

    if (pointers.size === 1) {
      prevSingle = { x: e.clientX, y: e.clientY };
      tapStartPos = { x: e.clientX, y: e.clientY };
      movedSinceDown = false;
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      prevSingle = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };
      movedSinceDown = true;
    }
  }

  function onPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = performance.now();
    const dtSec = Math.max(0.001, (now - prevMoveTime) * 0.001);
    prevMoveTime = now;

    const vw = Math.max(320, window.innerWidth);
    const scale = getSensitivityScale();
    const degPerPx = (CONFIG.pointer.dragDegPerScreenWidth / vw) * scale;

    if (pointers.size === 1 && prevSingle) {
      const dx = e.clientX - prevSingle.x;
      const dy = e.clientY - prevSingle.y;
      prevSingle = { x: e.clientX, y: e.clientY };

      if (tapStartPos && Math.hypot(e.clientX - tapStartPos.x, e.clientY - tapStartPos.y) > 8) {
        movedSinceDown = true;
      }

      // 手/鼠标往右 (dx>0) => 地球正面跟着往右 => 视角中心经度减小 (-dx)
      // 手/鼠标往下 (dy>0) => 地球正面跟着往下 => 视角中心纬度增大 (+dy)
      controller.movePointerDelta(-dx * degPerPx, dy * degPerPx * 0.86, dtSec);
    } else if (pointers.size >= 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;

      if (prevPinchDist > 12 && dist > 12) {
        const ratio = dist / prevPinchDist;
        controller.zoomByFactor(Math.pow(ratio, 0.92));
      }
      if (prevSingle) {
        const dx = midX - prevSingle.x;
        const dy = midY - prevSingle.y;
        controller.movePointerDelta(-dx * degPerPx * 0.7, dy * degPerPx * 0.6, dtSec);
      }
      prevPinchDist = dist;
      prevSingle = { x: midX, y: midY };
    }
  }

  function onPointerUpOrCancel(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    if (pointers.size === 0) {
      controller.endPointerHold();
      prevSingle = null;
      prevPinchDist = 0;

      // 移动端/触控双击复位检测
      const now = performance.now();
      if (!movedSinceDown && e.pointerType === 'touch') {
        if (now - lastTapTime < 300) {
          triggerReset();
          lastTapTime = 0;
        } else {
          lastTapTime = now;
        }
      }
    } else if (pointers.size === 1) {
      const rem = Array.from(pointers.values())[0];
      prevSingle = { x: rem.x, y: rem.y };
      prevPinchDist = 0;
    }
  }

  function onDblClick(e) {
    e.preventDefault();
    triggerReset();
  }

  function onWheel(e) {
    e.preventDefault();
    // 触控板或鼠标滚轮：立即打断手势接管
    if (controller.activeSource === 'gesture') {
      controller.endGestureHold({ withInertia: false });
    }
    const dy = Math.max(-160, Math.min(160, e.deltaY));
    const factor = Math.exp(-dy * CONFIG.pointer.wheelZoomSpeed);
    controller.zoomByFactor(factor);
  }

  function onKeyDown(e) {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const rot = CONFIG.pointer.keyRotateDeg / Math.pow(Math.max(1, controller.zoom), 0.75);
    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        controller.nudgeByKeys(-rot, 0, 0);
        break;
      case 'ArrowRight':
        e.preventDefault();
        controller.nudgeByKeys(rot, 0, 0);
        break;
      case 'ArrowUp':
        e.preventDefault();
        controller.nudgeByKeys(0, rot * 0.8, 0);
        break;
      case 'ArrowDown':
        e.preventDefault();
        controller.nudgeByKeys(0, -rot * 0.8, 0);
        break;
      case '+':
      case '=':
        e.preventDefault();
        controller.nudgeByKeys(0, 0, CONFIG.pointer.keyZoomStep);
        break;
      case '-':
      case '_':
        e.preventDefault();
        controller.nudgeByKeys(0, 0, -CONFIG.pointer.keyZoomStep);
        break;
      case 'r':
      case 'R':
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          triggerReset();
        }
        break;
      default:
        break;
    }
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUpOrCancel);
  window.addEventListener('pointercancel', onPointerUpOrCancel);
  domElement.addEventListener('dblclick', onDblClick);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onKeyDown);

  return () => {
    domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUpOrCancel);
    window.removeEventListener('pointercancel', onPointerUpOrCancel);
    domElement.removeEventListener('dblclick', onDblClick);
    domElement.removeEventListener('wheel', onWheel);
    window.removeEventListener('keydown', onKeyDown);
  };
}
