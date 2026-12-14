/**
 * Arka plan işleri (zamanlayıcı).
 *
 * Her birkaç saniyede bir:
 *   1) Kuyruktaki (Queued) belgeleri entegratöre gönderir
 *   2) Gönderilmiş belgelerin durumunu sorgular (teslim, kabul/red)
 *   3) Geçici hata alan ve zamanı gelen belgeleri yeniden kuyruğa alır
 *   4) Entegratördeki yeni gelen faturaları çeker
 *   5) 8 gün içinde cevaplanmayan gelen TICARIFATURA'ları kabul edilmiş sayar
 *   6) Gönderilmiş mutabakatların cevabını sorgular
 *
 * İşler, kullanıcının bastığı butonlarla AYNI action'ları çağırır.
 * Böylece iş kuralları tek yerde kalır; zamanlayıcı sadece "kim, ne zaman" sorusunu cevaplar.
 */
const cds = require('@sap/cds');
const LOG = cds.log('jobs');

// İşleri çalıştıran teknik kullanıcı
const SYSTEM = new cds.User({ id: 'system', roles: ['Admin'] });

const config = () => ({ enabled: true, intervalMs: 3000, ...(cds.env.edonusum?.jobs || {}) });

// Her kayıt AYRI bir işlemde (transaction) işlenir: biri hata alırsa diğerleri etkilenmez
async function callOn(srv, entity, params, event, label) {
  try {
    await srv.tx({ user: SYSTEM }, (tx) => tx.send({ event, entity, params, data: {} }));
    return true;
  } catch (e) {
    LOG.warn(`${label} / ${event}: ${e.message}`);
    return false;
  }
}

// Belgeler taslaklı: anahtar ID + IsActiveEntity
const call = (srv, event, doc) => callOn(srv, srv.entities.Documents,
  [{ ID: doc.ID, IsActiveEntity: true }], event, doc.documentNo ?? doc.ID);

async function runOnce() {
  const { Documents } = cds.entities('edonusum');
  const srv = await cds.connect.to('DocumentService');
  const now = new Date().toISOString();
  const cols = ['ID', 'documentNo'];

  // 1) Kuyruktakileri gönder
  const queued = await SELECT.from(Documents).columns(cols).where({ status: 'Queued' });
  for (const d of queued) if (await call(srv, 'submit', d)) LOG.info(`${d.documentNo} gönderildi`);

  // 2) Sonucu bekleyen GİDEN belgeleri sorgula
  const pending = await SELECT.from(Documents).columns(cols)
    .where`direction = 'Outgoing' and (status = 'Sent' or (status = 'Delivered' and profile = 'TICARIFATURA'))`;
  for (const d of pending) await call(srv, 'refreshStatus', d);

  // 3) Zamanı gelen hatalıları yeniden kuyruğa al
  const due = await SELECT.from(Documents).columns(cols)
    .where`status = 'Failed' and nextAttemptAt is not null and nextAttemptAt <= ${now}`;
  for (const d of due) if (await call(srv, 'retry', d)) LOG.info(`${d.documentNo} yeniden kuyruğa alındı`);

  // 4) Yeni gelen faturaları çek (bağımsız action: belgeye bağlı değil)
  try {
    const n = await srv.tx({ user: SYSTEM }, (tx) => tx.send('fetchIncoming', {}));
    if (n) LOG.info(`${n} gelen fatura alındı`);
  } catch (e) {
    LOG.warn(`Gelen faturalar çekilemedi: ${e.message}`);
  }

  // 5) Süresi dolan gelen TICARIFATURA'lar: sistem adına kabul (uygulama yanıtı da gider)
  const deadline = new Date(Date.now() - 8 * 86400000).toISOString();
  const overdue = await SELECT.from(Documents).columns(cols)
    .where`direction = 'Incoming' and status = 'Delivered' and profile = 'TICARIFATURA' and deliveredAt < ${deadline}`;
  for (const d of overdue) if (await call(srv, 'acceptIncoming', d)) LOG.info(`${d.documentNo} otomatik kabul edildi`);

  // 6) Gönderilmiş mutabakatların cevabını sorgula
  const { Reconciliations } = cds.entities('edonusum');
  const recon = await cds.connect.to('ReconciliationService');
  const sent = await SELECT.from(Reconciliations).columns('ID').where({ status: 'Sent' });
  for (const r of sent)
    await callOn(recon, recon.entities.Reconciliations, [{ ID: r.ID }], 'checkResponse', `Mutabakat ${r.ID}`);
}

function startJobs() {
  const { enabled, intervalMs } = config();
  if (!enabled) return LOG.info('Arka plan işleri kapalı');

  let running = false;   // önceki tur bitmeden yenisi başlamasın
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runOnce();
    } catch (e) {
      LOG.error('Arka plan işi hata verdi:', e.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref?.();   // uygulama kapanırken zamanlayıcı engel olmasın
  LOG.info(`Arka plan işleri başladı (her ${intervalMs} ms)`);
}

module.exports = { startJobs, runOnce };