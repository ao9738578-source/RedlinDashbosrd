/* F4/F5/F6 verification (READ-ONLY):
   - F4: SH-00121 net -4,053, book net expectations
   - F5: 14 audit logs completeness (field/old/new/user/time/reason)
   - F6: per shipment — active delivery journal Cr 2102 vs corrected contractor total
   Corrected contractor total (after fix) = totalSuppliers + aging + transfer + drop + commission (overnight=0)
*/
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const r2 = (v: number) => Math.round(v * 100) / 100

async function main() {
  const n = (v: any) => Number(v ?? 0)

  const audits = await db.auditLog.findMany({ where: { action: 'repair_duplicated_overnight' }, orderBy: { date: 'asc' } })
  console.log(`F5 audit logs: ${audits.length}`)
  let sumOld = 0
  const ids: string[] = []
  for (const a of audits) {
    const before = JSON.parse(a.beforeData ?? '{}') as any
    const after = JSON.parse(a.afterData ?? '{}') as any
    sumOld += n(before.value)
    ids.push(a.entityId ?? '')
    console.log(`  ${before.shipmentNo} | ${before.field} ${before.value} -> ${after.value} | user=${a.userName} | at=${a.date.toISOString()} | reason=${a.notes?.includes('مبيت المقاول مكرر') ? 'OK' : 'MISSING'}`)
  }
  console.log(`F5 sum of old overnight values = ${r2(sumOld)} (expect 27106.20)`)
  console.log(`F5 unique ids = ${new Set(ids).size} (expect 14)`)

  const acc2102 = await db.account.findUnique({ where: { code: '2102' }, select: { id: true } })
  console.log('\nF6 per-shipment journal check (Cr 2102 vs corrected contractor total):')
  let allOk = true
  for (const id of ids) {
    const s = await db.shipment.findUnique({ where: { id }, include: { customer: { select: { name: true } } } })
    if (!s) { console.log(`  MISSING shipment ${id}`); allOk = false; continue }
    const correctedTotal = r2(n(s.totalSuppliers) + n(s.aging) + n(s.transfer) + n(s.drop) + n(s.commission))
    // active delivery journal
    const je = await db.journalEntry.findFirst({ where: { sourceType: 'shipment_delivery', sourceId: id, status: 'posted', reversalOfId: null } })
    let cr2102 = 0
    let entryNo: string | null = null
    let reversed = false
    if (je) {
      const rev = await db.journalEntry.findUnique({ where: { reversalOfId: je.id }, select: { id: true } })
      reversed = !!rev
      if (!rev) {
        const full = await db.journalEntry.findUnique({ where: { id: je.id }, include: { lines: true } })
        entryNo = full?.entryNo ?? null
        cr2102 = r2((full?.lines ?? []).filter((l) => l.accountId === acc2102?.id && l.credit > 0).reduce((a, l) => a + l.credit, 0))
      }
    }
    const ok = r2(cr2102) === correctedTotal
    if (!ok) allOk = false
    console.log(`  ${s.shipmentNo} | conTotal=${correctedTotal} | Cr2102=${cr2102} | entry=${entryNo ?? '(none)'}${reversed ? ' REVERSED' : ''} | ${ok ? 'OK' : 'MISMATCH'}${!je ? ' (no delivery journal — contractor dues via other path)' : ''}`)
  }
  console.log(`F6 all matched: ${allOk}`)

  // F4: SH-00121 arithmetic + book nets
  const all = await db.shipment.findMany({ orderBy: { shipmentNo: 'asc' } })
  const custOf = (s: any) => r2(n(s.freightTotal) + n(s.agingCustomer) + n(s.overnightCustomer) + n(s.transferCustomer) + n(s.dropCustomer) + n(s.commissionCustomer))
  const conOf = (s: any) => r2(n(s.totalSuppliers) + n(s.aging) + n(s.overnight) + n(s.transfer) + n(s.drop) + n(s.commission))
  const qtyOf = (s: any) => (s.perTruckPricing ? Math.max(1, n(s.truckCount) || 1) : 1)
  let netAll = 0, netReal = 0
  for (const s of all) {
    const m = qtyOf(s)
    const net = r2(custOf(s) * m - conOf(s) * m)
    netAll = r2(netAll + net)
    if (!s.isTest) netReal = r2(netReal + net)
  }
  const sh121 = all.find((s) => s.shipmentNo === 'SH-00121')
  console.log(`\nF4 SH-00121: customer=${custOf(sh121)} contractor=${conOf(sh121)} net=${r2(custOf(sh121) - conOf(sh121))} (expect 20265/24318/-4053)`)
  console.log(`F4 book net (all rows incl test) = ${netAll}`)
  console.log(`F4 book net (excluding test rows) = ${netReal} (expect -64709.96)`)
}

main().finally(() => db.$disconnect())
