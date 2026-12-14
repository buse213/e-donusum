const cds = require('@sap/cds');
const { inspectInvoice } = require('./lib/ubl-inspect');
const { parseApplicationResponse } = require('./lib/app-response');
const { buildInvoiceXml } = require('./lib/ubl-builder');
const { calcDocument } = require('./lib/totals');

// simulateIncoming için örnek tedarikçiler
const SUPPLIERS = {
  known: { name: 'Marmara Lojistik A.Ş.', taxNumber: '7894561238', taxOffice: 'Kocaeli Vergi Dairesi',
           street: 'Sanayi Sitesi 3. Blok', district: 'İzmit', city: 'Kocaeli', email: 'e-fatura@marmaralojistik.example' },
  new:   { name: 'Anadolu Ofis Malzemeleri Ltd. Şti.', taxNumber: '2037637860', taxOffice: 'Ankara Kurumlar VD',
           street: 'Ostim OSB 12. Cad.', district: 'Yenimahalle', city: 'Ankara', email: 'fatura@anadoluofis.example' }
};

const LOG = cds.log('integrator');
const now = () => new Date().toISOString();

module.exports = class IntegratorService extends cds.ApplicationService {
  init() {
    const { Envelopes, Inbox, ReconLetters } = cds.entities('integrator');

    // Ayarlar package.json'daki "cds.integrator" bölümünden gelir
    const cfg = () => ({
      deliverAfterMs: 5000,     // gönderimden kaç ms sonra teslim edilsin
      respondAfterMs: 10000,    // teslimden kaç ms sonra alıcı cevap versin
      autoRespond: true,        // TICARIFATURA'da alıcı otomatik cevap versin mi
      failReceivers: [],        // bu VKN'lere gönderimler hata alır
      disputeReceivers: ['4561237896'],   // bu VKN'ler mutabakata itiraz eder (Akdeniz Gıda)
      ...(cds.env.integrator || {})
    });

    const COLS = ['ID', 'ettn', 'profile', 'status', 'errorMessage', 'deliveredAt',
                  'responseCode', 'responseReason', 'respondedAt'];
    const find = (ettn) => SELECT.one.from(Envelopes).columns(COLS).where({ ettn });
    const toResult = (e) => ({
      status: e.status, errorMessage: e.errorMessage, deliveredAt: e.deliveredAt,
      responseCode: e.responseCode, responseReason: e.responseReason, respondedAt: e.respondedAt
    });

    // ================= BELGE GÖNDER =================
    this.on('sendDocument', async (req) => {
      // 1) XML'i oku ve doğrula (senkron: hata hemen döner)
      let info;
      try {
        info = inspectInvoice(req.data.xml);
      } catch (e) {
        return req.reject(400, `Belge reddedildi: ${e.message}`);
      }

      // 2) Aynı ETTN ikinci kez kabul edilmez; sadece hata almış zarf yeniden gönderilebilir
      const prev = await find(info.ettn);
      if (prev && prev.status !== 'Error') return req.reject(409, `Bu ETTN daha önce gönderilmiş: ${info.ettn}`);
      if (prev) await DELETE.from(Envelopes).where({ ID: prev.ID });

      // 3) Zarfı kaydet
      const ID = cds.utils.uuid();
      await INSERT.into(Envelopes).entries({
        ID, ettn: info.ettn, documentNo: info.documentNo, profile: info.profile,
        senderTaxId: info.senderTaxId, receiverTaxId: info.receiverTaxId,
        payableAmount: info.payableAmount, status: 'Received', receivedAt: now(), xml: req.data.xml
      });
      LOG.info(`${info.documentNo} alındı (zarf ${ID})`);

      // 4) Teslim, gerçek hayattaki gibi ASENKRON: birkaç saniye sonra, ayrı bir işlemde
      const { deliverAfterMs, respondAfterMs, autoRespond, failReceivers } = cfg();
      cds.spawn({ after: deliverAfterMs }, async () => {
        if (failReceivers.includes(info.receiverTaxId)) {
          await UPDATE(Envelopes, ID).with({ status: 'Error', errorMessage: 'Alıcının posta kutusuna ulaşılamadı' });
          LOG.warn(`${info.documentNo} teslim edilemedi`);
          return;
        }
        await UPDATE(Envelopes, ID).with({ status: 'Delivered', deliveredAt: now() });
        LOG.info(`${info.documentNo} teslim edildi`);

        // 5) TICARIFATURA'da alıcı bir süre sonra cevap verir.
        //    Faturanın notunda "#RED" geçiyorsa reddeder, yoksa kabul eder.
        if (info.profile !== 'TICARIFATURA' || !autoRespond) return;
        cds.spawn({ after: respondAfterMs }, async () => {
          const e = await SELECT.one.from(Envelopes).columns('responseCode').where({ ID });
          if (e?.responseCode) return;   // bu arada elle cevap verilmiş
          const rejected = /#RED\b/.test(info.note || '');
          await UPDATE(Envelopes, ID).with({
            responseCode: rejected ? 'Rejected' : 'Accepted',
            responseReason: rejected ? 'Fatura tutarı siparişle uyuşmuyor' : null,
            respondedAt: now()
          });
          LOG.info(`${info.documentNo} alıcı tarafından ${rejected ? 'reddedildi' : 'kabul edildi'}`);
        });
      });

      return { envelopeId: ID, status: 'Received' };
    });

    // ================= DURUM SORGULA =================
    this.on('getStatus', async (req) => {
      const e = await find(req.data.ettn);
      if (!e) return req.reject(404, `Zarf bulunamadı: ${req.data.ettn}`);
      return toResult(e);
    });

    // ================= GELEN FATURALAR =================
    this.on('fetchIncoming', async () => {
      const rows = await SELECT.from(Inbox).columns('ID', 'ettn', 'receivedAt', 'xml').where({ fetched: false });
      if (rows.length) await UPDATE(Inbox).set({ fetched: true }).where({ ID: { in: rows.map((r) => r.ID) } });
      return rows.map(({ ettn, receivedAt, xml }) => ({ ettn, receivedAt, xml }));
    });

    this.on('sendApplicationResponse', async (req) => {
      let r;
      try {
        r = parseApplicationResponse(req.data.xml);
      } catch (e) {
        return req.reject(400, `Uygulama yanıtı reddedildi: ${e.message}`);
      }
      const inv = await SELECT.one.from(Inbox).columns('ID', 'profile', 'responseCode').where({ ettn: r.ettn });
      if (!inv) return req.reject(404, `Fatura bulunamadı: ${r.ettn}`);
      if (inv.profile !== 'TICARIFATURA') return req.reject(409, 'Sadece TICARIFATURA\'ya yanıt verilebilir');
      if (inv.responseCode) return req.reject(409, `Bu faturaya zaten yanıt verilmiş: ${inv.responseCode}`);

      await UPDATE(Inbox, inv.ID).with({ responseCode: r.code, responseReason: r.reason, respondedAt: now() });
      LOG.info(`Uygulama yanıtı alındı: ${r.ettn} -> ${r.code}`);
      return { status: 'Delivered', responseCode: r.code, responseReason: r.reason, respondedAt: now() };
    });

    // ================= TEST: tedarikçi bize fatura kessin =================
    this.on('simulateIncoming', async (req) => {
      const { profile = 'TICARIFATURA', newSupplier = false, wrongTotal = false } = req.data;
      const us = cds.env.edonusum?.company;
      if (!us) return req.reject(500, 'Firma bilgileri tanımlı değil');
      const supplier = newSupplier ? SUPPLIERS.new : SUPPLIERS.known;

      const calc = calcDocument([
        { description: 'Şehir içi nakliye', quantity: 3, unit_code: 'C62', unitPrice: 1250, vatRate: 20 },
        { description: 'Depolama hizmeti', quantity: 10, unit_code: 'HUR', unitPrice: 180, discountRate: 10, vatRate: 20 }
      ]);
      const seq = String(Date.now()).slice(-9);
      const prefix = newSupplier ? 'ANO' : 'MRL';
      const doc = {
        documentType: 'EINVOICE', profile, invoiceType: 'SATIS',
        documentNo: `${prefix}${new Date().getFullYear()}${seq}`, ettn: cds.utils.uuid(),
        issueDate: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }),
        currency: 'TRY', note: 'Aralık ayı hizmet bedeli',
        items: calc.items, taxBreakdown: calc.taxBreakdown, ...calc.totals,
        ...(wrongTotal ? { payableAmount: calc.totals.payableAmount + 100 } : {})
      };
      const xml = buildInvoiceXml(doc, supplier, us);

      const receivedAt = now();
      await INSERT.into(Inbox).entries({
        ID: cds.utils.uuid(), ettn: doc.ettn, documentNo: doc.documentNo, profile,
        senderTaxId: supplier.taxNumber, receiverTaxId: us.taxNumber,
        payableAmount: doc.payableAmount, receivedAt, xml
      });
      LOG.info(`Gelen fatura oluşturuldu: ${doc.documentNo} (${supplier.name})`);
      return { ettn: doc.ettn, receivedAt, xml };
    });

    // ================= TEST: alıcı adına cevap =================
    this.on('respond', async (req) => {
      const { ettn, code, reason } = req.data;
      if (!['Accepted', 'Rejected'].includes(code)) return req.reject(400, 'code "Accepted" veya "Rejected" olmalı');
      const e = await find(ettn);
      if (!e) return req.reject(404, `Zarf bulunamadı: ${ettn}`);
      if (e.profile !== 'TICARIFATURA') return req.reject(409, 'Sadece TICARIFATURA cevaplanabilir');
      if (e.status !== 'Delivered') return req.reject(409, 'Teslim edilmemiş belgeye cevap verilemez');
      if (e.responseCode) return req.reject(409, `Belge zaten cevaplanmış: ${e.responseCode}`);
      if (code === 'Rejected' && !reason?.trim()) return req.reject(400, 'Red gerekçesi zorunlu');

      await UPDATE(Envelopes, e.ID).with({ responseCode: code, responseReason: reason ?? null, respondedAt: now() });
      return toResult(await find(ettn));
    });

    // ================= TEST: teslim zamanını geriye al =================
    this.on('backdateDelivery', async (req) => {
      const { ettn, days } = req.data;
      const e = await find(ettn);
      if (!e) return req.reject(404, `Zarf bulunamadı: ${ettn}`);
      if (e.status !== 'Delivered') return req.reject(409, 'Belge henüz teslim edilmemiş');
      const past = new Date(Date.now() - Number(days) * 86400000).toISOString();
      await UPDATE(Envelopes, e.ID).with({ deliveredAt: past });
      return toResult(await find(ettn));
    });

    // ================= e-MUTABAKAT =================
    const RCOLS = ['ID', 'responseCode', 'partnerAmount', 'partnerSide', 'note', 'respondedAt'];
    const findLetter = (ID) => SELECT.one.from(ReconLetters).columns(RCOLS).where({ ID });
    const toRecon = (r) => ({
      responseCode: r.responseCode, partnerAmount: r.partnerAmount,
      partnerSide: r.partnerSide, note: r.note, respondedAt: r.respondedAt
    });

    this.on('sendReconciliation', async (req) => {
      const { senderTaxId, receiverTaxId, asOfDate, balance, letterText } = req.data;
      if (!senderTaxId || !receiverTaxId || !asOfDate || balance == null)
        return req.reject(400, 'Mutabakat mektubunda eksik bilgi var');
      if (senderTaxId === receiverTaxId) return req.reject(400, 'Gönderen ve alıcı aynı olamaz');

      const ID = cds.utils.uuid();
      await INSERT.into(ReconLetters).entries({
        ID, senderTaxId, receiverTaxId, asOfDate, balance, letterText, receivedAt: now()
      });
      LOG.info(`Mutabakat mektubu alındı: ${receiverTaxId} (${asOfDate}, ${balance})`);

      // Muhatap bir süre sonra cevap verir.
      // disputeReceivers listesindekiler itiraz eder: kendi kayıtlarında 250 TL ödeme görürler.
      const { respondAfterMs, autoRespond, disputeReceivers } = cfg();
      if (autoRespond) cds.spawn({ after: respondAfterMs }, async () => {
        const r = await findLetter(ID);
        if (r?.responseCode) return;   // bu arada elle cevap verilmiş
        const b = Number(balance);
        const partnerSide = b >= 0 ? 'Debtor' : 'Creditor';   // bizim alacağımız = onların borcu
        if (disputeReceivers.includes(receiverTaxId)) {
          const amount = Math.max(0, Math.round((Math.abs(b) - 250) * 100) / 100);
          await UPDATE(ReconLetters, ID).with({
            responseCode: 'Disagreed', partnerAmount: amount, partnerSide,
            note: 'Kayıtlarımızda 250,00 TL tutarında bir ödeme görünüyor', respondedAt: now()
          });
          LOG.info(`Mutabakat: ${receiverTaxId} itiraz etti`);
        } else {
          await UPDATE(ReconLetters, ID).with({
            responseCode: 'Agreed', partnerAmount: Math.abs(b), partnerSide, respondedAt: now()
          });
          LOG.info(`Mutabakat: ${receiverTaxId} mutabık`);
        }
      });

      return { referenceId: ID };
    });

    this.on('getReconciliationStatus', async (req) => {
      const r = await findLetter(req.data.referenceId);
      if (!r) return req.reject(404, `Mutabakat mektubu bulunamadı: ${req.data.referenceId}`);
      return toRecon(r);
    });

    // ================= TEST: muhatap adına mutabakat cevabı =================
    this.on('respondReconciliation', async (req) => {
      const { referenceId, code, amount, side, note } = req.data;
      if (!['Agreed', 'Disagreed'].includes(code)) return req.reject(400, 'code "Agreed" veya "Disagreed" olmalı');
      const r = await findLetter(referenceId);
      if (!r) return req.reject(404, `Mutabakat mektubu bulunamadı: ${referenceId}`);
      if (r.responseCode) return req.reject(409, `Bu mektuba zaten cevap verilmiş: ${r.responseCode}`);
      if (code === 'Disagreed') {
        if (!(Number(amount) >= 0)) return req.reject(400, 'İtirazda tutar zorunlu');
        if (!['Debtor', 'Creditor'].includes(side)) return req.reject(400, 'side "Debtor" veya "Creditor" olmalı');
        if (!note?.trim()) return req.reject(400, 'İtirazda açıklama zorunlu');
      }
      await UPDATE(ReconLetters, r.ID).with({
        responseCode: code, partnerAmount: amount ?? null, partnerSide: side ?? null,
        note: note ?? null, respondedAt: now()
      });
      return toRecon(await findLetter(referenceId));
    });

    return super.init();
  }
};