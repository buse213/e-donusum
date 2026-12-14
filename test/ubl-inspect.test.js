const { test } = require('node:test');
const assert = require('node:assert');
const { inspectInvoice, isWellFormed } = require('../srv/lib/ubl-inspect');
const { buildInvoiceXml } = require('../srv/lib/ubl-builder');
const { calcDocument } = require('../srv/lib/totals');

// Kendi üreticimizle bir XML oluşturup entegratör gözüyle okuyoruz
const r = calcDocument([{ description: 'Danışmanlık & destek', quantity: 2, unit_code: 'HUR', unitPrice: 1500, vatRate: 20 }]);
const doc = {
  documentType: 'EINVOICE', profile: 'TICARIFATURA', invoiceType: 'SATIS',
  documentNo: 'EDF2026000000007', ettn: '11111111-2222-3333-4444-555555555555',
  issueDate: '2026-12-14', currency: 'TRY', note: 'Aralık #RED',
  items: r.items, taxBreakdown: r.taxBreakdown, ...r.totals
};
const supplier = { name: 'Busenur Yazılım A.Ş.', taxNumber: '3973535717', city: 'Manisa' };
const customer = { name: 'Ali Örnek', taxNumber: '10000000146', city: 'Manisa' };
const xml = buildInvoiceXml(doc, supplier, customer);

test('üreticinin XML\'ini doğru okur (gidiş-dönüş)', () => {
  assert.deepStrictEqual(inspectInvoice(xml), {
    documentNo: 'EDF2026000000007',
    ettn: '11111111-2222-3333-4444-555555555555',
    profile: 'TICARIFATURA',
    invoiceType: 'SATIS',
    issueDate: '2026-12-14',
    note: 'Aralık #RED',
    payableAmount: 3600,
    currency: 'TRY',
    senderTaxId: '3973535717',
    receiverTaxId: '10000000146'
  });
});

test('iyi biçimlilik kontrolü', () => {
  assert.ok(isWellFormed(xml));
  assert.ok(isWellFormed('<a><b/><c>x</c></a>'));
  assert.ok(!isWellFormed('<a><b></a></b>'));
  assert.ok(!isWellFormed('<a><b>'));
});

test('bozuk XML reddedilir', () => {
  assert.throws(() => inspectInvoice(xml.replace('</cac:LegalMonetaryTotal>', '')), /iyi biçimli/);
  assert.throws(() => inspectInvoice(''), /boş/);
});

test('Invoice olmayan belge reddedilir', () => {
  assert.throws(() => inspectInvoice('<Order><ID>1</ID></Order>'), /Invoice/);
});

test('eksik alanlar tek mesajda listelenir', () => {
  const broken = xml
    .replace(/<cbc:UUID>[^<]*<\/cbc:UUID>/, '')
    .replace(/<cbc:PayableAmount[^>]*>[^<]*<\/cbc:PayableAmount>/, '');
  assert.throws(() => inspectInvoice(broken), /Eksik alan: ETTN \(UUID\), Ödenecek tutar/);
});