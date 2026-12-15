const { test } = require('node:test');
const assert = require('node:assert');
const { renderInvoiceHtml, amountInWords, integerToWords } = require('../srv/lib/invoice-html');
const { parseInvoice } = require('../srv/lib/ubl-inspect');
const { buildInvoiceXml } = require('../srv/lib/ubl-builder');
const { calcDocument } = require('../srv/lib/totals');

test('sayıyı Türkçe yazıya çevirir', () => {
  assert.strictEqual(integerToWords(0), 'sıfır');
  assert.strictEqual(integerToWords(100), 'yüz');
  assert.strictEqual(integerToWords(1000), 'bin');                       // "bir bin" değil
  assert.strictEqual(integerToWords(1250), 'bin iki yüz elli');
  assert.strictEqual(integerToWords(98808), 'doksan sekiz bin sekiz yüz sekiz');
  assert.strictEqual(integerToWords(1001000), 'bir milyon bin');
  assert.strictEqual(integerToWords(2000000), 'iki milyon');
});

test('tutarı yazıyla yazar (lira ve kuruş)', () => {
  assert.strictEqual(amountInWords(98808), 'Yalnız doksan sekiz bin sekiz yüz sekiz Türk Lirası');
  assert.strictEqual(amountInWords(11597.5), 'Yalnız on bir bin beş yüz doksan yedi Türk Lirası elli Kuruş');
  assert.strictEqual(amountInWords(0.05), 'Yalnız sıfır Türk Lirası beş Kuruş');
  assert.strictEqual(amountInWords(12, 'USD'), 'Yalnız on iki USD');
  assert.throws(() => amountInWords(-1), /geçersiz/);
});

// Gerçek akış: XML üret -> oku -> HTML'e çevir
const seller = { name: 'Busenur Yazılım A.Ş.', taxNumber: '3973535717', taxOffice: 'Manisa VD', city: 'Manisa' };
const buyer = { name: 'Ege Yapı <b>Malzemeleri</b>', taxNumber: '1234567890', city: 'İzmir' };
const calc = calcDocument([
  { description: 'Çimento', quantity: 40, unit_code: 'BX', unitPrice: 185, discountRate: 5, vatRate: 20 },
  { description: '<script>alert(1)</script>', quantity: 2, unit_code: 'HUR', unitPrice: 50, vatRate: 10 }
]);
const xml = buildInvoiceXml({
  documentType: 'EINVOICE', profile: 'TICARIFATURA', invoiceType: 'SATIS', documentNo: 'EDF2026000000007',
  ettn: '11111111-2222-3333-4444-555555555555', issueDate: '2026-12-15', currency: 'TRY',
  note: 'Teslimat "depo" girişine', items: calc.items, taxBreakdown: calc.taxBreakdown, ...calc.totals
}, seller, buyer);
const html = renderInvoiceHtml(parseInvoice(xml));

test('fatura bilgilerini, kalemleri ve toplamları gösterir', () => {
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /e-FATURA/);
  assert.match(html, /EDF2026000000007/);
  assert.match(html, /15\.12\.2026/);
  assert.match(html, /40 Kutu/);
  assert.match(html, /%5/);                                         // iskonto oranı
  assert.match(html, /KDV Matrahı \(%20\)/);
  assert.match(html, /KDV Matrahı \(%10\)/);
  assert.match(html, /Ödenecek Tutar<\/th><td>8\.546,00 TRY/);       // 7030*1.2 + 100*1.1
  assert.match(html, /Yalnız sekiz bin beş yüz kırk altı Türk Lirası/);
  assert.match(html, /11111111-2222-3333-4444-555555555555/);
});

test('dışarıdan gelen metinler kaçırılır (XSS yok)', () => {
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<b>Malzemeleri<\/b>/);
  assert.match(html, /&quot;depo&quot;/);
});

test('e-Arşiv faturada başlık değişir', () => {
  const x = buildInvoiceXml({
    documentType: 'EARCHIVE', profile: 'EARSIVFATURA', invoiceType: 'SATIS', documentNo: 'EAR2026000000001',
    ettn: '11111111-2222-3333-4444-666666666666', issueDate: '2026-12-15', currency: 'TRY',
    items: calc.items, taxBreakdown: calc.taxBreakdown, ...calc.totals
  }, seller, { ...buyer, taxNumber: '10000000146' });
  const h = renderInvoiceHtml(parseInvoice(x));
  assert.match(h, /e-ARŞİV FATURA/);
  assert.match(h, /TCKN: 10000000146/);
});