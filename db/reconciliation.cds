namespace edonusum;

using { cuid, managed } from '@sap/cds/common';
using { edonusum.BusinessPartners, edonusum.Amount } from './schema';

// =====================================================================
//  e-MUTABAKAT (cari hesap mutabakatı)
// =====================================================================

type ReconStatus : String(12) enum {
  New;         // Oluşturuldu, gönderilmedi
  Sent;        // Mektup muhataba gönderildi
  Agreed;      // Muhatap "mutabıkız" dedi
  Disagreed;   // Muhatap itiraz etti
  NoResponse;  // 30 gün içinde cevap gelmedi
  Cancelled;   // İptal edildi
}

// Bakiye bizim gözümüzden: Receivable = muhatap bize borçlu
type BalanceSide : String(10) enum {
  Receivable; Payable; Zero;
}

entity Reconciliations : cuid, managed {
  partner        : Association to BusinessPartners not null;
  asOfDate       : Date not null;          // Bu tarih itibarıyla bakiye
  status         : ReconStatus default 'New';

  // Faturalardan hesaplanan bakiye
  salesTotal     : Amount default 0;       // Muhataba kestiğimiz faturalar
  salesCount     : Integer default 0;
  purchaseTotal  : Amount default 0;       // Muhataptan gelen faturalar
  purchaseCount  : Integer default 0;
  balance        : Amount default 0;       // satış - alış
  side           : BalanceSide;
  letterText     : String(1000);           // Mektuptaki bakiye cümlesi

  // Gönderim ve cevap
  referenceId    : UUID;                   // Entegratördeki kayıt numarası
  sentAt         : Timestamp;
  respondedAt    : Timestamp;
  partnerBalance : Amount;                 // Muhatabın bildirdiği bakiye (bizim gözümüzden)
  difference     : Amount;                 // bizdeki - muhataptaki
  statusReason   : String(500);            // İtiraz / iptal açıklaması

  history        : Composition of many ReconHistory on history.reconciliation = $self;
}

entity ReconHistory : cuid, managed {
  reconciliation : Association to Reconciliations;
  fromStatus     : ReconStatus;
  toStatus       : ReconStatus;
  message        : String(500);
}