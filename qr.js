/* Küçük QR kod üretici — bayt kipi, hata düzeltme seviyesi M, sürüm 1–10 (en fazla 213 bayt).
 * Kullanım: QR.matris('metin') → boolean[satır][sütun];  QR.svg('metin', {kenar: 4}) → <svg> metni.
 * Algoritma ISO/IEC 18004 standardına göre; ReportLab qrencoder çıktısıyla karşılaştırılarak doğrulandı. */
'use strict';
const QR = (() => {
  // Sürüm → [blok başına EC kodsözcüğü, [blok sayısı, blok başına veri kodsözcüğü], ...]  (seviye M)
  const BLOK = {
    1: [10, [1, 16]], 2: [16, [1, 28]], 3: [26, [1, 44]], 4: [18, [2, 32]], 5: [24, [2, 43]],
    6: [16, [4, 27]], 7: [18, [4, 31]], 8: [22, [2, 38], [2, 39]], 9: [22, [3, 36], [2, 37]], 10: [26, [4, 43], [1, 44]],
  };
  const HIZALAMA = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42],
    9: [6, 26, 46], 10: [6, 28, 50] };

  const veriKapasitesi = (v) => BLOK[v].slice(1).reduce((t, g) => t + g[0] * g[1], 0);

  function gfCarp(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsBolen(derece) {
    const s = new Array(derece).fill(0);
    s[derece - 1] = 1;
    let kok = 1;
    for (let i = 0; i < derece; i++) {
      for (let j = 0; j < s.length; j++) {
        s[j] = gfCarp(s[j], kok);
        if (j + 1 < s.length) s[j] ^= s[j + 1];
      }
      kok = gfCarp(kok, 0x02);
    }
    return s;
  }
  function rsKalan(veri, bolen) {
    const s = bolen.map(() => 0);
    for (const b of veri) {
      const carpan = b ^ s.shift();
      s.push(0);
      bolen.forEach((k, i) => { s[i] ^= gfCarp(k, carpan); });
    }
    return s;
  }

  function kodsozcukleri(baytlar, v) {
    const bitler = [];
    const ekle = (deger, uzunluk) => { for (let i = uzunluk - 1; i >= 0; i--) bitler.push((deger >>> i) & 1); };
    ekle(0b0100, 4);
    ekle(baytlar.length, v < 10 ? 8 : 16);
    baytlar.forEach((b) => ekle(b, 8));
    const kap = veriKapasitesi(v) * 8;
    ekle(0, Math.min(4, kap - bitler.length));
    while (bitler.length % 8) bitler.push(0);
    const veri = [];
    for (let i = 0; i < bitler.length; i += 8) veri.push(parseInt(bitler.slice(i, i + 8).join(''), 2));
    for (let p = 0; veri.length < veriKapasitesi(v); p++) veri.push(p % 2 ? 0x11 : 0xEC);

    const [ecSayi, ...gruplar] = BLOK[v];
    const bolen = rsBolen(ecSayi);
    const bloklar = [];
    let k = 0;
    gruplar.forEach(([adet, uzunluk]) => {
      for (let i = 0; i < adet; i++) {
        const d = veri.slice(k, k + uzunluk);
        k += uzunluk;
        bloklar.push({ d, ec: rsKalan(d, bolen) });
      }
    });
    const sonuc = [];
    const enUzun = Math.max(...bloklar.map((b) => b.d.length));
    for (let i = 0; i < enUzun; i++) bloklar.forEach((b) => { if (i < b.d.length) sonuc.push(b.d[i]); });
    for (let i = 0; i < ecSayi; i++) bloklar.forEach((b) => sonuc.push(b.ec[i]));
    return sonuc;
  }

  const MASKE = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
    (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
  ];

  function olustur(metin, secenek) {
    const baytlar = Array.from(new TextEncoder().encode(String(metin)));
    let v = 1;
    while (v <= 10 && 4 + (v < 10 ? 8 : 16) + baytlar.length * 8 > veriKapasitesi(v) * 8) v++;
    if (v > 10) throw new Error('QR için metin çok uzun');
    if (secenek && secenek.surum) v = secenek.surum;
    const n = v * 4 + 17;
    const m = Array.from({ length: n }, () => new Array(n).fill(false));
    const islev = Array.from({ length: n }, () => new Array(n).fill(false));
    const koy = (x, y, koyu) => { m[y][x] = koyu; islev[y][x] = true; };

    // Bulucu desenleri ve ayraçlar
    [[3, 3], [n - 4, 3], [3, n - 4]].forEach(([cx, cy]) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          koy(x, y, d !== 2 && d !== 4);
        }
      }
    });
    // Zamanlama
    for (let i = 0; i < n; i++) {
      if (!islev[6][i]) koy(i, 6, i % 2 === 0);
      if (!islev[i][6]) koy(6, i, i % 2 === 0);
    }
    // Hizalama desenleri
    const h = HIZALAMA[v];
    h.forEach((cy, a) => h.forEach((cx, b) => {
      if ((a === 0 && b === 0) || (a === 0 && b === h.length - 1) || (a === h.length - 1 && b === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) koy(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    // Biçim alanlarını ayır (sonra doldurulur), koyu modül
    const bicimYaz = (maske) => {
      const veri = (0 << 3) | maske; // M seviyesi = 00
      let kalan = veri;
      for (let i = 0; i < 10; i++) kalan = (kalan << 1) ^ ((kalan >>> 9) * 0x537);
      const b = ((veri << 10) | kalan) ^ 0x5412;
      const bit = (i) => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) koy(8, i, bit(i));
      koy(8, 7, bit(6));
      koy(8, 8, bit(7));
      koy(7, 8, bit(8));
      for (let i = 9; i < 15; i++) koy(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) koy(n - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) koy(8, n - 15 + i, bit(i));
      koy(8, n - 8, true);
    };
    bicimYaz(0);
    // Sürüm bilgisi (7 ve üstü)
    if (v >= 7) {
      let kalan = v;
      for (let i = 0; i < 12; i++) kalan = (kalan << 1) ^ ((kalan >>> 11) * 0x1F25);
      const b = (v << 12) | kalan;
      for (let i = 0; i < 18; i++) {
        const k = ((b >>> i) & 1) === 1;
        const a = n - 11 + (i % 3), c = Math.floor(i / 3);
        koy(a, c, k);
        koy(c, a, k);
      }
    }
    // Veriyi yerleştir
    const kod = kodsozcukleri(baytlar, v);
    let i = 0;
    for (let sag = n - 1; sag >= 1; sag -= 2) {
      if (sag === 6) sag = 5;
      for (let dikey = 0; dikey < n; dikey++) {
        for (let j = 0; j < 2; j++) {
          const x = sag - j;
          const yukari = ((sag + 1) & 2) === 0;
          const y = yukari ? n - 1 - dikey : dikey;
          if (!islev[y][x] && i < kod.length * 8) {
            m[y][x] = ((kod[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
            i++;
          }
        }
      }
    }
    // Maske seç
    const maskele = (k) => {
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!islev[y][x] && MASKE[k](x, y)) m[y][x] = !m[y][x];
    };
    let enIyi = secenek && secenek.maske !== undefined ? secenek.maske : -1;
    if (enIyi < 0) {
      let enAz = Infinity;
      for (let k = 0; k < 8; k++) {
        maskele(k);
        bicimYaz(k);
        const c = ceza(m, n);
        if (c < enAz) { enAz = c; enIyi = k; }
        maskele(k);
      }
    }
    maskele(enIyi);
    bicimYaz(enIyi);
    return m;
  }

  function ceza(m, n) {
    let c = 0;
    const satir = (i, j, dikey) => (dikey ? m[j][i] : m[i][j]);
    for (const dikey of [false, true]) {
      for (let i = 0; i < n; i++) {
        let seri = 1;
        for (let j = 1; j < n; j++) {
          if (satir(i, j, dikey) === satir(i, j - 1, dikey)) {
            seri++;
            if (seri === 5) c += 3; else if (seri > 5) c++;
          } else seri = 1;
        }
        for (let j = 0; j + 10 < n; j++) {
          const p = [];
          for (let k = 0; k < 11; k++) p.push(satir(i, j + k, dikey) ? 1 : 0);
          const s = p.join('');
          if (s === '10111010000' || s === '00001011101') c += 40;
        }
      }
    }
    for (let y = 0; y < n - 1; y++) {
      for (let x = 0; x < n - 1; x++) {
        const k = m[y][x];
        if (k === m[y][x + 1] && k === m[y + 1][x] && k === m[y + 1][x + 1]) c += 3;
      }
    }
    let koyu = 0;
    m.forEach((r) => r.forEach((k) => { if (k) koyu++; }));
    c += Math.floor(Math.abs(koyu * 100 / (n * n) - 50) / 5) * 10;
    return c;
  }

  function svg(metin, secenek) {
    const kenar = (secenek && secenek.kenar !== undefined) ? secenek.kenar : 4;
    const m = olustur(metin);
    const n = m.length;
    let yol = '';
    m.forEach((r, y) => r.forEach((k, x) => { if (k) yol += `M${x + kenar} ${y + kenar}h1v1h-1z`; }));
    const t = n + kenar * 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges">` +
      `<rect width="${t}" height="${t}" fill="#fff"/><path d="${yol}" fill="#000"/></svg>`;
  }

  return { matris: olustur, svg };
})();
