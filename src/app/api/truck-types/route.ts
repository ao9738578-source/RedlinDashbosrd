// ============================================================================
// أنواع الشاحنات — القائمة المخزنة في قاعدة البيانات (جدول TruckType)
// GET: القائمة كاملة (نشط + مخفي) مع عدد الشحنات المستخدمة لكل نوع
// POST: إضافة نوع جديد (الاسم فقط) — فريد، والأنواع الأصلية الثلاثة مُزرَعة
//       تلقائيًا عند الإقلاع ومرتبطة بأعمدة التقارير القديمة (legacyField)
// ============================================================================
import { ApiError, handle, readBody } from '@/lib/server/http'
import { requireAnyPerm, requirePerm } from '@/lib/server/session'
import { ensureSeeded } from '@/lib/server/seed'
import { db } from '@/lib/db'
import { normalizeTruckTypeName, truckTypeUsageCount } from '@/lib/server/truck-types'
import { logAudit } from '@/lib/server/audit'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  return handle(async () => {
    await ensureSeeded()
    await requirePerm(req, 'shipments.view')
    const types = await db.truckType.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    })
    const items: Array<typeof types[number] & { usedCount: number }> = []
    for (const t of types) {
      items.push({ ...t, usedCount: await truckTypeUsageCount(db, t) })
    }
    return { items }
  })
}

export async function POST(req: Request) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requireAnyPerm(req, ['shipments.create', 'shipments.edit'])
    const b = await readBody(req)
    const name = normalizeTruckTypeName(b?.name)
    if (!name) throw new ApiError(400, 'اسم النوع مطلوب — مثال: شاحنة 10 طن')
    const dup = await db.truckType.findUnique({ where: { name } })
    if (dup) throw new ApiError(409, `يوجد نوع باسم «${name}» بالفعل — اختر اسمًا مختلفًا`)
    const t = await db.truckType.create({ data: { name, sortOrder: 50 } })
    await logAudit(db, {
      action: 'create', entity: 'truck_type', entityId: t.id,
      notes: `إضافة نوع شاحنة «${name}»`,
      user: { userId: user.userId, username: user.username },
      after: { name, active: t.active },
    })
    return { item: t }
  })
}
