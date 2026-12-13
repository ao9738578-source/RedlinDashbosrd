/* F1 diagnostics (READ-ONLY): understand field shapes. No writes. */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const all = await db.shipment.findMany({
    select: {
      id: true, shipmentNo: true, freightTotal: true, freightCost: true, totalSuppliers: true,
      overnight: true, overnightCustomer: true, aging: true, transfer: true, drop: true, commission: true,
      perTruckPricing: true, truckCount: true, status: true, contractorId: true,
    },
    orderBy: { createdAt: 'asc' },
  })
  const n = (v: any) => Number(v ?? 0)
  const withOvernight = all.filter((s) => n(s.overnight) > 0)
  console.log(`total=${all.length} overnight>0 count=${withOvernight.length}`)
  console.log(`overnightCustomer>0 count=${all.filter((s) => n(s.overnightCustomer) > 0).length}`)

  // dump SH-00121 raw
  const sh121 = all.find((s) => s.shipmentNo === 'SH-00121')
  console.log('--- SH-00121 raw ---')
  console.log(JSON.stringify(sh121, null, 1))

  // dump up to 20 rows with overnight>0
  console.log('--- rows with overnight>0 (first 25) ---')
  for (const s of withOvernight.slice(0, 25)) {
    const ts = n(s.totalSuppliers), ov = n(s.overnight), ft = n(s.freightTotal), fc = n(s.freightCost)
    console.log(`${s.shipmentNo} | ov=${ov} | ovCust=${n(s.overnightCustomer)} | totalSuppliers=${ts} | freightTotal=${ft} | freightCost=${fc} | aging=${n(s.aging)} | transfer=${n(s.transfer)} | drop=${n(s.drop)} | comm=${n(s.commission)} | cond: (ts-ov)>=ft-1 -> ${(ts - ov) >= (ft - 1)} | (ts-ov)>=fc-1 -> ${(ts - ov) >= (fc - 1)}`)
  }
}

main().finally(() => db.$disconnect())
