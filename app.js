/* TEKNOBIL Depo — tek sayfalık web uygulaması (çerçevesiz, derleme gerektirmez). */
'use strict';

// ------------------------------------------------------------------ durum ve yardımcılar
const D = {
  token: localStorage.getItem('depo_token') || '',
  bas: null,            // baslangic: kullanici, yetki, ayarlar, kategoriler, listeler, konumlar, takimlar
  malzemeler: [],
  sepet: JSON.parse(localStorage.getItem('depo_sepet') || '[]'),
  sekme: 'malzemeler',
  filtre: { q: '', kat: '', konum: '', tur: '', gizliHurda: true },
  limit: 60,
  oduncSekme: 'benim',
  oduncOnbellek: {},    // kapsam → son çekilen ödünç listesi (sekme açılınca hemen gösterilir)
  yonetim: null,        // { kullanicilar, takimlar }
  gorunum: localStorage.getItem('depo_gorunum') || 'liste',   // 'liste' | 'foto'
  dp: { yol: '', kutu: '' },   // dolap paneli: açık konum, seçili kutu/raf
  dpLimit: 60,
};

const $ = (s, k) => (k || document).querySelector(s);
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const kodu = (deger) => String(deger || '').split(' · ')[0];
const adi = (deger) => { const p = String(deger || '').split(' · '); return p[1] || p[0]; };

function tarih(x, saatli) {
  if (!x) return '';
  const d = new Date(x);
  if (isNaN(d)) return esc(x);
  const g = d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return saatli ? g + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : g;
}

function bildir(mesaj, hata) {
  const b = $('#bildirim');
  b.textContent = mesaj;
  b.className = hata ? 'hata' : '';
  b.hidden = false;
  clearTimeout(bildir.z);
  bildir.z = setTimeout(() => { b.hidden = true; }, hata ? 5000 : 2800);
}

// Drive küçük resim adresindeki boyutu değiştir (listede büyük fotoğraf indirmemek için)
const fotoUrl = (u, w) => (u ? String(u).replace(/([?&]sz=)w\d+/, '$1w' + w) : '');

let bekleyenIstek = 0;
/** tazele=true: yazma işleminin yanıtına güncel veri de eklenir (ayrı bir yükleme isteği gerekmez). */
async function api(islem, veri, tazele) {
  if (!window.DEPO_API) throw new Error('config.js içinde DEPO_API adresi tanımlı değil');
  bekleyenIstek++;
  $('#yukleniyor').hidden = false;
  try {
    const yanit = await fetch(window.DEPO_API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // ön kontrol (CORS preflight) olmasın diye
      body: JSON.stringify({ islem, token: D.token, veri: veri || {}, tazele: !!tazele }),
    });
    const j = await yanit.json();
    if (!j.ok) {
      if (j.oturumBitti) { cikis(true); }
      throw new Error(j.hata || 'Bilinmeyen hata');
    }
    if (j.tazele) veriUygula(j.tazele);
    return j;
  } finally {
    bekleyenIstek--;
    if (!bekleyenIstek) $('#yukleniyor').hidden = true;
  }
}

async function dene(fn) {
  try { return await fn(); } catch (e) { bildir(e.message, true); return null; }
}

function sepetKaydet() {
  localStorage.setItem('depo_sepet', JSON.stringify(D.sepet));
  const n = D.sepet.length;
  $('#rozetSepet').hidden = !n;
  $('#rozetSepet').textContent = n;
}

const yetki = () => (D.bas && D.bas.yetki) || {};
const malzeme = (kod) => D.malzemeler.find((m) => m.kod === kod);
const konumAdi = (tam) => { const k = (D.bas.konumlar || []).find((x) => x.tam === tam); return k ? k.ad : ''; };

// ------------------------------------------------------------------ modal
function modal(baslik, govde) {
  const m = $('#modal');
  m.innerHTML = `<div class="pencere" role="dialog" aria-modal="true">
    <div class="pencere-ust"><h2>${esc(baslik)}</h2><button class="kapat" onclick="modalKapat()" aria-label="Kapat">✕</button></div>
    ${govde}</div>`;
  m.hidden = false;
  m.onclick = (e) => { if (e.target === m) modalKapat(); };
}
function modalKapat() { qrDurdur(); $('#modal').hidden = true; $('#modal').innerHTML = ''; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modalKapat(); });

// ------------------------------------------------------------------ açılış ve giriş
async function basla() {
  document.querySelectorAll('#alt button').forEach((b) => { b.onclick = () => git(b.dataset.sekme); });
  sepetKaydet();
  if (!window.DEPO_API) {
    $('#icerik').innerHTML = '<div class="kart bos">Kurulum eksik: <code>config.js</code> içine Apps Script web uygulaması adresini yazın.</div>';
    return;
  }
  if (!D.token) return girisEkrani();
  // Son veriyi cihazdan hemen göster, güncelini arka planda çek
  let onbellek = null;
  try { onbellek = JSON.parse(localStorage.getItem('depo_onbellek') || 'null'); } catch (e) { /* bozuksa yok say */ }
  if (onbellek && onbellek.bas && onbellek.malzemeler) {
    veriUygula(Object.assign({}, onbellek.bas, { malzemeler: onbellek.malzemeler }), true);
    if (!hashIsle()) git(D.sekme);
    if (await dene(yukle)) ekraniTazele();
    return;
  }
  const ok = await dene(yukle);
  if (ok && !hashIsle()) git(D.sekme);
}

async function yukle() {
  let h;
  try {
    h = await api('hepsi');
  } catch (e) {
    if (!/Bilinmeyen işlem/.test(e.message)) throw e;
    const [b, m] = await Promise.all([api('baslangic'), api('malzemeler')]); // eski API sürümü
    h = Object.assign({}, b, { malzemeler: m.malzemeler });
  }
  veriUygula(h);
  return true;
}

/** Sunucudan gelen toplu veriyi uygular; kaydetme=true değilse cihaza da yazar. */
function veriUygula(h, kaydetme) {
  if (!h || !h.kullanici || !Array.isArray(h.konumlar) || !Array.isArray(h.malzemeler)) throw new Error('Sunucudan eksik veri geldi');
  const bas = Object.assign({}, h);
  ['malzemeler', 'ok', 'tazele', 'oduncler'].forEach((x) => delete bas[x]);
  D.bas = bas;
  D.malzemeler = h.malzemeler || [];
  const k = bas.kullanici;
  $('#kimlik').textContent = `${k.ad || k.kadi} · ${k.rol}${k.rol === 'Öğrenci' && k.seviye ? ' · ' + k.seviye + '. seviye' : ''}`;
  $('#alt').hidden = false;
  const r = $('#rozetOdunc');
  r.hidden = !bas.bekleyenTalep;
  r.textContent = bas.bekleyenTalep;
  // sepette artık olmayan malzemeleri ayıkla
  D.sepet = D.sepet.filter((x) => malzeme(x.kod));
  sepetKaydet();
  if (!kaydetme) onbellekKaydet();
}

function onbellekKaydet() {
  try {
    localStorage.setItem('depo_onbellek', JSON.stringify({ bas: D.bas, malzemeler: D.malzemeler, zaman: Date.now() }));
  } catch (e) { /* yer yoksa önbelleksiz devam */ }
}

/** Veri değişince açık ekranı (form içermeyenleri) yeniden çiz. */
function ekraniTazele() {
  if (!D.bas) return;
  if (D.sekme === 'malzemeler' && $('#liste')) listeCiz();
  else if (D.sekme === 'dolaplar') dolapEkrani();
  else if (D.sekme === 'konumlar') konumlarEkrani();
}

function girisEkrani(mesaj) {
  $('#alt').hidden = true;
  $('#kimlik').textContent = '';
  $('#icerik').innerHTML = `
    <form class="giris kart" onsubmit="girisYap(event)">
      <img src="logo.png" alt="Teknobil" class="logo-buyuk">
      <h1>Malzeme Deposu</h1>
      <p class="soluk">Okul hesabınızla giriş yapın</p>
      ${mesaj ? `<p class="etiket kirmizi">${esc(mesaj)}</p>` : ''}
      <label for="gKadi">Kullanıcı adı</label>
      <input id="gKadi" autocomplete="username" autocapitalize="none" required>
      <label for="gSifre">Şifre</label>
      <input id="gSifre" type="password" autocomplete="current-password" required>
      <p></p>
      <button class="btn tam">Giriş yap</button>
      <p class="soluk">Hesabınız yoksa depo sorumlusu öğretmene başvurun.</p>
    </form>`;
  setTimeout(() => $('#gKadi') && $('#gKadi').focus(), 50);
}

async function girisYap(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  try {
    const j = await api('giris', { kadi: $('#gKadi').value, sifre: $('#gSifre').value });
    D.token = j.token;
    localStorage.setItem('depo_token', j.token);
    await yukle();
    if (!hashIsle()) git('malzemeler');
  } catch (err) {
    bildir(err.message, true);
    btn.disabled = false;
  }
}

function cikis(sessiz) {
  D.token = '';
  D.bas = null;
  D.oduncOnbellek = {};
  localStorage.removeItem('depo_token');
  localStorage.removeItem('depo_onbellek');
  modalKapat();
  girisEkrani(sessiz ? 'Oturum sona erdi, tekrar giriş yapın.' : '');
}

function git(sekme, veri) {
  D.sekme = sekme;
  document.querySelectorAll('#alt button').forEach((b) => b.classList.toggle('aktif', b.dataset.sekme === sekme));
  window.scrollTo(0, 0);
  ({ malzemeler: malzemelerEkrani, dolaplar: dolapEkrani, konumlar: konumlarEkrani, odunc: oduncEkrani, sepet: sepetEkrani,
    menu: menuEkrani, kullanicilar: kullanicilarEkrani, takimlar: takimlarEkrani, etiket: etiketEkrani }[sekme] || malzemelerEkrani)(veri);
}

// ------------------------------------------------------------------ malzemeler
function secenekler(liste, secili, bosEtiket) {
  return (bosEtiket !== undefined ? `<option value="">${esc(bosEtiket)}</option>` : '') +
    liste.map((x) => {
      const v = typeof x === 'object' ? x.v : x;
      const t = typeof x === 'object' ? x.t : x;
      return `<option value="${esc(v)}"${String(v) === String(secili) ? ' selected' : ''}>${esc(t)}</option>`;
    }).join('');
}

function konumSecenekleri() {
  return D.bas.konumlar.slice().sort((a, b) => String(a.tam).localeCompare(String(b.tam), 'tr'))
    .map((k) => ({ v: k.tam, t: `${k.tam} — ${k.ad || k.tur}` }));
}

function malzemelerEkrani() {
  const f = D.filtre;
  $('#icerik').innerHTML = `
    <div class="arac">
      <div class="satir">
        <input id="ara" class="esnek" type="search" placeholder="Ara: ad, kod, not, proje…" value="${esc(f.q)}">
        <button class="btn ikincil" onclick="qrOkut()" title="QR etiket okut" aria-label="QR etiket okut">📷</button>
        ${yetki().ogretmen ? '<button class="btn" onclick="malzemeFormu()">+ Yeni</button>' : ''}
      </div>
      <div class="filtreler">
        <select id="fKat">${secenekler(D.bas.kategoriler.map((k) => ({ v: k.deger, t: k.ad })), f.kat, 'Tüm kategoriler')}</select>
        <select id="fKonum">${secenekler(konumSecenekleri(), f.konum, 'Tüm konumlar')}</select>
        <select id="fTur">${secenekler(D.bas.listeler.tur, f.tur, 'Tüm türler')}</select>
      </div>
      <label class="kutu"><input type="checkbox" id="fHurda" ${f.gizliHurda ? 'checked' : ''}> Hurda/kayıp olanları gizle</label>
    </div>
    <div id="liste"></div>`;
  const yenile = () => {
    f.q = $('#ara').value; f.kat = $('#fKat').value; f.konum = $('#fKonum').value; f.tur = $('#fTur').value;
    f.gizliHurda = $('#fHurda').checked; D.limit = 60; listeCiz();
  };
  $('#ara').oninput = yenile;
  ['#fKat', '#fKonum', '#fTur', '#fHurda'].forEach((s) => { $(s).onchange = yenile; });
  listeCiz();
}

function filtrele() {
  const f = D.filtre;
  const kelimeler = norm(f.q).split(/\s+/).filter(Boolean);
  return D.malzemeler.filter((m) => {
    if (f.kat && m.ana !== f.kat) return false;
    if (f.tur && m.tur !== f.tur) return false;
    if (f.konum && m.konum !== f.konum && !String(m.konum).startsWith(f.konum + '-')) return false;
    if (f.gizliHurda && (m.durum === 'Hurda' || m.durum === 'Kayıp')) return false;
    if (kelimeler.length) {
      const metin = norm([m.ad, m.kod, m.alt, m.ana, m.not, m.proje, m.konum].join(' '));
      return kelimeler.every((k) => metin.includes(k));
    }
    return true;
  }).sort((a, b) => String(a.ad).localeCompare(String(b.ad), 'tr'));
}

const azMi = (m) => m.min !== '' && m.min !== undefined && m.min !== null && m.miktar < m.min;
const pasifMi = (m) => m.durum === 'Hurda' || m.durum === 'Kayıp';

function gorunumDugmeleri(sonra) {
  const b = (g, yazi) => `<button class="${D.gorunum === g ? 'aktif' : ''}" onclick="gorunumAyarla('${g}');${sonra}">${yazi}</button>`;
  return `<div class="gorunum" role="group" aria-label="Görünüm">${b('liste', '☰ Liste')}${b('foto', '🖼️ Fotoğraf')}</div>`;
}
function gorunumAyarla(g) { D.gorunum = g; localStorage.setItem('depo_gorunum', g); }

/** Malzeme listesini seçili görünümde (liste / fotoğraflı) çizer. */
function malzemelerHtml(liste, limit, dahaCagri) {
  const parca = liste.slice(0, limit);
  return (D.gorunum === 'foto' ? `<div class="izgara">${parca.map(fotoKarti).join('')}</div>` : parca.map(malzemeKarti).join('')) +
    (liste.length > limit ? `<button class="btn ikincil tam" onclick="${dahaCagri}">Daha fazla göster (${liste.length - limit})</button>` : '');
}

function fotoKarti(m) {
  return `<div class="fkart${azMi(m) ? ' az' : ''}${pasifMi(m) ? ' pasif' : ''}" onclick="malzemeDetay('${esc(m.kod)}')">
    <div class="fk-resim">${m.foto ? `<img src="${esc(fotoUrl(m.foto, 400))}" alt="" loading="lazy" decoding="async">` : '<span>📦</span>'}
      <span class="fk-stok">${esc(m.miktar)} ${esc(m.birim || '')}</span>
      ${m.oduncte ? `<span class="fk-odunc">${esc(m.oduncte)} ödünçte</span>` : ''}</div>
    <div class="fk-ad">${esc(m.ad)}</div>
    <div class="soluk fk-alt">${esc(m.kod)} · 📍 ${esc(m.konum || '—')}</div>
  </div>`;
}

function malzemeKarti(m) {
  const az = azMi(m);
  const pasif = pasifMi(m);
  return `<div class="kart mlz${az ? ' az' : ''}${pasif ? ' pasif' : ''}" onclick="malzemeDetay('${esc(m.kod)}')">
    ${m.foto ? `<img class="foto" src="${esc(fotoUrl(m.foto, 160))}" alt="" loading="lazy" decoding="async">` : '<div class="foto-yok">📦</div>'}
    <div class="esnek" style="min-width:0">
      <div class="ad">${esc(m.ad)}</div>
      <div class="soluk">${esc(m.kod)} · ${esc(adi(m.alt))}</div>
      <div class="soluk">📍 ${esc(m.konum || 'konum yok')}</div>
    </div>
    <div class="stok"><b>${esc(m.miktar)}</b>${esc(m.birim || '')}${m.oduncte ? `<br><span class="etiket sari">${m.oduncte} ödünçte</span>` : ''}</div>
  </div>`;
}

function listeCiz() {
  const s = filtrele();
  const el = $('#liste');
  if (!el) return;
  if (!s.length) {
    el.innerHTML = `<div class="bos">${D.malzemeler.length ? 'Aramaya uyan malzeme yok.' : 'Henüz malzeme girilmemiş.'}</div>`;
    return;
  }
  el.innerHTML = `<div class="satir liste-ust"><span class="soluk esnek">${s.length} malzeme</span>${gorunumDugmeleri('listeCiz()')}</div>` +
    malzemelerHtml(s, D.limit, 'D.limit+=60;listeCiz()');
}

function malzemeDetay(kod) {
  const m = malzeme(kod);
  if (!m) return;
  const y = yetki();
  const alinabilir = m.miktar > 0 && m.durum !== 'Hurda' && m.durum !== 'Kayıp';
  const sepette = D.sepet.find((x) => x.kod === kod);
  modal(m.ad, `
    ${m.foto ? `<img class="buyuk-foto" src="${esc(m.foto)}" alt="">` : ''}
    <table class="bilgi">
      <tr><td>Kod</td><td><b>${esc(m.kod)}</b></td></tr>
      <tr><td>Kategori</td><td>${esc(adi(m.ana))} › ${esc(adi(m.alt))}</td></tr>
      <tr><td>Tür</td><td>${esc(m.tur)}</td></tr>
      <tr><td>Depoda</td><td><b>${esc(m.miktar)}</b> ${esc(m.birim)}${m.min !== '' ? ` <span class="soluk">(en az ${esc(m.min)})</span>` : ''}</td></tr>
      ${m.oduncte ? `<tr><td>Ödünçte</td><td>${esc(m.oduncte)} ${esc(m.birim)}</td></tr>` : ''}
      <tr><td>Konum</td><td>${esc(m.konum)}<br><span class="soluk">${esc(konumAdi(m.konum))}</span></td></tr>
      <tr><td>Durum</td><td>${esc(m.durum)}</td></tr>
      ${m.proje ? `<tr><td>Proje</td><td>${esc(m.proje)}</td></tr>` : ''}
      ${m.not ? `<tr><td>Not</td><td>${esc(m.not)}</td></tr>` : ''}
    </table>
    ${kimdeHtml(m)}
    ${alinabilir ? `
      <h3>${y.onaysiz ? 'Almak için sepete ekle' : 'Ödünç istemek için sepete ekle'}</h3>
      <div class="satir">
        <input id="dAdet" type="number" min="1" max="${esc(m.miktar)}" value="${sepette ? sepette.adet : 1}" style="width:100px">
        <button class="btn yesil esnek" onclick="sepeteEkle('${esc(m.kod)}')">${sepette ? 'Sepeti güncelle' : 'Sepete ekle'}</button>
      </div>
      ${y.onayVerir ? `<button class="btn tam" style="margin-top:8px" onclick="oduncVerHizli('${esc(m.kod)}')">🤝 Bir öğrenciye ödünç ver</button>` : ''}` : `<p class="etiket gri">${m.miktar > 0 ? 'Bu malzeme verilemez (' + esc(m.durum) + ')' : 'Depoda kalmadı'}</p>`}
    ${y.ogretmen ? `
      <h3>Öğretmen işlemleri</h3>
      <div class="satir">
        <button class="btn ikincil" onclick="malzemeFormu('${esc(m.kod)}')">✏️ Düzenle</button>
        <label class="btn ikincil" style="margin:0;color:var(--lacivert);font-size:15px">📷 Fotoğraf
          <input type="file" accept="image/*" capture="environment" hidden onchange="fotoSec(this,'${esc(m.kod)}')">
        </label>
        <button class="btn ikincil" onclick="gecmisGoster('${esc(m.kod)}')">🕘 Geçmiş</button>
        <button class="btn ikincil" onclick="modalKapat();etiketAc('malzeme',['${esc(m.kod)}'])">🏷️ Etiket</button>
        ${m.konum ? `<button class="btn ikincil" onclick="modalKapat();dolapAc('${esc(m.konum)}')">🗄️ Dolapta göster</button>` : ''}
        <button class="btn kirmizi" onclick="malzemeSil('${esc(m.kod)}')">🗑️ Sil</button>
      </div>
      <label>Stok girişi / çıkışı (ör. 10 ya da -3)</label>
      <div class="satir">
        <input id="dDegisim" type="number" style="width:110px" placeholder="±adet">
        <input id="dAciklama" class="esnek" placeholder="Açıklama (ör. yeni alım)">
        <button class="btn" onclick="stokDegistir('${esc(m.kod)}')">Kaydet</button>
      </div>
      <div id="gecmis"></div>` : ''}
  `);
}

function sepeteEkle(kod) {
  const m = malzeme(kod);
  const adet = parseInt($('#dAdet').value, 10);
  if (!(adet >= 1)) return bildir('Adet en az 1 olmalı', true);
  if (adet > m.miktar) return bildir(`Depoda yalnızca ${m.miktar} ${m.birim || ''} var`, true);
  const v = D.sepet.find((x) => x.kod === kod);
  if (v) v.adet = adet; else D.sepet.push({ kod, adet });
  sepetKaydet();
  modalKapat();
  bildir('Sepete eklendi');
}

async function stokDegistir(kod) {
  const degisim = parseInt($('#dDegisim').value, 10);
  if (!degisim) return bildir('Pozitif (giriş) ya da negatif (çıkış) bir sayı girin', true);
  const j = await dene(() => api('stokDegistir', { kod, degisim, aciklama: $('#dAciklama').value }));
  if (!j) return;
  malzeme(kod).miktar = j.miktar;
  onbellekKaydet();
  bildir('Stok güncellendi: ' + j.miktar);
  malzemeDetay(kod);
  ekraniTazele();
}

async function malzemeSil(kod) {
  const m = malzeme(kod);
  if (!m) return;
  if (!confirm(`"${m.ad}" (${kod}) silinsin mi?\n\nDepoda ${m.miktar} ${m.birim || ''} görünüyor. Silinen satırın bir kopyası ` +
    'E-Tablodaki Hareketler sayfasına yazılır; uygulamadan geri alınamaz.')) return;
  const j = await dene(() => api('malzemeSil', { kod }));
  if (!j) return;
  D.malzemeler = D.malzemeler.filter((x) => x.kod !== kod);
  D.sepet = D.sepet.filter((x) => x.kod !== kod);
  sepetKaydet();
  onbellekKaydet();
  modalKapat();
  bildir('Silindi: ' + kod);
  ekraniTazele();
}

async function gecmisGoster(kod) {
  const j = await dene(() => api('malzemeGecmisi', { kod }));
  if (!j || !$('#gecmis')) return;
  $('#gecmis').innerHTML = '<h3>Geçmiş</h3>' + (j.gecmis.length ? j.gecmis.map((h) => `
    <div class="kart"><b>${esc(h.islem)}</b> ${h.degisim !== '' ? `<span class="etiket">${h.degisim > 0 ? '+' : ''}${esc(h.degisim)}</span>` : ''}
    <div class="soluk">${tarih(h.zaman, true)} · ${esc(h.kullanici)} ${h.aciklama ? '· ' + esc(h.aciklama) : ''}</div></div>`).join('')
    : '<p class="soluk">Kayıt yok.</p>');
}

async function fotoKucult(dosya, maks) {
  const resim = await createImageBitmap(dosya);
  const oran = Math.min(1, maks / Math.max(resim.width, resim.height));
  const c = document.createElement('canvas');
  c.width = Math.round(resim.width * oran);
  c.height = Math.round(resim.height * oran);
  c.getContext('2d').drawImage(resim, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

async function fotoSec(input, kod) {
  const dosya = input.files && input.files[0];
  if (!dosya) return;
  try {
    const veri = await fotoKucult(dosya, D.bas.ayarlar.fotoPiksel || 1280);
    const j = await api('fotoYukle', { kod, veri });
    malzeme(kod).foto = j.foto;
    onbellekKaydet();
    bildir('Fotoğraf kaydedildi');
    malzemeDetay(kod);
    ekraniTazele();
  } catch (e) { bildir(e.message, true); }
}

function malzemeFormu(kod, onDeger) {
  const m = kod ? malzeme(kod) : Object.assign({ tur: '', birim: 'adet', durum: 'Sağlam', miktar: 0, min: '',
    konum: D.filtre.konum || '', ana: D.filtre.kat || '' }, onDeger || {});
  const kat = D.bas.kategoriler;
  modal(kod ? 'Malzemeyi düzenle' : 'Yeni malzeme', `
    <form onsubmit="malzemeKaydet(event,'${esc(kod || '')}')">
      ${kod ? `<p class="soluk">Kod: <b>${esc(kod)}</b></p>` : '<p class="soluk">Kod, kategoriye göre otomatik verilir.</p>'}
      <label>Ad *</label><input name="ad" required value="${esc(m.ad)}" placeholder="ör. HC-SR04 ultrasonik mesafe sensörü">
      <label>Ana kategori *</label>
      <select name="ana" required onchange="altlariDoldur(this.form)">${secenekler(kat.map((k) => ({ v: k.deger, t: k.deger })), m.ana, 'Seçin')}</select>
      <label>Alt kategori *</label><select name="alt" required></select>
      <label>Tür *</label><select name="tur" required>${secenekler(D.bas.listeler.tur, m.tur, 'Seçin')}</select>
      <div class="satir">
        <div class="esnek"><label>Depodaki miktar</label><input name="miktar" type="number" min="0" value="${esc(m.miktar)}"></div>
        <div class="esnek"><label>Birim</label><select name="birim">${secenekler(D.bas.listeler.birim, m.birim)}</select></div>
        <div class="esnek"><label>En az stok</label><input name="min" type="number" min="0" value="${esc(m.min)}" placeholder="uyarı için"></div>
      </div>
      <label>Konum</label><select name="konum">${secenekler(konumSecenekleri(), m.konum, '— konum seçin —')}</select>
      <label>Durum</label><select name="durum">${secenekler(D.bas.listeler.durum, m.durum)}</select>
      <label>Proje / takım</label><input name="proje" list="projeListe" value="${esc(m.proje)}" placeholder="ör. TEKNOCAR">
      <datalist id="projeListe">${D.bas.takimlar.map((t) => `<option value="${esc(t.kod)}">`).join('')}</datalist>
      <label>Not</label><textarea name="not">${esc(m.not)}</textarea>
      <p></p>
      <button class="btn tam">Kaydet</button>
      ${!kod ? '<label class="kutu"><input type="checkbox" name="devam"> Kaydettikten sonra aynı kategori/konumla yenisini aç (sayım için)</label>' : ''}
    </form>`);
  const form = $('#modal form');
  altlariDoldur(form, m.alt);
}

function altlariDoldur(form, secili) {
  const k = D.bas.kategoriler.find((x) => x.deger === form.ana.value);
  form.alt.innerHTML = secenekler(k ? k.altlar.map((a) => ({ v: a.deger, t: a.deger })) : [], secili, 'Seçin');
}

async function malzemeKaydet(e, kod) {
  e.preventDefault();
  const f = e.target;
  const veri = { kod: kod || '', ad: f.ad.value, ana: f.ana.value, alt: f.alt.value, tur: f.tur.value, miktar: f.miktar.value || 0,
    birim: f.birim.value, min: f.min.value, konum: f.konum.value, durum: f.durum.value, proje: f.proje.value, not: f.not.value };
  const devam = f.devam && f.devam.checked;
  f.querySelector('button').disabled = true;
  const j = await dene(() => api('malzemeKaydet', veri));
  if (!j) { f.querySelector('button').disabled = false; return; }
  if (j.malzeme) {
    // Sunucu kaydedilen satırı döndürür: tüm listeyi yeniden çekmeye gerek yok
    const eski = malzeme(j.kod);
    j.malzeme.oduncte = eski ? eski.oduncte : 0;
    j.malzeme.kimde = eski ? eski.kimde : [];
    if (eski) Object.assign(eski, j.malzeme); else D.malzemeler.push(j.malzeme);
    onbellekKaydet();
  } else {
    await dene(async () => { D.malzemeler = (await api('malzemeler')).malzemeler; });
  }
  bildir((kod ? 'Güncellendi: ' : 'Eklendi: ') + j.kod);
  if (devam) malzemeFormu('', { ana: veri.ana, alt: veri.alt, tur: veri.tur, birim: veri.birim, konum: veri.konum, proje: veri.proje });
  else if (kod) malzemeDetay(kod); else modalKapat();
  ekraniTazele();
}

// ------------------------------------------------------------------ sepet
function sepetEkrani() {
  const y = yetki();
  const takimlar = D.bas.takimlar.filter((t) => t.benim || y.ogretmen);
  if (!D.sepet.length) {
    $('#icerik').innerHTML = '<h2>Sepet</h2><div class="kart bos">Sepet boş. Malzemeler sekmesinden ekleyin.</div>';
    return;
  }
  $('#icerik').innerHTML = `
    <h2>Sepet</h2>
    ${D.sepet.map((x, i) => {
      const m = malzeme(x.kod);
      return `<div class="kart satir">
        <div class="esnek"><b>${esc(m.ad)}</b><div class="soluk">${esc(m.kod)} · 📍 ${esc(m.konum)} · depoda ${esc(m.miktar)}</div></div>
        <input type="number" min="1" max="${esc(m.miktar)}" value="${esc(x.adet)}" style="width:80px" onchange="D.sepet[${i}].adet=parseInt(this.value,10)||1;sepetKaydet()">
        <button class="btn kirmizi kucuk" onclick="D.sepet.splice(${i},1);sepetKaydet();sepetEkrani()">Sil</button>
      </div>`;
    }).join('')}
    <div class="kart">
      ${y.onayVerir ? `
        <label>Malzemeyi kim alıyor?</label>
        <div id="aliciAlan"></div>` : ''}
      <label>Takım (isteğe bağlı)</label>
      <select id="sTakim">${secenekler(takimlar.map((t) => ({ v: t.kod, t: 'Takım: ' + t.ad })), D.sepetTakim || '', 'Takımsız')}</select>
      <label>Not (isteğe bağlı)</label>
      <input id="sNot" placeholder="ör. TEKNOCAR motor testi için">
      <p class="soluk" id="sAciklama"></p>
      <button class="btn yesil tam" id="sGonder" onclick="talepGonder(this)"></button>
    </div>`;
  aliciCiz();
}

/** Başkası adına verme: öğretmen, yönetici ve 1. seviye öğrenci için kişi seçimi. D.alici = seçilen kullanıcı adı. */
function aliciCiz() {
  const y = yetki();
  const kisi = D.alici && (D.bas.kisiler || []).find((u) => u.kadi === D.alici);
  if (D.alici && !kisi) D.alici = '';
  const el = $('#aliciAlan');
  if (el) {
    el.innerHTML = kisi
      ? `<div class="satir secili-kisi"><span class="esnek">👤 <b>${esc(kisi.ad || kisi.kadi)}</b>
          <span class="soluk">${esc(kisi.kadi)}${kisi.sinif ? ' · ' + esc(kisi.sinif) : ''}</span></span>
          <button class="btn ikincil kucuk" onclick="D.alici='';aliciCiz()">Değiştir</button></div>`
      : `<div class="satir"><button class="btn ikincil kucuk" disabled>👤 Kendim</button>
          <input id="aliciAra" class="esnek" type="search" placeholder="ya da öğrenci adı / sınıf yazın…" autocomplete="off"></div>
          <div id="aliciSonuc"></div>`;
    const ara = $('#aliciAra');
    if (ara) {
      ara.oninput = () => aliciAra(ara.value);
      // Enter: tek sonuç varsa onu seç
      ara.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = document.querySelectorAll('#aliciSonuc .kisi-sec'); if (b.length === 1) b[0].click(); } };
    }
    if (!D.bas.kisiler) $('#aliciSonuc').innerHTML = '<p class="soluk">Kişi listesi yükleniyor…</p>';
  }
  const adina = !!kisi;
  $('#sAciklama').textContent = (adina
    ? `Talep oluşturulmadan doğrudan ${kisi.ad || kisi.kadi} adına ödünç verilir; iade ondan beklenir.`
    : y.onaysiz ? 'Onay gerekmeden kaydedilir; malzemeyi dolaptan alabilirsiniz.'
      : 'Talebiniz onaya gider. Onaylanınca malzemeyi teslim alabilirsiniz.') +
    ` Varsayılan iade süresi ${D.bas.ayarlar.oduncGun} gün (hafta sonu pazartesiye kayar). Sarf malzemeler iade edilmez.`;
  $('#sGonder').textContent = adina ? `🤝 ${kisi.ad || kisi.kadi} adına ödünç ver` : y.onaysiz ? 'Teslim aldım, kaydet' : 'Onaya gönder';
}

function aliciAra(q) {
  const el = $('#aliciSonuc');
  const kel = norm(q).split(/\s+/).filter(Boolean);
  if (!el) return;
  if (!kel.length) { el.innerHTML = ''; return; }
  if (!D.bas.kisiler) { el.innerHTML = '<p class="soluk">Kişi listesi yükleniyor…</p>'; return; }
  const ben = D.bas.kullanici.kadi;
  const s = (D.bas.kisiler || []).filter((u) => u.kadi !== ben && kel.every((k) => norm([u.ad, u.kadi, u.sinif].join(' ')).includes(k)))
    .sort((a, b) => String(a.ad).localeCompare(String(b.ad), 'tr')).slice(0, 8);
  el.innerHTML = s.length ? s.map((u) => `<button class="kisi-sec" onclick="D.alici='${esc(u.kadi)}';aliciCiz()">
      <b>${esc(u.ad || u.kadi)}</b> <span class="soluk">${esc(u.kadi)}${u.sinif ? ' · ' + esc(u.sinif) : ''}${u.rol !== 'Öğrenci' ? ' · ' + esc(u.rol) : ''}</span></button>`).join('')
    : '<p class="soluk">Kimse bulunamadı.</p>';
}

/** Malzeme penceresi: şu an kimde, kaç adet, ne zaman verildi, ne zaman dönecek. */
function kimdeHtml(m) {
  const l = m.kimde || [];
  if (!l.length) return m.oduncte ? `<p class="soluk">${esc(m.oduncte)} ${esc(m.birim)} ödünçte (ayrıntı yükleniyor…)</p>` : '';
  const bugun = new Date(); bugun.setHours(0, 0, 0, 0);
  return `<h3>Ödünçte olanlar</h3>
    <table class="bilgi kimde">${l.map((x) => {
      const son = x.sonIade ? new Date(x.sonIade) : null;
      const gec = son && !isNaN(son) && son < bugun;
      return `<tr><td><b>${esc(x.adet)}</b> ${esc(m.birim || '')}</td>
        <td><b>${esc(x.alanAd || x.alan)}</b>${x.sinif ? ` <span class="soluk">${esc(x.sinif)}</span>` : ''}${x.takim ? ` <span class="soluk">· ${esc(x.takim)}</span>` : ''}
        <br><span class="soluk">Verildi: ${tarih(x.verilis, true)}${son ? ` · İade: ` : ''}</span>${son ? `<span class="${gec ? 'etiket kirmizi' : 'soluk'}">${tarih(x.sonIade)}${gec ? ' gecikti' : ''}</span>` : ''}</td></tr>`;
    }).join('')}</table>`;
}

/** Malzeme kartından: sepete ekleyip kişi seçimine geç. */
function oduncVerHizli(kod) {
  sepeteEkle(kod);
  if (!D.sepet.find((x) => x.kod === kod)) return;
  git('sepet');
  setTimeout(() => $('#aliciAra') && $('#aliciAra').focus(), 50);
}

async function talepGonder(btn) {
  // Ad yazılıp listeden seçilmediyse kayıt yanlışlıkla veren kişinin üstüne düşmesin
  if (!D.alici && $('#aliciAra') && $('#aliciAra').value.trim()) {
    bildir('Alan kişiyi listeden seçin (adın üstüne dokunun)', true);
    $('#aliciAra').focus();
    return;
  }
  btn.disabled = true;
  const alici = D.alici || '';
  const kapsam = alici ? 'aktif' : 'benim';
  const j = await dene(() => api('talepOlustur',
    { kalemler: D.sepet, takim: $('#sTakim').value, not: $('#sNot').value, alici, kapsam }, true));
  btn.disabled = false;
  if (!j) return;
  D.sepet = [];
  D.alici = '';
  sepetKaydet();
  bildir(j.adina ? 'Ödünç verildi: ' + j.alan : j.dogrudan ? 'Kaydedildi. İade tarihini Ödünç sekmesinde görebilirsiniz.' : 'Talep gönderildi: ' + j.talepNo);
  D.oduncSekme = kapsam;
  D.oduncOnbellek = {};
  git('odunc', j.oduncler);
}

// ------------------------------------------------------------------ ödünç
/** hazir: yazma işleminin yanıtında gelen güncel liste (varsa sunucuya tekrar sorulmaz). */
async function oduncEkrani(hazir) {
  const y = yetki();
  const sekmeler = [['benim', 'Bende / taleplerim']];
  if (y.onayVerir) sekmeler.push(['bekleyen', 'Onay bekleyen' + (D.bas.bekleyenTalep ? ` (${D.bas.bekleyenTalep})` : '')], ['aktif', 'Dışarıdakiler']);
  if (y.ogretmen) sekmeler.push(['tumu', 'Tüm kayıtlar']);
  if (!sekmeler.some((s) => s[0] === D.oduncSekme)) D.oduncSekme = 'benim';
  $('#icerik').innerHTML = `<h2>Ödünç</h2>
    <div class="sekmeler">${sekmeler.map((s) => `<button class="${s[0] === D.oduncSekme ? 'aktif' : ''}" onclick="D.oduncSekme='${s[0]}';oduncEkrani()">${esc(s[1])}</button>`).join('')}</div>
    <div id="oduncListe"><div class="bos">Yükleniyor…</div></div>`;
  const kapsam = D.oduncSekme;
  if (Array.isArray(hazir)) { D.oduncOnbellek[kapsam] = hazir; oduncCiz(hazir); return; }
  if (D.oduncOnbellek[kapsam]) oduncCiz(D.oduncOnbellek[kapsam]); // önce son bilinen liste, sonra güncel
  const j = await dene(() => api('oduncler', { kapsam }));
  if (!j || D.sekme !== 'odunc' || D.oduncSekme !== kapsam) return;
  D.oduncOnbellek[kapsam] = j.oduncler;
  oduncCiz(j.oduncler);
}

function oduncCiz(gelen) {
  if (!$('#oduncListe')) return;
  let liste = gelen;
  if (D.oduncSekme === 'benim') {
    // önce açık olanlar
    const acik = (x) => x.durum === 'Talep' || x.durum === 'Teslim edildi';
    liste = liste.filter(acik).concat(liste.filter((x) => !acik(x)).slice(0, 30));
  }
  if (!liste.length) { $('#oduncListe').innerHTML = '<div class="kart bos">Kayıt yok.</div>'; return; }

  let html = '';
  if (D.oduncSekme === 'bekleyen') {
    const gruplar = {};
    liste.forEach((x) => { (gruplar[x.talep] = gruplar[x.talep] || []).push(x); });
    html = Object.keys(gruplar).map((t) => {
      const g = gruplar[t];
      const nolar = g.map((x) => x.no).join(',');
      return `<div class="kart">
        <div class="satir"><div class="esnek"><b>${esc(t)}</b> · ${esc(g[0].alanAd)}${g[0].takim ? ` · <span class="etiket">${esc(g[0].takim)}</span>` : ''}
          <div class="soluk">${tarih(g[0].talepTarihi, true)}${g[0].not ? ' · ' + esc(g[0].not) : ''}</div></div></div>
        ${g.map((x) => `<div class="satir" style="padding:6px 0;border-top:1px solid #EEF0F6">
          <div class="esnek">${esc(x.ad)} <b>×${esc(x.adet)}</b><div class="soluk">${esc(x.kod)} · 📍 ${esc((malzeme(x.kod) || {}).konum || '')}</div></div>
          <button class="btn yesil kucuk" onclick="karar('${esc(x.no)}','onay')">Onayla</button>
          <button class="btn kirmizi kucuk" onclick="karar('${esc(x.no)}','red')">Reddet</button></div>`).join('')}
        ${g.length > 1 ? `<div class="satir" style="margin-top:8px"><button class="btn yesil esnek" onclick="karar('${nolar}','onay')">Tümünü onayla</button>
          <button class="btn kirmizi" onclick="karar('${nolar}','red')">Tümünü reddet</button></div>` : ''}
      </div>`;
    }).join('');
  } else {
    html = liste.map(oduncKarti).join('');
  }
  $('#oduncListe').innerHTML = html;
}

function durumEtiketi(x) {
  if (x.gecikti) return '<span class="etiket kirmizi">Gecikti</span>';
  const r = { 'Talep': 'sari', 'Teslim edildi': '', 'İade edildi': 'yesil', 'Tüketildi': 'gri', 'Reddedildi': 'kirmizi', 'İptal': 'gri' }[x.durum];
  return `<span class="etiket ${r === undefined ? 'gri' : r}">${esc(x.durum)}</span>`;
}

function oduncKarti(x) {
  const ben = D.bas.kullanici.kadi.toLowerCase();
  const kendi = String(x.alan).toLowerCase() === ben;
  const takimim = x.takim && D.bas.takimlar.some((t) => t.kod === x.takim && t.benim);
  const y = yetki();
  let butonlar = '';
  if (x.durum === 'Teslim edildi' && (kendi || takimim || y.onayVerir)) {
    butonlar += `<button class="btn kucuk" onclick="iadeFormu('${esc(x.no)}')">İade et</button>`;
  }
  if (x.durum === 'Talep' && (kendi || y.ogretmen)) {
    butonlar += `<button class="btn ikincil kucuk" onclick="talepIptal('${esc(x.no)}')">İptal</button>`;
  }
  return `<div class="kart">
    <div class="satir"><div class="esnek"><b>${esc(x.ad)}</b> ×${esc(x.adet)} ${durumEtiketi(x)}
      <div class="soluk">${esc(x.no)} · ${esc(x.alanAd)}${x.takim ? ' · takım ' + esc(x.takim) : ''}</div>
      <div class="soluk">${x.verilis ? 'Verildi ' + tarih(x.verilis, true) : 'İstendi ' + tarih(x.talepTarihi, true)}
        ${x.sonIade && x.durum === 'Teslim edildi' ? ' · <b>İade: ' + tarih(x.sonIade) + '</b>' : ''}
        ${x.iadeTarihi ? ' · İade edildi ' + tarih(x.iadeTarihi) + (x.iadeDurumu === 'Arızalı' ? ' (arızalı)' : '') : ''}</div>
      ${x.not ? `<div class="soluk">📝 ${esc(x.not)}</div>` : ''}</div>
      <div class="satir">${butonlar}</div></div>
  </div>`;
}

async function karar(nolarMetni, k) {
  const nolar = nolarMetni.split(',');
  let not = '';
  if (k === 'red') { not = prompt('Reddetme nedeni (isteğe bağlı):', ''); if (not === null) return; }
  const j = await dene(() => api('talepKarar', { nolar, karar: k, not, kapsam: D.oduncSekme }, true));
  if (!j) return;
  bildir(k === 'onay' ? 'Onaylandı, stoktan düşüldü' : 'Reddedildi');
  D.oduncOnbellek = {};
  oduncEkrani(j.oduncler);
}

function iadeFormu(no) {
  modal('İade', `
    <p>Malzeme dolaptaki yerine konduktan sonra iade edin.</p>
    <label>Malzemenin durumu</label>
    <select id="iDurum"><option>Sağlam</option><option>Arızalı</option></select>
    <label>Not (isteğe bağlı)</label><input id="iNot" placeholder="ör. bir kablosu kopuk">
    <p></p><button class="btn tam" onclick="iadeEt('${esc(no)}')">İade et</button>`);
}

async function iadeEt(no) {
  const j = await dene(() => api('iadeEt',
    { nolar: [no], iadeDurumu: $('#iDurum').value, not: $('#iNot').value, kapsam: D.oduncSekme }, true));
  if (!j) return;
  modalKapat();
  bildir('İade alındı');
  D.oduncOnbellek = {};
  oduncEkrani(j.oduncler);
}

async function talepIptal(no) {
  if (!confirm('Talep iptal edilsin mi?')) return;
  const j = await dene(() => api('talepIptal', { nolar: [no], kapsam: D.oduncSekme }, true));
  if (!j) return;
  bildir('İptal edildi');
  D.oduncOnbellek = {};
  oduncEkrani(j.oduncler);
}

// ------------------------------------------------------------------ konumlar
const konumBul = (tam) => (D.bas.konumlar || []).find((k) => k.tam === tam);
function konumCocuklari(ust) {
  return D.bas.konumlar.filter((k) => String(k.ust || '') === String(ust || ''))
    .sort((a, b) => (Number(a.sira) || 0) - (Number(b.sira) || 0) || String(a.kisa).localeCompare(String(b.kisa), 'tr', { numeric: true }));
}
/** Bir konumun altında kaç kat daha konum var (kutu = 0, raf = 1, kapak = 2, dolap = 3 …). */
function altDerinlik(tam) {
  const c = konumCocuklari(tam);
  return c.length ? 1 + Math.max(...c.map((x) => altDerinlik(x.tam))) : 0;
}
/** Her konum için: alt konumlarıyla birlikte malzeme sayısı, yalnız kendisindeki sayı ve içindeki ilk fotoğraf. */
function konumSayaci() {
  const toplam = {}, dogrudan = {}, foto = {};
  D.malzemeler.forEach((m) => {
    if (!m.konum) return;
    dogrudan[m.konum] = (dogrudan[m.konum] || 0) + 1;
    const p = String(m.konum).split('-');
    for (let i = 1; i <= p.length; i++) {
      const t = p.slice(0, i).join('-');
      toplam[t] = (toplam[t] || 0) + 1;
      if (m.foto && !foto[t]) foto[t] = m.foto;
    }
  });
  return { toplam, dogrudan, foto };
}

function konumlarEkrani() {
  const y = yetki();
  const sayac = konumSayaci().toplam;
  const cocuklar = konumCocuklari;
  const ciz = (ust) => {
    const c = cocuklar(ust);
    if (!c.length) return '';
    return `<ul class="agac">${c.map((k) => `<li>
      <div class="dugum">
        <div class="esnek"><b>${esc(k.ad || k.kisa)}</b> <span class="etiket gri">${esc(k.tur)}</span>${k.sayim ? ' <span class="etiket yesil">sayıldı</span>' : ''}<br>
          <code>${esc(k.tam)}</code> · <span class="soluk">${sayac[k.tam] || 0} malzeme</span></div>
        <button class="btn ikincil kucuk" onclick="dolapAc('${esc(k.tam)}')" title="Dolap panelinde aç">🗄️</button>
        <button class="btn ikincil kucuk" onclick="konumMalzemeleri('${esc(k.tam)}')">Malzemeler</button>
        ${y.ogretmen ? `<button class="btn ikincil kucuk" onclick="konumFormu('','${esc(k.tam)}')">+ Alt</button>
          <button class="btn ikincil kucuk" onclick="konumFormu('${esc(k.id)}')">✏️</button>
          <button class="btn ikincil kucuk" title="Konumu sil" onclick="konumSil('${esc(k.id)}')">🗑️</button>
          <button class="btn ikincil kucuk" title="Bu konum ve altındakilerin etiketleri" onclick="etiketAc('konum',D.bas.konumlar.filter(x=>x.tam==='${esc(k.tam)}'||String(x.tam).startsWith('${esc(k.tam)}-')).map(x=>x.id))">🏷️</button>` : ''}
      </div>${ciz(k.tam)}</li>`).join('')}</ul>`;
  };
  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">Konumlar</h2>
    ${y.ogretmen ? '<button class="btn kucuk" onclick="konumFormu(\'\',\'\')">+ Yeni oda</button>' : ''}</div>
    <div class="kart">${ciz('') || '<div class="bos">Konum yok.</div>'}</div>
    <p class="soluk">Kodlar üst konumlardan otomatik oluşur. Bir konumun kısa kodunu veya yerini değiştirince altındaki konumlar ve içindeki malzemeler de güncellenir.</p>`;
}

// ------------------------------------------------------------------ dolaplar (görsel panel)
// Oda › dolap › kapak › raf › kutu. Görünüm konum türünden değil ağacın derinliğinden seçilir; böylece
// kapaksız dolap, kutusuz raf gibi farklı düzenler de çizilir.
function dolapAc(tam, kutu) {
  D.dp = { yol: tam || '', kutu: kutu || '' };
  D.dpLimit = 60;
  git('dolaplar');
}
function dolapGit(tam, kutu) {
  if (D.sekme !== 'dolaplar') return dolapAc(tam, kutu);
  D.dp = { yol: tam || '', kutu: kutu || '' };
  D.dpLimit = 60;
  dolapEkrani();
  if (kutu) dpPaneleKaydir(); else window.scrollTo(0, 0);
}
function dpSec(tam) {
  D.dp.kutu = D.dp.kutu === tam ? '' : tam;
  D.dpLimit = 60;
  dolapEkrani();
  if (D.dp.kutu) dpPaneleKaydir();
}
function dpPaneleKaydir() {
  const p = $('#dpIcerik');
  if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const kAdi = (k) => k.ad || k.kisa;

/** Konum türüne göre çizim biçimi; tür bilinmiyorsa alt ağacın derinliğine bakılır. */
function gorunumTuru(n) {
  if (!n.ust || n.tur === 'Oda') return 'oda';
  if (n.tur === 'Dolap') return 'dolap';
  if (n.tur === 'Kapak') return 'kapak';
  if (n.tur === 'Raf') return 'raf';
  if (n.tur === 'Kutu') return konumCocuklari(n.tam).length ? 'raf' : 'yaprak';
  const d = altDerinlik(n.tam);
  return d >= 3 ? 'dolap' : d === 2 ? 'kapak' : d === 1 ? 'raf' : 'yaprak';
}
/** Dolabın sütunları: kapakları varsa kapaklar, yoksa dolabın kendisi (raflar doğrudan dolapta). */
function dolapSutunlari(d) {
  if (d.tur === 'Kapak') return [d];
  const c = konumCocuklari(d.tam);
  const yon = (x) => ({ SOL: 0, ORTA: 1, SAG: 2, 'SAĞ': 2 }[String(x.kisa).toUpperCase()] ?? 1);
  const kapaklar = c.filter((x) => x.tur === 'Kapak')
    .sort((a, b) => (Number(a.sira) || 0) - (Number(b.sira) || 0) || yon(a) - yon(b));
  return kapaklar.length ? kapaklar : [d];
}

function dolapEkrani() {
  const S = konumSayaci();
  let n = D.dp.yol ? konumBul(D.dp.yol) : null;
  if (D.dp.yol && !n) D.dp = { yol: '', kutu: '' };
  // Kutu açılınca bulunduğu raf gösterilir ve kutu seçili olur
  if (n && n.ust && gorunumTuru(n) === 'yaprak') {
    D.dp = { yol: n.ust, kutu: n.tam };
    n = konumBul(n.ust);
  }
  if (D.dp.kutu && !konumBul(D.dp.kutu.replace(/^=/, ''))) D.dp.kutu = '';

  // Ekmek kırıntısı: Tümü › O1 › D1 › SOL › R2
  let ekmek = `<button class="${n ? '' : 'son'}" onclick="dolapGit('')">🏠 Tümü</button>`;
  if (n) {
    const p = String(n.tam).split('-');
    p.forEach((_, i) => {
      const k = konumBul(p.slice(0, i + 1).join('-'));
      if (!k) return;
      ekmek += `<span>›</span><button class="${i === p.length - 1 ? 'son' : ''}" onclick="dolapGit('${esc(k.tam)}')">${esc(kAdi(k))}</button>`;
    });
  }

  const tur = n ? gorunumTuru(n) : 'oda';
  let govde;
  if (tur === 'oda') govde = odaGorunumu(n ? [n] : konumCocuklari(''), S);
  else if (tur === 'dolap' || tur === 'kapak') govde = dolapGorunumu(n, S);
  else if (tur === 'raf') govde = rafGorunumu(n, S);
  else govde = icerikPaneli(n.tam, S);
  const panel = tur !== 'oda' && tur !== 'yaprak' && D.dp.kutu ? icerikPaneli(D.dp.kutu, S) : '';
  const y = yetki();

  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">Dolaplar</h2>
      <button class="btn ikincil kucuk" onclick="qrOkut()" title="QR okut">📷 QR</button>
      ${y.ogretmen && n ? `<button class="btn ikincil kucuk" title="Buradaki konumların etiketleri"
        onclick="etiketAc('konum',D.bas.konumlar.filter(x=>x.tam==='${esc(n.tam)}'||String(x.tam).startsWith('${esc(n.tam)}-')).map(x=>x.id))">🏷️</button>` : ''}
      ${y.ogretmen && n ? `<button class="btn ikincil kucuk" onclick="konumFormu('${esc(n.id)}')" title="Bu konumu düzenle">✏️</button>
        <button class="btn ikincil kucuk" onclick="konumSil('${esc(n.id)}')" title="Bu konumu sil">🗑️</button>
        <button class="btn ikincil kucuk" onclick="konumFormu('','${esc(n.tam)}')">+ Alt konum</button>` : ''}
    </div>
    <nav class="ekmek">${ekmek}</nav>
    ${govde}${panel}`;
}

function odaGorunumu(odalar, S) {
  if (!odalar.length) return '<div class="kart bos">Henüz konum yok. Konumlar sekmesinden oda ve dolap ekleyin.</div>';
  return odalar.map((o) => {
    const dolaplar = konumCocuklari(o.tam);
    return `<section class="oda">
      <div class="satir oda-ust"><h3 class="esnek">🚪 ${esc(kAdi(o))} <span class="soluk">${esc(o.tam)}</span></h3>
        <span class="soluk">${S.toplam[o.tam] || 0} malzeme</span></div>
      <div class="dolap-izgara">${dolaplar.map((d) => dolapMini(d, S)).join('') || '<p class="soluk">Bu odada dolap yok.</p>'}</div>
      ${S.dogrudan[o.tam] ? `<button class="btn ikincil kucuk" onclick="konumMalzemeleri('${esc(o.tam)}')">Odada dolap dışında ${S.dogrudan[o.tam]} malzeme</button>` : ''}
    </section>`;
  }).join('');
}

function dolapMini(d, S) {
  const sutunlar = dolapSutunlari(d);
  return `<button class="dolap-mini" onclick="dolapGit('${esc(d.tam)}')">
    <div class="dm-govde">${sutunlar.map((s) => {
      const c = konumCocuklari(s.tam).filter((x) => x.tur !== 'Kapak');
      const kutular = c.filter((x) => x.tur === 'Kutu');
      return `<div class="dm-kapak">${c.filter((x) => x.tur !== 'Kutu').map(() => '<i></i>').join('')}${
        kutular.length ? `<span class="dm-kutular">${kutular.slice(0, 8).map(() => '<u></u>').join('')}</span>` : ''}<b class="kulp"></b></div>`;
    }).join('')}</div>
    <div class="dm-ad">${esc(kAdi(d))}</div>
    <div class="soluk">${esc(d.tam)} · ${S.toplam[d.tam] || 0} malzeme</div>
  </button>`;
}

/** Dolap (veya kapak) önden: kapaklar sütun, raflar satır, kutular rafın üstünde küçük kutucuklar. */
function dolapGorunumu(n, S) {
  const sutunlar = dolapSutunlari(n);
  return `<div class="dolap-buyuk">${sutunlar.map((s) => {
    const icindekiler = konumCocuklari(s.tam).filter((x) => x.tur !== 'Kapak');
    const raflar = icindekiler.filter((x) => x.tur !== 'Kutu');
    const kutular = icindekiler.filter((x) => x.tur === 'Kutu');   // rafsız, doğrudan kapakta duran kutular
    return `<div class="kapak">
      <div class="kapak-ust${s !== n ? ' tikla' : ''}" ${s !== n ? `onclick="dolapGit('${esc(s.tam)}')"` : ''}>${esc(kAdi(s))}<span>${S.toplam[s.tam] || 0}</span></div>
      ${raflar.map((r) => rafSatiri(r, S)).join('')}
      ${kutular.length ? `<div class="raf zemin">
        <div class="raf-kutular">${kutular.map((k) => `<span class="kutu-cip${D.dp.kutu === k.tam ? ' secili' : ''}" title="${esc(kAdi(k))}"
          onclick="dpSec('${esc(k.tam)}')">${esc(kAdi(k))}<small>${S.toplam[k.tam] || 0}</small></span>`).join('')}</div>
        <div class="raf-ad">Kutular</div></div>` : ''}
      ${!raflar.length && !kutular.length ? '<div class="bos-kapak">Boş</div>' : ''}
      ${S.dogrudan[s.tam] && s !== n ? `<div class="raf acik-satir${D.dp.kutu === '=' + s.tam ? ' secili' : ''}" onclick="dpSec('=${esc(s.tam)}')">
        <div class="raf-ad">Rafsız duranlar<span>${S.dogrudan[s.tam]}</span></div></div>` : ''}
    </div>`;
  }).join('')}</div>
  ${S.dogrudan[n.tam] ? `<button class="btn ikincil kucuk" onclick="dpSec('=${esc(n.tam)}')">${esc(kAdi(n))} içinde rafa konmamış ${S.dogrudan[n.tam]} malzeme</button>` : ''}
  <p class="soluk">Bir rafa dokunun; kutulara dokununca içindekiler açılır.</p>`;
}

function rafSatiri(r, S) {
  const kutular = konumCocuklari(r.tam);
  // Kutusu olan raf: rafı aç. Kutusuz raf: içindekileri burada göster.
  const tik = kutular.length ? `dolapGit('${esc(r.tam)}')` : `dpSec('${esc(r.tam)}')`;
  return `<div class="raf${D.dp.kutu === r.tam ? ' secili' : ''}" onclick="${tik}">
    <div class="raf-kutular">${kutular.map((k) => `<span class="kutu-cip" title="${esc(kAdi(k))}"
      onclick="event.stopPropagation();dolapGit('${esc(r.tam)}','${esc(k.tam)}')">${esc(k.kisa)}<small>${S.toplam[k.tam] || 0}</small></span>`).join('')}
      ${S.dogrudan[r.tam] && kutular.length ? `<span class="acik-cip">+${S.dogrudan[r.tam]} açıkta</span>` : ''}</div>
    <div class="raf-ad">${esc(kAdi(r))}<span>${S.toplam[r.tam] || 0}</span></div>
  </div>`;
}

/** Raf önden: kutular rafın üstünde dizili; kutuya dokununca içi aşağıda açılır. */
function rafGorunumu(n, S) {
  const kutular = konumCocuklari(n.tam);
  const kart = (deger, ad, alt, sayi, foto, acik) => `<button class="kutu-b${acik ? ' acik' : ''}${D.dp.kutu === deger ? ' secili' : ''}"
      onclick="dpSec('${esc(deger)}')">
    <div class="kb-on">${foto ? `<img src="${esc(fotoUrl(foto, 240))}" alt="" loading="lazy" decoding="async">` : `<span>${acik ? '🧰' : '📦'}</span>`}</div>
    <div class="kb-ad">${esc(ad)}</div><div class="kb-alt">${esc(alt)} · ${sayi} malzeme</div></button>`;
  const tiles = kutular.map((k) => kart(k.tam, kAdi(k), k.kisa, S.toplam[k.tam] || 0, S.foto[k.tam], false)).join('') +
    (S.dogrudan[n.tam] ? kart('=' + n.tam, 'Rafta açıkta', 'kutusuz', S.dogrudan[n.tam], null, true) : '');
  return `<div class="raf-sahne"><div class="kutu-izgara">${tiles || '<p class="soluk">Bu rafta kutu yok.</p>'}</div><div class="raf-tahta"></div></div>`;
}

/** Bir kutunun/rafın içindekiler. "=TAM" yalnız o konumda doğrudan duranlar demek. */
function icerikPaneli(sec, S) {
  const dogrudan = sec.charAt(0) === '=';
  const tam = dogrudan ? sec.slice(1) : sec;
  const k = konumBul(tam);
  const liste = D.malzemeler.filter((m) => (dogrudan ? m.konum === tam : (m.konum === tam || String(m.konum).startsWith(tam + '-'))))
    .sort((a, b) => String(a.ad).localeCompare(String(b.ad), 'tr'));
  return `<div id="dpIcerik" class="kart icerik-panel">
    <div class="satir" style="margin-bottom:10px">
      <div class="esnek"><b>${dogrudan ? '🧰 ' : '📦 '}${esc(k ? kAdi(k) : tam)}${dogrudan ? ' — açıkta duranlar' : ''}</b>
        <div class="soluk">${esc(tam)} · ${liste.length} malzeme</div></div>
      ${gorunumDugmeleri('dolapEkrani()')}
      ${yetki().ogretmen ? `<button class="btn kucuk" onclick="malzemeFormu('',{konum:'${esc(tam)}'})">+ Ekle</button>` : ''}
    </div>
    ${liste.length ? malzemelerHtml(liste, D.dpLimit, 'D.dpLimit+=60;dolapEkrani()') : '<div class="bos">Burada malzeme yok.</div>'}
  </div>`;
}

function konumMalzemeleri(tam) {
  Object.assign(D.filtre, { konum: tam, q: '', kat: '', tur: '' });
  git('malzemeler');
}

function konumFormu(id, ust) {
  const k = id ? D.bas.konumlar.find((x) => x.id === id) : { ust: ust || '', tur: '', kisa: '', ad: '', sira: '' };
  const varsayilanTur = { '': 'Oda' };
  if (!id && ust) {
    const u = D.bas.konumlar.find((x) => x.tam === ust);
    const sira = ['Oda', 'Dolap', 'Kapak', 'Raf', 'Kutu'];
    if (u && sira.indexOf(u.tur) >= 0) varsayilanTur[ust] = sira[Math.min(sira.indexOf(u.tur) + 1, sira.length - 1)];
  }
  const ustSecenek = konumSecenekleri().filter((x) => !id || (x.v !== k.tam && !x.v.startsWith(k.tam + '-')));
  modal(id ? 'Konumu düzenle' : 'Yeni konum', `
    <form onsubmit="konumKaydet(event,'${esc(id || '')}')">
      <label>Üst konum</label><select name="ust">${secenekler(ustSecenek, k.ust, '(en üst — oda)')}</select>
      <label>Tür</label><select name="tur">${secenekler(D.bas.listeler.konumTuru, id ? k.tur : (varsayilanTur[ust || ''] || 'Raf'))}</select>
      <label>Kısa kod * <span class="soluk">(ör. R1, K05, SOL)</span></label><input name="kisa" required value="${esc(k.kisa)}" autocapitalize="characters">
      <label>Ad</label><input name="ad" value="${esc(k.ad)}" placeholder="ör. Raf 1">
      <label>Sıra</label><input name="sira" type="number" value="${esc(k.sira)}">
      <p></p><button class="btn tam">Kaydet</button>
    </form>
    ${id && yetki().ogretmen ? `<p></p><button class="btn kirmizi tam" onclick="konumSil('${esc(id)}')">🗑️ Konumu sil</button>` : ''}`);
}

async function konumKaydet(e, id) {
  e.preventDefault();
  const f = e.target;
  // tazele: konum kodu değişince malzemelerin konumları da değişir; güncel veri aynı yanıtta gelir
  const j = await dene(() => api('konumKaydet',
    { id, ust: f.ust.value, tur: f.tur.value, kisa: f.kisa.value, ad: f.ad.value, sira: f.sira.value }, true));
  if (!j) return;
  if (!j.tazele) D.bas.konumlar = j.konumlar;
  modalKapat();
  bildir('Konum kaydedildi');
  ekraniTazele();
}

/** Konumu (varsa kapak/raf/kutu gibi alt konumlarıyla) siler; içinde malzeme varsa silmez, malzemeleri gösterir. */
async function konumSil(id) {
  const k = D.bas.konumlar.find((x) => x.id === id);
  if (!k) return;
  const altta = (tam) => tam === k.tam || String(tam).startsWith(k.tam + '-');
  const altlar = D.bas.konumlar.filter((x) => x !== k && altta(x.tam));
  const dolu = D.malzemeler.filter((m) => altta(m.konum));
  if (dolu.length) {
    modal('Konum silinemez', `<p><b>${esc(k.tam)}</b> — ${esc(kAdi(k))} ${altlar.length ? 've alt konumlarında' : 'içinde'}
      <b>${dolu.length} malzeme</b> var. Önce bu malzemeleri başka bir konuma taşıyın (malzemeyi düzenle › Konum) ya da silin.</p>
      <button class="btn tam" onclick="modalKapat();konumMalzemeleri('${esc(k.tam)}')">Bu malzemeleri göster</button>`);
    return;
  }
  const mesaj = `"${kAdi(k)}" (${k.tam}) silinsin mi?` + (altlar.length
    ? `\n\nAltındaki ${altlar.length} konum da silinecek:\n` + altlar.slice(0, 12).map((x) => '• ' + x.tam + ' — ' + kAdi(x)).join('\n') +
      (altlar.length > 12 ? '\n…' : '')
    : '');
  if (!confirm(mesaj)) return;
  const j = await dene(() => api('konumSil', { id, altlarla: true }));
  if (!j) return;
  D.bas.konumlar = j.konumlar;
  onbellekKaydet();
  modalKapat();
  bildir(altlar.length ? `Konum ve ${altlar.length} alt konumu silindi` : 'Konum silindi');
  if (D.sekme === 'dolaplar' && D.dp.yol && altta(D.dp.yol)) D.dp = { yol: k.ust || '', kutu: '' };
  if (D.dp.kutu && altta(D.dp.kutu.replace(/^=/, ''))) D.dp.kutu = '';
  ekraniTazele();
}

// ------------------------------------------------------------------ menü, hesap
function menuEkrani() {
  const k = D.bas.kullanici;
  const y = yetki();
  const seviyeAciklama = { 1: 'onay gerekmeden alır, başkalarının talebini onaylayabilir',
    2: 'onay gerekmeden alır', 3: 'ödünç için onay gerekir' };
  $('#icerik').innerHTML = `<h2>Menü</h2>
    <div class="kart"><b>${esc(k.ad || k.kadi)}</b> <span class="etiket">${esc(k.rol)}</span>
      ${k.rol === 'Öğrenci' ? `<div class="soluk">${esc(k.seviye)}. seviye: ${esc(seviyeAciklama[k.seviye] || '')}</div>` : ''}
      <div class="soluk">Kullanıcı adı: ${esc(k.kadi)}${k.sinif ? ' · ' + esc(k.sinif) : ''}</div></div>
    ${y.ogretmen ? `<div class="kart"><h3 style="margin-top:0">Etiketler</h3>
      <div class="satir"><button class="btn" onclick="etiketAc('konum')">🏷️ Konum etiketleri</button>
      <button class="btn" onclick="etiketAc('malzeme')">🏷️ Malzeme etiketleri</button></div>
      <p class="soluk">QR'lı etiketleri A4 etiket kağıdına ya da düz kağıda yazdırın.</p></div>` : ''}
    ${y.yonetici ? `<div class="kart"><h3 style="margin-top:0">Yönetim</h3>
      <div class="satir"><button class="btn" onclick="git('kullanicilar')">👥 Kullanıcılar</button>
      <button class="btn" onclick="git('takimlar')">🏁 Takımlar</button></div>
      <p class="soluk">Kategori listesi ve ayarlar E-Tablodan (Kategoriler, Ayarlar sayfaları) düzenlenir.</p></div>` : ''}
    <form class="kart" onsubmit="sifreDegistir(event)">
      <h3 style="margin-top:0">Şifre değiştir</h3>
      <label>Mevcut şifre</label><input name="eski" type="password" autocomplete="current-password" required>
      <label>Yeni şifre (en az 4 karakter)</label><input name="yeni" type="password" autocomplete="new-password" minlength="4" required>
      <p></p><button class="btn">Değiştir</button>
    </form>
    <div class="satir"><button class="btn ikincil" onclick="D.oduncOnbellek={};dene(yukle).then((ok)=>ok&&bildir('Veriler yenilendi'))">↻ Verileri yenile</button>
      <button class="btn kirmizi" onclick="cikis()">Çıkış yap</button></div>`;
}

async function sifreDegistir(e) {
  e.preventDefault();
  const f = e.target;
  const j = await dene(() => api('sifreDegistir', { eski: f.eski.value, yeni: f.yeni.value }));
  if (!j) return;
  f.reset();
  bildir('Şifre değiştirildi');
}

// ------------------------------------------------------------------ yönetim: kullanıcılar ve takımlar
async function yonetimYukle() {
  const j = await dene(() => api('kullanicilar'));
  if (j) D.yonetim = j;
  return j;
}

async function kullanicilarEkrani() {
  $('#icerik').innerHTML = '<div class="bos">Yükleniyor…</div>';
  if (!(await yonetimYukle())) return;
  const liste = D.yonetim.kullanicilar.slice().sort((a, b) =>
    String(a.rol).localeCompare(String(b.rol), 'tr') || String(a.ad).localeCompare(String(b.ad), 'tr'));
  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">Kullanıcılar (${liste.length})</h2>
      <button class="btn kucuk" onclick="kullaniciFormu()">+ Yeni</button></div>
    <input id="kAra" type="search" placeholder="Ara: ad, kullanıcı adı, sınıf" style="margin-bottom:10px">
    <div id="kListe"></div>
    <button class="btn ikincil" onclick="git('menu')">← Menü</button>`;
  const ciz = () => {
    const q = norm($('#kAra').value);
    $('#kListe').innerHTML = liste.filter((u) => !q || norm([u.ad, u.kadi, u.sinif, u.okulNo].join(' ')).includes(q))
      .map((u) => `<div class="kart satir" style="cursor:pointer" onclick="kullaniciFormu('${esc(u.kadi)}')">
        <div class="esnek"><b>${esc(u.ad || u.kadi)}</b> ${u.aktif ? '' : '<span class="etiket gri">pasif</span>'}
          ${u.sifreVar ? '' : '<span class="etiket kirmizi">şifre yok</span>'}
          <div class="soluk">${esc(u.kadi)}${u.sinif ? ' · ' + esc(u.sinif) : ''}${u.sonGiris ? ' · son giriş ' + tarih(u.sonGiris) : ''}</div></div>
        <span class="etiket">${esc(u.rol)}${u.rol === 'Öğrenci' ? ' ' + esc(u.seviye) : ''}</span></div>`).join('');
  };
  $('#kAra').oninput = ciz;
  ciz();
}

function kullaniciFormu(kadi) {
  const u = kadi ? D.yonetim.kullanicilar.find((x) => x.kadi === kadi) : { rol: 'Öğrenci', seviye: 3, aktif: true };
  modal(kadi ? 'Kullanıcıyı düzenle' : 'Yeni kullanıcı', `
    <form onsubmit="kullaniciKaydet(event,${kadi ? 'false' : 'true'})">
      <label>Kullanıcı adı * <span class="soluk">(küçük harf, rakam, nokta; ör. ali.yilmaz)</span></label>
      <input name="kadi" required value="${esc(u.kadi)}" ${kadi ? 'readonly' : ''} autocapitalize="none" pattern="[a-z0-9._]{3,40}">
      <label>Ad soyad *</label><input name="ad" required value="${esc(u.ad)}">
      <label>Rol</label><select name="rol" onchange="this.form.seviye.disabled=this.value!=='Öğrenci'">${secenekler(['Öğrenci', 'Öğretmen', 'Yönetici'], u.rol)}</select>
      <label>Seviye (öğrenci)</label>
      <select name="seviye" ${u.rol !== 'Öğrenci' ? 'disabled' : ''}>${secenekler([
        { v: 1, t: '1 — onaysız alır, onay verebilir' }, { v: 2, t: '2 — onaysız alır' }, { v: 3, t: '3 — onay ister' }], u.seviye || 3)}</select>
      <div class="satir">
        <div class="esnek"><label>Sınıf</label><input name="sinif" value="${esc(u.sinif)}" placeholder="ör. 11 BOT"></div>
        <div class="esnek"><label>Okul no</label><input name="okulNo" value="${esc(u.okulNo)}"></div>
      </div>
      <label>${kadi ? 'Yeni şifre (boş bırakılırsa değişmez)' : 'Şifre *'}</label>
      <input name="sifre" type="text" autocomplete="off" ${kadi ? '' : 'required'} minlength="4">
      <label class="kutu"><input type="checkbox" name="aktif" ${u.aktif ? 'checked' : ''}> Hesap aktif</label>
      <p></p><button class="btn tam">Kaydet</button>
    </form>`);
}

async function kullaniciKaydet(e, yeni) {
  e.preventDefault();
  const f = e.target;
  const j = await dene(() => api('kullaniciKaydet', { yeni, kadi: f.kadi.value, ad: f.ad.value, rol: f.rol.value,
    seviye: f.seviye.disabled ? '' : f.seviye.value, sinif: f.sinif.value, okulNo: f.okulNo.value, sifre: f.sifre.value, aktif: f.aktif.checked }));
  if (!j) return;
  D.yonetim = j;
  modalKapat();
  bildir('Kullanıcı kaydedildi');
  kullanicilarEkrani();
}

async function takimlarEkrani() {
  $('#icerik').innerHTML = '<div class="bos">Yükleniyor…</div>';
  if (!(await yonetimYukle())) return;
  const ad = {};
  D.yonetim.kullanicilar.forEach((u) => { ad[u.kadi.toLowerCase()] = u.ad || u.kadi; });
  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">Takımlar</h2>
      <button class="btn kucuk" onclick="takimFormu()">+ Yeni</button></div>
    ${D.yonetim.takimlar.map((t) => `<div class="kart" style="cursor:pointer" onclick="takimFormu('${esc(t.kod)}')">
      <b>${esc(t.ad)}</b> <span class="etiket">${esc(t.kod)}</span> ${t.aktif ? '' : '<span class="etiket gri">pasif</span>'}
      <div class="soluk">Sorumlu: ${esc(t.sorumlu || '—')} · ${t.uyeler.length} üye</div>
      <div class="soluk">${t.uyeler.map((u) => esc(ad[u] || u)).join(', ')}</div></div>`).join('')}
    <button class="btn ikincil" onclick="git('menu')">← Menü</button>`;
}

function takimFormu(kod) {
  const t = kod ? D.yonetim.takimlar.find((x) => x.kod === kod) : { kod: '', ad: '', sorumlu: '', uyeler: [], aktif: true };
  const kisiler = D.yonetim.kullanicilar.filter((u) => u.aktif).sort((a, b) => String(a.ad).localeCompare(String(b.ad), 'tr'));
  modal(kod ? 'Takımı düzenle' : 'Yeni takım', `
    <form onsubmit="takimKaydet(event)">
      <label>Takım kodu *</label><input name="kod" required value="${esc(t.kod)}" ${kod ? 'readonly' : ''} placeholder="ör. TEKNOCAR">
      <label>Takım adı</label><input name="ad" value="${esc(t.ad)}">
      <label>Sorumlu öğretmen</label><input name="sorumlu" value="${esc(t.sorumlu)}">
      <label class="kutu"><input type="checkbox" name="aktif" ${t.aktif ? 'checked' : ''}> Aktif</label>
      <label>Üyeler</label>
      <input type="search" placeholder="Üye ara" oninput="const q=norm(this.value);document.querySelectorAll('.uye').forEach(l=>l.hidden=q&&!norm(l.textContent).includes(q))">
      <div style="max-height:260px;overflow:auto;border:1px solid var(--cizgi);border-radius:10px;padding:6px;margin-top:6px">
        ${kisiler.map((u) => `<label class="kutu uye"><input type="checkbox" name="uye" value="${esc(u.kadi)}" ${t.uyeler.indexOf(u.kadi.toLowerCase()) >= 0 ? 'checked' : ''}>
          ${esc(u.ad || u.kadi)} <span class="soluk">${esc(u.sinif || u.rol)}</span></label>`).join('') || '<p class="soluk">Önce kullanıcı ekleyin.</p>'}
      </div>
      <p></p><button class="btn tam">Kaydet</button>
    </form>`);
}

async function takimKaydet(e) {
  e.preventDefault();
  const f = e.target;
  const uyeler = Array.from(f.querySelectorAll('input[name=uye]:checked')).map((x) => x.value);
  const j = await dene(() => api('takimKaydet', { kod: f.kod.value, ad: f.ad.value, sorumlu: f.sorumlu.value, aktif: f.aktif.checked, uyeler }));
  if (!j) return;
  D.yonetim = j;
  modalKapat();
  bildir('Takım kaydedildi');
  await dene(yukle);
  takimlarEkrani();
}

// ------------------------------------------------------------------ QR: bağlantılar, okutma, etiket yazdırma
// Etiketteki QR, sitenin adresine "#m=KOD" (malzeme) veya "#k=ID" (konum) ekler. Konum ID'si kısa kod
// değişse de aynı kalır; böylece raf yeniden adlandırılsa bile basılı etiket çalışmaya devam eder.
const qrAdres = (tur, deger) => location.origin + location.pathname + '#' + tur + '=' + encodeURIComponent(deger);

function hashIsle() {
  if (!D.bas) return false;
  const h = new URLSearchParams(location.hash.slice(1));
  const m = h.get('m'), k = h.get('k');
  if (!m && !k) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (m) {
    git('malzemeler');
    if (malzeme(m)) malzemeDetay(m); else bildir('Malzeme bulunamadı: ' + m, true);
  } else {
    const kn = D.bas.konumlar.find((x) => x.id === k || x.tam === k);
    if (kn) { dolapAc(kn.tam); bildir('📍 ' + kn.tam + (kn.ad ? ' — ' + kn.ad : '')); } else bildir('Konum bulunamadı: ' + k, true);
  }
  return true;
}
window.addEventListener('hashchange', hashIsle);

let tarayici = null;
async function qrOkut() {
  const desteklenmiyor = () => modal('QR okut', `
    <p>Bu tarayıcı uygulamanın içinden QR okumayı desteklemiyor (ör. iPhone / Safari).</p>
    <p><b>Telefonun kendi kamera uygulamasını</b> etikete tutun ve çıkan bağlantıya dokunun: uygulama ilgili malzemeyi
    veya konumu açar.</p>`);
  if (!('BarcodeDetector' in window)) return desteklenmiyor();
  try {
    const f = await BarcodeDetector.getSupportedFormats();
    if (f && f.length && !f.includes('qr_code')) return desteklenmiyor();
  } catch (e) { /* bilinmiyor, denemeye devam */ }
  modal('QR okut', `<video id="qrVideo" playsinline muted style="width:100%;border-radius:10px;background:#000;max-height:60vh"></video>
    <p class="soluk">Etiketi kameraya tutun.</p>`);
  let akis;
  try {
    akis = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch (e) {
    modalKapat();
    return bildir('Kamera açılamadı: ' + e.message, true);
  }
  const video = $('#qrVideo');
  if (!video) { akis.getTracks().forEach((t) => t.stop()); return; }
  tarayici = { akis };
  video.srcObject = akis;
  await video.play().catch(() => {});
  const dedektor = new BarcodeDetector({ formats: ['qr_code'] });
  const dongu = async () => {
    if (!tarayici) return;
    try {
      const s = await dedektor.detect(video);
      if (s.length) { const deger = s[0].rawValue; modalKapat(); return qrSonuc(deger); }
    } catch (e) { /* kare hazır değil */ }
    setTimeout(dongu, 250);
  };
  dongu();
}

function qrDurdur() {
  if (!tarayici) return;
  tarayici.akis.getTracks().forEach((t) => t.stop());
  tarayici = null;
}

function qrSonuc(deger) {
  const i = String(deger).indexOf('#');
  if (i >= 0 && /(^|&)(m|k)=/.test(deger.slice(i + 1))) { location.hash = deger.slice(i + 1); return; }
  if (malzeme(deger)) { git('malzemeler'); return malzemeDetay(deger); }
  bildir('Bu QR depo etiketine ait değil: ' + String(deger).slice(0, 60), true);
}

const ETIKET_SABLON = {
  l7160: { ad: "21'li A4 etiket (63,5 × 38,1 mm)", s: 3, r: 7, w: 63.5, h: 38.1, ust: 15.15, sol: 7.2, ya: 2.5 },
  l7651: { ad: "65'li A4 etiket (38,1 × 21,2 mm) — küçük kutular", s: 5, r: 13, w: 38.1, h: 21.2, ust: 10.7, sol: 4.7, ya: 2.5 },
  l7165: { ad: "8'li A4 etiket (99,1 × 67,7 mm) — dolap kapakları", s: 2, r: 4, w: 99.1, h: 67.7, ust: 13, sol: 4.65, ya: 2.5 },
  duz: { ad: 'Düz A4 kağıt, makasla kesilecek (50 × 30 mm, 36 adet)', s: 4, r: 9, w: 50, h: 30, ust: 13.5, sol: 5, ya: 0, cizgi: true },
};

function etiketAc(tur, secili) {
  D.etiket = Object.assign(D.etiket || { sablon: localStorage.getItem('depo_sablon') || 'l7160', atla: 0, q: '', konum: '', kat: '' },
    { tur, secili: new Set(secili || []) });
  git('etiket');
}

function etiketEkrani() {
  if (!D.etiket) D.etiket = { tur: 'konum', sablon: localStorage.getItem('depo_sablon') || 'l7160', atla: 0, secili: new Set(), q: '', konum: '', kat: '' };
  const e = D.etiket;
  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">QR etiketleri</h2><button class="btn ikincil kucuk" onclick="git('menu')">← Menü</button></div>
    <div class="kart">
      <div class="sekmeler">
        <button class="${e.tur === 'konum' ? 'aktif' : ''}" onclick="D.etiket.tur='konum';D.etiket.secili=new Set();etiketEkrani()">Konum etiketleri</button>
        <button class="${e.tur === 'malzeme' ? 'aktif' : ''}" onclick="D.etiket.tur='malzeme';D.etiket.secili=new Set();etiketEkrani()">Malzeme etiketleri</button>
      </div>
      <label>Etiket kağıdı</label>
      <select onchange="D.etiket.sablon=this.value;localStorage.setItem('depo_sablon',this.value)">
        ${Object.keys(ETIKET_SABLON).map((k) => `<option value="${k}"${k === e.sablon ? ' selected' : ''}>${esc(ETIKET_SABLON[k].ad)}</option>`).join('')}</select>
      <label>Yarısı kullanılmış kağıt için baştan atlanacak etiket sayısı</label>
      <input type="number" min="0" value="${esc(e.atla)}" onchange="D.etiket.atla=Math.max(0,parseInt(this.value,10)||0)" style="width:120px">
      <p class="soluk">QR'ı telefonun kamerasıyla ya da uygulamadaki 📷 düğmesiyle okutunca ilgili ${e.tur === 'konum' ? 'konumun içindekiler' : 'malzemenin kartı'} açılır.</p>
    </div>
    ${e.tur === 'konum' ? `
      <div class="satir" style="margin-bottom:8px"><b class="esnek">Konumlar</b>
        <button class="btn ikincil kucuk" onclick="D.bas.konumlar.forEach(k=>D.etiket.secili.add(k.id));etiketListeCiz()">Tümü</button>
        <button class="btn ikincil kucuk" onclick="D.etiket.secili.clear();etiketListeCiz()">Hiçbiri</button></div>` : `
      <div class="arac">
        <input type="search" placeholder="Ara: ad, kod" value="${esc(e.q)}" oninput="D.etiket.q=this.value;etiketListeCiz()">
        <div class="filtreler" style="grid-template-columns:1fr 1fr">
          <select onchange="D.etiket.konum=this.value;etiketListeCiz()">${secenekler(konumSecenekleri(), e.konum, 'Tüm konumlar')}</select>
          <select onchange="D.etiket.kat=this.value;etiketListeCiz()">${secenekler(D.bas.kategoriler.map((k) => ({ v: k.deger, t: k.ad })), e.kat, 'Tüm kategoriler')}</select>
        </div>
        <div class="satir"><span class="esnek"></span>
          <button class="btn ikincil kucuk" onclick="etiketGorunenler().forEach(m=>D.etiket.secili.add(m.kod));etiketListeCiz()">Görünenlerin tümü</button>
          <button class="btn ikincil kucuk" onclick="D.etiket.secili.clear();etiketListeCiz()">Hiçbiri</button></div>
      </div>`}
    <div id="etiketListe" class="kart" style="max-height:50vh;overflow:auto"></div>
    <button id="etiketBtn" class="btn yesil tam" onclick="etiketYazdir()"></button>`;
  etiketListeCiz();
}

function etiketGorunenler() {
  const e = D.etiket;
  const kel = norm(e.q).split(/\s+/).filter(Boolean);
  return D.malzemeler.filter((m) => (!e.kat || m.ana === e.kat) &&
    (!e.konum || m.konum === e.konum || String(m.konum).startsWith(e.konum + '-')) &&
    (!kel.length || kel.every((k) => norm(m.ad + ' ' + m.kod).includes(k))))
    .sort((a, b) => String(a.konum).localeCompare(String(b.konum), 'tr') || String(a.ad).localeCompare(String(b.ad), 'tr'));
}

function etiketListeCiz() {
  const e = D.etiket;
  const el = $('#etiketListe');
  if (!el) return;
  const kutu = (deger, icerik, girinti) => `<label class="kutu" style="padding:4px 0 4px ${girinti || 0}px">
    <input type="checkbox" ${e.secili.has(deger) ? 'checked' : ''} onchange="this.checked?D.etiket.secili.add('${esc(deger)}'):D.etiket.secili.delete('${esc(deger)}');etiketSayac()">
    <span>${icerik}</span></label>`;
  if (e.tur === 'konum') {
    const sirali = D.bas.konumlar.slice().sort((a, b) => String(a.tam).localeCompare(String(b.tam), 'tr'));
    el.innerHTML = sirali.map((k) => kutu(k.id, `<b>${esc(k.tam)}</b> <span class="soluk">${esc(k.ad || k.tur)}</span>`,
      (String(k.tam).split('-').length - 1) * 16)).join('') || '<p class="soluk">Konum yok.</p>';
  } else {
    const g = etiketGorunenler();
    el.innerHTML = g.slice(0, 400).map((m) => kutu(m.kod, `${esc(m.ad)} <span class="soluk">${esc(m.kod)} · ${esc(m.konum)}</span>`)).join('') +
      (g.length > 400 ? `<p class="soluk">İlk 400 gösteriliyor; aramayı daraltın.</p>` : '') + (g.length ? '' : '<p class="soluk">Malzeme yok.</p>');
  }
  etiketSayac();
}

function etiketSayac() {
  const n = D.etiket.secili.size;
  const b = $('#etiketBtn');
  if (!b) return;
  b.disabled = !n;
  b.textContent = n ? `🖨️ ${n} etiketi yazdır` : 'Etiket seçin';
}

function etiketIcerik(e, s) {
  const olcek = s.h / 38.1;
  const qrMm = Math.min(s.h - 3, s.w * 0.52);
  const yazi = (pt) => (pt * Math.max(0.62, Math.min(olcek, 1.6))).toFixed(1) + 'pt';
  let qr, ust, alt = '', ek = '';
  if (D.etiket.tur === 'konum') {
    const k = D.bas.konumlar.find((x) => x.id === e);
    if (!k) return '';
    qr = qrAdres('k', k.id);
    ust = k.tam;
    alt = k.ad || k.tur;
    ek = 'TEKNOBIL Depo · konum';
  } else {
    const m = malzeme(e);
    if (!m) return '';
    qr = qrAdres('m', m.kod);
    ust = m.ad;
    alt = m.kod;
    ek = '📍 ' + (m.konum || '');
  }
  const kucuk = s.h < 25;
  return `<div style="width:${qrMm}mm;height:${qrMm}mm;flex:none">${QR.svg(qr, { kenar: 1 })}</div>
    <div style="min-width:0;line-height:1.15">
      <div style="font-weight:700;font-size:${yazi(D.etiket.tur === 'konum' ? (String(ust).length > 10 ? 10 : 13) : 9)};overflow:hidden;display:-webkit-box;-webkit-line-clamp:${kucuk ? 2 : 3};-webkit-box-orient:vertical;word-break:break-word">${esc(ust)}</div>
      <div style="font-size:${yazi(7.5)};margin-top:1mm;word-break:break-all">${esc(alt)}</div>
      ${kucuk ? '' : `<div style="font-size:${yazi(6.5)};margin-top:1mm;color:#555">${esc(ek)}</div>`}
    </div>`;
}

function etiketYazdir() {
  const e = D.etiket;
  const s = ETIKET_SABLON[e.sablon];
  const sira = e.tur === 'konum'
    ? D.bas.konumlar.filter((k) => e.secili.has(k.id)).sort((a, b) => String(a.tam).localeCompare(String(b.tam), 'tr')).map((k) => k.id)
    : D.malzemeler.filter((m) => e.secili.has(m.kod)).sort((a, b) => String(a.konum).localeCompare(String(b.konum), 'tr') ||
      String(a.ad).localeCompare(String(b.ad), 'tr')).map((m) => m.kod);
  const sayfada = s.s * s.r;
  const hucreler = new Array(e.atla % sayfada).fill(null).concat(sira);
  let html = '';
  for (let p = 0; p < hucreler.length; p += sayfada) {
    html += '<div class="sayfa">' + hucreler.slice(p, p + sayfada).map((x, i) => {
      if (x === null) return '';
      const sut = i % s.s, sat = Math.floor(i / s.s);
      return `<div class="etiket-k${s.cizgi ? ' cizgili' : ''}" style="left:${s.sol + sut * (s.w + s.ya)}mm;top:${s.ust + sat * s.h}mm;width:${s.w}mm;height:${s.h}mm">${etiketIcerik(x, s)}</div>`;
    }).join('') + '</div>';
  }
  let y = $('#yazdir');
  if (!y) { y = document.createElement('div'); y.id = 'yazdir'; document.body.appendChild(y); }
  y.innerHTML = html;
  setTimeout(() => window.print(), 100);
}

basla();
