/* F6 clarification (READ-ONLY): for the 5 mismatch shipments, confirm diff = pending extra item (drop) not yet journaled */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const r2 = (v: number) => Math.round(v * 100) / 100

async function main() {
  const n = (v: any) => Number(v ?? 0)
  const targets = ['SH-00020', 'SH-00024', 'SH-00086', 'SH-00119', 'SH-00152']
  for (const no of targets) {
    const s = await db.shipment.findFirst({ where: { shipmentNo: no } })
    if (!s) continue
    const ecs = await db.extraCost.findMany({ where: { shipmentId: s.id }, select: { ref: true, type: true, amount: true, approvalStatus: true, journalEntryId: true } })
    const conOther = r2(n(s.aging) + n(s.transfer) + n(s.drop) + n(s.commission))
    console.log(`${no}: totalSuppliers=${n(s.totalSuppliers)} aging=${n(s.aging)} overnight=${n(s.overnight)} transfer=${n(s.transfer)} drop=${n(s.drop)} commission=${n(s.commission)} | conOther=${conOther}`)
    for (const e of ecs) console.log(`   EC ${e.ref} ${e.type} amount=${e.amount} status=${e.approvalStatus} journal=${e.journalEntryId ? 'posted' : 'none'}`)
  }
}

main().finally(() => db.$disconnect())
