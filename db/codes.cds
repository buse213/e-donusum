namespace edonusum;

using { edonusum.Documents } from './schema';
using { edonusum.Reconciliations } from './reconciliation';

// =====================================================================
//  KOD -> TÜRKÇE AD ve RENK TABLOLARI
//  Veritabanında İngilizce kod tutulur (program bunlarla çalışır),
//  kullanıcıya Türkçe adı ve rengi gösterilir.
//
//  criticality (Fiori renkleri): 0 gri, 1 kırmızı, 2 turuncu, 3 yeşil, 5 mavi
// =====================================================================

entity DocumentStatusTexts {
  key code    : String(12);
  name        : String(40);
  criticality : Integer;
}

entity DirectionTexts {
  key code : String(10);
  name     : String(40);
}

entity DocumentTypeTexts {
  key code : String(10);
  name     : String(40);
}

entity ReconStatusTexts {
  key code    : String(12);
  name        : String(40);
  criticality : Integer;
}

entity BalanceSideTexts {
  key code : String(10);
  name     : String(40);
}

// Mevcut tablolara SÜTUN EKLEMEDEN bağlantı kur (unmanaged association):
// "status" alanının değeri, metin tablosundaki "code" ile eşleşir.
extend Documents with {
  statusInfo    : Association to DocumentStatusTexts on statusInfo.code    = status;
  directionInfo : Association to DirectionTexts      on directionInfo.code = direction;
  typeInfo      : Association to DocumentTypeTexts   on typeInfo.code      = documentType;

  // XML'den üretilen okunabilir fatura görünümü (tarayıcıda sayfa olarak açılır)
  htmlContent   : LargeBinary
                  @Core.MediaType: 'text/html'
                  @Core.ContentDisposition: { Filename: documentNo, Type: 'inline' };
}

extend Reconciliations with {
  statusInfo : Association to ReconStatusTexts on statusInfo.code = status;
  sideInfo   : Association to BalanceSideTexts on sideInfo.code   = side;
}