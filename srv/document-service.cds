using { edonusum as db } from '../db/schema';
using from '../db/codes';

// Roller:
//   Viewer     : her şeyi görür
//   Accountant : belge ve muhatap oluşturur/düzenler, belge keser/gönderir/iptal eder,
//                gelen faturayı kabul/red eder
//   Admin      : ek olarak kayıt siler, numara serilerini yönetir
service DocumentService @(path: '/edoc', requires: 'authenticated-user') {

  @odata.draft.enabled
  @(restrict: [
    { grant: 'READ',  to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: 'WRITE', to: ['Accountant', 'Admin'] },
    { grant: ['issue', 'cancelDocument', 'submit', 'refreshStatus', 'retry',
              'acceptIncoming', 'rejectIncoming'], to: ['Accountant', 'Admin'] }
  ])
  entity Documents as projection on db.Documents {
    *,
    partner : redirected to PartnerValueHelp   // taslaksız kopyaya bağla
  } actions {
    // ----- Giden belgeler -----
    // Belgeyi kes: numara ver, UBL-TR XML üret, gönderim kuyruğuna al
    action issue() returns Documents;
    // Belgeyi iptal et (gerekçe zorunlu)
    action cancelDocument(reason : String) returns Documents;
    // Entegratöre gönder ("send" adı CAP'in kendi metoduyla çakıştığı için "submit")
    action submit() returns Documents;
    // Entegratördeki durumu sorgula ve belgeye yansıt
    action refreshStatus() returns Documents;
    // Hata almış belgeyi tekrar gönderim kuyruğuna al
    action retry() returns Documents;

    // ----- Gelen belgeler -----
    // Gelen faturayı kabul et / reddet (uygulama yanıtı gönderir)
    action acceptIncoming() returns Documents;
    action rejectIncoming(reason : String) returns Documents;
  };

  // Entegratördeki yeni gelen faturaları çek; kaç fatura alındığını döner
  @(requires: ['Accountant', 'Admin'])
  action fetchIncoming() returns Integer;

  // Belgenin alt tabloları (belgeyle birlikte düzenlenir)
  entity DocumentItems as projection on db.DocumentItems {
    *,
    product : redirected to ProductValueHelp
  };
  entity TaxSubtotals  as projection on db.TaxSubtotals;
  entity StatusHistory as projection on db.StatusHistory;

  @odata.draft.enabled
  @(restrict: [
    { grant: 'READ',               to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: ['CREATE', 'UPDATE'], to: ['Accountant', 'Admin'] },
    { grant: 'DELETE',             to: 'Admin' }
  ])
  entity BusinessPartners as projection on db.BusinessPartners excluding { documents };

  @odata.draft.enabled
  @(restrict: [
    { grant: 'READ',               to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: ['CREATE', 'UPDATE'], to: ['Accountant', 'Admin'] },
    { grant: 'DELETE',             to: 'Admin' }
  ])
  entity Products as projection on db.Products;

  @(restrict: [
    { grant: 'READ',  to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: 'WRITE', to: 'Admin' }
  ])
  entity NumberRanges as projection on db.NumberRanges;

  @readonly entity UnitCodes as projection on db.UnitCodes;

  // Kod -> Türkçe ad/renk tabloları
  @readonly entity DocumentStatusTexts as projection on db.DocumentStatusTexts;
  @readonly entity DirectionTexts      as projection on db.DirectionTexts;
  @readonly entity DocumentTypeTexts   as projection on db.DocumentTypeTexts;

  // Açılır listeler için taslaksız, salt okunur kopyalar
  @readonly @cds.redirection.target: false
  @(requires: ['Viewer', 'Accountant', 'Admin'])
  entity PartnerValueHelp as projection on db.BusinessPartners;

  @readonly @cds.redirection.target: false
  @(requires: ['Viewer', 'Accountant', 'Admin'])
  entity ProductValueHelp as projection on db.Products;
}