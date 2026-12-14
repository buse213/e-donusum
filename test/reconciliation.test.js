const { test } = require('node:test');
const assert = require('node:assert');
const {
  calcBalance, fromPartnerView, difference, describeBalance, transition
} = require('../srv/lib/reconciliation');

const out = (payableAmount, status = 'Delivered', extra = {}) =>
  ({ direction: 'Outgoing', status, payableAmount, issueDate: '2026-12-01', ...extra });
const inc = (payableAmount, status = 'Delivered', extra = {}) =>
  ({ direction: 'Incoming', status, payableAmount, issueDate: '2026-12-01', ...extra });

test('satış - alış = bakiye', () => {
  const r = calcBalance([out(1000), out(500, 'Accepted'), inc(300)], '2026-12-31');
  assert.deepStrictEqual(r, {
    salesTotal: 1500, salesCount: 2, purchaseTotal: 300, purchaseCount: 1,
    balance: 1200, side: 'Receivable'
  });
});

test('iptal, red, taslak ve hatalı belgeler sayılmaz', () => {
  const r = calcBalance([
    out(1000, 'New'), out(1000, 'Queued'), out(1000, 'Failed'),
    out(1000, 'Cancelled'), out(1000, 'Rejected'), inc(1000, 'Rejected'), out(50, 'Sent')
  ], '2026-12-31');
  assert.strictEqual(r.balance, 50);
  assert.strictEqual(r.salesCount, 1);
});

test('mutabakat tarihinden sonraki belgeler sayılmaz', () => {
  const r = calcBalance([out(100), out(999, 'Delivered', { issueDate: '2027-01-02' })], '2026-12-31');
  assert.strictEqual(r.balance, 100);
});

test('borçlu olduğumuz durumda Payable, eşitse Zero', () => {
  assert.strictEqual(calcBalance([out(100), inc(250)], '2026-12-31').side, 'Payable');
  assert.strictEqual(calcBalance([out(100), inc(100)], '2026-12-31').side, 'Zero');
  assert.strictEqual(calcBalance([], '2026-12-31').balance, 0);
});

test('dövizli belge TL\'ye çevrilir, kuruş hatası olmaz', () => {
  const r = calcBalance([
    out(100, 'Delivered', { currency: 'USD', exchangeRate: 34.5678 }),
    out(0.1), out(0.2)
  ], '2026-12-31');
  assert.strictEqual(r.salesTotal, 3457.08);   // 3456.78 + 0.30
});

test('geçersiz tarih ve kur reddedilir', () => {
  assert.throws(() => calcBalance([], '31.12.2026'), /YYYY-AA-GG/);
  assert.throws(() => calcBalance([out(1, 'Sent', { currency: 'EUR', exchangeRate: 0 })], '2026-12-31'), /kur/);
});

test('muhatabın cevabı bizim gözümüze çevrilir', () => {
  assert.strictEqual(fromPartnerView(1200, 'Debtor'), 1200);
  assert.strictEqual(fromPartnerView(1200, 'Creditor'), -1200);
  assert.strictEqual(fromPartnerView(0, 'Creditor'), 0);
  assert.throws(() => fromPartnerView(-5, 'Debtor'), /negatif/);
  assert.throws(() => fromPartnerView(5, 'X'), /Debtor/);
});

test('fark kuruş hassasiyetinde', () => {
  assert.strictEqual(difference(1200, 1100.1), 99.9);
  assert.strictEqual(difference(0.3, 0.1 + 0.2), 0);
});

test('mektup cümlesi muhatabın gözünden yazılır', () => {
  assert.match(describeBalance(6444.5, '2026-12-31'), /31\.12\.2026 .* 6\.444,50 TL BORÇ/);
  assert.match(describeBalance(-10, '2026-12-31'), /10,00 TL ALACAK/);
  assert.match(describeBalance(0, '2026-12-31'), /bakiye bulunmamaktadır/);
});

test('durum makinesi: geçişler ve kurallar', () => {
  const now = new Date('2027-02-15T00:00:00Z');
  assert.strictEqual(transition({ status: 'New' }, 'send'), 'Sent');
  assert.strictEqual(transition({ status: 'Sent' }, 'agree'), 'Agreed');
  assert.strictEqual(transition({ status: 'Sent' }, 'disagree', { reason: 'Bizde 1100 TL' }), 'Disagreed');
  assert.throws(() => transition({ status: 'Sent' }, 'disagree'), /açıklama zorunlu/);
  assert.throws(() => transition({ status: 'Agreed' }, 'disagree', { reason: 'x' }), /"Agreed"/);
  assert.throws(() => transition({ status: 'New' }, 'cancel'), /gerekçesi/);
  // 30 gün kuralı
  assert.throws(() => transition({ status: 'Sent', sentAt: '2027-01-20T00:00:00Z' }, 'expire', { now }), /henüz dolmadı/);
  assert.strictEqual(transition({ status: 'Sent', sentAt: '2027-01-10T00:00:00Z' }, 'expire', { now }), 'NoResponse');
});