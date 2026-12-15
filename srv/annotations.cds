using DocumentService as srv from './document-service';

// =====================================================================
//  DEĞER YARDIMLARI (açılır listeler)
// =====================================================================
annotate srv.PartnerValueHelp with @cds.odata.valuelist;

annotate srv.ProductValueHelp with @cds.odata.valuelist;

// Kod tabloları: açılır listede kod yerine Türkçe ad görünsün
annotate srv.DocumentStatusTexts with { code @title: 'Durum'      @Common.Text: name @Common.TextArrangement: #TextOnly; };
annotate srv.DirectionTexts      with { code @title: 'Yön'        @Common.Text: name @Common.TextArrangement: #TextOnly; };
annotate srv.DocumentTypeTexts   with { code @title: 'Belge Tipi' @Common.Text: name @Common.TextArrangement: #TextOnly; };

annotate srv.PartnerValueHelp with {
  ID        @UI.Hidden;
  name      @title: 'Ünvan';
  taxNumber @title: 'VKN / TCKN';
  city      @title: 'İl';
};
annotate srv.ProductValueHelp with {
  ID   @UI.Hidden;
  code @title: 'Ürün Kodu';
  name @title: 'Ürün Adı';
};

// =====================================================================
//  BELGELER
// =====================================================================
annotate srv.Documents with {
  documentType        @title: 'Belge Tipi'
                      @Common.Text: typeInfo.name  @Common.TextArrangement: #TextOnly
                      @Common.ValueListWithFixedValues
                      @Common.ValueList: { CollectionPath: 'DocumentTypeTexts', Parameters: [
                        { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: documentType, ValueListProperty: 'code' }
                      ]};
  direction           @title: 'Yön'                @Common.FieldControl: #ReadOnly
                      @Common.Text: directionInfo.name  @Common.TextArrangement: #TextOnly
                      @Common.ValueListWithFixedValues
                      @Common.ValueList: { CollectionPath: 'DirectionTexts', Parameters: [
                        { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: direction, ValueListProperty: 'code' }
                      ]};
  documentNo          @title: 'Belge No'          @Common.FieldControl: #ReadOnly;
  ettn                @title: 'ETTN'              @Common.FieldControl: #ReadOnly;
  profile             @title: 'Senaryo';
  invoiceType         @title: 'Fatura Tipi';
  status              @title: 'Durum'              @Common.FieldControl: #ReadOnly
                      @Common.Text: statusInfo.name  @Common.TextArrangement: #TextOnly
                      @Common.ValueListWithFixedValues
                      @Common.ValueList: { CollectionPath: 'DocumentStatusTexts', Parameters: [
                        { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' }
                      ]};
  issueDate           @title: 'Belge Tarihi'       @Common.FieldControl: #Mandatory;
  partner             @title: 'Muhatap'            @Common.FieldControl: #Mandatory
                      @Common.Text: partner.name  @Common.TextArrangement: #TextOnly;
  currency            @title: 'Para Birimi';
  exchangeRate        @title: 'Döviz Kuru';
  note                @title: 'Not'               @UI.MultiLineText;
  issuedAt            @title: 'Kesilme Zamanı'    @Common.FieldControl: #ReadOnly;
  deliveredAt         @title: 'Teslim Zamanı'     @Common.FieldControl: #ReadOnly;
  statusReason        @title: 'Durum Açıklaması'  @Common.FieldControl: #ReadOnly;
  envelopeId          @title: 'Zarf No'           @Common.FieldControl: #ReadOnly;
  retryCount          @title: 'Otomatik Deneme'   @Common.FieldControl: #ReadOnly;
  nextAttemptAt       @title: 'Sonraki Deneme'    @Common.FieldControl: #ReadOnly;
  verificationNote    @title: 'Tutar Kontrolü'    @Common.FieldControl: #ReadOnly;
  xmlContent          @title: 'UBL-TR XML'        @Common.FieldControl: #ReadOnly;
  htmlContent         @title: 'Fatura Görünümü'   @Common.FieldControl: #ReadOnly;
  despatchDate        @title: 'Sevk Tarihi';
  plateNumber         @title: 'Araç Plakası';
  driverName          @title: 'Sürücü';
  lineExtensionAmount @title: 'Mal/Hizmet Toplamı' @Common.FieldControl: #ReadOnly;
  allowanceTotal      @title: 'Toplam İskonto'     @Common.FieldControl: #ReadOnly;
  taxExclusiveAmount  @title: 'Vergi Hariç Tutar'  @Common.FieldControl: #ReadOnly;
  taxTotal            @title: 'Toplam KDV'         @Common.FieldControl: #ReadOnly;
  taxInclusiveAmount  @title: 'Vergi Dahil Tutar'  @Common.FieldControl: #ReadOnly;
  payableAmount       @title: 'Ödenecek Tutar'     @Common.FieldControl: #ReadOnly;
};

annotate srv.Documents with @(
  UI.HeaderInfo: {
    TypeName      : 'Belge',
    TypeNamePlural: 'Belgeler',
    Title         : { Value: partner.name },
    Description   : { Value: documentNo }
  },

  UI.SelectionFields: [ direction, documentType, status, partner_ID, issueDate ],

  UI.LineItem: [
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.issue',          Label: 'Belgeyi Kes' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.submit',         Label: 'Gönder' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.refreshStatus',  Label: 'Durumu Sorgula' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.retry',          Label: 'Yeniden Dene' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.cancelDocument', Label: 'İptal Et' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.acceptIncoming', Label: 'Kabul Et' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.rejectIncoming', Label: 'Reddet' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.EntityContainer/fetchIncoming', Label: 'Gelen Faturaları Al' },
    // Önemli sütunlar önde; ![@UI.Importance]: #High olanlar dar ekranda da gizlenmez
    { Value: documentNo,    ![@UI.Importance]: #High },
    { Value: partner_ID,    ![@UI.Importance]: #High },
    { Value: status,        ![@UI.Importance]: #High, Criticality: statusInfo.criticality },
    { Value: payableAmount, ![@UI.Importance]: #High },
    { Value: direction },
    { Value: documentType },
    { Value: issueDate },
    { Value: profile },
    { Value: currency }
  ],

  UI.HeaderFacets: [
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#payable' },
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#status' }
  ],
  UI.DataPoint #payable: { Value: payableAmount, Title: 'Ödenecek Tutar' },
  UI.DataPoint #status:  { Value: status,        Title: 'Durum', Criticality: statusInfo.criticality },

  UI.FieldGroup #General: { Data: [
    { Value: documentType },
    { Value: partner_ID },
    { Value: issueDate },
    { Value: profile },
    { Value: invoiceType },
    { Value: currency },
    { Value: exchangeRate },
    { Value: note }
  ]},
  // Detay sayfasının sağ üstündeki butonlar
  UI.Identification: [
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.issue',          Label: 'Belgeyi Kes' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.submit',         Label: 'Gönder' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.refreshStatus',  Label: 'Durumu Sorgula' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.retry',          Label: 'Yeniden Dene' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.cancelDocument', Label: 'İptal Et' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.acceptIncoming', Label: 'Kabul Et' },
    { $Type: 'UI.DataFieldForAction', Action: 'DocumentService.rejectIncoming', Label: 'Reddet' }
  ],

  UI.FieldGroup #Ids: { Data: [
    { Value: documentNo },
    { Value: ettn },
    { Value: issuedAt },
    { Value: htmlContent },
    { Value: xmlContent },
    { Value: deliveredAt },
    { Value: status, Criticality: statusInfo.criticality },
    { Value: statusReason },
    { Value: envelopeId },
    { Value: retryCount },
    { Value: nextAttemptAt },
    { Value: verificationNote },
    { Value: direction }
  ]},
  UI.FieldGroup #Despatch: { Data: [
    { Value: despatchDate },
    { Value: plateNumber },
    { Value: driverName }
  ]},
  UI.FieldGroup #Totals: { Data: [
    { Value: lineExtensionAmount },
    { Value: allowanceTotal },
    { Value: taxExclusiveAmount },
    { Value: taxTotal },
    { Value: taxInclusiveAmount },
    { Value: payableAmount }
  ]},

  UI.Facets: [
    { $Type: 'UI.CollectionFacet', ID: 'Header', Label: 'Belge Bilgileri', Facets: [
      { $Type: 'UI.ReferenceFacet', Label: 'Genel',       Target: '@UI.FieldGroup#General' },
      { $Type: 'UI.ReferenceFacet', Label: 'Kimlik',      Target: '@UI.FieldGroup#Ids' },
      { $Type: 'UI.ReferenceFacet', Label: 'İrsaliye',    Target: '@UI.FieldGroup#Despatch' }
    ]},
    { $Type: 'UI.ReferenceFacet', Label: 'Kalemler',      Target: 'items/@UI.LineItem' },
    { $Type: 'UI.CollectionFacet', ID: 'Sums', Label: 'Toplamlar', Facets: [
      { $Type: 'UI.ReferenceFacet', Label: 'Tutarlar',    Target: '@UI.FieldGroup#Totals' },
      { $Type: 'UI.ReferenceFacet', Label: 'KDV Dağılımı', Target: 'taxBreakdown/@UI.LineItem' }
    ]},
    { $Type: 'UI.ReferenceFacet', Label: 'Durum Geçmişi', Target: 'history/@UI.LineItem' }
  ]
);

// ---------- Durum butonları ----------
annotate srv.Documents actions {
  @(
    // Sadece kaydedilmiş (taslak olmayan) ve "New" durumundaki belgede aktif
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/status' }, 'New' ] }
    ]}},
    // Butondan sonra ekranda yenilenecekler (statusInfo: Türkçe ad ve renk)
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/documentNo', 'in/issuedAt' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  issue;

  @(
    // İptal: New / Queued / Failed her zaman; Sent / Delivered sadece e-Arşiv'de
    // (asıl kontrol sunucuda, durum makinesinde; bu sadece butonu gri yapar)
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Or: [
        { $Eq: [ { $Path: 'in/status' }, 'New' ] },
        { $Eq: [ { $Path: 'in/status' }, 'Queued' ] },
        { $Eq: [ { $Path: 'in/status' }, 'Failed' ] },
        { $And: [
          { $Eq: [ { $Path: 'in/documentType' }, 'EARCHIVE' ] },
          { $Or: [
            { $Eq: [ { $Path: 'in/status' }, 'Sent' ] },
            { $Eq: [ { $Path: 'in/status' }, 'Delivered' ] }
          ]}
        ]}
      ]}
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  cancelDocument(reason @title: 'İptal Gerekçesi' @UI.MultiLineText);

  @(
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/status' }, 'Queued' ] }
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason', 'in/envelopeId', 'in/retryCount', 'in/nextAttemptAt' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  submit;

  @(
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/direction' }, 'Outgoing' ] },
      { $Or: [
        { $Eq: [ { $Path: 'in/status' }, 'Sent' ] },
        { $Eq: [ { $Path: 'in/status' }, 'Delivered' ] }
      ]}
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason', 'in/deliveredAt' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  refreshStatus;

  @(
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/status' }, 'Failed' ] }
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason', 'in/envelopeId', 'in/retryCount', 'in/nextAttemptAt' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  retry;

  @(
    // Gelen + teslim alınmış + TICARIFATURA belgede aktif
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/direction' }, 'Incoming' ] },
      { $Eq: [ { $Path: 'in/status' }, 'Delivered' ] },
      { $Eq: [ { $Path: 'in/profile' }, 'TICARIFATURA' ] }
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  acceptIncoming;

  @(
    Core.OperationAvailable: { $edmJson: { $And: [
      { $Eq: [ { $Path: 'in/IsActiveEntity' }, true ] },
      { $Eq: [ { $Path: 'in/direction' }, 'Incoming' ] },
      { $Eq: [ { $Path: 'in/status' }, 'Delivered' ] },
      { $Eq: [ { $Path: 'in/profile' }, 'TICARIFATURA' ] }
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  rejectIncoming(reason @title: 'Red Gerekçesi' @UI.MultiLineText);
};

// ---------- Kalemler ----------
annotate srv.DocumentItems with {
  lineNo              @title: 'Sıra'        @Common.FieldControl: #ReadOnly;
  product             @title: 'Ürün'
                      @Common.Text: product.name @Common.TextArrangement: #TextFirst;
  description         @title: 'Açıklama'    @Common.FieldControl: #Mandatory;
  quantity            @title: 'Miktar'      @Common.FieldControl: #Mandatory;
  unit                @title: 'Birim';
  unitPrice           @title: 'Birim Fiyat' @Common.FieldControl: #Mandatory;
  discountRate        @title: 'İskonto %';
  discountAmount      @title: 'İskonto'     @Common.FieldControl: #ReadOnly;
  lineExtensionAmount @title: 'Tutar'       @Common.FieldControl: #ReadOnly;
  vatRate             @title: 'KDV %';
  vatAmount           @title: 'KDV'         @Common.FieldControl: #ReadOnly;
};

annotate srv.DocumentItems with @(
  UI.HeaderInfo: { TypeName: 'Kalem', TypeNamePlural: 'Kalemler', Title: { Value: description } },
  UI.LineItem: [
    { Value: lineNo },
    { Value: product_ID },
    { Value: description },
    { Value: quantity },
    { Value: unit_code },
    { Value: unitPrice },
    { Value: discountRate },
    { Value: lineExtensionAmount },
    { Value: vatRate },
    { Value: vatAmount }
  ]
);

// ---------- KDV dağılımı ----------
annotate srv.TaxSubtotals with {
  vatRate       @title: 'KDV %'        @Common.FieldControl: #ReadOnly;
  taxableAmount @title: 'Matrah'       @Common.FieldControl: #ReadOnly;
  taxAmount     @title: 'KDV Tutarı'   @Common.FieldControl: #ReadOnly;
};
annotate srv.TaxSubtotals with @(
  UI.LineItem: [ { Value: vatRate }, { Value: taxableAmount }, { Value: taxAmount } ]
);

// ---------- Durum geçmişi ----------
annotate srv.StatusHistory with {
  fromStatus @title: 'Önceki Durum' @Common.FieldControl: #ReadOnly;
  toStatus   @title: 'Yeni Durum'   @Common.FieldControl: #ReadOnly;
  message    @title: 'Açıklama'     @Common.FieldControl: #ReadOnly;
  createdAt  @title: 'Tarih';
  createdBy  @title: 'Kullanıcı';
};
annotate srv.StatusHistory with @(
  UI.LineItem: [
    { Value: createdAt }, { Value: fromStatus }, { Value: toStatus }, { Value: message }, { Value: createdBy }
  ]
);

// Hesaplanan ve sistem tarafından doldurulan alt tablolara arayüzden satır eklenip silinemez
annotate srv.Documents with @Capabilities.NavigationRestrictions.RestrictedProperties: [
  { NavigationProperty: taxBreakdown, InsertRestrictions: { Insertable: false }, DeleteRestrictions: { Deletable: false } },
  { NavigationProperty: history,      InsertRestrictions: { Insertable: false }, DeleteRestrictions: { Deletable: false } }
];

// =====================================================================
//  MUHATAPLAR
// =====================================================================
annotate srv.BusinessPartners with {
  name           @title: 'Ünvan';
  taxNumber      @title: 'VKN / TCKN';
  taxOffice      @title: 'Vergi Dairesi';
  partnerType    @title: 'Muhatap Tipi';
  isEInvoiceUser @title: 'e-Fatura Mükellefi';
  postBoxAlias   @title: 'Posta Kutusu Etiketi';
  street         @title: 'Adres';
  district       @title: 'İlçe';
  city           @title: 'İl';
  country        @title: 'Ülke';
  email          @title: 'E-posta';
  phone          @title: 'Telefon';
};

annotate srv.BusinessPartners with @(
  UI.HeaderInfo: {
    TypeName: 'Muhatap', TypeNamePlural: 'Muhataplar',
    Title: { Value: name }, Description: { Value: taxNumber }
  },
  UI.SelectionFields: [ partnerType, isEInvoiceUser, city ],
  UI.LineItem: [
    { Value: name }, { Value: taxNumber }, { Value: partnerType },
    { Value: isEInvoiceUser }, { Value: city }, { Value: email }
  ],
  UI.FieldGroup #Tax: { Data: [
    { Value: name }, { Value: taxNumber }, { Value: taxOffice },
    { Value: partnerType }, { Value: isEInvoiceUser }, { Value: postBoxAlias }
  ]},
  UI.FieldGroup #Contact: { Data: [
    { Value: street }, { Value: district }, { Value: city }, { Value: country },
    { Value: email }, { Value: phone }
  ]},
  UI.Facets: [
    { $Type: 'UI.ReferenceFacet', Label: 'Vergi Bilgileri', Target: '@UI.FieldGroup#Tax' },
    { $Type: 'UI.ReferenceFacet', Label: 'İletişim',        Target: '@UI.FieldGroup#Contact' }
  ]
);

// =====================================================================
//  ÜRÜNLER
// =====================================================================
annotate srv.Products with {
  code      @title: 'Ürün Kodu';
  name      @title: 'Ürün Adı';
  unit      @title: 'Birim';
  unitPrice @title: 'Birim Fiyat';
  vatRate   @title: 'KDV %';
};
annotate srv.Products with @(
  UI.HeaderInfo: { TypeName: 'Ürün', TypeNamePlural: 'Ürünler', Title: { Value: name }, Description: { Value: code } },
  UI.LineItem: [ { Value: code }, { Value: name }, { Value: unit_code }, { Value: unitPrice }, { Value: vatRate } ],
  UI.FieldGroup #Main: { Data: [ { Value: code }, { Value: name }, { Value: unit_code }, { Value: unitPrice }, { Value: vatRate } ] },
  UI.Facets: [ { $Type: 'UI.ReferenceFacet', Label: 'Ürün', Target: '@UI.FieldGroup#Main' } ]
);