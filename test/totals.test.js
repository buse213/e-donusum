const { test } = require('node:test');
const assert = require('node:assert');
const { calcItem, calcDocument } = require('../srv/lib/totals');

test('basit kalem: 2 x 100 TL, %20 KDV', () => {
  const r = calcItem({ quantity: 2, unitPrice: 100, vatRate: 20 });
  assert.strictEqual(r.lineExtensionAmount, 200);
  assert.strictEqual(r.vatAmount, 40);
});

test('iskontolu kalem: 10 x 50 TL, %10 iskonto, %20 KDV', () => {
  const r = calcItem({ quantity: 10, unitPrice: 50, discountRate: 10, vatRate: 20 });
  assert.strictEqual(r.discountAmount, 50);
  assert.strictEqual(r.lineExtensionAmount, 450);
  assert.strictEqual(r.vatAmount, 90);
});

test('kuruş yuvarlama: 3 x 19.99 TL', () => {
  const r = calcItem({ quantity: 3, unitPrice: 19.99, vatRate: 20 });
  assert.strictEqual(r.lineExtensionAmount, 59.97);
  assert.strictEqual(r.vatAmount, 11.99);  // 11.994 -> 11.99
});

test('kayan nokta hatası yok: 0.1 + 0.2', () => {
  const r = calcDocument([
    { quantity: 1, unitPrice: 0.1, vatRate: 0 },
    { quantity: 1, unitPrice: 0.2, vatRate: 0 }
  ]);
  assert.strictEqual(r.totals.payableAmount, 0.3);
});

test('farklı KDV oranları ayrı gruplanır', () => {
  const r = calcDocument([
    { quantity: 1, unitPrice: 1000, vatRate: 20 },
    { quantity: 2, unitPrice: 100, vatRate: 10 },
    { quantity: 1, unitPrice: 500, vatRate: 20 }
  ]);
  assert.deepStrictEqual(r.taxBreakdown, [
    { vatRate: 10, taxableAmount: 200, taxAmount: 20 },
    { vatRate: 20, taxableAmount: 1500, taxAmount: 300 }
  ]);
  assert.strictEqual(r.totals.payableAmount, 2020);
});

test('KDV grup üzerinden hesaplanır (yuvarlama birikmez)', () => {
  // Her kalem 0.33 TL: kalem başı KDV 0.066 -> 0.07, üç kalem 0.21 olurdu.
  // Doğrusu: matrah 0.99 x %20 = 0.198 -> 0.20
  const r = calcDocument([
    { quantity: 1, unitPrice: 0.33, vatRate: 20 },
    { quantity: 1, unitPrice: 0.33, vatRate: 20 },
    { quantity: 1, unitPrice: 0.33, vatRate: 20 }
  ]);
  assert.strictEqual(r.totals.taxTotal, 0.2);
  assert.strictEqual(r.totals.payableAmount, 1.19);
});

test('boş belge sıfır döner', () => {
  const r = calcDocument([]);
  assert.strictEqual(r.totals.payableAmount, 0);
  assert.deepStrictEqual(r.taxBreakdown, []);
});

test('geçersiz değerleri reddeder', () => {
  assert.throws(() => calcItem({ quantity: -1, unitPrice: 10, vatRate: 20 }), /Miktar/);
  assert.throws(() => calcItem({ quantity: 1, unitPrice: -5, vatRate: 20 }), /fiyat/);
  assert.throws(() => calcItem({ quantity: 1, unitPrice: 5, discountRate: 120, vatRate: 20 }), /İskonto/);
});