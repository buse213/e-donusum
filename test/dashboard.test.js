const { test } = require('node:test');
const assert = require('node:assert');
const { summarize } = require('../srv/lib/dashboard');

const now = new Date('2026-12-15T10:00:00Z');
const today = '2026-12-15';
const daysAgo = (n) => new Date(now.getTime() - n * 86400000).toISOString();

const doc = (direction, status, payableAmount, extra = {}) => ({
  ID: `${direction}-${status}-${payableAmount}`, documentNo: 'X', partnerName: 'Firma',
  direction, status, payableAmount, issueDate: '2026-12-10', profile: 'TEMELFATURA', ...extra
});

const documents = [
  doc('Outgoing', 'Accepted', 1000),
  doc('Outgoing', 'Delivered', 500),
  doc('Outgoing', 'Sent', 100, { currency: 'USD', exchangeRate: 35 }),       // 3500 TL
  doc('Outgoing', 'Accepted', 9999, { issueDate: '2026-11-30' }),            // geçen ay
  doc('Outgoing', 'Cancelled', 7777),                                        // sayılmaz
  doc('Outgoing', 'New', 50),
  doc('Outgoing', 'Queued', 60),
  doc('Outgoing', 'Failed', 70, { statusReason: 'Alıcıya ulaşılamadı', nextAttemptAt: daysAgo(-0.01) }),
  doc('Incoming', 'Delivered', 200, { profile: 'TICARIFATURA', deliveredAt: daysAgo(6.5) }),
  doc('Incoming', 'Delivered', 300, { profile: 'TICARIFATURA', deliveredAt: daysAgo(1), verificationNote: 'UYARI: fark' }),
  doc('Incoming', 'Rejected', 400, { profile: 'TICARIFATURA' })
];
const reconciliations = [
  { ID: 'r1', status: 'Agreed', partnerName: 'A', difference: 0 },
  { ID: 'r2', status: 'Disagreed', partnerName: 'B', difference: 250, statusReason: 'Ödeme' },
  { ID: 'r3', status: 'Disagreed', partnerName: 'C', difference: -100.5 },
  { ID: 'r4', status: 'Sent', partnerName: 'D' }
];
const s = summarize({ documents, reconciliations, now, today });

test('bu ayın giden ve gelen toplamları (iptal, red, geçen ay sayılmaz; döviz TL\'ye çevrilir)', () => {
  assert.strictEqual(s.month, '2026-12');
  assert.deepStrictEqual(s.kpi.outgoing, { count: 3, total: 5000 });
  assert.deepStrictEqual(s.kpi.incoming, { count: 2, total: 500 });
  assert.strictEqual(s.kpi.waitingToIssue, 1);
  assert.strictEqual(s.kpi.inProgress, 2);   // Queued + Sent
});

test('durumlara göre dağılım sabit sırada gelir', () => {
  assert.deepStrictEqual(s.outgoingByStatus.map((x) => x.code),
    ['New', 'Queued', 'Sent', 'Delivered', 'Accepted', 'Failed', 'Cancelled']);
  assert.deepStrictEqual(s.outgoingByStatus.find((x) => x.code === 'Accepted'), { code: 'Accepted', count: 2 });
});

test('dikkat edilmesi gerekenler', () => {
  assert.strictEqual(s.attention.failed.length, 1);
  assert.strictEqual(s.attention.failed[0].reason, 'Alıcıya ulaşılamadı');
  // 6.5 gün geçti -> 2 gün kaldı; 1 gün geçti -> 7 gün kaldı; en acil önce
  assert.deepStrictEqual(s.attention.awaitingResponse.map((x) => x.daysLeft), [2, 7]);
  assert.strictEqual(s.attention.amountWarnings.length, 1);
});

test('mutabakat özeti', () => {
  assert.deepStrictEqual(s.reconciliation.byStatus,
    [{ code: 'Sent', count: 1 }, { code: 'Agreed', count: 1 }, { code: 'Disagreed', count: 2 }]);
  assert.strictEqual(s.reconciliation.disputedTotal, 350.5);
  assert.strictEqual(s.reconciliation.disputed[0].reason, 'Ödeme');
});

test('boş veriyle de çalışır', () => {
  const e = summarize({ now, today });
  assert.deepStrictEqual(e.kpi.outgoing, { count: 0, total: 0 });
  assert.deepStrictEqual(e.outgoingByStatus, []);
});