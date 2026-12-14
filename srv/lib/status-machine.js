/**
 * Belge durum makinesi.
 * Hangi durumdan hangi olayla hangi duruma geçilebileceği TEK tabloda tanımlı.
 *
 *   New ──issue──> Queued ──send──> Sent ──deliver──> Delivered ──accept──> Accepted
 *    │               │  ▲            │                    │  └──reject──> Rejected
 *    │               │  └──retry──┐  │                    └──autoAccept──> Accepted
 *    │               └──fail──> Failed <──fail─┘
 *    └──cancel──> Cancelled <──cancel── (Queued, Failed; e-Arşiv'de Sent/Delivered)
 */

const RESPONSE_DAYS = 8;   // TICARIFATURA: alıcının kabul/red süresi (gün)
const DAY_MS = 24 * 60 * 60 * 1000;

// durum -> { olay: yeni durum }
const TRANSITIONS = {
  New:       { issue: 'Queued', cancel: 'Cancelled' },
  Queued:    { send: 'Sent', fail: 'Failed', cancel: 'Cancelled' },
  Sent:      { deliver: 'Delivered', fail: 'Failed', cancel: 'Cancelled' },
  Delivered: { accept: 'Accepted', reject: 'Rejected', autoAccept: 'Accepted', cancel: 'Cancelled' },
  Failed:    { retry: 'Queued', cancel: 'Cancelled' },
  Accepted:  {},
  Rejected:  {},
  Cancelled: {}
};

// Çıkışı olmayan durumlar = son durumlar
const FINAL = Object.keys(TRANSITIONS).filter((s) => !Object.keys(TRANSITIONS[s]).length);

const EVENT_LABELS = {
  issue: 'kesme', send: 'gönderme', deliver: 'teslim', fail: 'hata',
  retry: 'yeniden deneme', accept: 'kabul', reject: 'red',
  autoAccept: 'otomatik kabul', cancel: 'iptal'
};

const daysSince = (from, now) => (now.getTime() - new Date(from).getTime()) / DAY_MS;

/**
 * Ek iş kuralları: tablo izin verse bile bunlar engelleyebilir.
 * Engel varsa hata mesajı, yoksa null döner.
 */
function guard(doc, event, { reason, now }) {
  const isCommercial = doc.profile === 'TICARIFATURA';
  const isArchive = doc.documentType === 'EARCHIVE';

  switch (event) {
    case 'accept':
    case 'reject':
      if (!isCommercial) return 'Kabul/red sadece TICARIFATURA senaryosunda yapılabilir';
      if (!doc.deliveredAt) return 'Teslim tarihi bilinmiyor';
      if (daysSince(doc.deliveredAt, now) > RESPONSE_DAYS)
        return `${RESPONSE_DAYS} günlük cevap süresi doldu`;
      if (event === 'reject' && !reason?.trim()) return 'Red gerekçesi zorunlu';
      return null;

    case 'autoAccept':
      if (!isCommercial) return 'Otomatik kabul sadece TICARIFATURA için geçerli';
      if (!doc.deliveredAt || daysSince(doc.deliveredAt, now) <= RESPONSE_DAYS)
        return `${RESPONSE_DAYS} günlük cevap süresi henüz dolmadı`;
      return null;

    case 'cancel':
      if (!reason?.trim()) return 'İptal gerekçesi zorunlu';
      // GİB'e ulaşmış e-Fatura iptal edilemez (iade faturası kesilir);
      // e-Arşiv ise gönderildikten sonra da iptal edilebilir.
      if (['Sent', 'Delivered'].includes(doc.status) && !isArchive)
        return 'GİB\'e iletilmiş e-Fatura iptal edilemez; iade faturası kesilmeli';
      return null;

    default:
      return null;
  }
}

/**
 * Geçişi doğrular ve yeni durumu döner. Geçersizse hata fırlatır.
 * @param doc    { status, profile, documentType, deliveredAt }
 * @param event  'issue' | 'send' | ...
 * @param ctx    { reason, now }
 */
function transition(doc, event, ctx = {}) {
  const now = ctx.now ?? new Date();
  const from = doc.status;
  const row = TRANSITIONS[from];
  if (!row) throw new Error(`Bilinmeyen durum: ${from}`);

  const to = row[event];
  if (!to) {
    const label = EVENT_LABELS[event] ?? event;
    throw new Error(`"${from}" durumundaki belgede ${label} işlemi yapılamaz`);
  }

  const blocked = guard(doc, event, { ...ctx, now });
  if (blocked) throw new Error(blocked);

  return to;
}

// Şu an yapılabilecek olaylar (arayüzde butonları açıp kapatmak için)
function availableEvents(doc, ctx = {}) {
  const now = ctx.now ?? new Date();
  return Object.keys(TRANSITIONS[doc.status] ?? {})
    .filter((e) => !guard(doc, e, { reason: 'x', now }));
}

module.exports = { transition, availableEvents, TRANSITIONS, FINAL, RESPONSE_DAYS };