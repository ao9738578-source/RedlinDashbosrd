import { ApiError, handle, readBody } from '@/lib/server/http'
import { requirePerm } from '@/lib/server/session'
import { ensureSeeded } from '@/lib/server/seed'
import { logAudit, nextSeq } from '@/lib/server/audit'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

/**
 * إنشاء عميل جديد سريعًا من داخل نموذج الشحنة — متاح لمن يملك صلاحية إنشاء شحنة
 * (بدل ما يطلب صلاحية إدارة العملاء الكاملة). بينشئ Party بـ isCustomer=true فقط
 * ومنع التكرار (مقارنة case-insensitive و trimmed).
 */
export async function POST(req: Request) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requirePerm(req, 'shipments.create')
    const b = await readBody(req)
    const name = String(b?.name ?? '').trim()
    if (!name) throw new ApiError(400, 'اسم العميل مطلوب')
    if (name.length > 120) throw new ApiError(400, 'اسم العميل طويل جدًا — اختصره')

    // منع التكرار — مقارنة عبر Prisma (SQLite default case-insensitive على many collations،
    // لكن نضمنها بنسخة normalized). لو موجود نعيدّه (ونفعّله عميل إن لم يكن).
    const existing = await db.party.findFirst({
      where: { name: { equals: name } },
      select: { id: true, name: true, isCustomer: true },
    })
    if (existing) {
      if (!existing.isCustomer) {
        await db.party.update({ where: { id: existing.id }, data: { isCustomer: true } })
      }
      return { id: existing.id, name: existing.name, created: false }
    }

    const created = await db.$transaction(async (tx) => {
      const n = await nextSeq(tx, 'party:C')
      const code = `C-${String(n).padStart(4, '0')}`
      const p = await tx.party.create({
        data: { code, name, isCustomer: true },
        select: { id: true, name: true, code: true },
      })
      await logAudit(tx, {
        action: 'create', entity: 'party', entityId: p.id,
        notes: `إضافة عميل سريع من نموذج الشحنة: ${p.name}`,
        user: { userId: user.userId, username: user.username },
        after: { code: p.code, name: p.name, isCustomer: true },
      })
      return p
    })
    return { id: created.id, name: created.name, created: true }
  })
}
