// ============================================================================
// نوع شاحنة واحد — تعديل الاسم / الإخفاء والإظهار / الحذف
// قاعدة العمل: النوع المستخدم في شحنات محفوظة يمكن تغيير اسمه أو إخفائه فقط —
// لا يُحذف (409 برسالة عربية واضحة + عدد الشحنات)، والإخفاء يزيله من قوائم
// الاختيار فقط وتبقى الشحنات القديمة تعرضه كما هو.
// ============================================================================
import { ApiError, handle, readBody } from '@/lib/server/http'
import { requireAnyPerm } from '@/lib/server/session'
import { ensureSeeded } from '@/lib/server/seed'
import { db } from '@/lib/db'
import { normalizeTruckTypeName, truckTypeUsageCount } from '@/lib/server/truck-types'
import { logAudit } from '@/lib/server/audit'

export const dynamic = 'force-dynamic'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requireAnyPerm(req, ['shipments.create', 'shipments.edit'])
    const { id } = await params
    const b = await readBody(req)
    const type = await db.truckType.findUnique({ where: { id } })
    if (!type) throw new ApiError(404, 'نوع الشاحنة غير موجود')

    const data: any = {}
    if (b?.name !== undefined) {
      const name = normalizeTruckTypeName(b.name)
      if (!name) throw new ApiError(400, 'اسم النوع مطلوب — لا يمكن تركه فارغًا')
      if (name !== type.name) {
        const dup = await db.truckType.findFirst({ where: { name, id: { not: id } } })
        if (dup) throw new ApiError(409, `يوجد نوع آخر باسم «${name}» — اختر اسمًا مختلفًا`)
        data.name = name
      }
    }
    if (b?.active !== undefined) data.active = !!b.active
    if (!Object.keys(data).length) return { item: type }

    const updated = await db.truckType.update({ where: { id }, data })
    const notes = data.name !== undefined && data.active !== undefined
      ? `تعديل نوع الشاحنة «${type.name}» → «${updated.name}» (${updated.active ? 'ظاهر' : 'مخفي'})`
      : data.name !== undefined
        ? `تغيير اسم نوع الشاحنة «${type.name}» → «${updated.name}»`
        : `${updated.active ? 'إظهار' : 'إخفاء'} نوع الشاحنة «${type.name}»`
    await logAudit(db, {
      action: 'update', entity: 'truck_type', entityId: id,
      notes,
      user: { userId: user.userId, username: user.username },
      before: { name: type.name, active: type.active },
      after: { name: updated.name, active: updated.active },
    })
    return { item: updated }
  })
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requireAnyPerm(req, ['shipments.create', 'shipments.edit'])
    const { id } = await params
    const type = await db.truckType.findUnique({ where: { id } })
    if (!type) throw new ApiError(404, 'نوع الشاحنة غير موجود')

    // النوع المستخدم في شحنات محفوظة لا يُحذف — تُعرض رسالة واضحة مع عدد الشحنات
    // (الواجهة تعرض عندها خيار «إخفاء بدلًا من الحذف»)
    const usedCount = await truckTypeUsageCount(db, type)
    if (usedCount > 0) {
      throw new ApiError(409, `لا يمكن حذف النوع «${type.name}» — مستخدم في ${usedCount} شحنة محفوظة وحذفه يفسد عرضها. يمكنك إخفاؤه بدلًا من حذفه فيختفي من قوائم الاختيار فقط.`, {
        code: 'TRUCK_TYPE_IN_USE',
        usedCount,
      })
    }

    await db.truckType.delete({ where: { id } })
    await logAudit(db, {
      action: 'delete', entity: 'truck_type', entityId: id,
      notes: `حذف نوع الشاحنة «${type.name}» (غير مستخدم في أي شحنة)`,
      user: { userId: user.userId, username: user.username },
      before: { name: type.name, active: type.active, legacyField: type.legacyField },
    })
    return null
  })
}
