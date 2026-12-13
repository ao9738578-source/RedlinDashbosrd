/* F1 diagnostics 2 (READ-ONLY): ExtraCost mabeit + ledger 2102 balance. No writes. */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const n = (v: any) => Number(v ?? 0)

  // 1) ExtraCost rows grouped by type
  const ecs = await db.extraCost.findMany({
    select: { id: true, ref: true, type: true, amount: true, approvalStatus: true, shipmentId: true, contractorId: true, source: true, journalEntryId: true },
    orderBy: { createdAt: 'asc' },
  })
  console.log(`ExtraCost total=${ecs.length}`)
  const byType = {} as Record<string, number>
  for (const e of ecs) byType[`${e.type}/${e.approvalStatus}/${e.source}`] = (byType[`${e.type}/${e.approvalStatus}/${e.source}`] ?? 0) + 1
  console.log('byType:', JSON.stringify(byType))

  // 2) approved mabeit rows with shipment info
  const mabeit = ecs.filter((e) => e.type === 'mabeit' && e.approvalStatus === 'approved')
  console.log(`approved mabeit count=${mabeit.length}`)
  const shipIds = mabeit.map((e) => e.shipmentId).filter(Boolean) as string[]
  const ships = shipIds.length ? await db.shipment.findMany({ where: { id: { in: shipIds } }, select: { id: true, shipmentNo: true, freightTotal: true, totalSuppliers: true, overnight: true, overnightCustomer: true, aging: true, transfer: true, drop: true, commission: true } }) : []
  const shipById = new Map(ships.map((s) => [s.id, s]))
  let sum = 0
  console.log('--- approved mabeit per shipment ---')
  for (const e of mabeit) {
    const s = e.shipmentId ? shipById.get(e.shipmentId) : null
    sum += n(e.amount)
    if (!s) { console.log(`${e.ref} amount=${n(e.amount)} shipment=? (shipmentId=${e.shipmentId})`); continue }
    const ts = n(s.totalSuppliers), ft = n(s.freightTotal)
    console.log(`${s.shipmentNo} | ECamount=${n(e.amount)} | overnight=${n(s.overnight)} | ovCust=${n(s.overnightCustomer)} | totalSuppliers=${ts} | freightTotal=${ft} | rule(ts-EC>=ft-1)=${(ts - n(e.amount)) >= (ft - 1)}`)
  }
  console.log(`SUM approved mabeit=${sum.toFixed(2)} (expect 27106.20)`)

  // 3) ledger 2102 balance
  const acc = await db.account.findUnique({ where: { code: '2102' }, select: { id: true, name: true } })
  if (acc) {
    const lines = await db.journalLine.aggregate({ where: { accountId: acc.id }, _sum: { debit: true, credit: true } })
    console.log(`2102 ${acc.name}: debit=${(lines._sum.debit ?? 0).toFixed(2)} credit=${(lines._sum.credit ?? 0).toFixed(2)} net(cr-dr)=${((lines._sum.credit ?? 0) - (lines._sum.debit ?? 0)).toFixed(2)} (expect -91816.16 now, -64709.96 after fix)`)

    // net for delivered shipments' delivery journals only
    const entries = await db.journalEntry.findMany({ where: { sourceType: 'shipment_delivery', status: 'posted', reversalOfId: null }, select: { id: true } })
    const ids = entries.map((e) => e.id)
    if (ids.length) {
      const agg = await db.journalLine.groupBy({ by: ['accountId'], where: { entryId: { in: ids }, accountId: acc.id }, _sum: { debit: true, credit: true } })
      for (const g of agg) console.log(`2102 in delivery journals: debit=${(g._sum.debit ?? 0).toFixed(2)} credit=${(g._sum.credit ?? 0).toFixed(2)}`)
    }
    // ExtraCost journal contribution
    const ecEntries = await db.journalEntry.findMany({ where: { sourceType: 'extra_cost', status: 'posted', reversalOfId: null }, select: { id: true } })
    const ecIds = ecEntries.map((e) => e.id)
    if (ecIds.length) {
      const agg2 = await db.journalLine.groupBy({ by: ['accountId'], where: { entryId: { in: ecIds }, accountId: acc.id }, _sum: { debit: true, credit: true } })
      for (const g of agg2) console.log(`2102 in extra_cost journals: debit=${(g._sum.debit ?? 0).toFixed(2)} credit=${(g._sum.credit ?? 0).toFixed(2)}`)
    }
  } else {
    console.log('2102 account not found')
  }
}

main().finally(() => db.$disconnect())
