using ReconciliationService as srv from './reconciliation-service';

// =====================================================================
//  MUHATAPLAR (açılır liste)
// =====================================================================
annotate srv.Partners with @cds.odata.valuelist;

annotate srv.Partners with {
  ID        @UI.Hidden;
  name      @title: 'Ünvan';
  taxNumber @title: 'VKN / TCKN';
  city      @title: 'İl';
};

// Kod tabloları: açılır listede kod yerine Türkçe ad görünsün
annotate srv.ReconStatusTexts with { code @title: 'Durum'       @Common.Text: name @Common.TextArrangement: #TextOnly; };
annotate srv.BalanceSideTexts with { code @title: 'Bakiye Yönü' @Common.Text: name @Common.TextArrangement: #TextOnly; };

// =====================================================================
//  MUTABAKATLAR
// =====================================================================
annotate srv.Reconciliations with {
  partner        @title: 'Muhatap'
                 @Common.Text: partner.name @Common.TextArrangement: #TextOnly;
  asOfDate       @title: 'Mutabakat Tarihi';
  status         @title: 'Durum'
                 @Common.Text: statusInfo.name @Common.TextArrangement: #TextOnly
                 @Common.ValueListWithFixedValues
                 @Common.ValueList: { CollectionPath: 'ReconStatusTexts', Parameters: [
                   { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: status, ValueListProperty: 'code' }
                 ]};
  salesTotal     @title: 'Satışlarımız';
  salesCount     @title: 'Satış Faturası Adedi';
  purchaseTotal  @title: 'Alışlarımız';
  purchaseCount  @title: 'Alış Faturası Adedi';
  balance        @title: 'Bakiye';
  side           @title: 'Bakiye Yönü'
                 @Common.Text: sideInfo.name @Common.TextArrangement: #TextOnly;
  letterText     @title: 'Mektup Metni'   @UI.MultiLineText;
  referenceId    @title: 'Referans No';
  sentAt         @title: 'Gönderim Zamanı';
  respondedAt    @title: 'Cevap Zamanı';
  partnerBalance @title: 'Muhatabın Bakiyesi';
  difference     @title: 'Fark';
  statusReason   @title: 'Açıklama';
};

annotate srv.Reconciliations with @(
  UI.HeaderInfo: {
    TypeName      : 'Mutabakat',
    TypeNamePlural: 'Mutabakatlar',
    Title         : { Value: partner.name },
    Description   : { Value: asOfDate }
  },

  UI.SelectionFields: [ status, asOfDate, partner_ID ],

  UI.LineItem: [
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.EntityContainer/createReconciliations', Label: 'Mutabakat Oluştur' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.sendLetter',           Label: 'Gönder' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.checkResponse',        Label: 'Cevabı Sorgula' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.recalculate',          Label: 'Yeniden Hesapla' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.cancelReconciliation', Label: 'İptal Et' },
    { Value: partner_ID, ![@UI.Importance]: #High },
    { Value: status,     ![@UI.Importance]: #High, Criticality: statusInfo.criticality },
    { Value: balance,    ![@UI.Importance]: #High },
    { Value: side },
    { Value: asOfDate },
    { Value: partnerBalance },
    { Value: difference }
  ],

  UI.HeaderFacets: [
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#balance' },
    { $Type: 'UI.ReferenceFacet', Target: '@UI.DataPoint#status' }
  ],
  UI.DataPoint #balance: { Value: balance, Title: 'Bakiye' },
  UI.DataPoint #status:  { Value: status,  Title: 'Durum', Criticality: statusInfo.criticality },

  UI.Identification: [
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.sendLetter',           Label: 'Gönder' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.checkResponse',        Label: 'Cevabı Sorgula' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.recalculate',          Label: 'Yeniden Hesapla' },
    { $Type: 'UI.DataFieldForAction', Action: 'ReconciliationService.cancelReconciliation', Label: 'İptal Et' }
  ],

  UI.FieldGroup #Balance: { Data: [
    { Value: partner_ID },
    { Value: asOfDate },
    { Value: salesTotal },
    { Value: salesCount },
    { Value: purchaseTotal },
    { Value: purchaseCount },
    { Value: balance },
    { Value: side }
  ]},
  UI.FieldGroup #Letter: { Data: [
    { Value: letterText }
  ]},
  UI.FieldGroup #Response: { Data: [
    { Value: status, Criticality: statusInfo.criticality },
    { Value: referenceId },
    { Value: sentAt },
    { Value: respondedAt },
    { Value: partnerBalance },
    { Value: difference },
    { Value: statusReason }
  ]},

  UI.Facets: [
    { $Type: 'UI.ReferenceFacet', Label: 'Bakiye',        Target: '@UI.FieldGroup#Balance' },
    { $Type: 'UI.ReferenceFacet', Label: 'Mektup',        Target: '@UI.FieldGroup#Letter' },
    { $Type: 'UI.ReferenceFacet', Label: 'Cevap',         Target: '@UI.FieldGroup#Response' },
    { $Type: 'UI.ReferenceFacet', Label: 'Durum Geçmişi', Target: 'history/@UI.LineItem' }
  ]
);

// Butonlar sadece uygun durumda aktif olur (asıl kontrol sunucuda)
annotate srv.Reconciliations actions {
  @(
    Core.OperationAvailable: { $edmJson: { $Eq: [ { $Path: 'in/status' }, 'New' ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/referenceId', 'in/sentAt' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  sendLetter;

  @(
    Core.OperationAvailable: { $edmJson: { $Eq: [ { $Path: 'in/status' }, 'Sent' ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/respondedAt', 'in/partnerBalance', 'in/difference', 'in/statusReason' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  checkResponse;

  @(
    Core.OperationAvailable: { $edmJson: { $Eq: [ { $Path: 'in/status' }, 'New' ] } },
    Common.SideEffects: {
      TargetProperties: [ 'in/salesTotal', 'in/salesCount', 'in/purchaseTotal', 'in/purchaseCount',
                          'in/balance', 'in/side', 'in/letterText' ],
      TargetEntities  : [ 'in/history', 'in/sideInfo' ]
    }
  )
  recalculate;

  @(
    Core.OperationAvailable: { $edmJson: { $Or: [
      { $Eq: [ { $Path: 'in/status' }, 'New' ] },
      { $Eq: [ { $Path: 'in/status' }, 'Sent' ] }
    ]}},
    Common.SideEffects: {
      TargetProperties: [ 'in/status', 'in/statusReason' ],
      TargetEntities  : [ 'in/history', 'in/statusInfo' ]
    }
  )
  cancelReconciliation(reason @title: 'İptal Gerekçesi' @UI.MultiLineText);
};

// =====================================================================
//  DURUM GEÇMİŞİ
// =====================================================================
annotate srv.ReconHistory with {
  fromStatus @title: 'Önceki Durum';
  toStatus   @title: 'Yeni Durum';
  message    @title: 'Açıklama';
  createdAt  @title: 'Tarih';
  createdBy  @title: 'Kullanıcı';
};
annotate srv.ReconHistory with @(
  UI.LineItem: [
    { Value: createdAt }, { Value: fromStatus }, { Value: toStatus }, { Value: message }, { Value: createdBy }
  ]
);