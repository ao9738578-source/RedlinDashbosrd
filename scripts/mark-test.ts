/* Mark a shipment as isTest with audit trail (single row, explicit) */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const no = process.argv[2]
  if (!no) { console.error('usage: node mark-test.ts SH-00320'); process.exit(1) }
  const s = await db.shipment.findFirst({ where: { shipmentNo: no } })
  if (!s) { console.error('not found'); process.exit(1) }
  if (!(s as any).isTest) {
    await db.$transaction(async (tx) => {
      await tx.shipment.update({ where: { id: s.id }, data: { isTest: true } as any })
      await tx.auditLog.create({
        data: {
          action: 'update', entity: 'shipment', entityId: s.id,
          notes: `تعليم الشحنة ${no} كصف تجريبي (isTest) — صف اختبار قبول يُستبعد من كل الإجماليات والتقارير (قسم D)`,
          userName: 'admin',
          beforeData: JSON.stringify({ isTest: false }),
          afterData: JSON.stringify({ isTest: true }),
        },
      })
    })
    console.log(`${no} marked isTest=true`)
  } else {
    console.log(`${no} already isTest`)
  }
}

main().finally(() => db.$disconnect())
