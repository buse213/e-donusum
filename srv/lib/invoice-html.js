/**
 * UBL-TR faturadan okunabilir HTML görünüm üretir.
 *
 * Gerçek hayatta bu iş, faturanın içine gömülü bir XSLT şablonuyla yapılır.
 * Biz aynı sonucu JavaScript ile üretiyoruz: girdi, parseInvoice() çıktısı.
 *
 * GÜVENLİK: Gelen faturalardaki metinler (ünvan, kalem adı, not) başka bir
 * firmadan gelir. HTML'e basmadan önce HEPSİ kaçırılır (escape); yoksa
 * kötü niyetli bir tedarikçi faturaya <script> koyup bizim sayfamızda çalıştırabilir.
 */

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const money = (v) => new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
}).format(Number(v ?? 0));

const qty = (v) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 }).format(Number(v ?? 0));

// 2026-12-15 -> 15.12.2026
const date = (s) => (s ? String(s).split('-').reverse().join('.') : '');

const UNITS = {
  C62: 'Adet', KGM: 'Kg', LTR: 'Lt', MTR: 'Metre', MTK: 'm²', HUR: 'Saat', BX: 'Kutu', PA: 'Paket'
};

// ===================== TUTARI YAZIYLA =====================
const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
const GROUPS = ['', 'bin', 'milyon', 'milyar', 'trilyon'];

// 0-999 arası sayı
function threeDigits(n) {
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), o = n % 10;
  const words = [];
  if (h) words.push(h === 1 ? 'yüz' : `${ONES[h]} yüz`);
  if (t) words.push(TENS[t]);
  if (o) words.push(ONES[o]);
  return words.join(' ');
}

// Tam sayıyı Türkçe yazıya çevirir: 1250 -> "bin iki yüz elli"
function integerToWords(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error('Sayı sıfır veya pozitif tam sayı olmalı');
  if (n === 0) return 'sıfır';
  const parts = [];
  for (let g = 0; n > 0; g++, n = Math.floor(n / 1000)) {
    const chunk = n % 1000;
    if (!chunk) continue;
    if (g >= GROUPS.length) throw new Error('Sayı çok büyük');
    // Türkçede "bir bin" denmez, sadece "bin"
    const words = g === 1 && chunk === 1 ? '' : threeDigits(chunk);
    parts.unshift([words, GROUPS[g]].filter(Boolean).join(' '));
  }
  return parts.join(' ');
}

// 11597.5 -> "Yalnız on bir bin beş yüz doksan yedi Türk Lirası elli Kuruş"
function amountInWords(amount, currency = 'TRY') {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents < 0) throw new Error('Tutar geçersiz');
  const whole = Math.floor(cents / 100), frac = cents % 100;
  const [major, minor] = currency === 'TRY' ? ['Türk Lirası', 'Kuruş'] : [currency, 'Cent'];
  return `Yalnız ${integerToWords(whole)} ${major}` + (frac ? ` ${integerToWords(frac)} ${minor}` : '');
}

// ===================== HTML =====================
const party = (title, p) => `
  <div class="party">
    <div class="label">${esc(title)}</div>
    <div class="name">${esc(p?.name)}</div>
    <div>${esc(p?.street)}</div>
    <div>${esc([p?.district, p?.city].filter(Boolean).join(' / '))}</div>
    ${p?.email ? `<div>E-posta: ${esc(p.email)}</div>` : ''}
    <div>Vergi Dairesi: ${esc(p?.taxOffice)}</div>
    <div>${String(p?.taxNumber ?? '').length === 11 ? 'TCKN' : 'VKN'}: ${esc(p?.taxNumber)}</div>
  </div>`;

/**
 * @param {object} inv  parseInvoice() çıktısı
 * @returns {string}    tek başına açılabilen HTML sayfası
 */
function renderInvoiceHtml(inv) {
  const cur = inv.currency || 'TRY';
  const isArchive = inv.profile === 'EARSIVFATURA';
  const title = isArchive ? 'e-ARŞİV FATURA' : 'e-FATURA';

  const rows = (inv.items ?? []).map((it) => `
      <tr>
        <td class="c">${esc(it.lineNo)}</td>
        <td>${esc(it.description)}</td>
        <td class="r">${qty(it.quantity)} ${esc(UNITS[it.unit_code] ?? it.unit_code)}</td>
        <td class="r">${money(it.unitPrice)}</td>
        <td class="r">${it.discountRate ? `%${qty(it.discountRate)}` : ''}</td>
        <td class="r">%${qty(it.vatRate)}</td>
        <td class="r">${money(it.vatAmount)}</td>
        <td class="r">${money(it.lineExtensionAmount)} ${esc(cur)}</td>
      </tr>`).join('');

  const taxRows = (inv.taxBreakdown ?? []).map((t) => `
      <tr><th>KDV Matrahı (%${qty(t.vatRate)})</th><td>${money(t.taxableAmount)} ${esc(cur)}</td></tr>
      <tr><th>Hesaplanan KDV (%${qty(t.vatRate)})</th><td>${money(t.taxAmount)} ${esc(cur)}</td></tr>`).join('');

  const t = inv.totals ?? {};
  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>${esc(title)} ${esc(inv.documentNo)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #222; margin: 24px; }
  .page { max-width: 900px; margin: auto; }
  .top { display: flex; justify-content: space-between; gap: 24px; }
  .party { flex: 1; border-bottom: 1px solid #ccc; padding-bottom: 8px; }
  .party .label { color: #777; font-size: 11px; text-transform: uppercase; }
  .party .name { font-weight: bold; font-size: 14px; margin: 2px 0 4px; }
  .badge { text-align: center; align-self: center; }
  .badge .t { font-size: 20px; font-weight: bold; color: #b00020; letter-spacing: 1px; }
  .badge .s { color: #777; }
  table { border-collapse: collapse; width: 100%; }
  .info { width: auto; margin: 16px 0 16px auto; }
  .info th, .info td, .sum th, .sum td { border: 1px solid #ccc; padding: 4px 8px; text-align: left; }
  .info th, .sum th { background: #f4f4f4; font-weight: normal; }
  .lines th { background: #333; color: #fff; padding: 6px; font-weight: normal; }
  .lines td { border-bottom: 1px solid #ddd; padding: 6px; }
  .r { text-align: right; } .c { text-align: center; }
  .sum { width: 360px; margin: 16px 0 0 auto; }
  .sum td { text-align: right; }
  .sum .pay th, .sum .pay td { font-weight: bold; background: #e8f0fe; }
  .words { margin-top: 12px; font-style: italic; }
  .note { margin-top: 12px; padding: 8px; background: #fafafa; border-left: 3px solid #999; }
  .ettn { margin-top: 24px; color: #777; font-size: 11px; }
</style>
</head>
<body><div class="page">
  <div class="top">
    ${party('Satıcı', inv.supplier)}
    <div class="badge"><div class="t">${esc(title)}</div><div class="s">${esc(inv.profile)}</div></div>
    ${party('Sayın', inv.customer)}
  </div>

  <table class="info">
    <tr><th>Özelleştirme No</th><td>TR1.2</td></tr>
    <tr><th>Senaryo</th><td>${esc(inv.profile)}</td></tr>
    <tr><th>Fatura Tipi</th><td>${esc(inv.invoiceType)}</td></tr>
    <tr><th>Fatura No</th><td>${esc(inv.documentNo)}</td></tr>
    <tr><th>Fatura Tarihi</th><td>${esc(date(inv.issueDate))}</td></tr>
    ${cur !== 'TRY' ? `<tr><th>Döviz Kuru</th><td>${esc(inv.exchangeRate)}</td></tr>` : ''}
  </table>

  <table class="lines">
    <thead><tr>
      <th>Sıra</th><th>Mal / Hizmet</th><th class="r">Miktar</th><th class="r">Birim Fiyat</th>
      <th class="r">İskonto</th><th class="r">KDV</th><th class="r">KDV Tutarı</th><th class="r">Tutar</th>
    </tr></thead>
    <tbody>${rows}
    </tbody>
  </table>

  <table class="sum">
    <tr><th>Mal / Hizmet Toplam Tutarı</th><td>${money((t.lineExtensionAmount ?? 0) + (t.allowanceTotal ?? 0))} ${esc(cur)}</td></tr>
    <tr><th>Toplam İskonto</th><td>${money(t.allowanceTotal)} ${esc(cur)}</td></tr>
    ${taxRows}
    <tr><th>Vergiler Dahil Toplam</th><td>${money(t.taxInclusiveAmount)} ${esc(cur)}</td></tr>
    <tr class="pay"><th>Ödenecek Tutar</th><td>${money(t.payableAmount)} ${esc(cur)}</td></tr>
  </table>

  <div class="words">${esc(amountInWords(t.payableAmount ?? 0, cur))}</div>
  ${inv.note ? `<div class="note"><b>Not:</b> ${esc(inv.note)}</div>` : ''}
  <div class="ettn">ETTN: ${esc(inv.ettn)}</div>
</div></body>
</html>`;
}

module.exports = { renderInvoiceHtml, amountInWords, integerToWords, esc };