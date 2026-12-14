namespace edonusum;

using { cuid, managed, sap.common.CodeList } from '@sap/cds/common';

// ===== KOD LİSTELERİ =====

// Ölçü birimleri (UBL-TR kodları): C62 = Adet, KGM = Kilogram ...
entity UnitCodes : CodeList {
  key code : String(3);
}

// ===== TİPLER =====

type DocumentType : String(10) enum {
  EINVOICE;   // e-Fatura   (alıcı e-Fatura mükellefi)
  EARCHIVE;   // e-Arşiv    (alıcı e-Fatura mükellefi değil)
  EDESPATCH;  // e-İrsaliye
}

type Direction : String(10) enum {
  Outgoing;   // Giden
  Incoming;   // Gelen
}

// Belgenin yaşam döngüsü
type DocumentStatus : String(12) enum {
  New;        // Oluşturuldu, henüz gönderilmedi
  Queued;     // Gönderim kuyruğunda
  Sent;       // GİB'e iletildi
  Delivered;  // Alıcıya ulaştı (gelen belgede: bize ulaştı)
  Accepted;   // Kabul edildi
  Rejected;   // Reddedildi
  Failed;     // Gönderim hatası
  Cancelled;  // İptal edildi
}

// e-Fatura senaryosu
type Profile : String(20) enum {
  TEMELFATURA;   // Kabul/red yok
  TICARIFATURA;  // Alıcı 8 gün içinde kabul/red verebilir
  EARSIVFATURA;  // e-Arşiv
  TEMELIRSALIYE; // e-İrsaliye
}

type InvoiceType : String(10) enum {
  SATIS; IADE; ISTISNA; TEVKIFAT;
}

type PartnerType : String(10) enum {
  Customer; Supplier; Both;
}

type Amount   : Decimal(15, 2);
type Quantity : Decimal(15, 3);
type TaxId    : String(11);   // VKN (10) veya TCKN (11)

// ===== ANA VERİLER =====

// Muhataplar: müşteriler ve tedarikçiler
entity BusinessPartners : cuid, managed {
  name           : String(150) not null;
  taxNumber      : TaxId not null;
  taxOffice      : String(80);
  partnerType    : PartnerType default 'Customer';
  isEInvoiceUser : Boolean default false;  // e-Fatura mükellefi mi?
  postBoxAlias   : String(120);            // Posta kutusu etiketi
  street         : String(150);
  district       : String(60);
  city           : String(60);
  country        : String(60) default 'Türkiye';
  email          : String(120);
  phone          : String(30);
  documents      : Association to many Documents on documents.partner = $self;
}

// Ürün ve hizmetler
entity Products : cuid, managed {
  code      : String(30) not null;
  name      : String(150) not null;
  unit      : Association to UnitCodes default 'C62';
  unitPrice : Amount default 0;
  vatRate   : Decimal(5, 2) default 20;  // KDV oranı (%)
}

// Belge numarası serileri: EDF + 2026 + 000000001
entity NumberRanges : cuid {
  documentType : DocumentType not null;
  prefix       : String(3) not null;
  year         : Integer not null;
  lastNumber   : Integer default 0;
}

// ===== BELGELER =====

// Aynı numara aynı yönde aynı muhatapla iki kez olamaz; ETTN her zaman tekil.
// (Gelen faturalarda numarayı tedarikçi verir; iki tedarikçinin numarası çakışabilir.)
@assert.unique: { documentNo: [direction, partner, documentNo], ettn: [ettn] }
entity Documents : cuid, managed {
  documentType   : DocumentType not null default 'EINVOICE';
  direction      : Direction not null default 'Outgoing';
  documentNo     : String(16);     // Gidende kesilirken atanır, gelende tedarikçinin numarası
  ettn           : UUID;           // Evrensel tekil numara
  profile        : Profile default 'TEMELFATURA';
  invoiceType    : InvoiceType default 'SATIS';
  status         : DocumentStatus default 'New';
  issueDate      : Date not null;
  partner        : Association to BusinessPartners not null;
  currency       : String(3) default 'TRY';
  exchangeRate   : Decimal(12, 6) default 1;
  note           : String(500);
  issuedAt       : Timestamp;      // Kesilme zamanı
  deliveredAt    : Timestamp;      // Teslim zamanı (kabul/red süresi buradan başlar)
  statusReason   : String(500);    // Son iptal/red/hata açıklaması
  envelopeId     : UUID;           // Entegratördeki zarf numarası
  retryCount     : Integer default 0;  // Otomatik deneme sayısı
  nextAttemptAt  : Timestamp;      // Sonraki otomatik deneme zamanı (null: denenmeyecek)
  verificationNote : String(500);  // Gelen faturada tutar kontrolü uyarısı

  // UBL-TR XML: dosya (stream) olarak sunulur, tarayıcıda açılır
  xmlContent     : LargeBinary
                   @Core.MediaType: 'application/xml'
                   @Core.ContentDisposition: { Filename: documentNo, Type: 'inline' };

  // İrsaliyeye özel
  despatchDate   : Date;
  plateNumber    : String(15);
  driverName     : String(80);

  // Toplamlar (kalemlerden hesaplanır)
  lineExtensionAmount : Amount default 0;  // Mal/hizmet toplamı
  allowanceTotal      : Amount default 0;  // Toplam iskonto
  taxExclusiveAmount  : Amount default 0;  // Vergi hariç
  taxTotal            : Amount default 0;  // Toplam KDV
  taxInclusiveAmount  : Amount default 0;  // Vergi dahil
  payableAmount       : Amount default 0;  // Ödenecek

  items        : Composition of many DocumentItems on items.document = $self;
  taxBreakdown : Composition of many TaxSubtotals  on taxBreakdown.document = $self;
  history      : Composition of many StatusHistory on history.document = $self;
}

// Belge kalemleri
entity DocumentItems : cuid {
  document            : Association to Documents;
  lineNo              : Integer;
  product             : Association to Products;
  description         : String(250) not null;
  quantity            : Quantity not null default 1;
  unit                : Association to UnitCodes default 'C62';
  unitPrice           : Amount not null default 0;
  discountRate        : Decimal(5, 2) default 0;
  discountAmount      : Amount default 0;
  lineExtensionAmount : Amount default 0;
  vatRate             : Decimal(5, 2) not null default 20;
  vatAmount           : Amount default 0;
}

// KDV oranına göre dağılım
entity TaxSubtotals : cuid {
  document      : Association to Documents;
  vatRate       : Decimal(5, 2);
  taxableAmount : Amount;   // Matrah
  taxAmount     : Amount;   // KDV
}

// Durum geçmişi (denetim izi)
entity StatusHistory : cuid, managed {
  document   : Association to Documents;
  fromStatus : DocumentStatus;
  toStatus   : DocumentStatus;
  message    : String(500);
}