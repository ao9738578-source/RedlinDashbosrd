// ============================================================================
// أنواع الشاحنات — إدارة ديناميكية مخزنة في قاعدة البيانات (جدول TruckType)
// ----------------------------------------------------------------------------
// التوافق مع البيانات والتقارير القديمة:
//  - الأنواع الأصلية الثلاثة مرتبطة بـ legacyField (ton15/ton3/m6) — عند حفظ
//    نقلة تُملأ أعمدتها القديمة بنفس القيم فتستمر التقارير والإحصاءات القديمة.
//  - كل نقلة تحفظ صفوف شاحناتها JSON في Shipment.truckRows (نوع + عدد + اسم
//    النوع وقت الحفظ) — تتيح أي نوع جديد دون تعديل المخطط.
//  - النوع المستخدم في شحنات محفوظة: يُسمح بتغيير اسمه أو إخفائه فقط — لا يُحذف
//    (الإخفاء يزيله من قوائم الاختيار فقط وتبقى الشحنات القديمة تعرضه كما هو).
// ============================================================================
import { ApiError } from './http'
import { db } from '@/lib/db'
import { logAudit } from './audit'

/** أعمدة المقاسات القديمة — تُملأ من الصفوف المرتبطة بها فقط */
export const TRUCK_TYPE_LEGACY_FIELDS = ['ton15', 'ton3', 'm6'] as const

/** الأنواع الأصلية الثلاثة — تُزرع idempotent عند كل إقلاع (بالاسم أو بربط العمود القديم) */
const DEFAULT_TRUCK_TYPES = [
  { name: 'شاحنة 1.5 طن', legacyField: 'ton15', sortOrder: 1 },
  { name: 'شاحنة 3 طن', legacyField: 'ton3', sortOrder: 2 },
  { name: 'شاحنة 6 متر', legacyField: 'm6', sortOrder: 3 },
] as const

type TxLike = Pick<typeof db, 'truckType' | 'shipment'>

/** زرع الأنواع الأصلية الثلاثة (idempotent) — لا يكرر ولا يمس أنواع المستخدم */
export async function ensureTruckTypes(): Promise<void> {
  const existing = await db.truckType.findMany({ select: { id: true, name: true, legacyField: true } })
  for (const def of DEFAULT_TRUCK_TYPES) {
    const found = existing.find((t) => t.legacyField === def.legacyField || t.name === def.name)
    if (!found) await db.truckType.create({ data: { ...def } })
  }
}

/** عدد الشحنات المستخدمة للنوع — عبر JSON الصفوف المخزن أو العمود القديم المرتبط به */
export async function truckTypeUsageCount(client: TxLike, t: { id: string; legacyField?: string | null }): Promise<number> {
  return client.shipment.count({
    where: {
      OR: [
        { truckRows: { contains: `"${t.id}"` } },
        ...(t.legacyField ? [{ [t.legacyField]: { gt: 0 } }] : []),
      ],
    },
  })
}

export interface ResolvedTruckRows {
  truckRows: string
  truckCount: number
  ton15: number
  ton3: number
  m6: number
}

/**
 * تحويل مدخلات صفوف الشاحنات (نوع + عدد) إلى قيم الأعمدة المخزنة:
 *  - truckRows: JSON الصفوف [{typeId, name, count}] — يشمل أي نوع جديد
 *  - truckCount: مجموع الأعداد (تلقائي)
 *  - ton15/ton3/m6: تُصفَّر ثم تُملأ من الصفوف المرتبطة بها (توافق التقارير القديمة)
 * يقبل نصًا JSON أو مصفوفة جاهزة — يرفض الأنواع المكررة أو غير الموجودة برسالة عربية.
 */
export async function resolveTruckRowsInput(client: TxLike, raw: unknown): Promise<ResolvedTruckRows> {
  let parsed: any[] = []
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : (Array.isArray(raw) ? raw : JSON.parse(String(raw)))
    } catch {
      throw new ApiError(400, 'بيانات الشاحنات غير صالحة — أعد فتح النموذج وحاول مجددًا')
    }
    if (!Array.isArray(parsed)) throw new ApiError(400, 'بيانات الشاحنات غير صالحة — أعد فتح النموذج وحاول مجددًا')
  }
  const rows: { typeId: string; count: number }[] = []
  const seen = new Set<string>()
  for (const r of parsed) {
    const typeId = String(r?.typeId ?? '').trim()
    const count = Number(r?.count)
    if (!typeId || !Number.isFinite(count) || count < 0) {
      throw new ApiError(400, 'بيانات الشاحنات غير صالحة — نوع أو عدد غير صحيح')
    }
    if (count === 0) continue
    if (seen.has(typeId)) throw new ApiError(400, 'نوع الشاحنة مكرر — كل نوع يُسجل مرة واحدة فقط في النقلة')
    seen.add(typeId)
    rows.push({ typeId, count })
  }
  const types = rows.length
    ? await client.truckType.findMany({ where: { id: { in: rows.map((r) => r.typeId) } } })
    : []
  const byId = new Map(types.map((t) => [t.id, t]))
  for (const r of rows) {
    if (!byId.has(r.typeId)) {
      throw new ApiError(400, 'أحد أنواع الشاحنات لم يعد موجودًا في القائمة — أعد اختياره من القائمة ثم احفظ')
    }
  }
  const legacy: Record<(typeof TRUCK_TYPE_LEGACY_FIELDS)[number], number> = { ton15: 0, ton3: 0, m6: 0 }
  for (const r of rows) {
    const lf = byId.get(r.typeId)?.legacyField
    if (lf && lf in legacy) legacy[lf as (typeof TRUCK_TYPE_LEGACY_FIELDS)[number]] = r.count
  }
  return {
    truckRows: JSON.stringify(rows.map((r) => ({
      typeId: r.typeId,
      // اسم النوع يُحفظ مع الصف احتياطًا — الشحنة تُعرض صحيحة حتى لو تغيرت القائمة لاحقًا
      name: byId.get(r.typeId)!.name,
      count: r.count,
    }))),
    truckCount: rows.reduce((a, r) => a + r.count, 0),
    ...legacy,
  }
}

/** تنظيم اسم النوع — قص وتنظيف مع حد أقصى */
export function normalizeTruckTypeName(name: unknown): string {
  return String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
}

/** تسجيل عمليات إدارة الأنواع في سجل التدقيق */
export async function logTruckTypeAudit(
  tx: TxLike,
  input: { action: string; entityId: string; notes: string; user?: { userId: string; username: string } | null; before?: any; after?: any },
): Promise<void> {
  await logAudit(tx as any, { entity: 'truck_type', ...input })
}
