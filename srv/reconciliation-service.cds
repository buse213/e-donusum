using { edonusum as db } from '../db/schema';
using from '../db/reconciliation';
using from '../db/codes';

// e-Mutabakat servisi: muhataplarla cari hesap bakiyesini karşılıklı teyit etme
service ReconciliationService @(path: '/recon', requires: 'authenticated-user') {

  // Mutabakatlar elle yazılmaz: "Mutabakat Oluştur" ile faturalardan hesaplanır
  @readonly
  @(restrict: [
    { grant: 'READ', to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: ['recalculate', 'sendLetter', 'checkResponse', 'cancelReconciliation'],
      to: ['Accountant', 'Admin'] }
  ])
  entity Reconciliations as projection on db.Reconciliations actions {
    // Bakiyeyi faturalardan yeniden hesapla (sadece gönderilmemişse)
    action recalculate() returns Reconciliations;
    // Mutabakat mektubunu entegratör üzerinden muhataba gönder
    action sendLetter() returns Reconciliations;
    // Muhatabın cevabını sorgula
    action checkResponse() returns Reconciliations;
    // İptal (gerekçe zorunlu)
    action cancelReconciliation(reason : String) returns Reconciliations;
  };

  @readonly entity ReconHistory as projection on db.ReconHistory;

  // Kod -> Türkçe ad/renk tabloları
  @readonly entity ReconStatusTexts as projection on db.ReconStatusTexts;
  @readonly entity BalanceSideTexts as projection on db.BalanceSideTexts;

  // Muhataplar: sadece okunur, filtre ve açılır liste için
  @readonly
  @(requires: ['Viewer', 'Accountant', 'Admin'])
  entity Partners as projection on db.BusinessPartners {
    ID, name, taxNumber, taxOffice, city, email
  };

  // Verilen tarih itibarıyla, faturası olan her muhatap için mutabakat oluştur.
  // Kaç mutabakat oluşturulduğunu döner.
  @(requires: ['Accountant', 'Admin'])
  action createReconciliations(asOfDate : Date @title: 'Mutabakat Tarihi') returns Integer;
}