import { handle, round2 } from '@/lib/server/http'
import { requirePerm } from '@/lib/server/session'
import { ensureSeeded } from '@/lib/server/seed'
import { db } from '@/lib/db'
import { shipmentFieldVisibility } from '@/lib/server/prices'
import { storedShipmentDateIssue } from '@/lib/server/shipment-date-rule'

export const dynamic = 'force-dynamic'

/**
 * GET /api/shipments/data-quality — تقرير جودة البيانات (مراجعة يدوية فقط، لا تصحيح تلقائي):
 *  1) multiTruck — كل شحنة محفوظة بأكثر من صف شاحنات (نوعين فأكثر) مع صفوفها المخزنة
 *     وإجمالياتها المحفوظة وصافيها كما هي تمامًا — النموذج الحالي نقلة نوع واحد، وهذه
 *     شحنات قديمة تبقى بإجمالياتها حتى يصححها المالك يدويًا واحدة تلو الأخرى.
 *  2) badDates — كل شحنة بتاريخ مستقبلي أو أقدم من سنة، برقمها وتاريخها المخزن فقط.
 * المبالغ تُعاد لمن يملك صلاحية الأسعار فقط (نفس سياسة قوائم الشحنات).
 */
export async function GET(req: Request) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requirePerm(req, 'shipments.view')
    const vis = shipmentFieldVisibility(user)
    const [shipments, types] = await Promise.all([
      db.shipment.findMany({
        select: {
          id: true, shipmentNo: true, date: true, status: true,
          truckRows: true, truckCount: true, ton15: true, ton3: true, m6: true, perTruckPricing: true,
          freightTotal: true, freightCost: true, totalSuppliers: true,
          aging: true, overnight: true, transfer: true, drop: true, commission: true,
          agingCustomer: true, overnightCustomer: true, transferCustomer: true, dropCustomer: true, commissionCustomer: true,
          customer: { select: { name: true } }, contractor: { select: { name: true } },
        },
        orderBy: { shipmentNo: 'asc' },
      }),
      db.truckType.findMany({ select: { id: true, name: true } }),
    ])
    const typeNameById = new Map(types.map((t) => [t.id, t.name]))

    const multiTruck: any[] = []
    const badDates: any[] = []
    for (const s of shipments) {
      // صفوف الشاحنات المخزنة — JSON الصفوف أولًا (بأسماء الأنواع الحية والاسم المخزن احتياطًا)،
      // وللشحنات الأقدم بلا JSON تُشتق من أعمدة المقاسات القديمة كما هي
      let rows: { name: string; count: number }[] = []
      if (s.truckRows) {
        try {
          const parsed = JSON.parse(String(s.truckRows))
          if (Array.isArray(parsed)) {
            rows = parsed
              .map((r: any) => ({ name: typeNameById.get(String(r?.typeId)) ?? String(r?.name ?? 'شاحنة'), count: Number(r?.count) || 0 }))
              .filter((r) => r.count > 0)
          }
        } catch { /* JSON غير صالح — اقرأ من الأعمدة القديمة */ }
      }
      if (!rows.length) {
        const legacy: [number | null, string][] = [[s.ton15, 'شاحنة 1.5 طن'], [s.ton3, 'شاحنة 3 طن'], [s.m6, 'شاحنة 6 متر']]
        rows = legacy.filter(([v]) => Number(v ?? 0) > 0).map(([v, name]) => ({ name, count: Number(v) }))
      }

      // 1) أكثر من صف شاحنات — الصفوف والإجماليات المخزنة كما هي تمامًا (نفس معادلات القائمة)
      if (rows.length > 1) {
        const mult = s.perTruckPricing ? Math.max(1, Number(s.truckCount ?? 1) || 1) : 1
        const customerPer = round2(
          (Number(s.freightTotal ?? s.freightCost ?? 0) || 0)
          + (Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0)
          + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0)
          + (Number(s.commissionCustomer ?? 0) || 0),
        )
        const contractorPer = round2(
          (Number(s.totalSuppliers ?? s.freightCost ?? 0) || 0)
          + (Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0)
          + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0),
        )
        const customerTotal = round2(customerPer * mult)
        const contractorTotal = round2(contractorPer * mult)
        multiTruck.push({
          id: s.id,
          shipmentNo: s.shipmentNo,
          date: s.date,
          status: s.status,
          customerName: s.customer?.name ?? null,
          contractorName: s.contractor?.name ?? null,
          rows,
          truckCount: s.truckCount,
          perTruckPricing: s.perTruckPricing,
          ...(vis.canPrices ? { customerTotal, contractorTotal, net: round2(customerTotal - contractorTotal) } : {}),
        })
      }

      // 2) تاريخ غير صالح (مستقبلي أو أقدم من سنة) — يُعرض فقط ولا يُصحّح تلقائيًا
      if (s.date) {
        const issue = storedShipmentDateIssue(new Date(s.date))
        if (issue) {
          badDates.push({
            id: s.id,
            shipmentNo: s.shipmentNo,
            date: s.date,
            issue,
            customerName: s.customer?.name ?? null,
            contractorName: s.contractor?.name ?? null,
          })
        }
      }
    }

    // التواريخ المخالفة: الأحدث أولًا (المستقبلية قبل القديمة جدًا)
    badDates.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

    return {
      counts: { multiTruck: multiTruck.length, badDates: badDates.length },
      multiTruck,
      badDates,
    }
  })
}
