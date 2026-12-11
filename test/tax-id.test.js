const { test } = require('node:test');
const assert = require('node:assert');
const { isValidVKN, isValidTCKN, validateTaxId } = require('../srv/lib/tax-id');

test('geçerli VKN\'leri kabul eder', () => {
  for (const v of ['3973535717', '2037637860', '2823097943', '2012460224', '1234567890'])
    assert.ok(isValidVKN(v), v);
});

test('kontrol basamağı yanlış VKN\'yi reddeder', () => {
  assert.ok(!isValidVKN('3973535718'));
  assert.ok(!isValidVKN('1234567891'));
});

test('format dışı VKN\'yi reddeder', () => {
  for (const v of ['', '123', '12345678901', 'ABCDEFGHIJ', null, 1234567890])
    assert.ok(!isValidVKN(v), String(v));
});

test('geçerli TCKN\'yi kabul eder', () => {
  assert.ok(isValidTCKN('10000000146'));
});

test('hatalı TCKN\'leri reddeder', () => {
  assert.ok(!isValidTCKN('10000000147'));  // 11. hane yanlış
  assert.ok(!isValidTCKN('10000000156'));  // 10. hane yanlış
  assert.ok(!isValidTCKN('00000000146'));  // 0 ile başlayamaz
});

test('validateTaxId uzunluğa göre tür seçer', () => {
  assert.deepStrictEqual(validateTaxId('1234567890'), { valid: true, type: 'VKN' });
  assert.deepStrictEqual(validateTaxId('10000000146'), { valid: true, type: 'TCKN' });
  assert.strictEqual(validateTaxId('123').valid, false);
  assert.match(validateTaxId('1234567891').error, /VKN/);
});