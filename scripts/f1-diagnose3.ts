/* F1 diagnostics 3 (READ-ONLY): full raw SH-00121 + journal lines + where 28371 comes from. */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const n = (v: any) => Number(v ?? 0)
  const sh = await db.shipment.findFirst({ where: { shipmentNo: 'SH-00121' } })
  console.log('--- SH-00121 FULL ---')
  console.log(JSON.stringify(sh, null, 1))

  const lines = await db.journalLine.findMany({
    where: { shipmentId: sh!.id },
    include: { account: { select: { code: true, name: true } }, entry: { select: { entryNo: true, sourceType: true, status: true, description: true, date: true, reversalOfId: true } } },
    orderBy: { id: 'asc' },
  })
  console.log(`--- journal lines for SH-00121 (${lines.length}) ---`)
  for (const l of lines) {
    console.log(`${l.entry.entryNo} [${l.entry.sourceType}/${l.entry.status}${l.entry.reversalOfId ? ' REVERSED-BY' : ''}] ${l.account.code} ${l.account.name} D=${n(l.debit)} C=${n(l.credit)} | ${l.entry.description?.slice(0, 80)}`)
  }

  // what formulas yield 28371 from shipment fields?
  const f = {
    freightTotal: n(sh!.freightTotal), freightCost: n(sh!.freightCost), totalSuppliers: n(sh!.totalSuppliers),
    overnight: n(sh!.overnight), aging: n(sh!.aging), transfer: n(sh!.transfer), drop: n(sh!.drop),
    commission: n(sh!.commission), returns: n(sh!.returns), other: n(sh!.other), salePrice: n(sh!.salePrice), customerPay: n(sh!.customerPay),
  }
  console.log('fields:', JSON.stringify(f))
  console.log('ts+ov =', f.totalSuppliers + f.overnight)
  console.log('ts+aging =', f.totalSuppliers + f.aging)
  console.log('salePrice? ', f.salePrice, ' customerPay?', f.customerPay)

  // check all shipments: rows where (totalSuppliers - freightTotal) > 0 — the مبيت-inside-ts pattern
  const all = await db.shipment.findMany({
    select: { id: true, shipmentNo: true, freightTotal: true, freightCost: true, totalSuppliers: true, overnight: true, aging: true, transfer: true, drop: true, commission: true, returns: true, other: true, status: true, contractorId: true },
    orderBy: { createdAt: 'asc' },
  })
  const diffRows = all.filter((s) => n(s.totalSuppliers) - n(s.freightTotal) > 0.5 && n(s.overnight) === 0)
  console.log(`\nrows with totalSuppliers-freightTotal>0.5 && overnight=0: ${diffRows.length}`)
  for (const s of diffRows.slice(0, 30)) {
    const d = n(s.totalSuppliers) - n(s.freightTotal)
    console.log(`${s.shipmentNo} | ts=${n(s.totalSuppliers)} ft=${n(s.freightTotal)} diff=${d.toFixed(2)} | aging=${n(s.aging)} transfer=${n(s.transfer)} drop=${n(s.drop)} comm=${n(s.commission)} other=${n(s.other)} returns=${n(s.returns)} | status=${s.status}`)
  }
}

main().finally(() => db.$disconnect())
