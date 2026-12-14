const cds = require('@sap/cds');
const { calcDocument } = require('./lib/totals');
const { validateTaxId } = require('./lib/tax-id');
const { formatDocumentNo } = require('./lib/numbering');
const { buildInvoiceXml } = require('./lib/ubl-builder');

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
      Object.assign(d, { status: 'New', documentNo: null, xmlContent: null, issuedAt: null, direction: 'Outgoing' });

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

    // ================= BELGEYİ KES =================

    this.on('issue', Documents, async (req) => {
      const { ID } = req.params[0];
      const db = cds.entities('edonusum');

      // 1) Belgeyi kilitleyerek oku: aynı anda iki kişi kesemesin
      const doc = await SELECT.one.from(db.Documents).where({ ID }).forUpdate();
      if (!doc) return req.reject(404, 'Belge bulunamadı');
      if (doc.status !== 'New')
        return req.reject(409, `Belge zaten kesilmiş (${doc.documentNo}, durum: ${doc.status})`);

      // 2) Biri düzenliyorsa (açık taslak varsa) kesilemez
      const draft = await SELECT.one.from(Documents.drafts).columns('ID').where({ ID });
      if (draft) return req.reject(409, 'Belge şu an düzenleniyor; önce taslağı kaydedin veya atın');

      // 3) İleri tarihli belge kesilemez
      const { date, time } = nowTR();
      if (doc.issueDate > date) return req.reject(400, `Belge tarihi (${doc.issueDate}) bugünden sonra olamaz`);

      if (doc.documentType === 'EDESPATCH')
        return req.reject(501, 'İrsaliye XML üretimi henüz eklenmedi');

      // 4) Numara serisini KİLİTLEYEREK oku ve bir artır (race condition'a karşı)
      const year = Number(doc.issueDate.slice(0, 4));
      const range = await SELECT.one.from(db.NumberRanges)
        .where({ documentType: doc.documentType, year }).forUpdate();
      if (!range) return req.reject(400, `${doc.documentType} için ${year} yılı numara serisi tanımlı değil`);

      const seq = range.lastNumber + 1;
      let documentNo;
      try {
        documentNo = formatDocumentNo(range.prefix, year, seq);
      } catch (e) {
        return req.reject(400, e.message);
      }

      // 5) XML üret
      const [items, taxBreakdown, partner] = await Promise.all([
        SELECT.from(db.DocumentItems).where({ document_ID: ID }),
        SELECT.from(db.TaxSubtotals).where({ document_ID: ID }),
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

      // 6) Hepsini aynı işlemde (transaction) kaydet
      await UPDATE(db.NumberRanges, range.ID).with({ lastNumber: seq });
      await UPDATE(db.Documents, ID).with({
        documentNo, status: 'Queued', xmlContent: Buffer.from(xml, 'utf8'), issuedAt: new Date().toISOString()
      });
      await INSERT.into(db.StatusHistory).entries({
        document_ID: ID, fromStatus: 'New', toStatus: 'Queued',
        message: `${documentNo} numarasıyla kesildi, gönderim kuyruğuna alındı`
      });

      req.info(`${documentNo} numaralı belge kesildi`);
      return this.read(Documents, { ID, IsActiveEntity: true });
    });

    return super.init();
  }
};