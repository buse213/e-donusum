const cds = require('@sap/cds');
const { calcDocument } = require('./lib/totals');
const { validateTaxId } = require('./lib/tax-id');
const { formatDocumentNo } = require('./lib/numbering');
const { buildInvoiceXml } = require('./lib/ubl-builder');
const { transition } = require('./lib/status-machine');

// Türkiye saatiyle bugünün tarihi (YYYY-MM-DD) ve saat (SS:DD:ss)
const nowTR = () => {
  const d = new Date();
  const date = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  const time = d.toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour12: false });
  return { date, time };
};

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

      // Bu alanları yalnızca sistem doldurur; istemciden gelen değerleri yok say
      Object.assign(d, {
        status: 'New', documentNo: null, xmlContent: null, issuedAt: null,
        deliveredAt: null, statusReason: null, direction: 'Outgoing'
      });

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

      // ETTN bir kez atanır
      if (!d.ettn) d.ettn = cds.utils.uuid();

      // İlk kayıtta denetim izine "oluşturuldu" ekle
      if (!d.history?.length)
        d.history = [{ fromStatus: null, toStatus: 'New', message: `Belge oluşturuldu (${partner.name})` }];
    });

    // ================= DURUM DEĞİŞİKLİĞİ: tek giriş noktası =================
    // Belgeyi kilitler, durum makinesine sorar, durumu günceller ve geçmişe yazar.
    // "prepare" verilirse geçişten sonra, kaydetmeden önce çalışır ve
    // güncellenecek ek alanları döner (ör. belge numarası, XML).
    const changeStatus = async (req, event, { reason, message, prepare } = {}) => {
      const { ID } = req.params[0];
      const db = cds.entities('edonusum');

      const doc = await SELECT.one.from(db.Documents).where({ ID }).forUpdate();
      if (!doc) return req.reject(404, 'Belge bulunamadı');

      // Biri düzenliyorsa (açık taslak varsa) durum değiştirilemez
      const draft = await SELECT.one.from(Documents.drafts).columns('ID').where({ ID });
      if (draft) return req.reject(409, 'Belge şu an düzenleniyor; önce taslağı kaydedin veya atın');

      let to;
      try {
        to = transition(doc, event, { reason });
      } catch (e) {
        return req.reject(409, e.message);
      }

      // req.reject hata fırlatır: işlem durur, transaction geri alınır
      const extra = prepare ? await prepare(doc, db) : {};

      await UPDATE(db.Documents, ID).with({
        status: to,
        ...(reason ? { statusReason: reason } : {}),
        ...extra
      });
      await INSERT.into(db.StatusHistory).entries({
        document_ID: ID, fromStatus: doc.status, toStatus: to,
        message: typeof message === 'function' ? message({ ...doc, ...extra }) : message
      });

      return this.read(Documents, { ID, IsActiveEntity: true });
    };

    // ================= BELGEYİ KES: numara ver, XML üret =================
    this.on('issue', Documents, (req) => changeStatus(req, 'issue', {
      message: (d) => `${d.documentNo} numarasıyla kesildi, gönderim kuyruğuna alındı`,

      prepare: async (doc, db) => {
        const { date, time } = nowTR();
        if (doc.issueDate > date)
          return req.reject(400, `Belge tarihi (${doc.issueDate}) bugünden sonra olamaz`);
        if (doc.documentType === 'EDESPATCH')
          return req.reject(501, 'İrsaliye XML üretimi henüz eklenmedi');

        // Numara serisini KİLİTLEYEREK oku ve bir artır (race condition'a karşı)
        const year = Number(doc.issueDate.slice(0, 4));
        const range = await SELECT.one.from(db.NumberRanges)
          .where({ documentType: doc.documentType, year }).forUpdate();
        if (!range) return req.reject(400, `${doc.documentType} için ${year} yılı numara serisi tanımlı değil`);

        let documentNo;
        try {
          documentNo = formatDocumentNo(range.prefix, year, range.lastNumber + 1);
        } catch (e) {
          return req.reject(400, e.message);
        }

        const [items, taxBreakdown, partner] = await Promise.all([
          SELECT.from(db.DocumentItems).where({ document_ID: doc.ID }),
          SELECT.from(db.TaxSubtotals).where({ document_ID: doc.ID }),
          SELECT.one.from(db.BusinessPartners).where({ ID: doc.partner_ID })
        ]);
        const company = cds.env.edonusum?.company;
        if (!company) return req.reject(500, 'Firma bilgileri (cds.edonusum.company) tanımlı değil');

        let xml;
        try {
          xml = buildInvoiceXml({ ...doc, documentNo, items, taxBreakdown }, company, partner, { issueTime: time });
        } catch (e) {
          return req.reject(400, `XML üretilemedi: ${e.message}`);
        }

        await UPDATE(db.NumberRanges, range.ID).with({ lastNumber: range.lastNumber + 1 });
        return { documentNo, xmlContent: Buffer.from(xml, 'utf8'), issuedAt: new Date().toISOString() };
      }
    }));

    // ================= İPTAL =================
    this.on('cancelDocument', Documents, (req) => changeStatus(req, 'cancel', {
      reason: req.data.reason,
      message: `İptal edildi: ${req.data.reason ?? ''}`.trim()
    }));

    return super.init();
  }
};