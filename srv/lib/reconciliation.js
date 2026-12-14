/**
 * e-Mutabakat: cari hesap bakiyesi hesaplama ve mutabakat durum makinesi.
 *
 * Bakiye BİZİM tarafımızdan bakılarak tutulur:
 *   pozitif  -> muhatap bize borçlu  (biz alacaklıyız)  -> "Receivable"
 *   negatif  -> biz muhataba borçluyuz                   -> "Payable"
 *
 * Not: Bu projede ödeme/tahsilat kaydı yok; bakiye sadece faturalardan oluşur
 * (fatura bazlı mutabakat).
 */

// Bakiyeye giren durumlar: kesilip karşıya ulaşmış (veya ulaşmakta olan) belgeler
const COUNTED = {
  Outgoing: ['Sent', 'Delivered', 'Accepted'],   // sattıklarımız -> muhatabın borcu
  Incoming: ['Delivered', 'Accepted']            // aldıklarımız  -> bizim borcumuz
};

const RESPONSE_DAYS = 30;   // Cevap verilmezse "cevapsız" sayılır (gün)
const DAY_MS = 24 * 60 * 60 * 1000;

const toCents = (v) => Math.round(Number(v ?? 0) * 100);
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const sideOf = (cents) => (cents > 0 ? 'Receivable' : cents < 0 ? 'Payable' : 'Zero');

/**
 * Bir muhatabın belgelerinden, verilen tarih İTİBARIYLA bakiyeyi hesaplar.
 * Tutarlar TL'ye çevrilir (döviz kuru ile), hesap kuruş cinsinden tam sayıyla yapılır.
 */
function calcBalance(docs, asOfDate) {
  if (!isDate(asOfDate)) throw new Error('Mutabakat tarihi YYYY-AA-GG biçiminde olmalı');

  let sales = 0, purchases = 0, salesCount = 0, purchaseCount = 0;

  for (const d of docs ?? []) {
    if (!COUNTED[d.direction]?.includes(d.status)) continue;   // iptal, red, taslak... sayılmaz
    if (d.issueDate > asOfDate) continue;                      // tarihten sonrası sayılmaz

    const rate = d.currency && d.currency !== 'TRY' ? Number(d.exchangeRate) : 1;
    if (!(rate > 0)) throw new Error(`${d.documentNo ?? 'Belge'}: döviz kuru geçersiz`);
    const amount = Math.round(toCents(d.payableAmount) * rate);

    if (d.direction === 'Outgoing') { sales += amount; salesCount++; }
    else { purchases += amount; purchaseCount++; }
  }

  const balance = sales - purchases;
  return {
    salesTotal: sales / 100, salesCount,
    purchaseTotal: purchases / 100, purchaseCount,
    balance: balance / 100,
    side: sideOf(balance)
  };
}

/**
 * Muhatabın kendi gözünden verdiği cevabı bizim gözümüze çevirir.
 *   "Debtor"   (borçluyuz)   -> bizim alacağımız -> pozitif
 *   "Creditor" (alacaklıyız) -> bizim borcumuz   -> negatif
 */
function fromPartnerView(amount, partnerSide) {
  const cents = toCents(amount);
  if (cents < 0) throw new Error('Tutar negatif olamaz; yönü "Borçlu/Alacaklı" ile belirtin');
  if (cents === 0) return 0;
  if (partnerSide === 'Debtor') return cents / 100;
  if (partnerSide === 'Creditor') return -cents / 100;
  throw new Error('Taraf "Debtor" (borçlu) veya "Creditor" (alacaklı) olmalı');
}

// İki bakiye arasındaki fark (bizdeki - karşı taraftaki), kuruş hassasiyetinde
const difference = (ours, theirs) => (toCents(ours) - toCents(theirs)) / 100;

// 6444.5 -> "6.444,50"
const formatTL = (v) => new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
}).format(Math.abs(Number(v)));

// 2026-12-31 -> "31.12.2026"
const formatDate = (s) => s.split('-').reverse().join('.');

/** Mutabakat mektubundaki bakiye cümlesi (muhatabın gözünden yazılır) */
function describeBalance(balance, asOfDate) {
  const date = formatDate(asOfDate);
  const cents = toCents(balance);
  if (cents > 0) return `Kayıtlarımıza göre ${date} tarihi itibarıyla firmanızın ${formatTL(balance)} TL BORÇ bakiyesi bulunmaktadır.`;
  if (cents < 0) return `Kayıtlarımıza göre ${date} tarihi itibarıyla firmanızın ${formatTL(balance)} TL ALACAK bakiyesi bulunmaktadır.`;
  return `Kayıtlarımıza göre ${date} tarihi itibarıyla firmanızla aramızda bakiye bulunmamaktadır.`;
}

// ===================== DURUM MAKİNESİ =====================
//
//   New ──send──> Sent ──agree──────> Agreed
//    │             ├──disagree───> Disagreed
//    │             ├──expire─────> NoResponse   (30 gün cevap yok)
//    └──cancel──> Cancelled <──cancel──┘
//
const TRANSITIONS = {
  New:        { send: 'Sent', cancel: 'Cancelled' },
  Sent:       { agree: 'Agreed', disagree: 'Disagreed', expire: 'NoResponse', cancel: 'Cancelled' },
  Agreed:     {},
  Disagreed:  {},
  NoResponse: {},
  Cancelled:  {}
};

const EVENT_LABELS = {
  send: 'gönderme', agree: 'mutabakat', disagree: 'itiraz', expire: 'süre aşımı', cancel: 'iptal'
};

function transition(rec, event, { reason, now = new Date() } = {}) {
  const to = TRANSITIONS[rec.status]?.[event];
  if (!to)
    throw new Error(`"${rec.status}" durumundaki mutabakatta ${EVENT_LABELS[event] ?? event} işlemi yapılamaz`);

  if (event === 'disagree' && !reason?.trim())
    throw new Error('İtirazda açıklama zorunlu');
  if (event === 'cancel' && !reason?.trim())
    throw new Error('İptal gerekçesi zorunlu');
  if (event === 'expire') {
    if (!rec.sentAt) throw new Error('Gönderim zamanı bilinmiyor');
    const days = (now.getTime() - new Date(rec.sentAt).getTime()) / DAY_MS;
    if (days < RESPONSE_DAYS)
      throw new Error(`Cevap süresi henüz dolmadı (${Math.floor(days)}/${RESPONSE_DAYS} gün)`);
  }
  return to;
}

module.exports = {
  COUNTED, RESPONSE_DAYS, TRANSITIONS,
  calcBalance, fromPartnerView, difference, describeBalance, formatTL, transition
};