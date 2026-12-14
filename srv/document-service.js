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

// LargeBinary alan veritabanından Buffer ya da stream olarak gelebilir: metne çevir
const toText = async (v) => {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  const chunks = [];
  for await (const c of v) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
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
        deliveredAt: null, statusReason: null, envelopeId: null, direction: 'Outgoing'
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
    // "prepare": geçişten sonra, kaydetmeden önce çalışır; güncellenecek ek alanları döner.
    // "at": olayın gerçekleştiği an (ör. alıcının cevap verdiği zaman)
    const changeStatus = async (req, event, { reason, message, prepare, at } = {}) => {
      const { ID } = req.params[0];
      const db = cds.entities('edonusum');

      const doc = await SELECT.one.from(db.Documents).where({ ID }).forUpdate();
      if (!doc) return req.reject(404, 'Belge bulunamadı');

      // Biri düzenliyorsa (açık taslak varsa) durum değiştirilemez
      const draft = await SELECT.one.from(Documents.drafts).columns('ID').where({ ID });
      if (draft) return req.reject(409, 'Belge şu an düzenleniyor; önce taslağı kaydedin veya atın');

      let to;
      try {
        to = transition(doc, event, { reason, now: at ? new Date(at) : undefined });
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

    // ================= ENTEGRATÖR =================
    const integrator = () => cds.connect.to('IntegratorService');

    // Gönder: Queued -> Sent (başarılı) veya Failed (entegratör reddetti)
    this.on('submit', Documents, async (req) => {
      const { ID } = req.params[0];
      const db = cds.entities('edonusum');
      const doc = await SELECT.one.from(db.Documents).columns('status', 'documentType', 'profile').where({ ID });
      if (!doc) return req.reject(404, 'Belge bulunamadı');
      try { transition(doc, 'send'); } catch (e) { return req.reject(409, e.message); }

      const row = await SELECT.one.from(db.Documents).columns('xmlContent').where({ ID });
      const xml = await toText(row?.xmlContent);
      if (!xml) return req.reject(409, 'Belgenin XML\'i yok');

      let result;
      try {
        result = await (await integrator()).send('sendDocument', { xml });
      } catch (e) {
        // Entegratör belgeyi reddetti: belge "Failed" olur, sebebi saklanır
        return changeStatus(req, 'fail', { reason: e.message, message: `Gönderim reddedildi: ${e.message}` });
      }

      return changeStatus(req, 'send', {
        message: `Entegratöre iletildi (zarf ${result.envelopeId})`,
        prepare: () => ({ envelopeId: result.envelopeId })
      });
    });

    // Durumu sorgula: entegratördeki durumu bizim durum makinemize aktar
    this.on('refreshStatus', Documents, async (req) => {
      const { ID } = req.params[0];
      const db = cds.entities('edonusum');
      const doc = await SELECT.one.from(db.Documents)
        .columns('status', 'ettn', 'profile', 'documentType', 'deliveredAt').where({ ID });
      if (!doc) return req.reject(404, 'Belge bulunamadı');
      if (!['Sent', 'Delivered'].includes(doc.status))
        return req.reject(409, `"${doc.status}" durumundaki belgenin durumu sorgulanamaz`);

      let st;
      try {
        st = await (await integrator()).send('getStatus', { ettn: doc.ettn });
      } catch (e) {
        return req.reject(502, `Entegratöre ulaşılamadı: ${e.message}`);
      }

      // 1) Gönderildi -> teslim edildi / hata
      if (doc.status === 'Sent') {
        if (st.status === 'Error')
          return changeStatus(req, 'fail', { reason: st.errorMessage, message: `Teslim edilemedi: ${st.errorMessage}` });
        if (st.status !== 'Delivered') {
          req.info('Belge henüz alıcıya teslim edilmedi');
          return this.read(Documents, { ID, IsActiveEntity: true });
        }
        await changeStatus(req, 'deliver', {
          message: 'Alıcıya teslim edildi',
          prepare: () => ({ deliveredAt: st.deliveredAt })
        });
        Object.assign(doc, { status: 'Delivered', deliveredAt: st.deliveredAt });
      }

      // 2) Teslim edildi -> alıcının cevabı (sadece TICARIFATURA)
      if (doc.status === 'Delivered' && doc.profile === 'TICARIFATURA') {
        if (st.responseCode) {
          const event = st.responseCode === 'Accepted' ? 'accept' : 'reject';
          // Cevap süresi, cevabın VERİLDİĞİ ana göre kontrol edilir (sorgulandığı ana göre değil)
          let inTime = true;
          try { transition(doc, event, { reason: st.responseReason || '-', now: new Date(st.respondedAt) }); }
          catch { inTime = false; }
          if (inTime) {
            return changeStatus(req, event, {
              at: st.respondedAt,
              reason: event === 'reject' ? st.responseReason : undefined,
              message: event === 'accept' ? 'Alıcı faturayı kabul etti' : `Alıcı faturayı reddetti: ${st.responseReason}`
            });
          }
        }
        // Cevap yok (veya süre dışında geldi): 8 gün dolduysa kabul edilmiş sayılır
        try {
          transition(doc, 'autoAccept');
          return changeStatus(req, 'autoAccept', { message: '8 gün içinde cevap verilmedi, kabul edilmiş sayıldı' });
        } catch {
          req.info('Alıcı henüz cevap vermedi');
        }
      }

      return this.read(Documents, { ID, IsActiveEntity: true });
    });

    // Yeniden dene: Failed -> Queued
    this.on('retry', Documents, (req) => changeStatus(req, 'retry', {
      message: 'Yeniden gönderim için kuyruğa alındı',
      prepare: () => ({ statusReason: null, envelopeId: null })
    }));

    return super.init();
  }
};