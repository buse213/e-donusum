/**
 * Yeniden deneme kuralları.
 *
 * Üstel bekleme (exponential backoff): her başarısız denemeden sonra bekleme
 * süresi katlanır: 10 sn, 20 sn, 40 sn, 80 sn ... (üst sınıra kadar).
 * Böylece sorunlu bir sisteme saniyede yüzlerce istek yağdırılmaz.
 *
 * Geçici / kalıcı hata ayrımı:
 *  - Geçici  (ulaşılamadı, zaman aşımı, 503 ...) -> otomatik yeniden denenir
 *  - Kalıcı  (XML hatalı, belge reddedildi ...)  -> tekrar denemek işe yaramaz
 */

const DEFAULTS = { baseMs: 10_000, factor: 2, maxMs: 300_000, maxAttempts: 5, jitter: 0 };

const TRANSIENT_PATTERNS = [
  /ulaşılamadı/i,
  /zaman aşımı/i,
  /timeout/i,
  /geçici/i,
  /ECONN(REFUSED|RESET)/i,
  /\b50[234]\b/
];

function isTransient(message) {
  return typeof message === 'string' && TRANSIENT_PATTERNS.some((re) => re.test(message));
}

/**
 * attempt. denemeden sonraki bekleme süresi (ms).
 * attempt 0 -> baseMs, 1 -> baseMs*factor, ...
 * jitter (0-1): süreyi rastgele ±% oynatır; çok sayıda belge aynı anda denenmesin diye.
 */
function delayMs(attempt, opts = {}, random = Math.random) {
  const { baseMs, factor, maxMs, jitter } = { ...DEFAULTS, ...opts };
  const raw = Math.min(baseMs * factor ** attempt, maxMs);
  if (!jitter) return raw;
  const spread = raw * jitter;
  return Math.round(raw - spread + random() * 2 * spread);
}

/**
 * Bir sonraki otomatik deneme zamanı; denenmeyecekse null.
 * @param attempt   şimdiye kadar yapılan otomatik deneme sayısı
 * @param message   hata mesajı
 */
function nextRetryAt(attempt, message, now = new Date(), opts = {}) {
  const { maxAttempts } = { ...DEFAULTS, ...opts };
  if (!isTransient(message)) return null;     // kalıcı hata
  if (attempt >= maxAttempts) return null;    // deneme hakkı bitti
  return new Date(now.getTime() + delayMs(attempt, opts));
}

module.exports = { isTransient, delayMs, nextRetryAt, DEFAULTS };