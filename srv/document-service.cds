using { edonusum as db } from '../db/schema';

// Roller:
//   Viewer     : her şeyi görür
//   Accountant : belge ve muhatap oluşturur/düzenler
//   Admin      : ek olarak kayıt siler, numara serilerini yönetir
service DocumentService @(path: '/edoc', requires: 'authenticated-user') {

  @odata.draft.enabled
  @(restrict: [
    { grant: 'READ',  to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: 'WRITE', to: ['Accountant', 'Admin'] }
  ])
  entity Documents as projection on db.Documents;

  // Belgenin alt tabloları (belgeyle birlikte düzenlenir)
  entity DocumentItems as projection on db.DocumentItems;
  entity TaxSubtotals  as projection on db.TaxSubtotals;
  entity StatusHistory as projection on db.StatusHistory;

  @odata.draft.enabled
  @(restrict: [
    { grant: 'READ',               to: ['Viewer', 'Accountant', 'Admin'] },
    { grant: ['CREATE', 'UPDATE'], to: ['Accountant', 'Admin'] },
    { grant: 'DELETE',             to: 'Admin' }
  ])
  entity BusinessPartners as projection on db.BusinessPartners;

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
}