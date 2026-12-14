// ============================================================================
// قاعدة تاريخ الشحنة — لا تاريخ في المستقبل ولا أقدم من سنة
// ----------------------------------------------------------------------------
// تُطبَّق عند كل حفظ شحنة (النموذج يمنعها في الواجهة + الخادم يفرضها حماية من
// تجاوز الواجهة)، والشحنات المخزنة القديمة المخالفة تُعرض في تقرير جودة البيانات
// فقط — لا تصحيح تلقائي لأي تاريخ محفوظ.
// التوقيت المرجعي: توقيت القاهرة (توقيت المستخدم) — تاريخ اليوم يُحسب به لا بـ UTC
// حتى لا تُرفض شحنة صباحًا لأن UTC ما زال على أمس.
// ============================================================================

const CAIRO_TZ = 'Africa/Cairo'

/** تاريخ اليوم بتوقيت القاهرة — YYYY-MM-DD */
export function cairoTodayStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** تاريخ «أمام سنة بالضبط» (اليوم − سنة تقويمية) بتوقيت القاهرة — YYYY-MM-DD
 *  (٢٩ فبراير تنزلق لـ ١ مارس في السنوات غير الكبيسة — تقريب يوم واحد مقبول لقاعدة «أقدم من سنة») */
export function cairoOneYearAgoStr(now: Date = new Date()): string {
  const [y, m, d] = cairoTodayStr(now).split('-').map(Number)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.UTC(y - 1, m - 1, d)))
}

/** اليوم المخزن (DateTime) بتوقيت القاهرة — YYYY-MM-DD */
export function cairoDayStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export type ShipmentDateIssue = 'future' | 'too_old' | null

/** تصنيف تاريخ مُدخل YYYY-MM-DD — «future» مستقبلي؟ «too_old» أقدم من سنة؟ null سليم.
 *  الصيغ الأخرى (فارغ/غير قياسي) تُترك لتحقق الصلاحية الآخر — لا قرار هنا. */
export function shipmentDateIssue(dateStr: string, now: Date = new Date()): ShipmentDateIssue {
  const s = String(dateStr ?? '').trim().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const today = cairoTodayStr(now)
  if (s > today) return 'future'
  if (s < cairoOneYearAgoStr(now)) return 'too_old'
  return null
}

/** تصنيف تاريخ مخزن (DateTime) — للإبلاغ في تقرير جودة البيانات دون تصحيح تلقائي */
export function storedShipmentDateIssue(d: Date, now: Date = new Date()): ShipmentDateIssue {
  const day = cairoDayStr(d)
  const today = cairoTodayStr(now)
  if (day > today) return 'future'
  if (day < cairoOneYearAgoStr(now)) return 'too_old'
  return null
}
