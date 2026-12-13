// ============================================================================
// إصلاح لمرة واحدة — المبيت المكرر على جانب المقاول (14 شحنة)
// ----------------------------------------------------------------------------
// النمط: المبيت (overnight) محسوبًا داخل نولون المقاول المخزن (totalSuppliers)
// ومخزّن مرة ثانية في حقل مبيت المقاول — فتجمعه الإجماليات مرتين.
//
// قاعدة التحديد (بلا أرقام شحنات — قاعدة حقول فقط):
//   overnight > 0  و  overnightCustomer = 0  و  (totalSuppliers − overnight) ≥ (freightTotal − 1)
//
// POST { mode: 'preview' } — قائمة المطابَق بأرقامهم قبل/بعد للمراجعة (لا يغيّر شيئًا)
// POST { mode: 'apply' }   — تطبيق الإصلاح: overnight ← 0 فقط + تدقيق لكل شحنة
//                            + فحص قيد التسليم المرحّل (Cr 2102 مقابل الإجمالي المصحح)
// لا يعمل عند كل حفظ — إجراء يدوي صريح، ولا يلمس أي صف يخفق في القاعدة.
// ============================================================================
import { ApiError, handle, readBody, round2 } from '@/lib/server/http'
import { requirePerm } from '@/lib/server/session'
import { ensureSeeded } from '@/lib/server/seed'
import { logAudit } from '@/lib/server/audit'
import { db } from '@/lib/db'
import { getActiveDeliveryJournal } from '@/lib/server/shipment-accounting'

export const dynamic = 'force-dynamic'

const REASON = 'مبيت المقاول مكرر — محسوب داخل نولون المقاول المخزن وأضيف مرة ثانية في حقل مبيت المقاول'

/** قاعدة المطابقة — حقول فقط، لا أرقام شحنات */
function matchesRule(s: {
  overnight?: number | null
  overnightCustomer?: number | null
  totalSuppliers?: number | null
  freightTotal?: number | null
}): boolean {
  return (
    Number(s.overnight ?? 0) > 0 &&
    Number(s.overnightCustomer ?? 0) === 0 &&
    (Number(s.totalSuppliers ?? 0) - Number(s.overnight ?? 0)) >= (Number(s.freightTotal ?? 0) - 1)
  )
}

/** إجمالي المقاول قبل/بعد التصحيح (الإجمالي = نولون + البنود — المبيت بعد التصحيح = 0) */
function contractorTotals(s: { totalSuppliers?: number | null; aging?: number | null; overnight?: number | null; transfer?: number | null; drop?: number | null; commission?: number | null }) {
  const others = (Number(s.aging ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0)
  const before = round2((Number(s.totalSuppliers ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + others)
  const after = round2((Number(s.totalSuppliers ?? 0) || 0) + others)
  return { before, after }
}

function customerTotalOf(s: { freightTotal?: number | null; freightCost?: number | null; agingCustomer?: number | null; overnightCustomer?: number | null; transferCustomer?: number | null; dropCustomer?: number | null; commissionCustomer?: number | null }) {
  return round2(
    (Number(s.freightTotal ?? s.freightCost ?? 0) || 0) +
    (Number(s.agingCustomer ?? 0) || 0) +
    (Number(s.overnightCustomer ?? 0) || 0) +
    (Number(s.transferCustomer ?? 0) || 0) +
    (Number(s.dropCustomer ?? 0) || 0) +
    (Number(s.commissionCustomer ?? 0) || 0),
  )
}

/** صافي الكتاب الكلي — على الصفوف المعطاة (نفس معادلات صفحة الشحنات قبل التصحيح) */
function bookNet(rows: any[]): number {
  let net = 0
  for (const s of rows) {
    const m = s.perTruckPricing ? Math.max(1, Number(s.truckCount ?? 1) || 1) : 1
    const cust = customerTotalOf(s) * m
    const con = contractorTotals(s).before * m
    net += cust - con
  }
  return round2(net)
}

/** صافي الكتاب بعد التصحيح — المبيت المكرر يُحذف من كل صف مطابق فقط */
function bookNetAfter(rows: any[], matchedIds: Set<string>): number {
  let net = 0
  for (const s of rows) {
    const m = s.perTruckPricing ? Math.max(1, Number(s.truckCount ?? 1) || 1) : 1
    const cust = customerTotalOf(s) * m
    const con = (matchedIds.has(s.id) ? contractorTotals(s).after : contractorTotals(s).before) * m
    net += cust - con
  }
  return round2(net)
}

/**
 * فحص قيد التسليم المرحّل لكل شحنة مطابقة: هل دائن مقاولو النقل (2102) يساوي
 * الإجمالي المصحح؟ المتوقع: نعم أصلًا — القيود ترحّل نولون المقاول فقط ولم ترحّل المبيت.
 * إن وُجد قيد يحمل المبلغ المكرر يُصحَّح بقيد عكسي صريح يُشير لرقم القيد الأصلي
 * (لا تعديل ولا حذف للقيد الأصلي أبدًا).
 */
async function checkDeliveryJournals(tx: any, matched: any[]): Promise<Array<{
  shipmentNo: string | null
  entryNo: string | null
  cr2102: number
  correctedContractorTotal: number
  correctedContractorFreight: number
  matchesFreight: boolean
  matchesTotal: boolean
  needsCorrection: boolean
}>> {
  const contractorsAcc = await tx.account.findUnique({ where: { code: '2102' }, select: { id: true } })
  const results: any[] = []
  for (const s of matched) {
    const je = await getActiveDeliveryJournal(tx, s.id)
    const totals = contractorTotals(s)
    let cr2102 = 0
    let entryNo: string | null = null
    if (je && contractorsAcc) {
      const full = await tx.journalEntry.findUnique({ where: { id: je.id }, include: { lines: true } })
      entryNo = full?.entryNo ?? null
      cr2102 = round2((full?.lines ?? [])
        .filter((l: any) => l.accountId === contractorsAcc.id && l.credit > 0)
        .reduce((a: number, l: any) => a + l.credit, 0))
    }
    const matchesFreight = round2(cr2102) === round2(Number(s.totalSuppliers ?? 0))
    const matchesTotal = round2(cr2102) === totals.after
    // القيد يحمل المبلغ المكرر فقط لو دائنه تجاوز الإجمالي المصحح (المبيت مضاف فوق النولون مرة ثانية)
    const needsCorrection = round2(cr2102) > totals.after
    results.push({
      shipmentNo: s.shipmentNo,
      entryNo,
      cr2102,
      correctedContractorTotal: totals.after,
      correctedContractorFreight: round2(Number(s.totalSuppliers ?? 0)),
      matchesFreight,
      matchesTotal,
      needsCorrection,
    })
    // تصحيح صريح عند الحاجة فقط — قيد تصحيح يُشير لرقم القيد الأصلي (الأصل لا يُمس)
    if (needsCorrection && je && contractorsAcc) {
      const diff = round2(cr2102 - totals.after)
      const expenseAcc = await tx.account.findUnique({ where: { code: '5101' }, select: { id: true } })
      await tx.journalEntry.create({
        data: {
          description: `قيد تصحيح مبيت مكرر للشحنة ${s.shipmentNo ?? ''} — عكس الجزء المكرر ${diff} من القيد ${entryNo ?? ''} (${REASON})`,
          reference: s.shipmentNo,
          sourceType: 'repair_duplicated_overnight',
          sourceId: s.id,
          status: 'posted',
          totalDebit: diff,
          totalCredit: diff,
          lines: {
            create: [
              { accountId: contractorsAcc.id, debit: diff, credit: 0, description: `خفض مستحقات المقاول — مبيت مكرر الشحنة ${s.shipmentNo ?? ''} (القيد الأصلي ${entryNo ?? ''})`, partyId: s.contractorId, shipmentId: s.id },
              ...(expenseAcc ? [{ accountId: expenseAcc.id, debit: 0, credit: diff, description: `خفض تكلفة النقل — مبيت مكرر الشحنة ${s.shipmentNo ?? ''}`, partyId: s.contractorId, shipmentId: s.id }] : []),
            ],
          },
        } as any,
      })
    }
  }
  return results
}

export async function POST(req: Request) {
  return handle(async () => {
    await ensureSeeded()
    const user = await requirePerm(req, 'prices.view')
    const b = await readBody(req)
    const mode = String(b?.mode ?? 'preview')

    // القاعدة على كل الشحنات — لا يُلمس أي صف يخفق فيها
    const all = await db.shipment.findMany({ orderBy: { shipmentNo: 'asc' } })
    const matched = all.filter((s) => matchesRule(s))
    const matchedIds = new Set(matched.map((s) => s.id))

    const netBeforeAll = bookNet(all)
    const netAfterAll = bookNetAfter(all, matchedIds)
    // صافي الكتاب بدون الصفوف التجريبية (نفس أساس إجماليات صفحة الشحنات بعد استبعادها)
    const realRows = all.filter((s) => !s.isTest)
    const netBeforeReal = bookNet(realRows)
    const netAfterReal = bookNetAfter(realRows, matchedIds)

    const rows = matched.map((s) => {
      const totals = contractorTotals(s)
      const cust = customerTotalOf(s)
      return {
        id: s.id,
        shipmentNo: s.shipmentNo,
        contractorFreight: round2(Number(s.totalSuppliers ?? 0)),
        duplicatedOvernight: round2(Number(s.overnight ?? 0)),
        contractorTotalBefore: totals.before,
        contractorTotalAfter: totals.after,
        customerTotal: cust,
        netBefore: round2(cust - totals.before),
        netAfter: round2(cust - totals.after),
      }
    })

    if (mode !== 'apply') {
      return {
        mode: 'preview',
        rule: 'overnight > 0 و overnightCustomer = 0 و (totalSuppliers − overnight) ≥ (freightTotal − 1)',
        count: matched.length,
        expectedCount: 14,
        countMatches: matched.length === 14,
        rows,
        bookNet: { before: netBeforeAll, after: netAfterAll },
        bookNetExcludingTestRows: { before: netBeforeReal, after: netAfterReal },
        note: matched.length === 14
          ? 'القاعدة تطابق 14 شحنة بالضبط — جاهز للتطبيق بعد التأكيد'
          : 'تحذير: القاعدة لا تطابق 14 شحنة — التطبيق موقوف وراجع القائمة',
      }
    }

    // ── التطبيق: إجراء صريح بشرط أن تطابق القاعدة 14 بالضبط ──
    if (matched.length !== 14) {
      throw new ApiError(409, `القاعدة تطابق ${matched.length} شحنة وليست 14 — التطبيق موقوف، راجع القائمة المطابقة أولًا`)
    }

    const result = await db.$transaction(async (tx) => {
      const applied: any[] = []
      for (const s of matched) {
        const totals = contractorTotals(s)
        const oldValue = round2(Number(s.overnight ?? 0))
        // التغيير نفسه: مبيت المقاول ← 0 فقط، ولا يُمس أي حقل آخر
        await tx.shipment.update({ where: { id: s.id }, data: { overnight: 0 } })
        // تدقيق لكل شحنة: رقم الشحنة، الحقل، القيمة القديمة، الجديدة، المستخدم، الوقت، السبب
        await logAudit(tx, {
          action: 'repair_duplicated_overnight',
          entity: 'shipment',
          entityId: s.id,
          notes: `إصلاح مبيت مقاول مكرر للشحنة ${s.shipmentNo ?? ''}: الحقل «مبيت المقاول (overnight)» من ${oldValue} إلى 0 — ${REASON} — إجمالي المقاول ${totals.before} ← ${totals.after}`,
          user: { userId: user.userId, username: user.username },
          before: { shipmentNo: s.shipmentNo, field: 'overnight', value: oldValue, contractorTotal: totals.before },
          after: { shipmentNo: s.shipmentNo, field: 'overnight', value: 0, contractorTotal: totals.after },
        })
        applied.push({
          shipmentNo: s.shipmentNo,
          field: 'overnight',
          oldValue,
          newValue: 0,
          contractorTotalBefore: totals.before,
          contractorTotalAfter: totals.after,
        })
      }
      // فحص قيود التسليم المرحّلة لكل شحنة (دائن 2102 مقابل الإجمالي المصحح)
      const journalChecks = await checkDeliveryJournals(tx, matched)
      return { applied, journalChecks }
    })

    return {
      mode: 'apply',
      appliedCount: result.applied.length,
      applied: result.applied,
      journalChecks: result.journalChecks,
      bookNet: { before: netBeforeAll, after: netAfterAll },
      bookNetExcludingTestRows: { before: netBeforeReal, after: netAfterReal },
      reason: REASON,
    }
  })
}
