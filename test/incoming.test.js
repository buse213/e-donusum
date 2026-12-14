const { test } = require('node:test');
const assert = require('node:assert');
const { parseInvoice } = require('../srv/lib/ubl-inspect');
const { buildInvoiceXml } = require('../srv/lib/ubl-builder');
const { calcDocument } = require('../srv/lib/totals');
const { buildApplicationResponse, parseApplicationResponse } = require('../srv/lib/app-response');

// Tedarikçi (Marmara) bize fatura kesiyor
const supplier = { name: 'Marmara Lojistik A.Ş.', taxNumber: '7894561238', taxOffice: 'Kocaeli VD',
                   street: 'Sanayi Sitesi', district: 'İzmit', city: 'Kocaeli', email: 'e-fatura@marmara.example' };
const us = { name: 'Busenur Yazılım A.Ş.', taxNumber: '3973535717', city: 'Manisa' };
const calc = calcDocument([
  { description: 'Nakliye & sigorta', quantity: 40, unit_code: 'PA', unitPrice: 185, discountRate: 5, vatRate: 20 },
  { description: 'Depolama', quantity: 24, unit_code: 'HUR', unitPrice: 32.9, vatRate: 1 }
]);
const invoice = {
  documentType: 'EINVOICE', profile: 'TICARIFATURA', documentNo: 'MRL2026000000042',
  ettn: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', issueDate: '2026-12-14', currency: 'TRY', note: 'Aralık',
  items: calc.items, taxBreakdown: calc.taxBreakdown, ...calc.totals
};
const xml = buildInvoiceXml(invoice, supplier, us);

test('gelen faturanın başlığını ve taraflarını okur', () => {
  const p = parseInvoice(xml);
  assert.strictEqual(p.documentNo, 'MRL2026000000042');
  assert.strictEqual(p.profile, 'TICARIFATURA');
  assert.deepStrictEqual(p.supplier, {
    taxNumber: '7894561238', name: 'Marmara Lojistik A.Ş.', taxOffice: 'Kocaeli VD',
    street: 'Sanayi Sitesi', district: 'İzmit', city: 'Kocaeli', email: 'e-fatura@marmara.example'
  });
  assert.strictEqual(p.customer.taxNumber, '3973535717');
});

test('kalemleri iskonto ve KDV ile birlikte okur', () => {
  const [a, b] = parseInvoice(xml).items;
  assert.deepStrictEqual(a, {
    lineNo: 1, description: 'Nakliye & sigorta', quantity: 40, unit_code: 'PA', unitPrice: 185,
    discountRate: 5, discountAmount: 370, lineExtensionAmount: 7030, vatRate: 20, vatAmount: 1406
  });
  assert.strictEqual(b.discountRate, 0);
  assert.strictEqual(b.vatRate, 1);
});

test('KDV dağılımı ve toplamlar üreticiyle birebir aynı (gidiş-dönüş)', () => {
  const p = parseInvoice(xml);
  assert.deepStrictEqual(p.taxBreakdown, calc.taxBreakdown);
  assert.deepStrictEqual(p.totals, calc.totals);
});

test('okunan kalemlerden yeniden hesaplanan toplam faturadakiyle tutar', () => {
  const p = parseInvoice(xml);
  assert.strictEqual(calcDocument(p.items).totals.payableAmount, p.totals.payableAmount);
});

test('uygulama yanıtı: kabul', () => {
  const ar = buildApplicationResponse({
    id: 'UYN2026000000001', uuid: '11111111-1111-1111-1111-111111111111',
    issueDate: '2026-12-15', code: 'Accepted',
    invoice: { ettn: invoice.ettn, documentNo: invoice.documentNo, issueDate: invoice.issueDate },
    sender: us, receiver: supplier
  });
  assert.match(ar, /<cbc:ResponseCode>KABUL<\/cbc:ResponseCode>/);
  assert.deepStrictEqual(parseApplicationResponse(ar), { ettn: invoice.ettn, code: 'Accepted', reason: null });
});

test('uygulama yanıtı: gerekçeli red, özel karakterler korunur', () => {
  const ar = buildApplicationResponse({
    id: 'UYN2026000000002', uuid: '22222222-2222-2222-2222-222222222222', issueDate: '2026-12-15',
    code: 'Rejected', reason: 'Fiyat < sipariş & miktar hatalı',
    invoice: { ettn: invoice.ettn, documentNo: invoice.documentNo, issueDate: invoice.issueDate },
    sender: us, receiver: supplier
  });
  assert.deepStrictEqual(parseApplicationResponse(ar),
    { ettn: invoice.ettn, code: 'Rejected', reason: 'Fiyat < sipariş & miktar hatalı' });
});

test('uygulama yanıtı: hatalı girdiler', () => {
  const base = { id: 'X', uuid: 'U', issueDate: '2026-12-15', invoice: { ettn: 'E' }, sender: us, receiver: supplier };
  assert.throws(() => buildApplicationResponse({ ...base, code: 'Maybe' }), /Geçersiz cevap kodu/);
  assert.throws(() => buildApplicationResponse({ ...base, code: 'Rejected' }), /gerekçesi/);
  assert.throws(() => parseApplicationResponse(xml), /ApplicationResponse/);
});