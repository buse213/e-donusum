const cds = require('@sap/cds');
const {
  calcBalance, describeBalance, fromPartnerView, difference, formatTL, transition, RESPONSE_DAYS
} = require('./lib/reconciliation');

const LOG = cds.log('recon');

// Türkiye saatiyle bugünün tarihi (YYYY-MM-DD)
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

// Bakiye hesabı için belgeden gereken alanlar
const DOC_COLS = ['partner_ID', 'direction', 'status', 'issueDate',
                  'payableAmount', 'currency', 'exchangeRate', 'documentNo'];

// 1200 -> "1.200,00 TL alacağımız", -50 -> "50,00 TL borcumuz"
const tl = (v) => `${formatTL(v)} TL` +
  (Number(v) > 0 ? ' alacağımız' : Number(v) < 0 ? ' borcumuz' : '');

// İstekten anahtarı al (CAP sürümüne göre düz değer veya { ID } nesnesi gelebilir)
const keyOf = (req) => {
  const p = req.params?.[0];
  return typeof p === 'object' ? p.ID : p;
};

module.exports = class ReconciliationService extends cds.ApplicationService {
  init() {
    const { Reconciliations } = this.entities;
    const db = () => cds.entities('edonusum');
    const integrator = () => cds.connect.to('IntegratorService');

    // Bir muhatabın verilen tarih itibarıyla bakiyesi
    const balanceOf = async (partner_ID, asOfDate) => {
      const docs = await SELECT.from(db().Documents).columns(DOC_COLS)
        .where`partner_ID = ${partner_ID} and issueDate <= ${asOfDate}`;
      return calcBalance(docs, asOfDate);
    };

    // ================= OLUŞTUR =================
    this.on('createReconciliations', async (req) => {
      const { asOfDate } = req.data;
      if (!asOfDate) return req.reject(400, 'Mutabakat tarihi zorunlu');
      if (asOfDate > today()) return req.reject(400, 'Mutabakat tarihi bugünden sonra olamaz');

      const { Documents, Reconciliations: R } = db();

      // Tarihe kadarki tüm belgeleri muhataba göre grupla
      const docs = await SELECT.from(Documents).columns(DOC_COLS).where`issueDate <= ${asOfDate}`;
      const groups = new Map();
      for (const d of docs) {
        if (!groups.has(d.partner_ID)) groups.set(d.partner_ID, []);
        groups.get(d.partner_ID).push(d);
      }

      // Aynı tarih için iptal edilmemiş mutabakatı olan muhatap atlanır
      const existing = await SELECT.from(R).columns('partner_ID')
        .where`asOfDate = ${asOfDate} and status != 'Cancelled'`;
      const skip = new Set(existing.map((e) => e.partner_ID));

      let count = 0;
      for (const [partner_ID, list] of groups) {
        if (skip.has(partner_ID)) continue;
        let b;
        try {
          b = calcBalance(list, asOfDate);
        } catch (e) {
          LOG.warn(`Muhatap ${partner_ID} atlandı: ${e.message}`);
          continue;
        }
        if (!b.salesCount && !b.purchaseCount) continue;   // sayılan fatura yok

        await INSERT.into(R).entries({
          ID: cds.utils.uuid(), partner_ID, asOfDate, status: 'New', ...b,
          letterText: describeBalance(b.balance, asOfDate),
          history: [{ fromStatus: null, toStatus: 'New',
                      message: `Oluşturuldu: ${b.salesCount} satış, ${b.purchaseCount} alış faturası, bakiye ${tl(b.balance)}` }]
        });
        count++;
      }

      req.info(count ? `${count} mutabakat oluşturuldu` : 'Oluşturulacak yeni mutabakat yok');
      return count;
    });

    // ================= DURUM DEĞİŞİKLİĞİ: tek giriş noktası =================
    const changeRecon = async (req, event, { reason, message, prepare } = {}) => {
      const ID = keyOf(req);
      const { Reconciliations: R, ReconHistory: H } = db();

      const rec = await SELECT.one.from(R).where({ ID }).forUpdate();
      if (!rec) return req.reject(404, 'Mutabakat bulunamadı');

      let to;
      try {
        to = transition(rec, event, { reason });
      } catch (e) {
        return req.reject(409, e.message);
      }

      const extra = prepare ? await prepare(rec) : {};
      await UPDATE(R, ID).with({ status: to, ...(reason ? { statusReason: reason } : {}), ...extra });
      await INSERT.into(H).entries({
        reconciliation_ID: ID, fromStatus: rec.status, toStatus: to,
        message: typeof message === 'function' ? message({ ...rec, ...extra }) : message
      });
      return this.read(Reconciliations, ID);
    };

    // ================= YENİDEN HESAPLA =================
    this.on('recalculate', Reconciliations, async (req) => {
      const ID = keyOf(req);
      const { Reconciliations: R, ReconHistory: H } = db();
      const rec = await SELECT.one.from(R).where({ ID }).forUpdate();
      if (!rec) return req.reject(404, 'Mutabakat bulunamadı');
      if (rec.status !== 'New') return req.reject(409, 'Sadece gönderilmemiş mutabakat yeniden hesaplanabilir');

      const b = await balanceOf(rec.partner_ID, rec.asOfDate);
      const changed = difference(b.balance, rec.balance) !== 0;
      await UPDATE(R, ID).with({ ...b, letterText: describeBalance(b.balance, rec.asOfDate) });
      await INSERT.into(H).entries({
        reconciliation_ID: ID, fromStatus: 'New', toStatus: 'New',
        message: changed ? `Yeniden hesaplandı: ${tl(rec.balance)} -> ${tl(b.balance)}` : 'Yeniden hesaplandı, bakiye değişmedi'
      });
      req.info(changed ? 'Bakiye güncellendi' : 'Bakiye değişmedi');
      return this.read(Reconciliations, ID);
    });

    // ================= GÖNDER =================
    this.on('sendLetter', Reconciliations, (req) => changeRecon(req, 'send', {
      message: (r) => `Mutabakat mektubu gönderildi (referans ${r.referenceId})`,
      prepare: async (rec) => {
        // Son kontrol: oluşturulduktan sonra yeni fatura kesilmiş/iptal edilmiş olabilir
        const b = await balanceOf(rec.partner_ID, rec.asOfDate);
        if (difference(b.balance, rec.balance) !== 0)
          return req.reject(409, `Bakiye değişmiş (şimdi ${tl(b.balance)}); önce "Yeniden Hesapla"`);

        const partner = await SELECT.one.from(db().BusinessPartners)
          .columns('taxNumber', 'name').where({ ID: rec.partner_ID });
        const company = cds.env.edonusum?.company;
        if (!company) return req.reject(500, 'Firma bilgileri (cds.edonusum.company) tanımlı değil');

        let res;
        try {
          res = await (await integrator()).send('sendReconciliation', {
            senderTaxId: company.taxNumber, receiverTaxId: partner.taxNumber,
            asOfDate: rec.asOfDate, balance: rec.balance, letterText: rec.letterText
          });
        } catch (e) {
          return req.reject(502, `Mektup gönderilemedi: ${e.message}`);
        }
        if (!res?.referenceId) return req.reject(502, 'Entegratör referans numarası dönmedi');
        return { referenceId: res.referenceId, sentAt: new Date().toISOString() };
      }
    }));

    // ================= CEVABI SORGULA =================
    this.on('checkResponse', Reconciliations, async (req) => {
      const ID = keyOf(req);
      const rec = await SELECT.one.from(db().Reconciliations).where({ ID });
      if (!rec) return req.reject(404, 'Mutabakat bulunamadı');
      if (rec.status !== 'Sent') return req.reject(409, `"${rec.status}" durumundaki mutabakatın cevabı sorgulanamaz`);

      let st;
      try {
        st = await (await integrator()).send('getReconciliationStatus', { referenceId: rec.referenceId });
      } catch (e) {
        return req.reject(502, `Entegratöre ulaşılamadı: ${e.message}`);
      }

      // 1) Mutabıkız
      if (st?.responseCode === 'Agreed') {
        return changeRecon(req, 'agree', {
          message: 'Muhatap bakiyeyi onayladı (mutabıkız)',
          prepare: () => ({ partnerBalance: rec.balance, difference: 0, respondedAt: st.respondedAt })
        });
      }

      // 2) İtiraz: muhatabın bakiyesini bizim gözümüze çevir, farkı hesapla
      if (st?.responseCode === 'Disagreed') {
        let theirs;
        try {
          theirs = fromPartnerView(st.partnerAmount, st.partnerSide);
        } catch (e) {
          return req.reject(502, `Muhatabın cevabı okunamadı: ${e.message}`);
        }
        const diff = difference(rec.balance, theirs);
        return changeRecon(req, 'disagree', {
          reason: st.note || 'Muhatap bakiyeye itiraz etti',
          message: `Muhatap itiraz etti: bizde ${tl(rec.balance)}, muhatapta ${tl(theirs)} (fark ${formatTL(diff)} TL)`,
          prepare: () => ({ partnerBalance: theirs, difference: diff, respondedAt: st.respondedAt })
        });
      }

      // 3) Cevap yok: süre dolduysa "cevapsız", dolmadıysa bilgi ver
      try {
        transition(rec, 'expire');
      } catch {
        req.info('Muhatap henüz cevap vermedi');
        return this.read(Reconciliations, ID);
      }
      return changeRecon(req, 'expire', { message: `${RESPONSE_DAYS} gün içinde cevap verilmedi` });
    });

    // ================= İPTAL =================
    this.on('cancelReconciliation', Reconciliations, (req) => changeRecon(req, 'cancel', {
      reason: req.data.reason,
      message: `İptal edildi: ${req.data.reason ?? ''}`.trim()
    }));

    return super.init();
  }
};