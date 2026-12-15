const cds = require('@sap/cds');
const { summarize } = require('./lib/dashboard');

// Türkiye saatiyle bugünün tarihi (YYYY-MM-DD)
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

module.exports = class DashboardService extends cds.ApplicationService {
  init() {
    this.on('summary', async () => {
      const { Documents, Reconciliations, DocumentStatusTexts, ReconStatusTexts } = cds.entities('edonusum');

      // Panel için gereken alanlar; "partner.name" muhatap tablosuna bağlanarak okunur
      const [documents, reconciliations, docTexts, reconTexts] = await Promise.all([
        SELECT.from(Documents).columns(
          'ID', 'documentNo', 'direction', 'status', 'profile', 'issueDate', 'payableAmount',
          'currency', 'exchangeRate', 'deliveredAt', 'statusReason', 'nextAttemptAt',
          'verificationNote', 'partner.name as partnerName'
        ),
        SELECT.from(Reconciliations).columns('ID', 'status', 'difference', 'statusReason', 'partner.name as partnerName'),
        SELECT.from(DocumentStatusTexts),
        SELECT.from(ReconStatusTexts)
      ]);

      const result = summarize({ documents, reconciliations, now: new Date(), today: today() });

      // Durum kodlarının Türkçe adları ve renkleri de panele gitsin
      result.texts = {
        document: Object.fromEntries(docTexts.map((t) => [t.code, t])),
        reconciliation: Object.fromEntries(reconTexts.map((t) => [t.code, t]))
      };
      return JSON.stringify(result);
    });

    return super.init();
  }
};