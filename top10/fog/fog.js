(() => {
  const fog = document.getElementById('t10-fog');
  if (!fog) return;

  const guard = fog.getAnimations().find(a => a.animationName === 't10-fog-deadline');
  const elapsed = guard?.currentTime || 0;
  if (elapsed >= 6000 || getComputedStyle(fog).visibility === 'hidden') {
    fog.remove();
    return;
  }
  const listeners = new AbortController();
  const { signal } = listeners;
  let observer;
  let hold, removal;
  let leaving = false;
  const deadline = setTimeout(leave, Math.max(0, 5450 - elapsed));

  function remove() {
    listeners.abort();
    observer?.disconnect();
    clearTimeout(deadline);
    clearTimeout(hold);
    clearTimeout(removal);
    fog.remove();
  }
  function leave() {
    if (leaving) return;
    leaving = true;
    observer?.disconnect();
    clearTimeout(deadline);
    clearTimeout(hold);
    fog.classList.replace('fog-covering', 'fog-leaving');
    removal = setTimeout(remove, 550);
  }
  window.addEventListener('pagehide', remove, { signal });
  fog.classList.add('fog-covering');

  const variant = new URLSearchParams(location.search).get('fog');
  const palette = variant === 'a' || variant === 'c' ? variant : 'b';
  fog.dataset.palette = palette;
  const atlas = new Image();
  atlas.src = 'data:image/webp;base64,UklGRtYTAABXRUJQVlA4TMkTAAAvV8CDEE04bNtGkuA48xhx/w1PZu6pIKL/E4B30vacANislQDdByh1mQr3KzUuDm3b47KMbVvHwt7ABRsAuvYD0Pach9sAxM6A4pKdbBuKNONypskLzj9h1cVVFV3EA4hWEVUIRgMgyBvwhJ/wgbQ9JyA2ay2Isu0RCUnDZ6Y0BofPbtjDUo6RaY8h5Qk8AT+gbTd0+5H7fIkD5EUA0ry1/xdBdlVwNJXopSoAzkMCUHw4v6UNBm0jOZqEP+std18ARMQEJGG5+un05WpaUUbrmRG1cQNTVTPKe/NCFro4xMXTvNfNr1sb2yQBmQXQUt181MzkeWB6r23Ztl1bbfr///Y5hLv3ku0nV5e3EwUbT3TA6aKJJzlcmGgph12OkAAAANk2zWzbtm3btm3btm3btu3t/mzb3ibAk2zbsiRJkqTzn7QV7yMSIhJ1TW31rdoj+AA4ggNgI4gQkBDxfzMT4Ne0bV3btm0713+1t/08r9/4UtniQeXMG40rb/R8J0Jh0gZMOv6/uIUJAPAPrP/C1T/+U/7reL6/4b+8tl/3Xy73TBfoN/2Xc84hl13Qb/kv57TjXEdDsF9yToMJJhZtzv2SMeeayyY0zLkPu3/GbM2zC1qM+ZW7YKw9aEHLjP0GYxts2oWQBTO/djOLGTlbeXYft222GXO5LtAz+jQcxuziMqHZg4192vYPmbFHkZjNjst90HYx7sZY5KrtYsfQm3rGxWZmTBOhbMzD+fRtbjaYnIlm83wfEma72dg87CLjCDHvjSi53HZvDMM6UDZonuwNZ0QE28zMs4l/NIQQ8+bMORubu5k1rEkrSUly9o4gZoxtuFmDBUv7SlSI2LvOtbGxYdbQjpaWVCRasFeRGsbMhi2m0ZxNFxRp7Xhj1MyYYdPQMl0sLQm10Bty5hwbNtctsgtZSHIGYy85UzOMmYdpeXKaCKJhXp8SZqxhWSFaGCyXIcu7B5Nz0ApFC3O51jzZqteEMRjlcUoia5lhzmVkrUSvmME8X+IroTVmxxoT08oHThqJKkkaxoyZYc5W6Wcd24OzkJKvEjK25mYXc12uew5zuYtqSqp8FZnL22w2W7t6cWQ7zlBZjynEZuw0M5Oh+tnjUFRRqZRvhMHcNttmy5Ag0U82OzE59NVJQbN129zbbG1NHs+Px2Yzl1H5+koh1trptm02CNrx0tnu28Oi01ch1sy4597ca2tNOUP0xGC2sQ6qVKRcz2x2u93cGnnxnGMzjKj4Sl9Pz9yb221jopWOEl08HjNihVIhMm3YbLdtZs4iEcfTM2YxZXVB8nBsjm12GxGRqKAnnm+KSPJ4sNk1w6J0uuyp9mAiJKGhHczMbbaN0YpEOrAnaEcEadGENSx3c3fb2Jwhyb475vkhBIWwrLmc6cbdZmOHKNEyl0MXl2VJyxnMuWmw2cysC+VMyw9DIklLB4MZGTO2ZtZIaGmt2XOXpYOCDIMZc7BszuXMvmstLwxHFDnbshmsWYxpWCwtyysjZ6WcabCxjDnn5w1Na+iZc8d1yuVgbEmiZU0jZFpjreXHsx1JtJwbxopkQZbWmnMa1h50kYclSDvWmCcEIbSWwYw1kZ8OIk0u18ZIJC2iJiw3xjzZgzBoES2MOXdRapHwNRgzrPvRk3nYQs51MY+TJMqKMe62NdQP7AEXC+Z8UFTSSi3YmK0NI3rmYZAn17CD1JLS+t4HNjNm5a3paomQ66SklWGbyeVEr2jH83m8XUhKo1kz84H7CR25jCQSzMxU2UQv6GDPTB7PmUhyOTPKOb9wjFCCDMOWx71qr3uYoFyu2SAz791T/Uwkl83a2sp173h/QljcmSfze7s0Q6rUozXH1WVK6mK/in7gQscvj5wLIpf9sujqOnTx+/PT/IU5ix0dZ7+OvDJ/Yz/K31nP/QeF0x80j/tLhl2F/oyZmUmJ/obZNbqG1ufGB1OUSLb9to2QbY5Si5axXzXY/sjCotRWtJhfO7IlS95AfyqZc7+DsSwvyYa1P1CM/M5xZO8lAfzjtS++h5J+g43w3t5bhlW/65JOnz6YbSPLWx4DUd+pvr5nfRqBkC3ZlhHmBCbotXda9lnrNtuSjWVsjgHbANvr9VQfvWZbXrYMnHxu2ae2/WPXVmcfZLYlyQujaHEjyzLBftv7MJ+7bEte3rJpr6hbsmzD1rtWnU+eyV5eXqZtr3VkSzZQz9bKh8+S5L3s465fke1tYWCtFtln2faRDNq76+mWJQQUVUTsU9bYliQbep8WtiUboCD/9muzP8W237sq29vCHOA+hj5kGdjGprR31xPIErY5GNvAfO4wcAicvetZyZYtMLaFbfOxa2xNilXb9msFli1sbFmyjX1MmzHV1ra2tZUxtrFt2VuyYNZHzOwGete72moFGQzGlr28l22L9bYw9+1G2/t+r6cK8jnBmby8lzxmNL1pxrIsC+fkfdu2rxXmDKWw5X0mGyC4N9mZ/VHSVdt2uWzfdo6YlSwue+/3vSxMUHzPjizJm855ufC23VezcA9VlfG73/feywAV/0VmW/KSGLFtL7fLnbBk7vh+pfD4fe83bxtaKu/e+ZYXjbltl+1rIdtudAL85r33mwzVs77LWJY3MqLmnNtVs+12OMzy8vtesunVs6I3TNxCYlfEnLMFRswSdMve+315mdre1ZL3DjbWoRUVKpCxLDJI8vve7zJsv+f1+/2m10U+hYGgDAZCBZC99/LyBlx73/arrJchWlBmYAMGoyLYlr33XjKod722L3ljWG1FtmWfbDqDseUlL5mzttc2tV7X2Z4VRj7JYBfnyPK5DbWt1pLXJ63Xa2VJXvIY4/EM+dxw1VqLsV6WzutdFZL3kmWwR4wtSwbWqnby7qL1eq0sSV4ygg+CZT+i1lYmW+x1STnPr7q9vGSL49EGIUNsrQrbbNrLiA16////5t7/zObJmWwMQG0tsB/NG/Np7+80u++YPTgnA1RrC4SEe6zXCVD7FduWVypia0VCkszm/fbK3P2s+aFn/dyWt8S99ja1LveTEKo9axWWvbztnvU20LBGT52qvfZq2ZaX5GXM25WfJz8N9Np+ewJJXt7bZ+8DvHipUnt3Z2XJy+9bNvObs23J9E63/C3s0/Vvm/1aMfv75MdeWTCG9Szbvu1PAxxoW3Tkh/1XGIpVgXGKsAH8qKKwVQEZooAI4J/8F9UJTMH/KszD/HP9mWHPGNC2qXaMB250oeSaXiqrYzRI4azKCBpcZY2kZdWqdiJCCYpqJt8dcwiV+FUcCtSGAlzMAR61qd0DyALncYanAQ9peYETdYg/0kF39Mq61SM936B4IYxAVWqB6V5T51buyROvt/A7sfyqqiPQJqlyTVEggs89h154vhVwElBxaPCJFWQzV9MCSSgq4L5hAk9+82acO8CGyNN2h9s1Ua2CgAxj8HHu2faXn+QrVSMOV7vzjlq/PDIuoBLNzTkFFhLL02wOjLW0qFamfRPwgHUbUHg2sjhaT/hjttoN/HX0meLu0zl9wNl6WvYMT9+x0pWt85pu5O2T8DO361E2PDuPj1/tNW2gmKWGxVt9W+laQ7bsk/AxJlShvRs0YsOr4Zl44prYjf2khZQ39KGDLVnhJyCZxIrPm5NmzPWGT36tUKOe9TV/qdDsIvHlO94z6ppVanquB/AH9CRvETPym5iZVpmsPaIUTJXfX/LYsY7MaCcEjEPc+43PDb5c3wXe/V++P17wnOUqs1T3+YFQ9rjmB7+1fZx8eZrlKrMe34ea409M7nz6AQkyjPB2M6Od4SqzUGYRRJVgwgCXC01HmQEhla95z+gdWXr27ulA0AH+cqNb0obqHl5l5jSdy1HIooHQyidQ8tJXsU9PsxbEXnuo0X9nYb+CrF+w/GXnF0WMZy0lPEzVCQR8pO1fIDxYwAU7Jj89JKRyKSU/n2W0GuD7z29ZPWKr2vj8jEEBvpDI9yxXHRrN6hUkg8xo5nFYn6+rl2H7KHOzrjmhpe+fBbh4dHq6N+SPYykzaf9M6KEcocVV9p/l00+5ndEG2aVYSdiPKIPJH2o5zeKfnIUvbzvfZ6J5/cFYipXME6Bm+U8Lsnt6toJhDgCrxViZOsu73RsYXO9xrptU01Hu3u/p2Qhi9+kwQyQA5+PMXjD9FECM5PUxz3T8A4TZ40jZye0kJ/i4x+44QyqPS6hdeH09cyAz6f+u5WMzgUMl2pFGHiRejt0vy8FGvfs35BjjhsMnYzDwDuA54ATriP6343/wqL9kft6fMK/t183lnukC/aa5nMt1oAv6Pedgx+PQQb+JGQwhhKBfsGPsaq4jEYI+DmOu1y5aFswfOD/MOsZ+yQzDWiZrQXP83m0u12RaLnPu15w7zNCC/IHD/DT0gz5ux9rQ0LE09MRH9syOuZ7WIFpJR/qMl96ZpiELDTvYp6Sji3m4RixorvOhebaDMa3FaEHIw7F3ISpBrMX8tJEkHxmEVEnWEBbWciaJ9gHXHXLIk83lOnTI9d4SSdVX16MH18tal0qYjyypvheytK6WoV1Ex7sjDJrluqVdNefyeA96g2PM0y1Ix1yuXczl3hRknk+TlhHLWPbMBwZ7JiiXsdacy+ONoVcFmeuWy5A8PiYfHbELTYRyGXOuTS/oNUEMqgmtIDGxxsg5O2bemcpcBq3IZYzmHMzYNm+ebR5uM7LvpDVhGMywnOuiFz3clbmMXDaXa8acuzjz0h1jcrYhImjNw1k75mHeOeascNCCJtfDrDEv7BUPczl2BC0Tplkzxi565vVRpXmchuZyWBuskelIbxCPlmIt55qWMTYsyNO9JnXlcZgsa4wL5nFLld7weNFxRiJh1gZrHXLZsl7TkXEV4pk5x1isJchbL4RKmXkCjTmHRSwZeh1JFSIP87Ax5tmceXVUyFkpT/aAaS53keuwrKeCXF6Uzicus8Uaposzb67jVPJ05nIxTUZrst6RkLNT9QR20TxcLG/OZVeJ4qIfuFiWc5ke7GdngiSlFHT1ZOTZZW8ISVcnuSDsubPRYD0w/UQIFw/z9IgusiyWNWfm9TmfkJ54GEXCGtPm3GtyzvOhR3ukNGjOuX6RDvYUeTpI1Towhg70CnVgj3LdjrlIQYy2zDmv70oPLoP8NEYM84FdvHx2FcScgxl7A/VUz8zzaTTmg+vRq8tyOdmjve39icVi2NVvTxDMn92wPyJ6Ypn+CPJ8/tgdue4v6MHz+Rv7Sf7Q2EX+Kdg96m+Z7KLR37FsDa1Mf8TaGFqU0R+wZjPjqywZ/bZmc2/kK18WTb9ozOZ/ZuPr60uIpl9z7rzvkf8v0ZH80uEGY/mYlCqfRdH5nzAZbGzLEpCqE/ATnZ83NxhsZBkDFRioVsX1cQ62DRhhYwqwD2oryqdnbBvbBGE4YBmB9qw6P00/ZESo0uGWLQGpbVHWRyVDtkRo6yEjy1s2a6uCPjwzS7bp+T0rZC/JBlpF+TeXlmxbBvXbu5Yse1kAFMpcLMxuLNtH7xNYsowgjB/tZWmBEYZc786y7bEBY4zBWLg9GDDBerXCtgHCsi3MLUr0AMEP1APZQHTbsmyMWBJoUawoiBOYoOKWZJ8s3YraKrABDhCrLEuywZYGaGurZATGh1Vg2cdwOWvMwPbasHsbi2/J3Pds5oPHbSbteWWX1opvuG33MH3Isrm3Ua7XvnPPxqLU2DaD0ScY270xa8+v1m7mjLTZMMh639g29+K8tl+6mWmSyxu3s9X0LsZ2b8RSzxdjEROGzUa+ZO/LNrsBtHwFy2UMttkcyVdvM202P1CW5cnGbPdm+fqWfKADNI+b59dsy8JQq4q9qTkVxIZN6ylsy5INWlvRu3OKtmG7x/x0F8kyqlcre1NQ6qdtt2323LK5f0Q8r1j2FgStfnFv92Z6inHfSzKwrVXm7Yq2MveFeX7tTNjUVkXvbq5+Yrtt1g/M7BNR7JT3u4IqG/fMz9eMT1Em+zdAydDppRNEEcYG+4DmYEleKqjFDpZto/fJ0pCXF6snLh8Z9DYy171GtLbWkexlJJ/Zg9e6rl5bYXvJMvQZb3Wi5X7IkmXjT/ywVt2yZGz9AU7Uqoxl25i/cMZX0b7lLy0l8/XnJuxbf0rSIPpLMB3y1+Y/C9zGkNblPkcUBTrQs8fTDTI1rPEHA75zOHsQiTZo31MOTeVJZw9jCv/cXvpPT7rCHIXyuHcG8KohSDBc2+vLVlMe1P5RbRGm+x6rcJsr2ypS9V5ogKLdjAEL+L+Y5s/eK+MtmNW23PRl69LkFhl3vp8//Z+9phYYilC9RxBZGVLKKIA8veZPJ9/ghe6c37jqfcMEnQL90b/YzWYcUSwuZDKfBQQgiK2WYzvWpJDN6gN6ugCiQ+3wEMKZEc9M181GtgGpbewapbssw9EzH9qrCtlpq/7qbeefPmJ+QwNnPVfGT15+UX7cXgUODAMA0lhV5XMMiXpCFZW93Y4mm1sbrrv6/9ADy513Wul0/Tnd552MEsBwsNlnhttp9ZAiwAHBGE97Q+k9ppGwhwP4dp9XDIAHhr6O0Sj45L8Mv32TMZiQ6T3nhMv2zd2xsGoWuAFF2TauaN/CXlYkt5iS8GdKaM95Nb0B9zW7xqKspgX6dw+84pxoEuyET4BFGfn9g31eTU5IiLRefcOvjkVZ7fSqcPAlMJtoP81YlOEVA/AOKsoBVBwBNSPJ57KufJ8YO/e503XNhjWUErVQRbx2x9pe3BooVjIcLsn3gFYCax/NTDqQfdMU0x0Ot5qeh9oOOHZ1jsjpH2UJAA==';
  fog.innerHTML = '<div class="fog-spread"><div class="fog-hand"></div></div>' +
    '<div class="fog-palm"><span class="fog-mark">8AM</span><span class="fog-caption">TOP 10</span></div>';

  // Tint the lossless capsule masks once. Only these small bitmaps are animated.
  function paintPrints() {
    if (leaving || signal.aborted) return;
    const size = atlas.naturalWidth;
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const ink = tile.getContext('2d');
    const style = getComputedStyle(fog);
    const colors = ['--fog-halo', '--fog-core'].map(key => style.getPropertyValue(key).trim());
    const poses = [
      ['soft', .42, palette === 'a' ? .60 : .25],
      ['bright', .78, palette === 'a' ? .70 : .65],
      ['clear', .42, .25]
    ];
    const hand = fog.querySelector('.fog-hand');
    poses.forEach(([name, outer, inner], row) => {
      const frame = document.createElement('canvas');
      frame.width = frame.height = size;
      frame.className = 'fog-' + name;
      const ctx = frame.getContext('2d');
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'lighter';
      colors.forEach((color, layer) => {
        ink.globalCompositeOperation = 'copy';
        ink.drawImage(atlas, 0, (row + 3 * layer) * size, size, size, 0, 0, size, size);
        ink.globalCompositeOperation = 'source-in';
        ink.fillStyle = color;
        ink.fillRect(0, 0, size, size);
        ctx.globalAlpha = layer === 0 ? outer : inner;
        ctx.drawImage(tile, 0, 0);
      });
      hand.append(frame);
    });
    fog.classList.add('fog-painted');
  }

  function noiseTile() {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 96;
    const ctx = tile.getContext('2d');
    const pixels = ctx.createImageData(96, 96);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const gray = Math.floor(Math.random() * 256);
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = gray;
      pixels.data[i+3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return 'url(' + tile.toDataURL() + ')';
  }
  fog.style.setProperty('--fog-noise', noiseTile());
  fog.addEventListener('pointerdown', e => {
    const spot = document.createElement('div');
    spot.className = 'fog-spot';
    spot.style.left = e.clientX + 'px';
    spot.style.top = e.clientY + 'px';
    fog.append(spot);
    setTimeout(() => spot.remove(), 1200);
  }, { signal });

  const visibleLongEnough = atlas.decode().then(paintPrints).then(() => new Promise(resolve => {
    requestAnimationFrame(() => {
      if (!leaving && !signal.aborted) hold = setTimeout(resolve, 1200);
    });
  }));

  function pageReady(resolve) {
    if (fog.dataset.page === 'entry') {
      if (document.readyState === 'complete') resolve();
      else window.addEventListener('load', resolve, { once: true, signal });
      return;
    }
    function watch() {
      const shelf = fog.dataset.page === 'shelf';
      const container = document.getElementById(shelf ? 'shelf' : 'vwrap');
      if (!container) return;
      function jacketsReady() {
        if (!window.CKA || !window.CKL) return false;
        const jackets = container.querySelectorAll('.vr .jk > .cv');
        if (jackets.length !== 5) return false;
        // The inline SVG is the real first cover. A later raster copy is optional.
        return [...jackets].every(cover => cover instanceof SVGElement || cover.naturalWidth > 0);
      }
      function check() {
        const ready = shelf ? container.querySelector('.slot') : jacketsReady();
        if (ready) {
          observer.disconnect();
          if (shelf) resolve();
          else Promise.all([...container.querySelectorAll('.vdisc img')].map(im => im.decode()))
            .then(resolve, () => { /* Wait for the deadline if a texture fails. */ });
        }
      }
      observer = new MutationObserver(check);
      observer.observe(container, { childList: true, subtree: !shelf });
      if (!shelf) document.addEventListener('load', e => {
        if (e.target.tagName === 'SCRIPT') check();
      }, { capture: true, signal });
      check();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', watch, { once: true, signal });
    } else watch();
  }
  Promise.all([visibleLongEnough, new Promise(pageReady)]).then(() => {
    if (!signal.aborted) leave();
  }).catch(() => { /* The independent deadline still reveals the page. */ });
})();
