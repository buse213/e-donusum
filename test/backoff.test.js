const { test } = require('node:test');
const assert = require('node:assert');
const { isTransient, delayMs, nextRetryAt } = require('../srv/lib/backoff');

test('geçici hatalar tanınır', () => {
  assert.ok(isTransient('Alıcının posta kutusuna ulaşılamadı'));
  assert.ok(isTransient('Entegratöre ulaşılamadı: connect ECONNREFUSED'));
  assert.ok(isTransient('Bağlantı zaman aşımı'));
  assert.ok(isTransient('HTTP 503 Service Unavailable'));
});

test('kalıcı hatalar tanınır', () => {
  assert.ok(!isTransient('Belge reddedildi: XML iyi biçimli değil'));
  assert.ok(!isTransient('Belge reddedildi: Eksik alan: ETTN (UUID)'));
  assert.ok(!isTransient(''));
  assert.ok(!isTransient(null));
});

test('bekleme süresi katlanarak artar', () => {
  assert.deepStrictEqual([0, 1, 2, 3, 4].map((a) => delayMs(a)), [10000, 20000, 40000, 80000, 160000]);
});

test('bekleme süresi üst sınırı aşmaz', () => {
  assert.strictEqual(delayMs(10), 300000);
  assert.strictEqual(delayMs(3, { baseMs: 1000, maxMs: 5000 }), 5000);
});

test('jitter süreyi belirtilen aralıkta oynatır', () => {
  const opts = { jitter: 0.2 };
  assert.strictEqual(delayMs(0, opts, () => 0), 8000);     // en düşük: -%20
  assert.strictEqual(delayMs(0, opts, () => 1), 12000);    // en yüksek: +%20
  assert.strictEqual(delayMs(0, opts, () => 0.5), 10000);
});

test('sonraki deneme zamanı', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const msg = 'Alıcının posta kutusuna ulaşılamadı';
  assert.strictEqual(nextRetryAt(0, msg, now).toISOString(), '2026-12-14T10:00:10.000Z');
  assert.strictEqual(nextRetryAt(2, msg, now).toISOString(), '2026-12-14T10:00:40.000Z');
});

test('kalıcı hatada ve hak bitince denenmez', () => {
  const now = new Date();
  assert.strictEqual(nextRetryAt(0, 'Belge reddedildi: XML iyi biçimli değil', now), null);
  assert.strictEqual(nextRetryAt(5, 'ulaşılamadı', now), null);
  assert.strictEqual(nextRetryAt(2, 'ulaşılamadı', now, { maxAttempts: 2 }), null);
  assert.ok(nextRetryAt(1, 'ulaşılamadı', now, { maxAttempts: 2 }));
});