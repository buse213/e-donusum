/**
 * Panel (dashboard) özeti: belgelerden ve mutabakatlardan sayılar, tutarlar
 * ve "dikkat edilmesi gerekenler" listesi üretir.
 *
 * Saf fonksiyon: veritabanı bilmez, girdi olarak kayıt listelerini alır.
 * Bu sayede test etmek kolay.
 */
const { COUNTED } = require('./reconciliation');

const DAY_MS = 24 * 60 * 60 * 1000;
const RESPONSE_DAYS = 8;   // gelen TICARIFATURA'ya cevap süresi

// Ekranda durumların gösterim sırası
const STATUS_ORDER = ['New', 'Queued', 'Sent', 'Delivered', 'Accepted', 'Rejected', 'Failed', 'Cancelled'];
const RECON_ORDER = ['New', 'Sent', 'Agreed', 'Disagreed', 'NoResponse', 'Cancelled'];

// Tutarı TL kuruşuna çevir (dövizli belgede kur ile)
const toCents = (d) => {
  const rate = d.currency && d.currency !== 'TRY' ? Number(d.exchangeRate) || 0 : 1;
  return Math.round(Number(d.payableAmount ?? 0) * rate * 100);
};

const countBy = (rows, key, order) => order
  .map((code) => ({ code, count: rows.filter((r) => r[key] === code).length }))
  .filter((x) => x.count > 0);

// Bu ay sayılan belgeler: mutabakattaki kuralla aynı (iptal/red/taslak sayılmaz)
function monthTotal(docs, direction, month) {
  const rows = docs.filter((d) => d.direction === direction
    && COUNTED[direction].includes(d.status)
    && String(d.issueDate ?? '').startsWith(month));
  return { count: rows.length, total: rows.reduce((s, d) => s + toCents(d), 0) / 100 };
}

/**
 * @param {object}   p
 * @param {object[]} p.documents        belge listesi (partnerName dahil)
 * @param {object[]} p.reconciliations  mutabakat listesi (partnerName dahil)
 * @param {Date}     p.now
 * @param {string}   p.today            Türkiye saatiyle YYYY-MM-DD
 */
function summarize({ documents = [], reconciliations = [], now = new Date(), today }) {
  const month = (today ?? now.toISOString().slice(0, 10)).slice(0, 7);
  const out = documents.filter((d) => d.direction === 'Outgoing');
  const inc = documents.filter((d) => d.direction === 'Incoming');
  const pick = ({ ID, documentNo, partnerName }) => ({ ID, documentNo, partnerName });

  // Cevap bekleyen gelen ticari faturalar: kaç gün kaldı?
  const awaitingResponse = inc
    .filter((d) => d.status === 'Delivered' && d.profile === 'TICARIFATURA')
    .map((d) => {
      const passed = d.deliveredAt ? (now.getTime() - new Date(d.deliveredAt).getTime()) / DAY_MS : 0;
      return { ...pick(d), payableAmount: Number(d.payableAmount), daysLeft: Math.max(0, Math.ceil(RESPONSE_DAYS - passed)) };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const disputed = reconciliations.filter((r) => r.status === 'Disagreed');

  return {
    month,
    generatedAt: now.toISOString(),
    kpi: {
      outgoing: monthTotal(documents, 'Outgoing', month),
      incoming: monthTotal(documents, 'Incoming', month),
      waitingToIssue: out.filter((d) => d.status === 'New').length,
      inProgress: out.filter((d) => ['Queued', 'Sent'].includes(d.status)).length
    },
    outgoingByStatus: countBy(out, 'status', STATUS_ORDER),
    incomingByStatus: countBy(inc, 'status', STATUS_ORDER),
    attention: {
      // Hata alan giden belgeler
      failed: out.filter((d) => d.status === 'Failed')
        .map((d) => ({ ...pick(d), reason: d.statusReason, nextAttemptAt: d.nextAttemptAt })),
      awaitingResponse,
      // Tutar kontrolünden geçemeyen, henüz cevaplanmamış gelen faturalar
      amountWarnings: inc.filter((d) => d.verificationNote && d.status === 'Delivered')
        .map((d) => ({ ...pick(d), note: d.verificationNote }))
    },
    reconciliation: {
      byStatus: countBy(reconciliations, 'status', RECON_ORDER),
      disputedTotal: disputed.reduce((s, r) => s + Math.round(Math.abs(Number(r.difference ?? 0)) * 100), 0) / 100,
      disputed: disputed.map((r) => ({
        ID: r.ID, partnerName: r.partnerName, difference: Number(r.difference ?? 0), reason: r.statusReason
      }))
    }
  };
}

module.exports = { summarize, RESPONSE_DAYS };