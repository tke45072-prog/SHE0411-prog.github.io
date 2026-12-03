(function (global) {
  'use strict';

  // 五大流派阵营配色（严格按卡包提示词.md）
  const FACTIONS = {
    CPOP: { n: '华语<br>乐坛', label: '华语乐坛', c: '#d33a40' },
    HIPHOP: { n: 'HIP<br>HOP', label: 'HIPHOP', c: '#d6b45a' },
    RNB: { n: 'R&amp;B', label: 'R&B', c: '#9466f2' },
    POP: { n: '欧美<br>流行', label: '欧美流行', c: '#3d86f5' },
    KPOP: { n: 'K-<br>POP', label: 'K-POP', c: '#ff6fae' }
  };

  // 四档稀有度（白金卡增强冰蓝微光与辨识度）
  const RARITIES = {
    common: { rim: '#b8bec7', txt: '#dfe4ec', glow: 'transparent', n: '普通', burst: '255,225,140' },
    gold: { rim: '#e4ba4c', txt: '#f5d472', glow: 'rgba(242,198,82,.92)', n: '金卡', burst: '255,205,90' },
    plat: { rim: '#d9eeff', txt: '#e8f5ff', glow: 'rgba(185,228,255,.98)', n: '白金卡', burst: '215,240,255' },
    holo: { rim: '#c79bff', txt: '#e9d6ff', glow: 'rgba(205,145,255,1)', n: '限量镭射', burst: '210,150,255' }
  };

  // 默认 10 张专辑（来自定稿样板 pack-v2.html；外部可通过 window.TOP10_ALBUMS 注入用户自选 10 张）
  const DEFAULT_ALBUMS = [
    {
      name: 'Dark Horse',
      artist: 'Masiwei',
      date: '2021-02-13',
      genre: 'HIPHOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/e0/4e/9d/e04e9ddc-6897-9cdd-7edf-a39974a0ad74/190296791352.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/e0/4e/9d/e04e9ddc-6897-9cdd-7edf-a39974a0ad74/190296791352.jpg/600x600bb.jpg',
      color: '#5a1416',
      song: 'Little Match Girl',
      lyr: ['脚踩着纯白的 Air Force 1', '把我的项链都堆在桌子上']
    },
    {
      name: 'UTOPIA',
      artist: 'Travis Scott',
      date: '2023-07-28',
      genre: 'HIPHOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/7d/4f/94/7d4f9468-56e1-3a2d-7186-c8088170ef58/196871341899.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/7d/4f/94/7d4f9468-56e1-3a2d-7186-c8088170ef58/196871341899.jpg/600x600bb.jpg',
      color: '#4c3f3f',
      song: 'SKITZO',
      lyr: ["I move at night when they can't see me", "Ran it back, but it ain't last time"]
    },
    {
      name: 'Take Care',
      artist: 'Drake',
      date: '2011-11-15',
      genre: 'HIPHOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/d2/53/62/d2536245-b94c-b3fd-7168-9512f655f6d4/00602527899091.rgb.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/d2/53/62/d2536245-b94c-b3fd-7168-9512f655f6d4/00602527899091.rgb.jpg/600x600bb.jpg',
      color: '#603b25',
      song: 'Take Care',
      lyr: ["I know you've been hurt by someone else", 'I can tell by the way you carry yourself']
    },
    {
      name: 'SOS',
      artist: 'SZA',
      date: '2022-12-09',
      genre: 'RNB',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/62/93/13/6293132e-20ff-67ab-3d1f-96bb6797a6ba/196589564955.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/62/93/13/6293132e-20ff-67ab-3d1f-96bb6797a6ba/196589564955.jpg/600x600bb.jpg',
      color: '#0c2b48',
      song: 'SOS',
      lyr: ['Last night I cried', 'Give me a second, give me a minute']
    },
    {
      name: 'Starboy',
      artist: 'The Weeknd',
      date: '2016-11-25',
      genre: 'RNB',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/b5/92/bb/b592bb72-52e3-e756-9b26-9f56d08f47ab/16UMGIM67864.rgb.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/b5/92/bb/b592bb72-52e3-e756-9b26-9f56d08f47ab/16UMGIM67864.rgb.jpg/600x600bb.jpg',
      color: '#76181f',
      song: 'Starboy',
      lyr: ["Tryna put you in the worst mood, ah", 'P1 cleaner than your church shoes, ah']
    },
    {
      name: '范特西',
      artist: '周杰伦',
      date: '2001-09-14',
      genre: 'CPOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/a4/f2/f0/a4f2f0d4-cc80-d1a0-7f20-a0cc842a523c/JAY.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/a4/f2/f0/a4f2f0d4-cc80-d1a0-7f20-a0cc842a523c/JAY.jpg/600x600bb.jpg',
      color: '#791516',
      song: '威廉古堡',
      lyr: ['藤蔓植物 爬满了伯爵的坟墓', '古堡里一片荒芜 长满杂草的泥土']
    },
    {
      name: 'U 87',
      artist: '陈奕迅',
      date: '2005-06-07',
      genre: 'CPOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/62/52/5c/62525cbe-f9cd-90ee-820e-db3f75d29c80/00602498308905.rgb.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/62/52/5c/62525cbe-f9cd-90ee-820e-db3f75d29c80/00602498308905.rgb.jpg/600x600bb.jpg',
      color: '#54503a',
      song: '阿牛',
      lyr: ['不能回頭', '多年前早明言不能回頭']
    },
    {
      name: '1989',
      artist: 'Taylor Swift',
      date: '2023-10-27',
      genre: 'POP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/11/a6/80/11a680e6-2e48-08fa-5e87-3f18e838d31f/23UM1IM11868.rgb.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/11/a6/80/11a680e6-2e48-08fa-5e87-3f18e838d31f/23UM1IM11868.rgb.jpg/600x600bb.jpg',
      color: '#51433d',
      song: 'Wonderland',
      lyr: ["Flashin' lights and we took a wrong turn", 'And we fell down a rabbit hole']
    },
    {
      name: 'After Hours',
      artist: 'The Weeknd',
      date: '2020-03-20',
      genre: 'POP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/2b/b9/fe/2bb9fef5-d7f3-8345-25a9-db0e79fde4e4/20UMGIM11048.rgb.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/2b/b9/fe/2bb9fef5-d7f3-8345-25a9-db0e79fde4e4/20UMGIM11048.rgb.jpg/600x600bb.jpg',
      color: '#5d371d',
      song: 'After Hours',
      lyr: ['Thought I almost died in my dream again', "Fightin' for my life, couldn't breathe again"]
    },
    {
      name: 'Get Up',
      artist: 'NewJeans',
      date: '2023-07-21',
      genre: 'KPOP',
      art: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/d3/4b/7e/d34b7e1e-af3b-43b6-2949-7a8c652a1bc9/196922462726_Cover.jpg/1200x1200bb.jpg',
      thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/d3/4b/7e/d34b7e1e-af3b-43b6-2949-7a8c652a1bc9/196922462726_Cover.jpg/600x600bb.jpg',
      color: '#265568',
      song: 'Get Up',
      lyr: ['Get up', "I don't wanna fight your shadow"]
    }
  ];

  // 流派字符串 → 五阵营自动归类（中文说唱归 HIPHOP）
  function mapGenreToFaction(rawGenre, artist, name) {
    const g = String(rawGenre || '').toUpperCase().trim();
    if (FACTIONS[g]) return g;
    if (/HIP[\s-]*HOP|RAP|TRAP|DRILL|说唱|嘻哈/.test(g)) return 'HIPHOP';
    if (/K[\s-]*POP|KOREAN|韩语|韩国/.test(g)) return 'KPOP';
    if (/R&B|R\s*&\s*B|SOUL|NEO[\s-]*SOUL|节奏布鲁斯/.test(g)) return 'RNB';
    if (/MANDOPOP|CANTOPOP|C[\s-]*POP|CHINESE|华语|国语|粤语|中文/.test(g)) return 'CPOP';
    if (/POP|ROCK|INDIE|ALTERNATIVE|ELECTRONIC|DANCE|欧美/.test(g)) return 'POP';
    const text = `${artist || ''} ${name || ''}`;
    if (/[\u4e00-\u9fff]/.test(text)) return 'CPOP';
    return 'POP';
  }

  // 智能挑选连续 2 行长度适中的歌词（避免每张卡都被省略号截断）
  function pickBestLyricLines(input) {
    let rawLines = [];
    if (Array.isArray(input)) {
      rawLines = input.map(s => String(s || ''));
    } else if (typeof input === 'string') {
      rawLines = input.split(/\r?\n/);
    }
    const clean = rawLines
      .map(line =>
        line
          .replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '')
          .replace(/^\[[^\]]+\]$/g, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter(line => line.length >= 2 && !/^(作词|作曲|编曲|制作人|混音|词|曲)\s*[:：]/.test(line));

    if (clean.length <= 2) return clean;

    function scoreLine(s) {
      const hasCJK = /[\u4e00-\u9fff]/.test(s);
      const len = s.length;
      const idealMin = hasCJK ? 5 : 14;
      const idealMax = hasCJK ? 17 : 36;
      if (len >= idealMin && len <= idealMax) return 10;
      if (len < idealMin) return 5 - (idealMin - len) * 0.5;
      return Math.max(0, 8 - (len - idealMax) * 0.35);
    }

    let bestIdx = 0;
    let bestScore = -999;
    for (let i = 0; i < clean.length - 1; i++) {
      const sc = scoreLine(clean[i]) + scoreLine(clean[i + 1]);
      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = i;
      }
    }
    return [clean[bestIdx], clean[bestIdx + 1]];
  }

  // 参考 样板/8AM启动页手写8-定稿.html 的钢笔变宽带算法，生成更潦草的涂鸦感「8AM」
  // 8 最大、一眼认出（沿用定稿 8 的 6 段曲线走向，但加大倾角与飞白张力），AM 连笔甩出去 + 潇洒下划线
  function sampleCubicRibbon(segs, nibAngle, wmin, wmax, samplesPerSeg, taperHead, taperTail) {
    const pts = [];
    segs.forEach((c, si) => {
      for (let i = si ? 1 : 0; i <= samplesPerSeg; i++) {
        const t = i / samplesPerSeg;
        const u = 1 - t;
        const x =
          u * u * u * c[0][0] +
          3 * u * u * t * c[1][0] +
          3 * u * t * t * c[2][0] +
          t * t * t * c[3][0];
        const y =
          u * u * u * c[0][1] +
          3 * u * u * t * c[1][1] +
          3 * u * t * t * c[2][1] +
          t * t * t * c[3][1];
        pts.push([x, y]);
      }
    });
    const N = pts.length;
    const L = [];
    const R = [];
    for (let i = 0; i < N; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(N - 1, i + 1)];
      const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = taperHead ? Math.min(1, i / taperHead + 0.22) : 1;
      const tail = taperTail ? Math.min(1, (N - 1 - i) / taperTail + 0.12) : 1;
      const taper = Math.min(head, tail);
      const w = ((wmin + (wmax - wmin) * Math.abs(Math.sin(th - nibAngle))) * taper) / 2;
      const nx = -Math.sin(th);
      const ny = Math.cos(th);
      L.push([pts[i][0] + nx * w, pts[i][1] + ny * w]);
      R.push([pts[i][0] - nx * w, pts[i][1] - ny * w]);
    }
    let d = `M${L[0][0].toFixed(1)} ${L[0][1].toFixed(1)}`;
    for (let i = 1; i < N; i++) d += `L${L[i][0].toFixed(1)} ${L[i][1].toFixed(1)}`;
    for (let j = N - 1; j >= 0; j--) d += `L${R[j][0].toFixed(1)} ${R[j][1].toFixed(1)}`;
    return d + 'Z';
  }

  let cachedRibbons = null;
  function get8AMRibbons() {
    if (cachedRibbons) return cachedRibbons;
    // 定稿 8 的 6 段贝塞尔坐标映射到更大、更斜、更有手写冲势的 viewBox(0 0 300 170)
    const seg8 = [
      [[102, 20], [74, 8], [48, 28], [62, 54]],
      [[62, 54], [74, 74], [116, 82], [114, 114]],
      [[114, 114], [112, 146], [68, 162], [44, 144]],
      [[44, 144], [22, 126], [42, 92], [76, 76]],
      [[76, 76], [108, 60], [134, 40], [124, 21]],
      [[124, 21], [118, 10], [100, 11], [86, 19]]
    ];
    // AM 连笔甩出去（潦草签名感：从 8 的右下势头挑起，A-M 一气呵成向右上甩尾）
    const segAM = [
      [[122, 128], [138, 104], [156, 60], [168, 42]],
      [[168, 42], [174, 68], [178, 104], [186, 126]],
      [[186, 126], [194, 102], [204, 66], [216, 52]],
      [[216, 52], [222, 74], [224, 96], [231, 106]],
      [[231, 106], [240, 82], [250, 58], [260, 48]],
      [[260, 48], [262, 78], [262, 112], [273, 122]],
      [[273, 122], [282, 128], [292, 104], [298, 84]]
    ];
    // A 的飞白横撇（带一点向右甩的斜势）
    const segBar = [
      [[136, 98], [158, 88], [186, 86], [214, 92]]
    ];
    // 签名底部潇洒甩笔下划线
    const segSlash = [
      [[28, 152], [104, 166], [198, 154], [288, 130]]
    ];

    cachedRibbons = {
      d8: sampleCubicRibbon(seg8, -Math.PI / 4, 2.2, 11.2, 26, 14, 14),
      dAM: sampleCubicRibbon(segAM, -Math.PI / 4.4, 1.5, 6.2, 18, 10, 14),
      dBar: sampleCubicRibbon(segBar, -Math.PI / 5, 1.2, 4.2, 14, 6, 10),
      dSlash: sampleCubicRibbon(segSlash, -Math.PI / 6, 1.0, 3.6, 18, 8, 16)
    };
    return cachedRibbons;
  }

  let sigIdSeq = 0;
  function buildScrawled8AM(variant) {
    const { d8, dAM, dBar, dSlash } = get8AMRibbons();
    if (variant === 'pack') {
      return (
        `<svg viewBox="0 0 300 170" aria-hidden="true">` +
        `<g fill="#2a1c04">` +
        `<path d="${d8}"/>` +
        `<path d="${dAM}"/>` +
        `<path d="${dBar}"/>` +
        `<path d="${dSlash}" opacity="0.88"/>` +
        `</g></svg>`
      );
    }
    const gid = `sv8am_${++sigIdSeq}`;
    return (
      `<svg viewBox="0 0 300 170" aria-hidden="true">` +
      `<defs>` +
      `<linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0%" stop-color="#f8fafc"/>` +
      `<stop offset="38%" stop-color="#9ca4b0"/>` +
      `<stop offset="54%" stop-color="#ffffff"/>` +
      `<stop offset="78%" stop-color="#b4bcc8"/>` +
      `<stop offset="100%" stop-color="#767e89"/>` +
      `</linearGradient>` +
      `</defs>` +
      `<g fill="url(#${gid})">` +
      `<path d="${d8}"/>` +
      `<path d="${dAM}"/>` +
      `<path d="${dBar}"/>` +
      `<path d="${dSlash}" opacity="0.92"/>` +
      `</g></svg>`
    );
  }

  // 自动从封面提取主色（离屏 32x32 Canvas + 暗度/饱和度校正，CORS 受限时无缝回退预设色）
  function rgbToHex(r, g, b) {
    return (
      '#' +
      [r, g, b]
        .map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
        .join('')
    );
  }

  function extractCoverColor(imgUrl, fallbackColor) {
    return new Promise(resolve => {
      if (!imgUrl) {
        resolve(fallbackColor || '#262632');
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      const timer = setTimeout(() => resolve(fallbackColor || '#262632'), 2500);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 32;
          canvas.height = 32;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 32, 32);
          const data = ctx.getImageData(0, 0, 32, 32).data;
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let wSum = 0;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max > 0 ? (max - min) / max : 0;
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            // 跳过死黑和死白，优先高饱和色彩
            if (lum < 0.08 || lum > 0.92) continue;
            const weight = 0.25 + sat * sat * 2.4;
            rSum += r * weight;
            gSum += g * weight;
            bSum += b * weight;
            wSum += weight;
          }
          if (wSum < 1) {
            resolve(fallbackColor || '#262632');
            return;
          }
          let r = rSum / wSum;
          let g = gSum / wSum;
          let b = bSum / wSum;
          // 压暗到适合舞台深色背景的亮度范围（避免刺眼导致白字看不清）
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          const targetLum = Math.min(0.32, Math.max(0.16, lum * 0.65));
          const scale = lum > 0.01 ? targetLum / lum : 1;
          r *= scale;
          g *= scale;
          b *= scale;
          resolve(rgbToHex(r, g, b));
        } catch (_) {
          resolve(fallbackColor || '#262632');
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(fallbackColor || '#262632');
      };
      img.src = imgUrl;
    });
  }

  function getAlbums() {
    const src = Array.isArray(global.TOP10_ALBUMS) && global.TOP10_ALBUMS.length === 10
      ? global.TOP10_ALBUMS
      : DEFAULT_ALBUMS;
    return src.map(a => ({
      ...a,
      genre: mapGenreToFaction(a.genre, a.artist, a.name),
      lyr: pickBestLyricLines(a.lyr)
    }));
  }

  global.PackData = {
    FACTIONS,
    RARITIES,
    getAlbums,
    mapGenreToFaction,
    pickBestLyricLines,
    buildScrawled8AM,
    extractCoverColor
  };
})(window);
