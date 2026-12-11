const cds = require('@sap/cds');
const { calcDocument } = require('./lib/totals');
const { validateTaxId } = require('./lib/tax-id');

module.exports = class DocumentService extends cds.ApplicationService {
  init() {
    const { Documents, BusinessPartners } = this.entities;

    // ================= MUHATAPLAR =================

    this.before('SAVE', BusinessPartners, (req) => {
      const p = req.data;
      const check = validateTaxId(p.taxNumber);
      if (!check.valid) req.error(400, check.error, 'taxNumber');
      if (p.isEInvoiceUser && !p.postBoxAlias?.trim())
        req.error(400, 'e-Fatura mükellefi için posta kutusu etiketi zorunlu', 'postBoxAlias');
      if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email))
        req.error(400, 'E-posta adresi geçersiz', 'email');
    });

    // Aynı vergi numarasıyla ikinci muhatap açılamaz
    this.before('SAVE', BusinessPartners, async (req) => {
      const { ID, taxNumber } = req.data;
      if (!taxNumber) return;
      const dup = await SELECT.one.from(BusinessPartners).columns('ID', 'name')
        .where({ taxNumber, ID: { '!=': ID } });
      if (dup) req.error(409, `Bu vergi numarası zaten kayıtlı: ${dup.name}`, 'taxNumber');
    });

    // ================= BELGELER =================

    // Sadece "New" durumundaki belge düzenlenebilir veya silinebilir
    this.before(['EDIT', 'DELETE'], Documents, async (req) => {
      const ID = req.params?.[0]?.ID ?? req.data?.ID;
      if (!ID) return;
      const doc = await SELECT.one.from(Documents).columns('status', 'documentNo').where({ ID });
      if (doc && doc.status !== 'New')
        req.reject(409, `${doc.documentNo ?? 'Belge'} "${doc.status}" durumunda; değiştirilemez`);
    });

    // Kaydetmeden önce: doğrula, belge tipini belirle, tutarları hesapla
    this.before('SAVE', Documents, async (req) => {
      const d = req.data;

      if (!d.partner_ID) return req.error(400, 'Muhatap seçilmeli', 'partner_ID');
      if (!d.items?.length) return req.error(400, 'Belgede en az bir kalem olmalı', 'items');

      const partner = await SELECT.one.from(BusinessPartners)
        .columns('isEInvoiceUser', 'name').where({ ID: d.partner_ID });
      if (!partner) return req.error(400, 'Muhatap bulunamadı', 'partner_ID');

      // Fatura: alıcı e-Fatura mükellefiyse e-Fatura, değilse e-Arşiv
      if (d.documentType !== 'EDESPATCH') {
        d.documentType = partner.isEInvoiceUser ? 'EINVOICE' : 'EARCHIVE';
        if (d.documentType === 'EARCHIVE') d.profile = 'EARSIVFATURA';
        else if (!['TEMELFATURA', 'TICARIFATURA'].includes(d.profile)) d.profile = 'TEMELFATURA';
      } else {
        d.profile = 'TEMELIRSALIYE';
        if (!d.despatchDate) req.error(400, 'İrsaliyede sevk tarihi zorunlu', 'despatchDate');
        if (!d.plateNumber?.trim()) req.error(400, 'İrsaliyede araç plakası zorunlu', 'plateNumber');
      }

      if (d.currency !== 'TRY' && !(Number(d.exchangeRate) > 0))
        req.error(400, 'Döviz kuru girilmeli', 'exchangeRate');

      // Tutarlar
      let result;
      try {
        result = calcDocument(d.items);
      } catch (e) {
        return req.error(400, e.message, 'items');
      }
      d.items = result.items;
      d.taxBreakdown = result.taxBreakdown;
      Object.assign(d, result.totals);

      // ETTN (evrensel tekil numara) bir kez atanır
      if (!d.ettn) d.ettn = cds.utils.uuid();

      // İlk kayıtta denetim izine "oluşturuldu" ekle
      if (!d.history?.length)
        d.history = [{ fromStatus: null, toStatus: 'New', message: `Belge oluşturuldu (${partner.name})` }];
    });

    return super.init();
  }
};