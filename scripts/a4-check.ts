/* A4 evidence check (READ-ONLY): SH-00313/314/316/317 per-truck extras + journals */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const r2 = (v: number) => Math.round(v * 100) / 100

async function main() {
  const n = (v: any) => Number(v ?? 0)
  for (const no of ['SH-00313', 'SH-00314', 'SH-00316', 'SH-00317']) {
    const s = await db.shipment.findFirst({ where: { shipmentNo: no }, include: { contractor: { select: { name: true } } } })
    if (!s) continue
    console.log(`\n${no}: perTruck=${(s as any).perTruckPricing} qty=${n(s.truckCount)} freightTotal=${n(s.freightTotal)} totalSuppliers=${n(s.totalSuppliers)} aging=${n(s.aging)} overnight=${n(s.overnight)} overnightCustomer=${n(s.overnightCustomer)} | contractor=${s.contractor?.name ?? '—'}`)
    const ecs = await db.extraCost.findMany({ where: { shipmentId: s.id }, select: { id: true, ref: true, type: true, amount: true, approvalStatus: true, journalEntryId: true } })
    for (const e of ecs) console.log(`   EC ${e.ref} ${e.type} amount=${e.amount} ${e.approvalStatus} journal=${e.journalEntryId ? 'YES' : 'no'}`)
    const ecIds = ecs.map((e) => e.id)
    const jes = await db.journalEntry.findMany({
      where: { OR: [{ sourceType: 'shipment_delivery', sourceId: s.id }, ...(ecIds.length ? [{ sourceType: 'extra_cost', sourceId: { in: ecIds } }] : [])] },
      include: { lines: { include: { account: { select: { code: true } } } } },
      orderBy: { entryNo: 'asc' },
    })
    for (const je of jes) {
      const rev = await db.journalEntry.findUnique({ where: { reversalOfId: je.id }, select: { id: true } })
      const flag = rev ? ' (REVERSED)' : ''
      const parts = je.lines.map((l) => `${l.account.code}:${l.debit > 0 ? 'D' + l.debit : 'C' + l.credit}`).join(' ')
      console.log(`   JE ${je.entryNo} [${je.sourceType}]${flag} ${parts}`)
    }
  }
}

main().finally(() => db.$disconnect())
