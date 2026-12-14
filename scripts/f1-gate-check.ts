/* F1 gate check (READ-ONLY): find shipments matching
   overnight > 0 && overnightCustomer == 0 && (totalSuppliers - overnight) >= (freightTotal - 1)
   Expected: exactly 14. No writes. */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const shipments = await db.shipment.findMany({
    select: {
      id: true, shipmentNo: true, contractorId: true, customerId: true,
      freightTotal: true, totalSuppliers: true, overnight: true, overnightCustomer: true,
      aging: true, transfer: true, drop: true, commission: true,
      perTruckPricing: true, truckCount: true, status: true,
    },
    orderBy: { createdAt: 'asc' },
  })
  const matches = shipments.filter((s) => {
    const overnight = Number(s.overnight ?? 0)
    const overnightCustomer = Number(s.overnightCustomer ?? 0)
    const totalSuppliers = Number(s.totalSuppliers ?? 0)
    const freightTotal = Number(s.freightTotal ?? 0)
    return overnight > 0 && overnightCustomer === 0 && (totalSuppliers - overnight) >= (freightTotal - 1)
  })
  console.log(`TOTAL_SHIPMENTS=${shipments.length}`)
  console.log(`MATCH_COUNT=${matches.length}`)
  let sumOvernight = 0
  for (const m of matches) {
    const overnight = Number(m.overnight ?? 0)
    const totalSuppliers = Number(m.totalSuppliers ?? 0)
    const freightTotal = Number(m.freightTotal ?? 0)
    const conOther = (Number(m.aging ?? 0) + Number(m.transfer ?? 0) + Number(m.drop ?? 0) + Number(m.commission ?? 0))
    const currentConTotal = totalSuppliers + conOther + overnight
    const fixedConTotal = totalSuppliers + conOther
    sumOvernight += overnight
    console.log(`${m.shipmentNo ?? '(no no)'} | id=${m.id} | overnight=${overnight.toFixed(2)} | totalSuppliers=${totalSuppliers.toFixed(2)} | freightTotal=${freightTotal.toFixed(2)} | conTotalNow=${currentConTotal.toFixed(2)} -> conTotalFixed=${fixedConTotal.toFixed(2)}`)
  }
  console.log(`SUM_OVERNIGHT=${sumOvernight.toFixed(2)}`)
  console.log(`EXPECTED_LEDGER_DELTA=${sumOvernight.toFixed(2)} (expect 27106.20)`)
  const sh121 = matches.find((m) => m.shipmentNo === 'SH-00121')
  if (sh121) {
    const overnight = Number(sh121.overnight ?? 0)
    const totalSuppliers = Number(sh121.totalSuppliers ?? 0)
    const conOther = (Number(sh121.aging ?? 0) + Number(sh121.transfer ?? 0) + Number(sh121.drop ?? 0) + Number(sh121.commission ?? 0))
    console.log(`SH-00121: overnight=${overnight.toFixed(2)} conTotal ${ (totalSuppliers + conOther + overnight).toFixed(2) } -> ${(totalSuppliers + conOther).toFixed(2)} (expect 28371 -> 24318)`)
  } else {
    console.log('SH-00121: NOT IN MATCH LIST')
  }
}

main().finally(() => db.$disconnect())
