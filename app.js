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
  yonetim: null,        // { kullanicilar, takimlar }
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

let bekleyenIstek = 0;
async function api(islem, veri) {
  if (!window.DEPO_API) throw new Error('config.js içinde DEPO_API adresi tanımlı değil');
  bekleyenIstek++;
  $('#yukleniyor').hidden = false;
  try {
    const yanit = await fetch(window.DEPO_API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // ön kontrol (CORS preflight) olmasın diye
      body: JSON.stringify({ islem, token: D.token, veri: veri || {} }),
    });
    const j = await yanit.json();
    if (!j.ok) {
      if (j.oturumBitti) { cikis(true); }
      throw new Error(j.hata || 'Bilinmeyen hata');
    }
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
function modalKapat() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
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
  const ok = await dene(yukle);
  if (ok) git(D.sekme);
}

async function yukle() {
  const [b, m] = await Promise.all([api('baslangic'), api('malzemeler')]);
  D.bas = b;
  D.malzemeler = m.malzemeler;
  const k = b.kullanici;
  $('#kimlik').textContent = `${k.ad || k.kadi} · ${k.rol}${k.rol === 'Öğrenci' && k.seviye ? ' · ' + k.seviye + '. seviye' : ''}`;
  $('#alt').hidden = false;
  const r = $('#rozetOdunc');
  r.hidden = !b.bekleyenTalep;
  r.textContent = b.bekleyenTalep;
  // sepette artık olmayan malzemeleri ayıkla
  D.sepet = D.sepet.filter((x) => malzeme(x.kod));
  sepetKaydet();
  return true;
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
    git('malzemeler');
  } catch (err) {
    bildir(err.message, true);
    btn.disabled = false;
  }
}

function cikis(sessiz) {
  D.token = '';
  D.bas = null;
  localStorage.removeItem('depo_token');
  modalKapat();
  girisEkrani(sessiz ? 'Oturum sona erdi, tekrar giriş yapın.' : '');
}

function git(sekme) {
  D.sekme = sekme;
  document.querySelectorAll('#alt button').forEach((b) => b.classList.toggle('aktif', b.dataset.sekme === sekme));
  window.scrollTo(0, 0);
  ({ malzemeler: malzemelerEkrani, konumlar: konumlarEkrani, odunc: oduncEkrani, sepet: sepetEkrani,
    menu: menuEkrani, kullanicilar: kullanicilarEkrani, takimlar: takimlarEkrani }[sekme] || malzemelerEkrani)();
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

function malzemeKarti(m) {
  const az = m.min !== '' && m.min !== undefined && m.miktar < m.min;
  const pasif = m.durum === 'Hurda' || m.durum === 'Kayıp';
  return `<div class="kart mlz${az ? ' az' : ''}${pasif ? ' pasif' : ''}" onclick="malzemeDetay('${esc(m.kod)}')">
    ${m.foto ? `<img class="foto" src="${esc(m.foto)}" alt="" loading="lazy">` : '<div class="foto-yok">📦</div>'}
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
  el.innerHTML = `<p class="soluk">${s.length} malzeme</p>` + s.slice(0, D.limit).map(malzemeKarti).join('') +
    (s.length > D.limit ? '<button class="btn ikincil tam" onclick="D.limit+=60;listeCiz()">Daha fazla göster</button>' : '');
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
    ${alinabilir ? `
      <h3>${y.onaysiz ? 'Almak için sepete ekle' : 'Ödünç istemek için sepete ekle'}</h3>
      <div class="satir">
        <input id="dAdet" type="number" min="1" max="${esc(m.miktar)}" value="${sepette ? sepette.adet : 1}" style="width:100px">
        <button class="btn yesil esnek" onclick="sepeteEkle('${esc(m.kod)}')">${sepette ? 'Sepeti güncelle' : 'Sepete ekle'}</button>
      </div>` : `<p class="etiket gri">${m.miktar > 0 ? 'Bu malzeme verilemez (' + esc(m.durum) + ')' : 'Depoda kalmadı'}</p>`}
    ${y.ogretmen ? `
      <h3>Öğretmen işlemleri</h3>
      <div class="satir">
        <button class="btn ikincil" onclick="malzemeFormu('${esc(m.kod)}')">✏️ Düzenle</button>
        <label class="btn ikincil" style="margin:0;color:var(--lacivert);font-size:15px">📷 Fotoğraf
          <input type="file" accept="image/*" capture="environment" hidden onchange="fotoSec(this,'${esc(m.kod)}')">
        </label>
        <button class="btn ikincil" onclick="gecmisGoster('${esc(m.kod)}')">🕘 Geçmiş</button>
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
  bildir('Stok güncellendi: ' + j.miktar);
  malzemeDetay(kod);
  if (D.sekme === 'malzemeler') listeCiz();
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
    bildir('Fotoğraf kaydedildi');
    malzemeDetay(kod);
    if (D.sekme === 'malzemeler') listeCiz();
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
  await dene(async () => { D.malzemeler = (await api('malzemeler')).malzemeler; });
  bildir((kod ? 'Güncellendi: ' : 'Eklendi: ') + j.kod);
  if (devam) malzemeFormu('', { ana: veri.ana, alt: veri.alt, tur: veri.tur, birim: veri.birim, konum: veri.konum, proje: veri.proje });
  else if (kod) malzemeDetay(kod); else modalKapat();
  if (D.sekme === 'malzemeler') listeCiz();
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
      <label>Kimin adına?</label>
      <select id="sTakim">${secenekler(takimlar.map((t) => ({ v: t.kod, t: 'Takım: ' + t.ad })), '', 'Kendi adıma')}</select>
      <label>Not (isteğe bağlı)</label>
      <input id="sNot" placeholder="ör. TEKNOCAR motor testi için">
      <p class="soluk">${y.onaysiz
        ? 'Onay gerekmeden kaydedilir; malzemeyi dolaptan alabilirsiniz.'
        : 'Talebiniz onaya gider. Onaylanınca malzemeyi teslim alabilirsiniz.'}
        Varsayılan iade süresi ${esc(D.bas.ayarlar.oduncGun)} gün (hafta sonu pazartesiye kayar). Sarf malzemeler iade edilmez.</p>
      <button class="btn yesil tam" onclick="talepGonder(this)">${y.onaysiz ? 'Teslim aldım, kaydet' : 'Onaya gönder'}</button>
    </div>`;
}

async function talepGonder(btn) {
  btn.disabled = true;
  const j = await dene(() => api('talepOlustur', { kalemler: D.sepet, takim: $('#sTakim').value, not: $('#sNot').value }));
  btn.disabled = false;
  if (!j) return;
  D.sepet = [];
  sepetKaydet();
  await dene(yukle);
  bildir(j.dogrudan ? 'Kaydedildi. İade tarihini Ödünç sekmesinde görebilirsiniz.' : 'Talep gönderildi: ' + j.talepNo);
  D.oduncSekme = 'benim';
  git('odunc');
}

// ------------------------------------------------------------------ ödünç
async function oduncEkrani() {
  const y = yetki();
  const sekmeler = [['benim', 'Bende / taleplerim']];
  if (y.onayVerir) sekmeler.push(['bekleyen', 'Onay bekleyen' + (D.bas.bekleyenTalep ? ` (${D.bas.bekleyenTalep})` : '')], ['aktif', 'Dışarıdakiler']);
  if (y.ogretmen) sekmeler.push(['tumu', 'Tüm kayıtlar']);
  if (!sekmeler.some((s) => s[0] === D.oduncSekme)) D.oduncSekme = 'benim';
  $('#icerik').innerHTML = `<h2>Ödünç</h2>
    <div class="sekmeler">${sekmeler.map((s) => `<button class="${s[0] === D.oduncSekme ? 'aktif' : ''}" onclick="D.oduncSekme='${s[0]}';oduncEkrani()">${esc(s[1])}</button>`).join('')}</div>
    <div id="oduncListe"><div class="bos">Yükleniyor…</div></div>`;
  const j = await dene(() => api('oduncler', { kapsam: D.oduncSekme }));
  if (!j || !$('#oduncListe')) return;
  let liste = j.oduncler;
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
  const j = await dene(() => api('talepKarar', { nolar, karar: k, not }));
  if (!j) return;
  bildir(k === 'onay' ? 'Onaylandı, stoktan düşüldü' : 'Reddedildi');
  await dene(yukle);
  oduncEkrani();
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
  const j = await dene(() => api('iadeEt', { nolar: [no], iadeDurumu: $('#iDurum').value, not: $('#iNot').value }));
  if (!j) return;
  modalKapat();
  bildir('İade alındı');
  await dene(yukle);
  oduncEkrani();
}

async function talepIptal(no) {
  if (!confirm('Talep iptal edilsin mi?')) return;
  const j = await dene(() => api('talepIptal', { nolar: [no] }));
  if (!j) return;
  bildir('İptal edildi');
  await dene(yukle);
  oduncEkrani();
}

// ------------------------------------------------------------------ konumlar
function konumlarEkrani() {
  const y = yetki();
  const tum = D.bas.konumlar;
  const sayac = {};
  D.malzemeler.forEach((m) => {
    tum.forEach((k) => { if (m.konum === k.tam || String(m.konum).startsWith(k.tam + '-')) sayac[k.tam] = (sayac[k.tam] || 0) + 1; });
  });
  const cocuklar = (ust) => tum.filter((k) => String(k.ust || '') === ust)
    .sort((a, b) => (Number(a.sira) || 0) - (Number(b.sira) || 0) || String(a.kisa).localeCompare(String(b.kisa), 'tr'));
  const ciz = (ust) => {
    const c = cocuklar(ust);
    if (!c.length) return '';
    return `<ul class="agac">${c.map((k) => `<li>
      <div class="dugum">
        <div class="esnek"><b>${esc(k.ad || k.kisa)}</b> <span class="etiket gri">${esc(k.tur)}</span>${k.sayim ? ' <span class="etiket yesil">sayıldı</span>' : ''}<br>
          <code>${esc(k.tam)}</code> · <span class="soluk">${sayac[k.tam] || 0} malzeme</span></div>
        <button class="btn ikincil kucuk" onclick="konumMalzemeleri('${esc(k.tam)}')">Malzemeler</button>
        ${y.ogretmen ? `<button class="btn ikincil kucuk" onclick="konumFormu('','${esc(k.tam)}')">+ Alt</button>
          <button class="btn ikincil kucuk" onclick="konumFormu('${esc(k.id)}')">✏️</button>` : ''}
      </div>${ciz(k.tam)}</li>`).join('')}</ul>`;
  };
  $('#icerik').innerHTML = `<div class="satir"><h2 class="esnek">Konumlar</h2>
    ${y.ogretmen ? '<button class="btn kucuk" onclick="konumFormu(\'\',\'\')">+ Yeni oda</button>' : ''}</div>
    <div class="kart">${ciz('') || '<div class="bos">Konum yok.</div>'}</div>
    <p class="soluk">Kodlar üst konumlardan otomatik oluşur. Bir konumun kısa kodunu veya yerini değiştirince altındaki konumlar ve içindeki malzemeler de güncellenir.</p>`;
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
    ${id && yetki().yonetici ? `<p></p><button class="btn kirmizi tam" onclick="konumSil('${esc(id)}')">Konumu sil</button>` : ''}`);
}

async function konumKaydet(e, id) {
  e.preventDefault();
  const f = e.target;
  const j = await dene(() => api('konumKaydet', { id, ust: f.ust.value, tur: f.tur.value, kisa: f.kisa.value, ad: f.ad.value, sira: f.sira.value }));
  if (!j) return;
  D.bas.konumlar = j.konumlar;
  await dene(async () => { D.malzemeler = (await api('malzemeler')).malzemeler; });
  modalKapat();
  bildir('Konum kaydedildi');
  konumlarEkrani();
}

async function konumSil(id) {
  if (!confirm('Konum silinsin mi?')) return;
  const j = await dene(() => api('konumSil', { id }));
  if (!j) return;
  D.bas.konumlar = j.konumlar;
  modalKapat();
  bildir('Konum silindi');
  konumlarEkrani();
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
    <div class="satir"><button class="btn ikincil" onclick="dene(yukle).then(()=>bildir('Veriler yenilendi'))">↻ Verileri yenile</button>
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

basla();
