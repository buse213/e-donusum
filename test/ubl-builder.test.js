const { test } = require('node:test');
const assert = require('node:assert');
const { buildInvoiceXml, esc } = require('../srv/lib/ubl-builder');
const { calcDocument } = require('../srv/lib/totals');

const supplier = {
  name: 'Busenur Yazılım A.Ş.', taxNumber: '1234567890', taxOffice: 'Manisa VD',
  street: 'Üniversite Cad. No:1', district: 'Yunusemre', city: 'Manisa', email: 'fatura@ornek.example'
};
const customer = {
  name: 'Akdeniz Gıda Ltd. Şti.', taxNumber: '4561237896', taxOffice: 'Antalya Kurumlar VD',
  street: 'Liman Cad. No:5', district: 'Muratpaşa', city: 'Antalya'
};

function sampleDoc(overrides = {}) {
  const r = calcDocument([
    { description: 'Süt <1 L> & yoğurt', quantity: 100, unit_code: 'LTR', unitPrice: 32.9, vatRate: 1 },
    { description: 'Danışmanlık', quantity: 2, unit_code: 'HUR', unitPrice: 1500, discountRate: 10, vatRate: 20 }
  ]);
  return {
    documentType: 'EINVOICE', profile: 'TEMELFATURA', invoiceType: 'SATIS',
    documentNo: 'EDF2026000000001', ettn: '3f6c1c9e-8a2b-4d7e-9b1a-2c5e7f8d9a01',
    issueDate: '2026-12-14', currency: 'TRY', exchangeRate: 1, note: 'Test',
    items: r.items, taxBreakdown: r.taxBreakdown, ...r.totals, ...overrides
  };
}

// Her açılan etiket doğru sırayla kapanıyor mu?
function assertWellFormed(xml) {
  const stack = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (self) continue;
    if (close) assert.strictEqual(stack.pop(), name, `kapanış etiketi hatalı: </${name}>`);
    else stack.push(name);
  }
  assert.deepStrictEqual(stack, [], 'kapanmamış etiket var');
}
const get = (xml, tag) => (xml.match(new RegExp(`<cbc:${tag}[^>]*>([^<]*)</cbc:${tag}>`)) || [])[1];

test('iyi biçimli XML üretir', () => {
  assertWellFormed(buildInvoiceXml(sampleDoc(), supplier, customer));
});

test('başlık alanları doğru', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer, { issueTime: '14:30:00' });
  assert.strictEqual(get(xml, 'ID'), 'EDF2026000000001');
  assert.strictEqual(get(xml, 'UUID'), '3f6c1c9e-8a2b-4d7e-9b1a-2c5e7f8d9a01');
  assert.strictEqual(get(xml, 'ProfileID'), 'TEMELFATURA');
  assert.strictEqual(get(xml, 'IssueTime'), '14:30:00');
  assert.strictEqual(get(xml, 'LineCountNumeric'), '2');
});

test('toplamlar 2 ondalıkla ve para birimiyle yazılır', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer);
  assert.match(xml, /<cbc:PayableAmount currencyID="TRY">6562\.90<\/cbc:PayableAmount>/);
  assert.match(xml, /<cbc:AllowanceTotalAmount currencyID="TRY">300\.00</);
});

test('KDV oranları ayrı TaxSubtotal olur', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer);
  const docTax = xml.split('<cac:LegalMonetaryTotal>')[0].split('<cac:AccountingCustomerParty>')[1];
  assert.strictEqual((docTax.match(/<cac:TaxSubtotal>/g) || []).length, 2);
  assert.match(docTax, /<cbc:TaxTypeCode>0015<\/cbc:TaxTypeCode>/);
});

test('satıcı ve alıcı VKN\'leri doğru yerde', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer);
  const sup = xml.split('<cac:AccountingSupplierParty>')[1].split('</cac:AccountingSupplierParty>')[0];
  const cus = xml.split('<cac:AccountingCustomerParty>')[1].split('</cac:AccountingCustomerParty>')[0];
  assert.match(sup, /schemeID="VKN">1234567890</);
  assert.match(cus, /schemeID="VKN">4561237896</);
});

test('iskontolu kalemde AllowanceCharge var, iskontosuzda yok', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer);
  const lines = xml.split('<cac:InvoiceLine>').slice(1);
  assert.ok(!lines[0].includes('<cac:AllowanceCharge>'));
  assert.match(lines[1], /<cbc:MultiplierFactorNumeric>0\.1000</);
  assert.match(lines[1], /<cbc:BaseAmount currencyID="TRY">3000\.00</);
});

test('özel karakterler kaçırılır', () => {
  const xml = buildInvoiceXml(sampleDoc(), supplier, customer);
  assert.match(xml, /Süt &lt;1 L&gt; &amp; yoğurt/);
  assertWellFormed(xml);
  assert.strictEqual(esc(`a"b'c`), 'a&quot;b&apos;c');
});

test('TCKN\'li alıcıda ad-soyad bloğu oluşur', () => {
  const person = { name: 'Ali Örnek (Şahıs)', taxNumber: '10000000146', city: 'Manisa' };
  const xml = buildInvoiceXml(sampleDoc({ documentType: 'EARCHIVE', profile: 'EARSIVFATURA' }), supplier, person);
  assert.match(xml, /schemeID="TCKN">10000000146</);
  assert.match(xml, /<cbc:FirstName>Ali<\/cbc:FirstName><cbc:FamilyName>Örnek<\/cbc:FamilyName>/);
});

test('dövizli faturada kur bilgisi yazılır', () => {
  const xml = buildInvoiceXml(sampleDoc({ currency: 'EUR', exchangeRate: 36.25 }), supplier, customer);
  assert.match(xml, /<cbc:CalculationRate>36\.250000</);
  assert.match(xml, /currencyID="EUR"/);
});

test('eksik bilgide hata verir', () => {
  assert.throws(() => buildInvoiceXml(sampleDoc({ documentNo: null }), supplier, customer), /numarası/);
  assert.throws(() => buildInvoiceXml(sampleDoc({ items: [] }), supplier, customer), /kalem/);
  assert.throws(() => buildInvoiceXml(sampleDoc({ documentType: 'EDESPATCH' }), supplier, customer), /İrsaliye/);
});