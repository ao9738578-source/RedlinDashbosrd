/* State check (READ-ONLY): what has been applied already? */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const n = (v: any) => Number(v ?? 0)

  // 1) isTest rows
  const testRows = await db.shipment.findMany({ where: { isTest: true }, select: { id: true, shipmentNo: true, customerId: true, perTruckPricing: true, truckCount: true } })
  console.log(`isTest=true rows: ${testRows.length}`)
  for (const r of testRows) console.log(`  ${r.shipmentNo} perTruck=${r.perTruckPricing} qty=${r.truckCount}`)

  // 2) TEST customer shipments not flagged?
  const testParty = await db.party.findFirst({ where: { OR: [{ name: { contains: 'TEST' } }, { nameEn: { contains: 'TEST' } }] }, select: { id: true, name: true } })
  console.log(`TEST party: ${JSON.stringify(testParty)}`)
  if (testParty) {
    const unflagged = await db.shipment.findMany({ where: { customerId: testParty.id, isTest: false }, select: { shipmentNo: true, isTest: true } })
    console.log(`TEST customer shipments NOT flagged: ${unflagged.length}`, unflagged.map((u) => u.shipmentNo).join(','))
  }

  // 3) audit logs for repair
  const audits = await db.auditLog.findMany({ where: { action: 'repair_duplicated_overnight' }, orderBy: { date: 'desc' }, take: 30 })
  console.log(`repair_duplicated_overnight audit logs: ${audits.length}`)
  for (const a of audits.slice(0, 5)) console.log(`  ${a.date.toISOString()} ${a.userName} entity=${a.entityId} notes=${a.notes?.slice(0, 90)}`)

  // 4) any shipment that HAD overnight>0? check journal/audit traces of set-to-0
  const ov0 = await db.shipment.findMany({ where: { overnight: { gt: 0 } }, select: { shipmentNo: true, overnight: true } })
  console.log(`overnight>0 rows now: ${ov0.length}`)

  // 5) the 4 target shipment numbers status
  const targets = await db.shipment.findMany({ where: { shipmentNo: { in: ['SH-00313', 'SH-00314', 'SH-00316', 'SH-00317'] } }, select: { shipmentNo: true, isTest: true, perTruckPricing: true, truckCount: true, customerId: true } })
  console.log('targets:', JSON.stringify(targets))

  // 6) how many shipments belong to customer named TEST via name match
  const parties = await db.party.findMany({ where: { isCustomer: true }, select: { id: true, name: true, nameEn: true } })
  const testParties = parties.filter((p) => /test/i.test(`${p.name} ${p.nameEn ?? ''}`))
  console.log(`customer parties matching /test/i: ${JSON.stringify(testParties)}`)
}

main().finally(() => db.$disconnect())
