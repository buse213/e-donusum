const { test } = require('node:test');
const assert = require('node:assert');
const { formatDocumentNo, parseDocumentNo, isValidDocumentNo } = require('../srv/lib/numbering');

test('numarayı GİB formatında üretir', () => {
  assert.strictEqual(formatDocumentNo('EDF', 2026, 1), 'EDF2026000000001');
  assert.strictEqual(formatDocumentNo('EAR', 2026, 123456), 'EAR2026000123456');
  assert.strictEqual(formatDocumentNo('EDF', 2026, 1).length, 16);
});

test('geçersiz seri, yıl ve sırayı reddeder', () => {
  assert.throws(() => formatDocumentNo('ED', 2026, 1), /Seri/);
  assert.throws(() => formatDocumentNo('edf', 2026, 1), /Seri/);
  assert.throws(() => formatDocumentNo('EDF', 26, 1), /yıl/);
  assert.throws(() => formatDocumentNo('EDF', 2026, 0), /Sıra/);
  assert.throws(() => formatDocumentNo('EDF', 2026, 1.5), /Sıra/);
});

test('seri dolunca hata verir', () => {
  assert.strictEqual(formatDocumentNo('EDF', 2026, 999999999), 'EDF2026999999999');
  assert.throws(() => formatDocumentNo('EDF', 2026, 1000000000), /doldu/);
});

test('numarayı parçalarına ayırır', () => {
  assert.deepStrictEqual(parseDocumentNo('EIR2026000000042'), { prefix: 'EIR', year: 2026, seq: 42 });
  assert.strictEqual(parseDocumentNo('EIR-2026-42'), null);
});

test('doğrulama', () => {
  assert.ok(isValidDocumentNo('KRD2026000000123'));
  assert.ok(!isValidDocumentNo('KRD2026'));
  assert.ok(!isValidDocumentNo(null));
});