/* A4 live scenario journals for a given shipmentNo (READ-ONLY) */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const r2 = (v: number) => Math.round(v * 100) / 100

async function main() {
  const no = process.argv[2] || 'SH-00320'
  const s = await db.shipment.findFirst({ where: { shipmentNo: no } })
  if (!s) { console.log('not found'); return }
  const n = (v: any) => Number(v ?? 0)
  console.log(`${no}: perTruck=${(s as any).perTruckPricing} qty=${n(s.truckCount)} freightTotal=${n(s.freightTotal)} totalSuppliers=${n(s.totalSuppliers)} aging=${n(s.aging)} overnightCustomer=${n(s.overnightCustomer)}`)
  const ecs = await db.extraCost.findMany({ where: { shipmentId: s.id }, select: { id: true, ref: true, type: true, amount: true, approvalStatus: true } })
  for (const e of ecs) console.log(`  EC ${e.ref} ${e.type} amount=${e.amount} ${e.approvalStatus}`)
  const ecIds = ecs.map((e) => e.id)
  const jes = await db.journalEntry.findMany({
    where: { OR: [{ sourceType: 'shipment_delivery', sourceId: s.id }, ...(ecIds.length ? [{ sourceType: 'extra_cost', sourceId: { in: ecIds } }] : [])] },
    include: { lines: { include: { account: { select: { code: true } } } } },
    orderBy: { entryNo: 'asc' },
  })
  for (const je of jes) {
    const rev = await db.journalEntry.findUnique({ where: { reversalOfId: je.id }, select: { id: true } })
    const parts = je.lines.map((l) => `${l.account.code}:${l.debit > 0 ? 'D' + l.debit : 'C' + l.credit}`).join(' ')
    console.log(`  JE ${je.entryNo} [${je.sourceType}]${rev ? ' (REVERSED)' : ' ACTIVE'} ${parts}`)
  }
  const active = jes.filter(async (j) => true)
  void active; void r2
}

main().finally(() => db.$disconnect())
