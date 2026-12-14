const { test } = require('node:test');
const assert = require('node:assert');
const { transition, availableEvents, FINAL } = require('../srv/lib/status-machine');

// Testlerde "şimdi"yi sabitliyoruz; böylece sonuç güne göre değişmez
const now = new Date('2026-12-20T12:00:00Z');
const daysAgo = (n) => new Date(now.getTime() - n * 86400000).toISOString();

const efatura = (status, extra = {}) =>
  ({ status, documentType: 'EINVOICE', profile: 'TEMELFATURA', ...extra });
const ticari = (status, extra = {}) =>
  ({ status, documentType: 'EINVOICE', profile: 'TICARIFATURA', ...extra });
const earsiv = (status, extra = {}) =>
  ({ status, documentType: 'EARCHIVE', profile: 'EARSIVFATURA', ...extra });

test('mutlu yol: New -> Queued -> Sent -> Delivered', () => {
  assert.strictEqual(transition(efatura('New'), 'issue'), 'Queued');
  assert.strictEqual(transition(efatura('Queued'), 'send'), 'Sent');
  assert.strictEqual(transition(efatura('Sent'), 'deliver'), 'Delivered');
});

test('imkânsız geçişler engellenir', () => {
  assert.throws(() => transition(efatura('New'), 'accept'), /"New" durumundaki belgede kabul/);
  assert.throws(() => transition(efatura('New'), 'send'), /gönderme/);
  assert.throws(() => transition(efatura('Queued'), 'issue'), /kesme/);
});

test('son durumlardan çıkış yok', () => {
  assert.deepStrictEqual(FINAL.sort(), ['Accepted', 'Cancelled', 'Rejected']);
  for (const s of FINAL)
    assert.throws(() => transition(ticari(s), 'cancel', { reason: 'x', now }), /yapılamaz/);
});

test('hata ve yeniden deneme', () => {
  assert.strictEqual(transition(efatura('Queued'), 'fail'), 'Failed');
  assert.strictEqual(transition(efatura('Sent'), 'fail'), 'Failed');
  assert.strictEqual(transition(efatura('Failed'), 'retry'), 'Queued');
});

test('TICARIFATURA: süre içinde kabul ve gerekçeli red', () => {
  const d = ticari('Delivered', { deliveredAt: daysAgo(3) });
  assert.strictEqual(transition(d, 'accept', { now }), 'Accepted');
  assert.strictEqual(transition(d, 'reject', { reason: 'Fiyat hatalı', now }), 'Rejected');
});

test('red gerekçesiz olmaz', () => {
  const d = ticari('Delivered', { deliveredAt: daysAgo(1) });
  assert.throws(() => transition(d, 'reject', { now }), /gerekçesi/);
  assert.throws(() => transition(d, 'reject', { reason: '   ', now }), /gerekçesi/);
});

test('8 gün geçince kabul/red yapılamaz, otomatik kabul olur', () => {
  const d = ticari('Delivered', { deliveredAt: daysAgo(9) });
  assert.throws(() => transition(d, 'accept', { now }), /süresi doldu/);
  assert.strictEqual(transition(d, 'autoAccept', { now }), 'Accepted');
});

test('süre dolmadan otomatik kabul olmaz', () => {
  const d = ticari('Delivered', { deliveredAt: daysAgo(8) });   // tam 8. gün: hâlâ süre içinde
  assert.throws(() => transition(d, 'autoAccept', { now }), /henüz dolmadı/);
});

test('TEMELFATURA ve e-Arşiv\'de kabul/red yok', () => {
  assert.throws(() => transition(efatura('Delivered', { deliveredAt: daysAgo(1) }), 'accept', { now }), /TICARIFATURA/);
  assert.throws(() => transition(earsiv('Delivered', { deliveredAt: daysAgo(1) }), 'reject', { reason: 'x', now }), /TICARIFATURA/);
});

test('iptal: gerekçe zorunlu', () => {
  assert.throws(() => transition(efatura('New'), 'cancel'), /İptal gerekçesi/);
  assert.strictEqual(transition(efatura('New'), 'cancel', { reason: 'Yanlış muhatap' }), 'Cancelled');
  assert.strictEqual(transition(efatura('Queued'), 'cancel', { reason: 'x' }), 'Cancelled');
  assert.strictEqual(transition(efatura('Failed'), 'cancel', { reason: 'x' }), 'Cancelled');
});

test('GİB\'e gitmiş e-Fatura iptal edilemez, e-Arşiv edilebilir', () => {
  assert.throws(() => transition(efatura('Sent'), 'cancel', { reason: 'x' }), /iade faturası/);
  assert.throws(() => transition(ticari('Delivered', { deliveredAt: daysAgo(1) }), 'cancel', { reason: 'x', now }), /iade faturası/);
  assert.strictEqual(transition(earsiv('Sent'), 'cancel', { reason: 'x' }), 'Cancelled');
  assert.strictEqual(transition(earsiv('Delivered'), 'cancel', { reason: 'x' }), 'Cancelled');
});

test('availableEvents: duruma göre yapılabilecekler', () => {
  assert.deepStrictEqual(availableEvents(efatura('New')), ['issue', 'cancel']);
  assert.deepStrictEqual(availableEvents(efatura('Sent')), ['deliver', 'fail']);
  assert.deepStrictEqual(availableEvents(ticari('Delivered', { deliveredAt: daysAgo(2) }), { now }), ['accept', 'reject']);
  assert.deepStrictEqual(availableEvents(ticari('Delivered', { deliveredAt: daysAgo(10) }), { now }), ['autoAccept']);
  assert.deepStrictEqual(availableEvents(efatura('Delivered', { deliveredAt: daysAgo(2) }), { now }), []);
  assert.deepStrictEqual(availableEvents(efatura('Accepted')), []);
});

test('bilinmeyen durum hata verir', () => {
  assert.throws(() => transition({ status: 'Draft' }, 'issue'), /Bilinmeyen durum/);
});