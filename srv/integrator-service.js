const cds = require('@sap/cds');
const { inspectInvoice } = require('./lib/ubl-inspect');

const LOG = cds.log('integrator');
const now = () => new Date().toISOString();

module.exports = class IntegratorService extends cds.ApplicationService {
  init() {
    const { Envelopes } = cds.entities('integrator');

    // Ayarlar package.json'daki "cds.integrator" bölümünden gelir
    const cfg = () => ({
      deliverAfterMs: 5000,     // gönderimden kaç ms sonra teslim edilsin
      respondAfterMs: 10000,    // teslimden kaç ms sonra alıcı cevap versin
      autoRespond: true,        // TICARIFATURA'da alıcı otomatik cevap versin mi
      failReceivers: [],        // bu VKN'lere gönderimler hata alır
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

      // 4) Teslim ASENKRON: birkaç saniye sonra, ayrı bir işlemde (cds.spawn)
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

    return super.init();
  }
};