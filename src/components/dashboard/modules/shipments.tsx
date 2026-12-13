'use client'

import * as React from 'react'
import useSWR from 'swr'
import { Plus, PackageSearch, Filter, X, Search, Printer, ArrowLeft, ArrowUp, ArrowDown, ArrowUpDown, Trash2, FileSpreadsheet, CheckSquare, Layers, Banknote, Link2, Truck, Pencil, AlertTriangle, HandCoins, TrendingUp, Settings2, Eye, EyeOff, Check, Wrench, ClipboardList } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { WaybillPrint } from '../waybill-print'
import { DataTablePagination } from '../data-table-pagination'
import { fetcher } from '@/lib/api'
import { apiPostSync as apiPost, apiPatchSync as apiPatch, apiDeleteSync as apiDelete } from '@/lib/sync'
import { downloadFile } from '@/lib/download'
import { fmtNum, fmtDate, fmtDateTime } from '@/lib/format'
import { useToast } from '@/hooks/use-toast'
import { useLookup } from '@/lib/lookups'
import { cn } from '@/lib/utils'
import { useAuth, useCanExtras, useCanPrices, useShipmentCols } from '../auth-provider'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { bus, BUS_EVENTS, consumeIntent } from '@/lib/bus'
import { CustomerCombobox } from '../customer-combobox'
// كتالوج آلة حالات الشحنة الصارمة — مصدر واحد للخادم والواجهة
import {
  SHIPMENT_STATUSES,
  allowedShipmentTransitions,
  canTransitionShipment,
  isShipmentStoppedNextDay,
  isTerminalShipmentStatus,
  shipmentStatusDef,
  shipmentStatusLabel,
} from '@/lib/shipment-catalog'

interface PartyLite { id: string; name: string }
interface Shipment {
  id: string; shipmentNo: string | null; billNo: string | null; deliveryNumber: string | null;
  policyQty: number | null; customerId: string | null; customer: PartyLite | null;
  contractorId: string | null; contractor: PartyLite | null;
  branchId: string | null; branch: PartyLite | null;
  recipientName: string | null; destination: string | null; destinationEn: string | null;
  routeCode: string | null; loadType: string | null;
  // حقول شيت التوزيع اليومي: Ship Part + عدد الشاحنات + العامل
  shipPart: string | null; truckCount: number | null; worker: string | null;
  ton15: number | null; ton3: number | null; m6: number | null;
  // صفوف الشاحنات (نوع + عدد) كـ JSON — الأنواع الديناميكية من جدول TruckType
  truckRows?: string | null;
  freightCost: number | null; freightTotal: number | null; salePrice: number | null;
  customerPay: number | null; totalSuppliers: number | null;
  aging: number | null; overnight: number | null; returns: number | null; transfer: number | null; drop: number | null;
  // بنود العميل (إيراد) — تسعير مزدوج
  agingCustomer: number | null; overnightCustomer: number | null; transferCustomer: number | null; dropCustomer: number | null;
  commission: number | null; commissionCustomer: number | null;
  status: string; collectionStatus: string;
  // محسوبة على الخادم (مُبوَّبة وفق صلاحيات الأعمدة) — تعاد للصف حتى لو خُفيت حقولها الأصلية
  margin?: number | null; grand?: number | null; contractorTotal?: number | null; tripMargin?: number | null;
  // نموذج الشحنة الجديد + صف التجريبي
  perTruckPricing?: boolean; isTest?: boolean;
  // قاعدة «بتقف تاني يوم» — يحسبها الخادم لكل صف (تاريخ أقدم من اليوم ولم تُحمّل)
  stopped?: boolean;
  date: string | null; date2: string | null; notes: string | null;
}

interface ShipmentsTotals {
  shipments: number; pieces: number;
  notLoaded: number; loaded: number; stopped: number;
  mabeit: number; taateeq: number; postponed: number; returned: number; delivered: number;
  aging: number | null; overnight: number | null; transfer: number | null; drop: number | null; commission: number | null;
  agingCustomer: number | null; overnightCustomer: number | null; transferCustomer: number | null; dropCustomer: number | null; commissionCustomer: number | null;
  freight: number | null; suppliers: number | null; margin: number | null; grand: number | null;
  contractorTotal: number | null; tripMargin: number | null;
}

interface ShipmentsResponse { items: Shipment[]; total: number; page: number; totalPages: number; totals?: ShipmentsTotals }

// قوائم الحقول القابلة للتعديل — متوافقة مع القائمة البيضاء على الخادم (PATCH /api/shipments/{id})
const SHIPMENT_EDIT_TEXT_FIELDS = [
  'billNo', 'recipientName', 'deliveryPhones', 'destination', 'destinationEn', 'routeCode',
  'loadType', 'customerId', 'contractorId', 'branchId', 'warehouseId', 'notes', 'vehicleNo', 'shipToParty', 'shipPart', 'worker',
] as const
const SHIPMENT_EDIT_NUM_FIELDS = [
  'freightCost', 'freightTotal', 'totalSuppliers', 'salePrice', 'customerPay',
  'aging', 'overnight', 'returns', 'transfer', 'other', 'drop',
  'agingCustomer', 'overnightCustomer', 'transferCustomer', 'dropCustomer',
  'commission', 'commissionCustomer',
  'ton15', 'ton3', 'm6', 'truckCount', 'policyQty',
] as const
// الحقول التشغيلية (كميات لا مبالغ) — متاحة لكل من يملك صلاحية التعديل بغضّ النظر عن صلاحية الأسعار
const SHIPMENT_EDIT_COUNT_FIELDS = ['policyQty', 'truckCount'] as const

// خريطة أسماء عربية للحقول الرقمية — تُستخدم في رسائل التحقق بدل المفاتيح الإنجليزية
// (كانت الرسالة تظهر مثل «القيمة في «ton15»» — غير مفهومة للمستخدم)
const NUM_FIELD_LABELS: Record<string, string> = {
  freightCost: 'تكلفة النولون', freightTotal: 'سعر النولون للعميل', totalSuppliers: 'سعر النولون للمقاول',
  salePrice: 'سعر البيع', customerPay: 'مدفوع من العميل', aging: 'تعتيق', overnight: 'مبيت',
  returns: 'مرتجعات', transfer: 'تحويلة', other: 'أخرى', drop: 'دروب',
  agingCustomer: 'تعتيق العميل', overnightCustomer: 'مبيت العميل',
  transferCustomer: 'تحويلة العميل', dropCustomer: 'دروب العميل',
  commission: 'عمولة المقاول', commissionCustomer: 'عمولة العميل',
  ton15: 'شاحنات 1.5 طن', ton3: 'شاحنات 3 طن', m6: 'شاحنات 6 متر',
  truckCount: 'عدد الشاحنات', policyQty: 'عدد القطع',
}

// رأس عمود قابل للترتيب — نقرة تُبدّل تصاعدي/تنازلي، والسهم على العمود النشط فقط.
// الترتيب نفسه على الخادم (sort/dir) بعد الفلترة وقبل الترقيم — على القيمة الرقمية الخام
function SortHeader({ label, k, sortKey, sortDir, onSort, className, title }: { label: string; k: string; sortKey: string; sortDir: 'asc' | 'desc'; onSort: (k: string) => void; className?: string; title?: string }) {
  const active = sortKey === k
  return (
    <th scope="col" aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('font-medium px-4 py-3', className)}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cn('inline-flex items-center gap-1 transition-colors hover:text-foreground', active && 'text-foreground font-semibold')}
        title={title ?? `ترتيب حسب ${label}`}
        aria-label={`ترتيب حسب ${label}`}
      >
        <span>{label}</span>
        {active
          ? (sortDir === 'asc' ? <ArrowUp className="size-3 shrink-0" aria-hidden="true" /> : <ArrowDown className="size-3 shrink-0" aria-hidden="true" />)
          : <ArrowUpDown className="size-3 shrink-0 opacity-30" aria-hidden="true" />}
      </button>
    </th>
  )
}

// تحقق موحّد من الأرقام السالبة — يعيد أول رسالة خطأ أو '' إذا سليم (نفس قائمة الخادم)
function firstNegativeError(v: Record<string, any>): string {
  for (const k of SHIPMENT_EDIT_NUM_FIELDS) {
    if (v[k] === '' || v[k] == null) continue
    const n = Number(v[k])
    if (Number.isFinite(n) && n < 0) return `القيمة في «${NUM_FIELD_LABELS[k] ?? k}» لا يمكن أن تكون سالبة — أدخل رقمًا صحيحًا`
  }
  return ''
}

// تاريخ اليوم بتوقيت الجهاز المحلي (بدل UTC) — يمنع انحراف الشحنة ليوم سابق في ساعات الصباح
// (toISOString كان يعطي يوم أمس لمن يسجل شحنة بعد منتصف الليل وقبل ٢ ص/٣ ص صيفًا)
function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// تحقق تاريخ الشحنة — لا تاريخ مستقبلي ولا أقدم من سنة (نفس قاعدة الخادم، بتوقيت الجهاز)
// يعيد رسالة الخطأ العربية أو '' إذا كان التاريخ سليمًا — الفارغ مسموح (الخادم يعيّن اليوم)
function shipmentDateError(dateStr: string): string {
  const s = String(dateStr ?? '').trim().slice(0, 10)
  if (!s) return ''
  if (isNaN(new Date(s + 'T00:00:00').getTime())) return 'تاريخ الشحنة غير صالح — اختر تاريخًا صحيحًا'
  const n = new Date()
  const today = localDateStr(n)
  const oneYearAgo = localDateStr(new Date(n.getFullYear() - 1, n.getMonth(), n.getDate()))
  if (s > today) return 'تاريخ الشحنة لا يمكن أن يكون في المستقبل — اختر اليوم أو تاريخًا ماضيًا خلال سنة'
  if (s < oneYearAgo) return 'تاريخ الشحنة لا يمكن أن يكون أقدم من سنة — صحّح التاريخ قبل الحفظ'
  return ''
}

// نموذج الإنشاء الفارغ — الحالة تُفرض دائمًا من الخادم (جديدة)
function emptyCreateForm(): any {
  return {
    deliveryNumber: '', recipientName: '', destination: '', destinationEn: '', loadType: '', customerId: '', contractorId: '',
    branchId: '', warehouseId: '', date: localDateStr(), shipPart: '', worker: '',
    truckCount: '', ton15: '', ton3: '', m6: '',
    freightCost: '', freightTotal: '', totalSuppliers: '', notes: '',
    salePrice: '', customerPay: '', aging: '', overnight: '', returns: '', transfer: '', other: '', drop: '',
    agingCustomer: '', overnightCustomer: '', transferCustomer: '', dropCustomer: '',
    commission: '', commissionCustomer: '',
    policyQty: '',
  }
}

// =========================================================================
// قسم الشاحنات الديناميكي — صفوف (نوع + عدد + إزالة) والأنواع تُقرأ حيًّا من
// جدول TruckType في قاعدة البيانات (إضافة/تسمية/حذف/إخفاء من زر الترس في القسم).
// التوافق مع البيانات القديمة: الأنواع الأصلية الثلاثة مرتبطة بأعمدة المقاسات
// (1.5 طن → ton15، 3 طن → ton3، 6 متر → m6) فتُملأ في أعمدتها عند الحفظ وتبقى
// التقارير القديمة تعمل، وكل الصفوف تُخزَّن JSON في الشحنة (نوع + عدد) فتعمل
// الأنواع الجديدة دون أي تعديل على المخطط.
// =========================================================================
interface TruckTypeInfo {
  id: string; name: string; legacyField: string | null; active: boolean; usedCount: number
}
type TruckRow = { typeId: string; count: string; name?: string }

const TRUCK_TYPES_URL = '/api/truck-types'
// أعمدة المقاسات القديمة — تُملأ من الصفوف المرتبطة بها فقط (توافق التقارير القديمة)
const TRUCK_LEGACY_FIELDS = ['ton15', 'ton3', 'm6'] as const

// C — دمج حقلَي نوع الحمولة ونوع الشاحنة: النوع واحد من قائمة أنواع الشاحنات،
// ونوع الحمولة (loadType) يُشتق من النوع المختار تلقائيًا فتبقى التقارير والفلاتر
// القديمة التي تقرأ loadType تعمل دون حقل ثانٍ في النموذج
function loadTypeFromTruckType(t?: { legacyField?: string | null } | null): string {
  if (t?.legacyField === 'ton15') return '1.5TON'
  if (t?.legacyField === 'ton3') return '3TON'
  if (t?.legacyField === 'm6') return '6M'
  return ''
}

// قائمة الأنواع من الخادم — مشتركة بين نماذج الإنشاء/التعديل وإدارة الأنواع
// (كاش SWR واحد: أي تعديل من نافذة الإدارة ينعكس حيًّا في كل الصفوف المفتوحة)
function useTruckTypes() {
  const { data, error, isLoading, mutate } = useSWR<{ items: TruckTypeInfo[] }>(TRUCK_TYPES_URL, fetcher, { revalidateOnFocus: false })
  return { types: data?.items ?? [], ready: !isLoading && !!data, error, mutate }
}

function truckTypesById(types: TruckTypeInfo[]) {
  return new Map(types.map((t) => [t.id, t]))
}

// أول نوع متاح غير مُختار في الصفوف الحالية — لمنع تكرار نفس النوع
// (المخفي لا يُعرض للإضافة الجديدة، لكنه يبقى ظاهرًا لو اختير سابقًا في الصفوف)
function firstFreeTruckType(rows: TruckRow[], types: TruckTypeInfo[]): TruckTypeInfo | null {
  const used = new Set(rows.map((r) => r.typeId))
  return types.find((t) => t.active && !used.has(t.id)) ?? null
}

// صفوف افتراضية لنموذج الإنشاء — صف واحد بأول نوع متاح وبدون عدد
function defaultTruckRows(types: TruckTypeInfo[]): TruckRow[] {
  const t = firstFreeTruckType([], types)
  return t ? [{ typeId: t.id, count: '', name: t.name }] : []
}

// تحويل الصفوف الديناميكية إلى الحقول المخزنة — يُستدعى عند كل تغيير
// عدد الشاحنات = مجموع أعداد الصفوف (تلقائي) + JSON الصفوف + الأعمدة القديمة للأنواع الأصلية
function truckRowsToFields(rows: TruckRow[], types: TruckTypeInfo[]) {
  const byId = truckTypesById(types)
  const get = (lf: string) => {
    const r = rows.find((x) => byId.get(x.typeId)?.legacyField === lf)
    return r && Number(r.count) > 0 ? r.count : ''
  }
  const valid = rows.filter((r) => byId.has(r.typeId) && Number(r.count) > 0)
  const sum = valid.reduce((a, r) => a + (Number(r.count) || 0), 0)
  return {
    ton15: get('ton15'),
    ton3: get('ton3'),
    m6: get('m6'),
    truckCount: sum > 0 ? String(sum) : '',
    // صفوف النقلة (نوع + عدد) — JSON يتيح أي نوع جديد دون تعديل المخطط،
    // واسم النوع يُحفظ معه احتياطًا للعرض حتى لو تغيرت القائمة لاحقًا
    truckRows: JSON.stringify(valid.map((r) => ({ typeId: r.typeId, name: byId.get(r.typeId)?.name ?? r.name ?? '', count: Number(r.count) }))),
  }
}

// بناء الصفوف من شحنة محفوظة (نافذة التعديل):
// 1) JSON الصفوف المخزن (الشحنات المحفوظة بالقسم الديناميكي) — نوع + عدد كما حُفظت بالضبط
// 2) الشحنات القديمة — تُشتق من أعمدة المقاسات عبر ربط الأنواع الأصلية فتظهر كما هي
function truckRowsFromShipment(s: any, types: TruckTypeInfo[]): TruckRow[] {
  let rows: TruckRow[] = []
  let fromJson = false
  if (s?.truckRows) {
    try {
      const parsed = JSON.parse(String(s.truckRows))
      if (Array.isArray(parsed) && parsed.length) {
        rows = parsed
          .map((r: any) => ({ typeId: String(r?.typeId ?? ''), count: String(r?.count ?? ''), name: String(r?.name ?? '') }))
          .filter((r: TruckRow) => r.typeId)
        if (rows.length) fromJson = true
      }
    } catch { /* JSON غير صالح — اقرأ من الأعمدة القديمة */ }
  }
  if (!fromJson) {
    rows = []
    for (const lf of TRUCK_LEGACY_FIELDS) {
      const v = Number(s?.[lf] ?? 0)
      if (v > 0) {
        const t = types.find((x) => x.legacyField === lf)
        if (t) rows.push({ typeId: t.id, count: String(v), name: t.name })
      }
    }
    if (rows.length === 0) return defaultTruckRows(types)
  }
  // A2 — الكمية المحفوظة (truckCount) هي المرجع: نافذة التعديل تُعبّأ من السجل المحفوظ،
  // فلو اختلفت كمية الصف الواحد في JSON عن الكمية المحفوظة تُعبّأ من الكمية المحفوظة
  // (كان سبب فتح شحنة محفوظة بكمية 1 بعدد 2 في النافذة)
  if (rows.length === 1) {
    const savedQty = Number(s?.truckCount)
    if (Number.isFinite(savedQty) && savedQty > 0) rows[0] = { ...rows[0], count: String(savedQty) }
  }
  return rows
}

// نص توزيع الشاحنات للعرض في تفاصيل النقلة — من JSON الصفوف إن وُجد (بأسماء حية
// من قائمة الأنواع، والاسم المخزن احتياطًا إن حُذف النوع من القائمة) — أو null
// للشحنات القديمة فتُعرض بتوزيع المقاسات القديم كما هو تمامًا
function shipmentTruckBreakdown(s: any, types: TruckTypeInfo[]): string | null {
  if (!s?.truckRows) return null
  try {
    const parsed = JSON.parse(String(s.truckRows))
    if (Array.isArray(parsed) && parsed.length) {
      const byId = truckTypesById(types)
      // A1 — المضاعِف يُقرأ من الكمية المحفوظة (truckCount) لا من JSON الستال:
      // نقلة نوع واحد × عدد = «الاسم ×العدد»، وكمية 1 تظهر الاسم فقط (بلا ×1)
      if (parsed.length === 1) {
        const first = parsed[0]
        const name = byId.get(String(first?.typeId))?.name ?? String(first?.name ?? 'شاحنة')
        const qty = Number(s?.truckCount) || Number(first?.count) || 1
        return qty > 1 ? `${name} ×${fmtNum(qty)}` : name
      }
      return parsed.map((r: any) => {
        const name = byId.get(String(r?.typeId))?.name ?? String(r?.name ?? 'شاحنة')
        return `${name} ×${fmtNum(Number(r?.count) || 0)}`
      }).join('، ')
    }
  } catch { /* تجاهل */ }
  return null
}

// اسم نوع الشاحنة لعمود الجدول — أول صف من JSON المخزن (الاسم الحي أو المخزن احتياطًا)،
// وللشحنات القديمة بلا JSON تُشتق من أعمدة المقاسات ثم من نوع الحمولة المحفوظ
// (ترحيل العرض للقائمة المدموجة دون إعادة كتابة أي قيمة محفوظة)
function shipmentTruckTypeName(s: any, types: TruckTypeInfo[]): string {
  if (s?.truckRows) {
    try {
      const parsed = JSON.parse(String(s.truckRows))
      if (Array.isArray(parsed) && parsed.length) {
        const byId = truckTypesById(types)
        const first = parsed[0]
        return byId.get(String(first?.typeId))?.name ?? String(first?.name ?? '')
      }
    } catch { /* تجاهل */ }
  }
  if (Number(s?.ton15 ?? 0) > 0) return 'شاحنة 1.5 طن'
  if (Number(s?.ton3 ?? 0) > 0) return 'شاحنة 3 طن'
  if (Number(s?.m6 ?? 0) > 0) return 'شاحنة 6 متر'
  // ترحيل العرض: الشحنات القديمة بنوع الحمولة فقط تُعرض بنوعها من القائمة المدموجة
  if (s?.loadType === '1.5TON') return 'شاحنة 1.5 طن'
  if (s?.loadType === '3TON') return 'شاحنة 3 طن'
  if (s?.loadType === '6M') return 'شاحنة 6 متر'
  return ''
}

// =========================================================================
// إدارة أنواع الشاحنات — إضافة (الاسم فقط) / تغيير الاسم / الحذف / الإخفاء.
// القاعدة: النوع المستخدم في شحنات محفوظة لا يُحذف — تظهر رسالة واضحة مع عدد
// الشحنات وخيار «إخفاء بدلًا من الحذف» (يختفي من قوائم الاختيار فقط وتبقى
// الشحنات القديمة تعرضه كما هو). التغييرات تنعكس حيًّا في كل الصفوف المفتوحة.
// =========================================================================
function TruckTypesManageDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { toast } = useToast()
  const { confirm: confirmDialog, confirmDelete } = useConfirm()
  const { types, ready, mutate } = useTruckTypes()
  const [newName, setNewName] = React.useState('')
  const [adding, setAdding] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editName, setEditName] = React.useState('')
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const addType = async () => {
    const name = newName.trim()
    if (!name || adding) return
    setAdding(true)
    try {
      await apiPost(TRUCK_TYPES_URL, { name })
      toast({ title: `تمت إضافة النوع «${name}» — ظهر في قوائم الاختيار فورًا` })
      setNewName('')
      mutate()
    } catch (e: any) {
      toast({ title: 'تعذّرت إضافة النوع', description: e.message, variant: 'destructive' })
    } finally { setAdding(false) }
  }

  const saveRename = async () => {
    if (!editingId) return
    const name = editName.trim()
    if (!name || busyId === editingId) return
    setBusyId(editingId)
    try {
      await apiPatch(`${TRUCK_TYPES_URL}/${editingId}`, { name })
      toast({ title: 'تم تغيير الاسم — ظهر في كل الشحنات التي تستخدمه' })
      setEditingId(null)
      mutate()
    } catch (e: any) {
      toast({ title: 'تعذّر تغيير الاسم', description: e.message, variant: 'destructive' })
    } finally { setBusyId(null) }
  }

  const toggleHidden = async (t: TruckTypeInfo) => {
    if (busyId === t.id) return
    setBusyId(t.id)
    try {
      await apiPatch(`${TRUCK_TYPES_URL}/${t.id}`, { active: !t.active })
      toast({ title: t.active ? `تم إخفاء «${t.name}» — اختفى من قوائم الاختيار فقط` : `تم إظهار «${t.name}» في قوائم الاختيار` })
      mutate()
    } catch (e: any) {
      toast({ title: 'تعذّر تنفيذ العملية', description: e.message, variant: 'destructive' })
    } finally { setBusyId(null) }
  }

  const removeType = async (t: TruckTypeInfo) => {
    // النوع المستخدم في شحنات محفوظة لا يُحذف — رسالة واضحة + عرض إخفائه بدلًا من الحذف
    if (t.usedCount > 0) {
      const ok = await confirmDialog({
        title: 'لا يمكن حذف هذا النوع',
        message: `النوع «${t.name}» مستخدم في ${t.usedCount} شحنة محفوظة، وحذفه يفسد عرض الشحنات القديمة.\nيمكنك إخفاؤه بدلًا من حذفه — سيختفي من قوائم الاختيار فقط وتبقى الشحنات القديمة تعرضه كما هو.`,
        confirmText: 'إخفاء بدلًا من الحذف',
        variant: 'warning',
      })
      if (!ok) return
      await toggleHidden(t)
      return
    }
    const ok = await confirmDelete({
      title: 'حذف نوع شاحنة',
      message: `حذف النوع «${t.name}» نهائيًا؟ لم يُستخدم في أي شحنة محفوظة.`,
    })
    if (!ok) return
    setBusyId(t.id)
    try {
      await apiDelete(`${TRUCK_TYPES_URL}/${t.id}`)
      toast({ title: `تم حذف النوع «${t.name}»` })
      mutate()
    } catch (e: any) {
      // احتياطي: الخادم يرفض حذف النوع المستخدم برسالة عربية واضحة
      toast({ title: 'تعذّر حذف النوع', description: e.message, variant: 'destructive' })
    } finally { setBusyId(null) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>إدارة أنواع الشاحنات</DialogTitle>
          <DialogDescription>
            أضف نوعًا جديدًا أو عدّل الأسماء — القائمة تُقرأ حيًّا في كل صفوف الشاحنات. النوع المستخدم في شحنات محفوظة يمكن تغيير اسمه أو إخفاؤه لكن لا يُحذف حفاظًا على الشحنات القديمة.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {/* إضافة نوع جديد — الاسم فقط */}
          <div className="flex items-center gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addType() } }}
              placeholder="اسم النوع الجديد — مثال: شاحنة 10 طن"
              className="h-11 min-h-[44px] text-sm rounded-[8px]"
              aria-label="اسم النوع الجديد"
            />
            <Button onClick={addType} disabled={adding || !newName.trim()} className="h-11 min-h-[44px] shrink-0">
              <Plus className="size-4" /> إضافة
            </Button>
          </div>
          {/* القائمة — نشطة + مخفية */}
          <div className="rounded-lg border border-border/60 max-h-72 overflow-y-auto">
            {!ready && <div className="p-3 text-xs text-muted-foreground">جاري التحميل...</div>}
            {ready && types.length === 0 && <div className="p-3 text-xs text-muted-foreground">لا توجد أنواع — أضف أول نوع بالأعلى</div>}
            {types.map((t) => (
              <div key={t.id} className="flex items-center gap-2 px-3 py-2 border-b last:border-0">
                {editingId === t.id ? (
                  <>
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveRename() } }}
                      className="h-11 min-h-[44px] text-sm rounded-[8px] flex-1 min-w-0"
                      aria-label="اسم النوع"
                      autoFocus
                    />
                    <Button type="button" variant="outline" size="icon" className="h-11 w-11 min-h-[44px] shrink-0" title="حفظ الاسم" aria-label="حفظ الاسم" disabled={busyId === t.id || !editName.trim()} onClick={saveRename}>
                      <Check className="size-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-11 w-11 min-h-[44px] shrink-0" title="إلغاء" aria-label="إلغاء التعديل" onClick={() => setEditingId(null)}>
                      <X className="size-4" />
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate-1">{t.name}</div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        {!t.active && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60">مخفي</Badge>
                        )}
                        {t.usedCount > 0 ? (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">مستخدم في {t.usedCount} شحنة</Badge>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">غير مستخدم</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button type="button" variant="ghost" size="icon" className="h-11 w-11 min-h-[44px]" title="تغيير الاسم" aria-label={`تغيير اسم ${t.name}`} onClick={() => { setEditingId(t.id); setEditName(t.name) }}>
                        <Pencil className="size-4" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="h-11 w-11 min-h-[44px]" title={t.active ? 'إخفاء من قوائم الاختيار' : 'إظهار في قوائم الاختيار'} aria-label={t.active ? `إخفاء ${t.name}` : `إظهار ${t.name}`} disabled={busyId === t.id} onClick={() => toggleHidden(t)}>
                        {t.active ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="h-11 w-11 min-h-[44px] text-destructive hover:text-destructive hover:bg-destructive/10" title={t.usedCount > 0 ? 'مستخدم في شحنات — سيُعرض إخفاؤه بدلًا من الحذف' : 'حذف النوع'} aria-label={`حذف ${t.name}`} disabled={busyId === t.id} onClick={() => removeType(t)}>
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            الأنواع المخفية تختفي من قوائم الاختيار فقط وتبقى ظاهرة في الشحنات القديمة المسجَّلة بها. الأنواع الأصلية الثلاثة مرتبطة بأعمدة التقارير القديمة فتُملأ فيها عند الحفظ.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>إغلاق</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// =========================================================================
// قسم الشاحنة الواحدة — نموذج الشحنة: نوع شاحنة واحد + عدد عربيات (الإنشاء والتعديل).
// النوع من إدارة أنواع الشاحنات (القائمة نفسها)، والعدد يدوي (افتراضي 1، أدنى 1).
// عدد الشاحنات المعروض = عدد العربيات نفسه (تلقائي). المبالغ تُسجَّل لـ عربة واحدة
// والإجماليات تُحسب = عدد العربيات × قيمة العربة (يظهر في صندوق الإجماليات بالأسفل).
// =========================================================================
function SingleTruckSection({ typeId, count, onTypeChange, onCountChange, types, typesReady, onManage, canManage }: {
  typeId: string
  count: string
  onTypeChange: (id: string, name: string) => void
  onCountChange: (count: string) => void
  types: TruckTypeInfo[]
  typesReady: boolean
  onManage: () => void
  canManage: boolean
}) {
  // خيارات الاختيار: الأنواع النشطة + النوع المختار حاليًا (يبقى ظاهرًا لو صار مخفيًا)
  const options = types.filter((t) => t.active || t.id === typeId)
  const n = Math.max(1, Number(count) || 1)
  return (
    <div className="sm:col-span-2">
      <div className="rounded-lg border border-muted-foreground/30 bg-muted/30 p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Truck className="size-4" />
            الشاحنة
          </div>
          {canManage && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 min-h-[44px]"
              title="إدارة أنواع الشاحنات"
              aria-label="إدارة أنواع الشاحنات"
              onClick={onManage}
            >
              <Settings2 className="size-4" />
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium block">نوع الشاحنة</label>
            <Select
              value={typeId}
              onValueChange={(val) => {
                const t = types.find((x) => x.id === val)
                onTypeChange(val, t?.name ?? '')
              }}
            >
              <SelectTrigger className="h-11 min-h-[44px] w-full text-sm rounded-[8px]">
                <SelectValue placeholder={typesReady ? 'اختر نوع الشاحنة...' : 'جاري التحميل...'} />
              </SelectTrigger>
              <SelectContent>
                {options.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                ))}
                {/* نوع مختار لم يعد في القائمة — يظهر كما هو */}
                {typeId && !options.some((t) => t.id === typeId) && (
                  <SelectItem value={typeId}>{types.find((t) => t.id === typeId)?.name ?? 'نوع غير متوفر'}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium block">عدد العربيات</label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="1"
              value={count}
              onChange={(e) => onCountChange(e.target.value)}
              className="tnum h-11 min-h-[44px] w-full text-sm rounded-[8px]"
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-muted-foreground/20 text-xs">
          <span className="text-muted-foreground">عدد الشاحنات — إجمالي تلقائي</span>
          <b className="tnum num-ltr text-foreground">{fmtNum(n)} شاحنة</b>
        </div>
      </div>
    </div>
  )
}

// =========================================================================
// F — إصلاح لمرة واحدة: المبيت المكرر على جانب المقاول (14 شحنة).
// يعمل على مرحلتين إلزاميتين: معاينة (قائمة المطابقين قبل/بعد + صافي الكتاب)
// ثم تطبيق فقط عند التأكيد الصريح — ولا يعمل عند كل حفظ ولا يلمس صفًا يخفق في القاعدة.
// =========================================================================
interface RepairRow {
  id: string; shipmentNo: string | null
  contractorFreight: number; duplicatedOvernight: number
  contractorTotalBefore: number; contractorTotalAfter: number
  customerTotal: number; netBefore: number; netAfter: number
}
interface RepairPreview {
  count: number; expectedCount: number; countMatches: boolean; rows: RepairRow[]
  bookNet: { before: number; after: number }
  bookNetExcludingTestRows: { before: number; after: number }
  note: string
}
interface RepairResult {
  appliedCount: number
  applied: Array<{ shipmentNo: string | null; field: string; oldValue: number; newValue: number; contractorTotalBefore: number; contractorTotalAfter: number }>
  journalChecks: Array<{ shipmentNo: string | null; entryNo: string | null; cr2102: number; correctedContractorTotal: number; correctedContractorFreight: number; matchesFreight: boolean; matchesTotal: boolean; needsCorrection: boolean }>
  bookNet: { before: number; after: number }
  bookNetExcludingTestRows: { before: number; after: number }
}

function RepairDupOvernightDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const { toast } = useToast()
  const { confirm: confirmDialog } = useConfirm()
  const [preview, setPreview] = React.useState<RepairPreview | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [result, setResult] = React.useState<RepairResult | null>(null)
  const [err, setErr] = React.useState('')

  React.useEffect(() => {
    if (!open) { setPreview(null); setResult(null); setErr(''); return }
    setLoading(true)
    apiPost('/api/shipments/repair-duplicated-overnight', { mode: 'preview' })
      .then((res: any) => setPreview(res))
      .catch((e: any) => setErr(e?.message ?? 'خطأ غير متوقع'))
      .finally(() => setLoading(false))
  }, [open])

  const apply = async () => {
    if (!preview?.countMatches) return
    const ok = await confirmDialog({
      title: 'تأكيد إصلاح المبيت المكرر',
      message: `سيتم تصفير «مبيت المقاول» في ${preview.count} شحنة مطابقة للقاعدة فقط (${preview.rows.map((r) => r.shipmentNo).slice(0, 4).join('، ')}${preview.rows.length > 4 ? ' وغيرها' : ''}) مع تسجيل تدقيق لكل شحنة. لا يتغير أي حقل آخر. متابعة؟`,
      variant: 'primary',
      confirmText: 'تطبيق الإصلاح',
    })
    if (!ok) return
    setApplying(true); setErr('')
    try {
      const res = await apiPost('/api/shipments/repair-duplicated-overnight', { mode: 'apply' })
      setResult(res)
      toast({ title: `تم إصلاح ${res.appliedCount} شحنة`, description: 'صافي الكتاب تحدّث وفق الأرقام المعروضة' })
      onDone()
    } catch (e: any) {
      setErr(e?.message ?? 'خطأ غير متوقع')
    } finally { setApplying(false) }
  }

  const fmt = (n: number) => fmtNum(Math.round(n * 100) / 100)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Wrench className="size-4" /> إصلاح المبيت المكرر على جانب المقاول</DialogTitle>
          <DialogDescription>
            القاعدة: مبيت المقاول &gt; 0 ومبيت العميل = 0 و (نولون المقاول − المبيت) ≥ نولون العميل − 1.
            الإصلاح يصفّر «مبيت المقاول» فقط في الشحنات المطابقة — لا يتغير أي حقل آخر.
          </DialogDescription>
        </DialogHeader>
        {err && <div className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">{err}</div>}
        {loading && <Skeleton className="h-40 rounded-xl" />}
        {!loading && preview && !result && (
          <div className="space-y-3">
            <div className={cn('rounded-lg px-3 py-2 text-xs font-bold border', preview.countMatches ? 'bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-300' : 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-950/30 dark:border-amber-900/50 dark:text-amber-300')}>
              القاعدة تطابق <b className="tnum">{preview.count}</b> شحنة {preview.countMatches ? '— مطابق تمامًا للعدد المتوقع 14، جاهز للتطبيق بعد التأكيد' : '— لا تطابق 14! التطبيق موقوف، راجع القائمة'}
            </div>
            <div className="rounded-lg border border-border overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/60">
                    <th className="px-2 py-2 text-right">الشحنة</th>
                    <th className="px-2 py-2 text-left">نولون المقاول</th>
                    <th className="px-2 py-2 text-left">المبيت المكرر</th>
                    <th className="px-2 py-2 text-left">إجمالي المقاول قبل</th>
                    <th className="px-2 py-2 text-left">إجمالي المقاول بعد</th>
                    <th className="px-2 py-2 text-left">الصافي قبل</th>
                    <th className="px-2 py-2 text-left">الصافي بعد</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.id} className="border-t border-border/60">
                      <td className="px-2 py-1.5 font-mono font-bold">{r.shipmentNo}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr">{fmt(r.contractorFreight)}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr text-rose-700 dark:text-rose-400">{fmt(r.duplicatedOvernight)}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr">{fmt(r.contractorTotalBefore)}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr font-bold">{fmt(r.contractorTotalAfter)}</td>
                      <td className={cn('px-2 py-1.5 text-left tnum num-ltr', r.netBefore >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmt(r.netBefore)}</td>
                      <td className={cn('px-2 py-1.5 text-left tnum num-ltr font-bold', r.netAfter >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmt(r.netAfter)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-muted/50 border border-border/60 px-3 py-2">
                <div className="text-muted-foreground">صافي الكتاب قبل ← بعد (كل الصفوف)</div>
                <div className="font-bold tnum num-ltr mt-0.5">{fmt(preview.bookNet.before)} ← {fmt(preview.bookNet.after)}</div>
              </div>
              <div className="rounded-lg bg-muted/50 border border-border/60 px-3 py-2">
                <div className="text-muted-foreground">صافي الكتاب قبل ← بعد (بدون الصفوف التجريبية)</div>
                <div className="font-bold tnum num-ltr mt-0.5">{fmt(preview.bookNetExcludingTestRows.before)} ← {fmt(preview.bookNetExcludingTestRows.after)}</div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button>
              <Button onClick={apply} disabled={!preview.countMatches || applying}>{applying ? 'جاري التطبيق...' : 'تطبيق الإصلاح'}</Button>
            </DialogFooter>
          </div>
        )}
        {!loading && result && (
          <div className="space-y-3">
            <div className="rounded-lg bg-emerald-50 border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-300">
              تم تصفير «مبيت المقاول» في <b className="tnum">{result.appliedCount}</b> شحنة — صافي الكتاب: {fmt(result.bookNet.before)} ← {fmt(result.bookNet.after)} (بدون التجريبية: {fmt(result.bookNetExcludingTestRows.before)} ← {fmt(result.bookNetExcludingTestRows.after)})
            </div>
            <div className="rounded-lg border border-border overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/60">
                    <th className="px-2 py-2 text-right">الشحنة</th>
                    <th className="px-2 py-2 text-right">قيد التسليم</th>
                    <th className="px-2 py-2 text-left">دائن 2102</th>
                    <th className="px-2 py-2 text-left">الإجمالي المصحح</th>
                    <th className="px-2 py-2 text-right">النتيجة</th>
                  </tr>
                </thead>
                <tbody>
                  {result.journalChecks.map((c, i) => (
                    <tr key={i} className="border-t border-border/60">
                      <td className="px-2 py-1.5 font-mono font-bold">{c.shipmentNo}</td>
                      <td className="px-2 py-1.5 font-mono">{c.entryNo ?? '—'}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr">{fmt(c.cr2102)}</td>
                      <td className="px-2 py-1.5 text-left tnum num-ltr">{fmt(c.correctedContractorTotal)}</td>
                      <td className="px-2 py-1.5 text-right">
                        {c.needsCorrection
                          ? <span className="text-amber-700 dark:text-amber-400">مكرر — قيد تصحيح</span>
                          : c.matchesTotal
                            ? <span className="text-emerald-700 dark:text-emerald-400">مطابق تمامًا</span>
                            : c.matchesFreight
                              ? <span className="text-emerald-700 dark:text-emerald-400">مطابق نولون المقاول (البنود الأخرى بغير قيد تسليم)</span>
                              : <span className="text-rose-700 dark:text-rose-400">غير مطابق</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[11px] text-muted-foreground">كل تغيير مُسجَّل في سجل التدقيق برقم الشحنة والحقل والقيمة القديمة/الجديدة والمستخدم والوقت والسبب — قابل للتتبع.</div>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>إغلاق</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function ShipmentsModule() {
  const { toast } = useToast()
  const { has } = useAuth()
  // صلاحية الأسعار — تتحكم في أداة الإصلاح الإدارية وبعض أزرار التفاصيل
  const canPrices = useCanPrices()
  // رؤية مستقلة لكل عمود في جدول الشحنات — يتحكم فيها المدير من شاشة الصلاحيات
  const cols = useShipmentCols()
  // أنواع الشاحنات — تُقرأ حيًّا لعمود «نوع الشاحنة» في الجدول (الاسم الحي من القائمة)
  const { types: listTruckTypes } = useTruckTypes()
  const { confirm: confirmDialog } = useConfirm()
  // Dynamic shipment status options from the lookup table
  const { items: statusItems } = useLookup('shipment_status')
  const STATUS_OPTIONS = statusItems.map((i) => ({ value: i.key, label: i.label, tone: i.tone }))
  const STATUS_LABEL: Record<string, { label: string; tone: string }> = Object.fromEntries(
    statusItems.map((i) => [i.key, { label: i.label, tone: i.tone || '' }]),
  )
  const [q, setQ] = React.useState('')
  const [status, setStatus] = React.useState<string>('all')
  // F — نافذة إصلاح المبيت المكرر (لمرة واحدة — معاينة ثم تطبيق بالتأكيد)
  const [repairOpen, setRepairOpen] = React.useState(false)
  // تقارير جودة البيانات — الشحنات متعددة الشاحنات + التواريخ غير الصالحة (مراجعة يدوية)
  const [dqOpen, setDqOpen] = React.useState(false)
  const [destination, setDestination] = React.useState<string>('all')
  const [contractor, setContractor] = React.useState<string>('all')
  const [province, setProvince] = React.useState<string>('all')
  // فلاتر جدول الصباح: يوم محدد + الشحنات المتوقفة (بتقف تاني يوم)
  const [dateFilter, setDateFilter] = React.useState<string>('')
  const [stoppedOnly, setStoppedOnly] = React.useState<boolean>(false)
  const [page, setPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(10) // rows-per-page selectable from the unified pagination bar
  // ترتيب الأعمدة — على الخادم بعد الفلترة وقبل الترقيم (sort/dir)؛ نقرة رأس العمود تُبدّل الاتجاه
  const [sortKey, setSortKey] = React.useState<string>('')
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('asc')
  const [debouncedQ, setDebouncedQ] = React.useState('')
  const [showFilters, setShowFilters] = React.useState(false)
  const [addOpen, setAddOpen] = React.useState(false)
  const [selected, setSelected] = React.useState<string | null>(null)
  // bulk selection + actions
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  // حالة كل شحنة محددة وقت التحديد — لحساب تقاطع الانتقالات المسموحة في التغيير الجماعي
  const [selectedStatuses, setSelectedStatuses] = React.useState<Map<string, string>>(new Map())
  const [bulkActionOpen, setBulkActionOpen] = React.useState<null | 'status' | 'assign'>(null)
  const [bulkStatus, setBulkStatus] = React.useState('')
  const [bulkContractor, setBulkContractor] = React.useState('')
  const [bulkNotes, setBulkNotes] = React.useState('')
  // waybill print target
  const [waybillShipment, setWaybillShipment] = React.useState<any>(null)
  // حماية من الضغط المكرر أثناء التنفيذ الجماعي (منع طلبات مزدوجة)
  const [bulkLoading, setBulkLoading] = React.useState(false)

  React.useEffect(() => { const t = setTimeout(() => { setDebouncedQ(q); setPage(1) }, 350); return () => clearTimeout(t) }, [q])

  // تبديل الترتيب: عمود جديد يبدأ تصاعديًا، ونفس العمود يقلب الاتجاه — مع العودة للصفحة الأولى
  const toggleSort = (k: string) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(k); setSortDir('asc') }
    setPage(1)
  }

  // زر «تسجيل شحنة جديدة» السريع في الرئيسية — يفتح نافذة الإنشاء جاهزة مباشرة
  React.useEffect(() => {
    const open = () => { if (has('shipments.create')) setAddOpen(true) }
    if (consumeIntent() === BUS_EVENTS.OPEN_SHIPMENT_CREATE) open()
    return bus.on(BUS_EVENTS.OPEN_SHIPMENT_CREATE, open)
  }, [])

  const params = new URLSearchParams()
  if (debouncedQ) params.set('q', debouncedQ)
  if (status !== 'all') params.set('status', status)
  if (destination !== 'all') params.set('destination', destination)
  if (contractor !== 'all') params.set('contractor', contractor)
  if (province !== 'all') params.set('province', province)
  if (dateFilter) params.set('date', dateFilter)
  if (stoppedOnly) params.set('stopped', '1')
  if (sortKey) { params.set('sort', sortKey); params.set('dir', sortDir) }
  params.set('page', String(page))
  params.set('pageSize', String(pageSize))
  const { data, error, isLoading, mutate } = useSWR<ShipmentsResponse>(`/api/shipments?${params.toString()}`, fetcher, { keepPreviousData: true, refreshInterval: 30000 })
  const totals = data?.totals

  // Load filter options (destinations + contractors + provinces) — derive from stats endpoint
  const { data: stats } = useSWR<{ destinations: { name: string }[]; codings?: { name: string }[] }>('/api/stats', fetcher)
  const { data: contractorsRes } = useSWR<{ items: any[] }>('/api/parties?type=contractor', fetcher)
  const destinations = stats?.destinations.map((d) => d.name) ?? []
  const contractorsList = contractorsRes?.items ?? []
  // المحافظات تُشتق من كود الخط (routeCode) — أول كلمة منه — لأن الخادم يفلتر المحافظة على routeCode
  // (اشتقاقها من أول كلمة الوجهة كان ينتج فلاتر بلا نتائج: وجهات مثل «العبور» تتبع خط «القاهرة 1»)
  const provinces = React.useMemo(() => {
    const set = new Set<string>()
    for (const c of stats?.codings ?? []) {
      const first = String(c?.name ?? '').trim().split(/\s+/)[0]
      if (first && first !== '-') set.add(first)
    }
    return Array.from(set).sort()
  }, [stats])

  const hasFilters = debouncedQ || status !== 'all' || destination !== 'all' || contractor !== 'all' || province !== 'all' || !!dateFilter || stoppedOnly
  // عدد الفلاتر النشطة — شارة على زر التصفية تلفت النظر لوجود فلترة مطبّقة واللوحة مغلقة
  const activeFilterCount = [
    !!debouncedQ, status !== 'all', destination !== 'all', contractor !== 'all', province !== 'all', !!dateFilter, stoppedOnly,
  ].filter(Boolean).length

  // عدد أعمدة جدول سطح المكتب (يُستخدم في colSpan للهياكل/الفراغ)
  // محسوب من رؤية الأعمدة الفعلية (cols.count يشمل عمود التحديد + كل الأعمدة الظاهرة)
  const colCount = cols.count

  // شريط الإجراءات: إعادة جدولة شحنة متوقفة (بتقف تاني يوم) لليوم — تفرخ تحميلها
  const [reschedulingId, setReschedulingId] = React.useState<string | null>(null)
  const reschedule = async (id: string) => {
    const ok = await confirmDialog({
      title: 'إعادة جدولة الشحنة لليوم',
      message: 'هيتم تحديث تاريخ الشحنة لليوم وإلغاء الإيقاف (بتقف تاني يوم) — وبكدا تتسمح بالتحميل النهارده. متابعة؟',
      variant: 'primary',
      confirmText: 'جدولة لليوم',
    })
    if (!ok) return
    setReschedulingId(id)
    try {
      await apiPost(`/api/shipments/${id}/reschedule`, {})
      toast({ title: 'تمت إعادة الجدولة لليوم — الشحنة مسموح تحميلها' })
      mutate()
    } catch (e: any) {
      toast({ title: 'تعذّرت إعادة الجدولة', description: e.message, variant: 'destructive' })
    } finally { setReschedulingId(null) }
  }

  // ---- bulk selection helpers ----
  const pageItems = data?.items ?? []
  const pageIds = pageItems.map((s) => s.id)
  const allOnPageSelected = pageItems.length > 0 && pageIds.every((id) => selectedIds.has(id))
  const someSelected = pageIds.some((id) => selectedIds.has(id))
  const toggleAll = () => {
    if (allOnPageSelected) {
      setSelectedIds((prev) => { const next = new Set(prev); for (const id of pageIds) next.delete(id); return next })
      setSelectedStatuses((prev) => { const next = new Map(prev); for (const id of pageIds) next.delete(id); return next })
    } else {
      setSelectedIds((prev) => { const next = new Set(prev); for (const id of pageIds) next.add(id); return next })
      setSelectedStatuses((prev) => { const next = new Map(prev); for (const s of pageItems) next.set(s.id, s.status); return next })
    }
  }
  const toggleOne = (id: string, status?: string) => {
    if (selectedIds.has(id)) {
      setSelectedIds((prev) => { const next = new Set(prev); next.delete(id); return next })
      setSelectedStatuses((prev) => { const next = new Map(prev); next.delete(id); return next })
    } else {
      setSelectedIds((prev) => { const next = new Set(prev); next.add(id); return next })
      if (status) setSelectedStatuses((prev) => { const next = new Map(prev); next.set(id, status); return next })
    }
  }
  const clearSelection = () => { setSelectedIds(new Set()); setSelectedStatuses(new Map()) }

  // الانتقالات المسموحة المشتركة بين كل الشحنات المحددة (تقاطع آلة الحالات الصارمة)
  const bulkAllowedOptions = React.useMemo(() => {
    if (bulkActionOpen !== 'status' || selectedIds.size === 0) return []
    const ids = Array.from(selectedIds)
    return SHIPMENT_STATUSES.filter((s) => ids.every((id) => canTransitionShipment(selectedStatuses.get(id), s.key)))
  }, [bulkActionOpen, selectedIds, selectedStatuses])
  // تقاطع فارغ = لا يمكن تطبيق انتقال موحّد على التحديد الحالي
  const bulkBlocked = bulkActionOpen === 'status' && selectedIds.size > 0 && bulkAllowedOptions.length === 0

  const runBulkStatus = async () => {
    if (!bulkStatus || selectedIds.size === 0 || bulkBlocked) return
    // تأكيد قبل التغيير الجماعي للحالة — تشغيلية جوهرية (primary)
    const targetLabel = STATUS_LABEL[bulkStatus]?.label ?? shipmentStatusLabel(bulkStatus)
    const ok = await confirmDialog({
      title: 'تغيير حالة الشحنات المحددة',
      message: `سيتم تغيير حالة ${selectedIds.size} شحنة إلى «${targetLabel}». هل تريد المتابعة؟`,
      variant: 'primary',
      confirmText: 'تغيير الحالة',
    })
    if (!ok) return
    if (bulkLoading) return
    setBulkLoading(true)
    const ids = Array.from(selectedIds)
    try {
      // الخادم يفرض آلة الحالات لكل شحنة ويعيد نتيجة لكل معرف
      const res = await apiPost('/api/shipments/bulk/status', { ids, status: bulkStatus, notes: bulkNotes })
      const total = Number(res?.total ?? ids.length)
      const count = Number(res?.count ?? 0)
      const failures = (Array.isArray(res?.results) ? res.results : []).filter((r: any) => !r?.ok)
      toast({
        title: `نجح ${fmtNum(count)} من ${fmtNum(total)}`,
        description: failures.length ? failures.slice(0, 2).map((f: any) => f.reason).filter(Boolean).join(' • ') : undefined,
        variant: count === 0 ? 'destructive' : 'default',
      })
      setBulkActionOpen(null); setBulkStatus(''); setBulkNotes('')
      if (failures.length) {
        // إبقاء الشحنات التي فشلت محددة لإعادة المحاولة بحالة أخرى
        const failedIds: string[] = failures.map((f: any) => f.id)
        setSelectedIds(new Set(failedIds))
        setSelectedStatuses((prev) => {
          const next = new Map<string, string>()
          for (const fid of failedIds) { const st = prev.get(fid); if (st) next.set(fid, st) }
          return next
        })
      } else clearSelection()
      mutate()
    } catch (e: any) { toast({ title: 'خطأ', description: e.message, variant: 'destructive' }) }
    finally { setBulkLoading(false) }
  }

  const runBulkAssign = async () => {
    if (!bulkContractor || selectedIds.size === 0 || bulkLoading) return
    // تأكيد قبل الإسناد الجماعي — العملية نقل مستحقات مالية (عكس وإعادة إثبات القيود)
    const contractorName = contractorsList.find((c) => c.id === bulkContractor)?.name ?? 'المقاول المختار'
    const ok = await confirmDialog({
      title: 'إسناد الشحنات لمقاول',
      message: `سيتم إسناد ${selectedIds.size} شحنة إلى «${contractorName}» — والشحنات المُرحّلة قيودها ستُعكس وتُعاد إثباتها على المقاول الجديد تلقائيًا (نقل المستحقات). متابعة؟`,
      variant: 'primary',
      confirmText: 'إسناد',
    })
    if (!ok) return
    setBulkLoading(true)
    const ids = Array.from(selectedIds)
    try {
      const res = await apiPost('/api/shipments/bulk/assign', { ids, contractorId: bulkContractor })
      toast({ title: `تم إسناد ${fmtNum(res?.count ?? ids.length)} من ${fmtNum(res?.total ?? ids.length)} شحنة للمقاول` })
      setBulkActionOpen(null); setBulkContractor(''); clearSelection(); mutate()
    } catch (e: any) { toast({ title: 'خطأ', description: e.message, variant: 'destructive' }) }
    finally { setBulkLoading(false) }
  }

  // ---- تصدير Excel احترافي — يُولَّد على الخادم بنفس الفلاتر والصلاحيات ----
  // شريط عنوان + فلاتر موصوفة + ملخص أرقام الشاشة + شارات حالة ملوّنة + إجماليات
  const [exporting, setExporting] = React.useState(false)
  const exportShipments = async () => {
    if (!pageItems.length) {
      toast({ title: 'لا توجد بيانات للتصدير' })
      return
    }
    if (exporting) return
    setExporting(true)
    try {
      const qs = new URLSearchParams(params.toString())
      qs.delete('page'); qs.delete('pageSize')
      await downloadFile(`/api/shipments/export?${qs.toString()}`, `تقرير الشحنات ${localDateStr()}.xlsx`)
      toast({ title: 'تم التصدير — ملف Excel منسّق وجاهز للإرسال', description: 'الأعمدة وفق صلاحياتك، والحالات ملوّنة كما في الشاشة' })
    } catch (e: any) {
      toast({ title: 'تعذّر التصدير', description: e.message, variant: 'destructive' })
    } finally { setExporting(false) }
  }

  if (selected) return <ShipmentDetail id={selected} onBack={() => setSelected(null)} onChanged={() => mutate()} />

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row gap-2 print:hidden">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground shrink-0" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث برقم الشحنة/العميل/الوجهة/الهاتف..." className="pr-9 min-w-0" aria-label="بحث في الشحنات" />
          {q && <button onClick={() => setQ('')} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground shrink-0"><X className="size-4" /></button>}
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant={showFilters ? 'default' : 'outline'} onClick={() => setShowFilters((v) => !v)} className="flex-1 sm:flex-none min-h-[40px]">
            <Filter className="size-4" /> تصفية
            {activeFilterCount > 0 && !showFilters && (
              <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-primary-foreground text-primary text-[10px] font-bold tnum" title="فلاتر مطبّقة">
                {activeFilterCount}
              </span>
            )}
          </Button>
          {has('shipments.export') && (
            <Button variant="outline" onClick={exportShipments} className="flex-1 sm:flex-none min-h-[40px]" disabled={!pageItems.length || exporting}>
              <FileSpreadsheet className="size-4" /> <span className="hidden sm:inline">{exporting ? 'جاري التصدير...' : 'تصدير Excel'}</span>
            </Button>
          )}
          {/* F — إصلاح المبيت المكرر: أداة إدارية لمرة واحدة (معاينة ← تأكيد ← تطبيق) */}
          {canPrices && (
            <Button variant="outline" onClick={() => setRepairOpen(true)} className="flex-1 sm:flex-none min-h-[40px]" title="إصلاح المبيت المكرر على جانب المقاول (14 شحنة) — معاينة ثم تطبيق بالتأكيد">
              <Wrench className="size-4" /> <span className="hidden sm:inline">إصلاح المبيت المكرر</span>
            </Button>
          )}
          {/* تقارير جودة البيانات — الشحنات المحفوظة بأكثر من نوع شاحنة + التواريخ غير الصالحة
              (مستقبلي أو أقدم من سنة) — مراجعة وتصحيح يدوي، لا تصحيح تلقائي */}
          <Button
            variant="outline"
            onClick={() => setDqOpen(true)}
            className="flex-1 sm:flex-none min-h-[40px]"
            title="الشحنات المحفوظة بأكثر من نوع شاحنة + الشحنات بتاريخ مستقبلي أو أقدم من سنة — مراجعة وتصحيح يدوي"
          >
            <ClipboardList className="size-4" /> <span className="hidden sm:inline">جودة البيانات</span>
          </Button>
          <Button onClick={() => setAddOpen(true)} className="flex-1 sm:flex-none min-h-[40px]">
            <Plus className="size-4" /> <span className="hidden sm:inline">شحنة جديدة</span><span className="sm:hidden">جديد</span>
          </Button>
        </div>
      </div>

      {/* خطأ التحميل — يميّز فشل الشبكة عن غياب البيانات (كان يظهر كأنه «لا توجد شحنات») */}
      {error && !data && (
        <Card className="border-destructive/40 bg-destructive/5 print:hidden">
          <CardContent className="p-4 flex flex-wrap items-center gap-3">
            <AlertTriangle className="size-5 text-destructive shrink-0" />
            <div className="flex-1 min-w-[200px] text-sm">
              <b>تعذّر تحميل الشحنات.</b>{error?.message ? ` (${error.message})` : ''} تأكد من الاتصال ثم أعد المحاولة.
            </div>
            <Button variant="outline" size="sm" onClick={() => mutate()} className="min-h-[40px]">إعادة المحاولة</Button>
          </CardContent>
        </Card>
      )}

      {/* Bulk selection action bar */}
      {selectedIds.size > 0 && (
        <Card className="border-primary/40 bg-primary/5 print:hidden">
          <CardContent className="p-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium tnum">{selectedIds.size} شحنة محددة</span>
            <Button variant="ghost" size="sm" onClick={clearSelection} className="text-muted-foreground"><X className="size-3.5" /> إلغاء التحديد</Button>
            <div className="flex-1" />
            {has('shipments.status') && (
              <Button variant="outline" size="sm" className="min-h-[40px]" onClick={() => {
                // تحديث الحالات المحفوظة من آخر استجابة — منع حساب التقاطع من لقطة قديمة (تحديث تلقائي كل 30 ثانية)
                setSelectedStatuses((prev) => { const next = new Map(prev); for (const it of pageItems) if (next.has(it.id)) next.set(it.id, it.status); return next })
                setBulkStatus(''); setBulkActionOpen('status')
              }}>
                <CheckSquare className="size-3.5" /> تغيير الحالة دفعة
              </Button>
            )}
            {has('shipments.assign') && (
              <Button variant="outline" size="sm" className="min-h-[40px]" onClick={() => { setBulkContractor(''); setBulkActionOpen('assign') }}>
                <Truck className="size-3.5" /> إسناد لمقاول
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {showFilters && (
        <Card className="print:hidden">
          <CardContent className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1) }}>
              <SelectTrigger><SelectValue placeholder="الحالة" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل الحالات</SelectItem>
                {STATUS_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={destination} onValueChange={(v) => { setDestination(v); setPage(1) }}>
              <SelectTrigger><SelectValue placeholder="الوجهة" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل الوجهات</SelectItem>
                {destinations.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={contractor} onValueChange={(v) => { setContractor(v); setPage(1) }}>
              <SelectTrigger><SelectValue placeholder="المقاول" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل المقاولين</SelectItem>
                {contractorsList.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={province} onValueChange={(v) => { setProvince(v); setPage(1) }}>
              <SelectTrigger><SelectValue placeholder="المحافظة" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل المحافظات</SelectItem>
                {provinces.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
            <div>
              <label className="text-[11px] text-muted-foreground mb-1 block">جدول يوم محدد</label>
              <Input type="date" value={dateFilter} onChange={(e) => { setDateFilter(e.target.value); setPage(1) }} className="min-h-[40px]" />
            </div>
            <label className="flex items-center gap-2 text-sm rounded-md border border-border px-3 h-10 cursor-pointer hover:bg-muted/40 self-end">
              <input type="checkbox" checked={stoppedOnly} onChange={(e) => { setStoppedOnly(e.target.checked); setPage(1) }} className="size-4 accent-[hsl(var(--primary))]" />
              <span className="font-medium text-xs">المتوقفة فقط (بتقف تاني يوم)</span>
            </label>
            {hasFilters && <Button variant="ghost" onClick={() => { setQ(''); setStatus('all'); setDestination('all'); setContractor('all'); setProvince('all'); setDateFilter(''); setStoppedOnly(false); setPage(1) }} className="sm:col-span-2 lg:col-span-4 justify-start"><X className="size-4" /> مسح المرشحات</Button>}
          </CardContent>
        </Card>
      )}

      {/* لوحات الإجمالي — للعميل وللمقاول بالتفصيل (النولون + البنود) */}
      {totals && (cols.grand || cols.suppliers) && (totals.grand != null || totals.contractorTotal != null) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 print:hidden">
          {/* لوحة إجمالي العميل — النولون + بنود العميل (تعتيق/مبيت/تحويلة/دروب) */}
          {cols.grand && totals.grand != null && (
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
                  <HandCoins className="size-4" />
                  إجمالي العميل
                </div>
                <div className="text-lg font-bold text-primary tnum num-ltr">{fmtNum(totals.grand)} ج.م</div>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tnum">
                <div className="flex items-center justify-between"><span className="text-muted-foreground">نولون العميل</span><b className="num-ltr">{fmtNum(totals.freight ?? 0)}</b></div>
                {cols.customerExtras && <div className="flex items-center justify-between"><span className="text-muted-foreground">تعتيق العميل</span><b className="num-ltr">{fmtNum(totals.agingCustomer ?? 0)}</b></div>}
                {cols.customerExtras && <div className="flex items-center justify-between"><span className="text-muted-foreground">مبيت العميل</span><b className="num-ltr">{fmtNum(totals.overnightCustomer ?? 0)}</b></div>}
                {cols.customerExtras && <div className="flex items-center justify-between"><span className="text-muted-foreground">تحويلة العميل</span><b className="num-ltr">{fmtNum(totals.transferCustomer ?? 0)}</b></div>}
                {cols.customerExtras && <div className="flex items-center justify-between"><span className="text-muted-foreground">دروب العميل</span><b className="num-ltr">{fmtNum(totals.dropCustomer ?? 0)}</b></div>}
                {cols.customerExtras && <div className="flex items-center justify-between"><span className="text-muted-foreground">عمولة العميل</span><b className="num-ltr">{fmtNum(totals.commissionCustomer ?? 0)}</b></div>}
              </div>
              <div className="border-t border-primary/20 pt-1.5 text-[10px] text-muted-foreground">
                نولون العميل + بنود العميل الإضافية (تعتيق + مبيت + تحويلة + دروب + عمولة)
              </div>
            </div>
          )}
          {/* لوحة إجمالي المقاول — النولون + بنود المقاول (تعتيق/مبيت/تحويلة/دروب) */}
          {cols.suppliers && totals.contractorTotal != null && (
            <div className="rounded-2xl border border-muted-foreground/30 bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <Truck className="size-4" />
                  إجمالي المقاول
                </div>
                <div className="text-lg font-bold text-foreground tnum num-ltr">{fmtNum(totals.contractorTotal)} ج.م</div>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tnum">
                <div className="flex items-center justify-between"><span className="text-muted-foreground">نولون المقاول</span><b className="num-ltr">{fmtNum(totals.suppliers ?? 0)}</b></div>
                {cols.aging && <div className="flex items-center justify-between"><span className="text-muted-foreground">تعتيق المقاول</span><b className="num-ltr">{fmtNum(totals.aging ?? 0)}</b></div>}
                {cols.overnight && <div className="flex items-center justify-between"><span className="text-muted-foreground">مبيت المقاول</span><b className="num-ltr">{fmtNum(totals.overnight ?? 0)}</b></div>}
                {cols.transfer && <div className="flex items-center justify-between"><span className="text-muted-foreground">تحويلة المقاول</span><b className="num-ltr">{fmtNum(totals.transfer ?? 0)}</b></div>}
                {cols.drop && <div className="flex items-center justify-between"><span className="text-muted-foreground">دروب المقاول</span><b className="num-ltr">{fmtNum(totals.drop ?? 0)}</b></div>}
                {cols.drop && <div className="flex items-center justify-between"><span className="text-muted-foreground">عمولة المقاول</span><b className="num-ltr">{fmtNum(totals.commission ?? 0)}</b></div>}
              </div>
              <div className="border-t border-muted-foreground/20 pt-1.5 text-[10px] text-muted-foreground">
                نولون المقاول + بنود المقاول الإضافية (تعتيق + مبيت + تحويلة + دروب + عمولة)
              </div>
            </div>
          )}
          {/* لوحة المكسب — الفرق بين إجمالي العميل وإجمالي المقاول */}
          {cols.grand && cols.suppliers && totals.tripMargin != null && (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3 space-y-2 dark:border-emerald-900/50 dark:bg-emerald-950/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  <TrendingUp className="size-4" />
                  صافي مكسب النقلات
                </div>
                <div className={cn('text-lg font-bold tnum num-ltr', (totals.tripMargin ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmtNum(totals.tripMargin)} ج.م</div>
              </div>
              <div className="text-[11px] tnum text-muted-foreground leading-relaxed">
                إجمالي العميل <b className="text-primary num-ltr">{fmtNum(totals.grand ?? 0)}</b> − إجمالي المقاول <b className="text-foreground num-ltr">{fmtNum(totals.contractorTotal ?? 0)}</b> = <b className={cn('num-ltr', (totals.tripMargin ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmtNum(totals.tripMargin)}</b>
              </div>
            </div>
          )}
        </div>
      )}

      {/* شريط جدول الصباح — إحصاءات الحالة اليومية + الإجمالي النقلة */}
      {totals && (
        <div className="rounded-2xl border border-border bg-card elev-sm px-3 py-2.5 print:hidden">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="font-bold text-foreground">جدول الصباح:</span>
            <span className="tnum">الشحنات: <b className="text-foreground">{fmtNum(totals.shipments)}</b></span>
            {cols.pieces && <span className="tnum">القطع: <b className="text-foreground">{fmtNum(totals.pieces)}</b></span>}
            {cols.status && <>
              <span className="text-emerald-700 tnum dark:text-emerald-400">محمّلة: <b>{fmtNum(totals.loaded)}</b></span>
              <span className="text-amber-700 tnum dark:text-amber-400">مش محمّلة: <b>{fmtNum(totals.notLoaded)}</b></span>
              {totals.stopped > 0 && <button onClick={() => { setStoppedOnly(true); setPage(1) }} className="text-rose-700 tnum underline decoration-dotted underline-offset-2 dark:text-rose-400 hover:no-underline">متوقفة (بتقف تاني يوم): <b>{fmtNum(totals.stopped)}</b></button>}
              {totals.mabeit > 0 && <button onClick={() => { setStatus('mabeit'); setPage(1) }} className="text-amber-700 tnum underline decoration-dotted underline-offset-2 dark:text-amber-400 hover:no-underline">مبيت: <b>{fmtNum(totals.mabeit)}</b></button>}
              {totals.taateeq > 0 && <button onClick={() => { setStatus('taateeq'); setPage(1) }} className="text-sky-700 tnum underline decoration-dotted underline-offset-2 dark:text-sky-400 hover:no-underline">تعتيق: <b>{fmtNum(totals.taateeq)}</b></button>}
              {totals.postponed > 0 && <span className="text-yellow-700 tnum dark:text-yellow-400">مؤجلة: <b>{fmtNum(totals.postponed)}</b></span>}
              {totals.returned > 0 && <span className="text-rose-700 tnum dark:text-rose-400">مرتجعة: <b>{fmtNum(totals.returned)}</b></span>}
              {totals.delivered > 0 && <span className="text-emerald-700 tnum dark:text-emerald-400">مُسلّمة: <b>{fmtNum(totals.delivered)}</b></span>}
            </>}
          </div>
        </div>
      )}

      <div className="text-xs text-muted-foreground tnum print:hidden">إجمالي النتائج: <b className="text-foreground">{fmtNum(data?.total ?? 0)}</b></div>

      {/* Mobile (< md): card view */}
      {/* هيكل تحميل للموبايل — كان أول تحميل يظهر منطقة فارغة بلا أي مؤشر */}
      {isLoading && !data && (
        <div className="md:hidden space-y-2" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-2xl" />)}
        </div>
      )}
      {data && data.items.length > 0 && (
        <div className="md:hidden space-y-2 print:hidden">
          {data.items.map((s) => {
            const size = s.loadType === '1.5TON' ? '1.5ط' : s.loadType === '3TON' ? '3ط' : s.loadType === '6M' ? '6م' : '-'
            // B — نفس خلايا الجدول: القيم المضروبة حتى تجمع بطاقة الصف إلى صافيها
            const rowQty = s.perTruckPricing ? Math.max(1, Number(s.truckCount ?? 1) || 1) : 1
            const fq = (v: number | null | undefined) => (Number(v ?? 0) || 0) * rowQty
            // صافي الربح — من نفس إجماليات الخادم المضروبة (إجمالي العميل − إجمالي المقاول)
            const mGrand = s.grand != null ? Number(s.grand) : Math.round((((Number(s.freightTotal ?? s.freightCost ?? 0) || 0) + (Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0) + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0) + (Number(s.commissionCustomer ?? 0) || 0)) * rowQty) * 100) / 100
            const mCon = s.contractorTotal != null ? Number(s.contractorTotal) : Math.round((((Number(s.totalSuppliers ?? 0) || 0) + (Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0)) * rowQty) * 100) / 100
            const mNet = s.tripMargin != null ? Number(s.tripMargin) : Math.round((mGrand - mCon) * 100) / 100
            const sizeTone = s.loadType === '1.5TON' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
              : s.loadType === '3TON' ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300'
              : 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
            const sMeta = STATUS_LABEL[s.status] || { label: shipmentStatusLabel(s.status), tone: shipmentStatusDef(s.status)?.tone || '' }
            const isSel = selectedIds.has(s.id)
            return (
              <div
                key={s.id}
                className={cn('rounded-2xl border bg-card elev-sm p-3 transition-colors active:scale-[0.99] space-y-2', isSel ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40')}
              >
                {/* Title row: shipment no + status badge + checkbox */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleOne(s.id, s.status) }}
                      className={cn('shrink-0 mt-0.5 size-5 rounded-md border-2 flex items-center justify-center', isSel ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-300 dark:border-slate-600')}
                      aria-label="تحديد الشحنة"
                      role="checkbox"
                      aria-checked={isSel}
                    >
                      {isSel && <CheckSquare className="size-3.5" />}
                    </button>
                    <button onClick={() => setSelected(s.id)} className="min-w-0 flex-1 text-right">
                      {cols.shipmentNo && <div className="font-mono text-xs font-bold truncate-1">{s.shipmentNo}</div>}
                      {cols.shipmentNo && s.deliveryNumber && s.deliveryNumber !== s.shipmentNo && (
                        <div className="text-[10px] text-muted-foreground tnum truncate-1">ديليفري: {s.deliveryNumber}</div>
                      )}
                      {cols.customer && (
                        <div className="font-semibold text-sm truncate-1 mt-0.5" title={s.customer?.name || s.recipientName || ''}>
                          {s.customer?.name || s.recipientName || '-'}
                        </div>
                      )}
                      {cols.shipmentNo && s.billNo && <div className="text-[10px] text-muted-foreground tnum truncate-1">بوليصة: {s.billNo}</div>}
                    </button>
                  </div>
                  {cols.status && <Badge variant="outline" className={cn('max-w-[46%] shrink-0 justify-center text-center whitespace-normal leading-tight text-[11px] px-2 break-words', sMeta.tone)}>{sMeta.label}</Badge>}
                  {s.isTest && <Badge variant="outline" className="max-w-[46%] shrink-0 justify-center text-center whitespace-normal leading-tight text-[11px] px-2 font-bold break-words bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-600">تجريبية</Badge>}
                </div>
                {s.stopped && cols.status && (
                  <Badge variant="outline" className="w-full justify-center text-center whitespace-normal leading-tight font-bold bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-900/60">
                    بتقف تاني يوم — لم تُحمّل في يومها
                  </Badge>
                )}
                {/* Meta grid — كل حقل يُعرض فقط إذا كان عموده ظاهرًا */}
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 border-t border-border/60">
                  {cols.destination && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">الجهة</div>
                      <div className="text-xs font-medium truncate-1">{s.destination ?? '-'}</div>
                      {s.destinationEn && <div className="text-[10px] text-muted-foreground/80 truncate-1 num-ltr" dir="ltr">{s.destinationEn}</div>}
                    </div>
                  )}
                  {cols.pieces && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">القطع (كام قطعة)</div>
                      <div className="text-xs font-medium tnum num-ltr">{s.policyQty != null ? fmtNum(s.policyQty) : '-'}</div>
                    </div>
                  )}
                  {cols.loadType && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">أدوات التحميل</div>
                      <Badge variant="outline" className={cn('font-bold', sizeTone)}>{size}</Badge>
                    </div>
                  )}
                  {cols.loadType && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">نوع الشاحنة</div>
                      <div className="text-xs font-medium truncate-1">{shipmentTruckTypeName(s, listTruckTypes) || '-'}</div>
                    </div>
                  )}
                  {cols.loadType && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">عدد العربيات</div>
                      <div className="text-xs font-medium tnum num-ltr">{fmtNum(s.truckCount ?? 1)}</div>
                    </div>
                  )}
                  {cols.contractor && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">المقاول</div>
                      <div className="text-xs font-medium truncate-1">{s.contractor?.name ?? '-'}</div>
                    </div>
                  )}
                  {cols.date && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">التاريخ</div>
                      <div className="text-xs font-medium tnum truncate-1">{fmtDate(s.date)}</div>
                    </div>
                  )}
                  {/* بنود النقلة الإضافية — صلاحية العمود + shipments.extras.view */}
                  {cols.aging && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">تعتيق</div>
                      <div className="text-xs font-medium tnum num-ltr">{s.aging != null ? fmtNum(fq(s.aging)) : '-'}</div>
                    </div>
                  )}
                  {cols.overnight && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">مبيت</div>
                      <div className="text-xs font-medium tnum num-ltr">{s.overnight != null ? fmtNum(fq(s.overnight)) : '-'}</div>
                    </div>
                  )}
                  {cols.transfer && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">تحويلة</div>
                      <div className="text-xs font-medium tnum num-ltr">{s.transfer != null ? fmtNum(fq(s.transfer)) : '-'}</div>
                    </div>
                  )}
                  {cols.drop && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">دروب</div>
                      <div className="text-xs font-medium tnum num-ltr">{s.drop != null ? fmtNum(fq(s.drop)) : '-'}</div>
                    </div>
                  )}
                  {/* بنود العميل + بنود المقاول — مجموع لكل جهة */}
                  {cols.customerExtras && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">بنود العميل</div>
                      <div className="text-xs font-bold tnum num-ltr text-primary">
                        {(() => { const ce = fq((Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0) + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0) + (Number(s.commissionCustomer ?? 0) || 0)); return ce > 0 ? `${fmtNum(ce)} ج.م` : '-' })()}
                      </div>
                    </div>
                  )}
                  {cols.suppliers && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">بنود المقاول</div>
                      <div className="text-xs font-bold tnum num-ltr">
                        {(() => { const ce = fq((Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0)); return ce > 0 ? `${fmtNum(ce)} ج.م` : '-' })()}
                      </div>
                    </div>
                  )}
                  {/* المبالغ — صلاحية العمود + prices.view */}
                  {cols.freight && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">نولون العميل</div>
                      <div className="text-xs font-bold tnum num-ltr">{(s.freightTotal ?? s.freightCost) != null ? `${fmtNum(fq(s.freightTotal ?? s.freightCost))} ج.م` : '-'}</div>
                    </div>
                  )}
                  {cols.suppliers && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">نولون المقاول</div>
                      <div className="text-xs font-bold tnum num-ltr">{s.totalSuppliers != null ? `${fmtNum(fq(s.totalSuppliers))} ج.م` : '-'}</div>
                    </div>
                  )}
                  {/* إجمالي العميل لهذا الصف — نولون العميل + بنود العميل (إيراد) */}
                  {cols.grand && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">إجمالي العميل</div>
                      <div className="text-xs font-bold tnum num-ltr text-primary">
                        {fmtNum(s.grand ?? ((Number(s.freightTotal ?? s.freightCost ?? 0) || 0) + (Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0) + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0)))} ج.م
                      </div>
                    </div>
                  )}
                  {/* إجمالي المقاول لهذا الصف — نولون المقاول + بنود المقاول (تكلفة) */}
                  {cols.suppliers && (
                    <div className="min-w-0">
                      <div className="text-[10px] text-muted-foreground/70">إجمالي المقاول</div>
                      <div className="text-xs font-bold tnum num-ltr">
                        {(() => {
                          const conTotal = s.contractorTotal ?? ((Number(s.totalSuppliers ?? 0) || 0) + (Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0))
                          return conTotal > 0 ? `${fmtNum(conTotal)} ج.م` : '-'
                        })()}
                      </div>
                    </div>
                  )}
                </div>
                {/* صافي الربح — نفس رقم الخادم مع الحسبة الظاهرة «إجمالي العميل − إجمالي المقاول» — لا إجمالي صامت */}
                {cols.margin && (
                  <div className="rounded-lg border border-primary/25 bg-primary/5 px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold">صافي الربح (إجمالي العميل − إجمالي المقاول)</div>
                      <div className="text-[10px] text-muted-foreground tnum num-ltr">{fmtNum(mGrand)} − {fmtNum(mCon)}</div>
                    </div>
                    <span className={cn('text-sm font-bold tnum num-ltr shrink-0', mNet >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmtNum(mNet)} ج.م</span>
                  </div>
                )}
                {/* ذيل البطاقة: أزرار الإجراءات بحجم مناسب للمس */}
                {cols.actions && (
                  <div className="flex items-center gap-2 pt-2 border-t border-border/60">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 min-h-[40px]"
                      onClick={() => setSelected(s.id)}
                    >
                      <PackageSearch className="size-4" /> عرض التفاصيل
                    </Button>
                    {has('shipments.print') && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-h-[40px]"
                        onClick={() => setWaybillShipment(s)}
                      >
                        <Printer className="size-4" /> بوليصة
                      </Button>
                    )}
                  </div>
                )}
                {s.stopped && has('shipments.edit') && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full min-h-[40px] font-bold text-rose-700 border-rose-300 hover:bg-rose-50 dark:text-rose-300 dark:border-rose-900/60 dark:hover:bg-rose-950/40"
                    disabled={reschedulingId === s.id}
                    onClick={() => reschedule(s.id)}
                  >
                    جدولة لليوم — إلغاء الإيقاف
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Desktop (md+): table view */}
      <Card className="gap-0 overflow-hidden py-0 hidden md:block print:hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full table-fixed text-sm text-right" style={{ minWidth: cols.count >= 14 ? 1880 : 1280 }}>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="font-medium px-2 py-3 text-center w-12 print:hidden">
                  <button onClick={toggleAll} aria-label="تحديد الكل" role="checkbox" aria-checked={allOnPageSelected} className={cn('inline-flex items-center justify-center size-5 rounded-md border-2', allOnPageSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-300 dark:border-slate-600')}>
                    {allOnPageSelected && <CheckSquare className="size-3.5" />}
                  </button>
                </th>
                {cols.shipmentNo && <SortHeader label="رقم الشحنة" k="shipmentNo" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-center w-28" />}
                {cols.customer && <SortHeader label="العميل / المستلم" k="customer" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="w-48 whitespace-nowrap" title="العميل / المستلم" />}
                {cols.destination && <th scope="col" className="font-medium px-4 py-3 w-36">الجهة</th>}
                {cols.pieces && <th scope="col" className="font-medium px-4 py-3 text-center w-20" title="كام قطعة">القطع</th>}
                {cols.loadType && <th scope="col" className="font-medium px-4 py-3 text-center w-24" title="أدوات التحميل / نوع الحمولة">أدوات التحميل</th>}
                {cols.loadType && <SortHeader label="نوع الشاحنة" k="truckType" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-center w-28" title="نوع الشاحنة" />}
                {cols.loadType && <SortHeader label="عدد العربيات" k="truckCount" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-center w-20" title="عدد العربيات" />}
                {cols.contractor && <SortHeader label="المقاول" k="contractor" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="w-28" />}
                {cols.date && <SortHeader label="التاريخ" k="date" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-center w-28" />}
                {cols.status && <SortHeader label="الحالة" k="status" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-center w-44" />}
                {/* بنود النقلة الإضافية — صلاحية العمود + shipments.extras.view */}
                {cols.aging && <th scope="col" className="font-medium px-4 py-3 text-left w-20" title="التعتيق">تعتيق</th>}
                {cols.overnight && <th scope="col" className="font-medium px-4 py-3 text-left w-20" title="المبيت">مبيت</th>}
                {cols.transfer && <th scope="col" className="font-medium px-4 py-3 text-left w-20" title="التحويلة">تحويلة</th>}
                {cols.drop && <th scope="col" className="font-medium px-4 py-3 text-left w-20" title="الدروب">دروب</th>}
                {/* أعمدة المبالغ — صلاحية العمود + prices.view */}
                {cols.customerExtras && <th scope="col" className="font-medium px-4 py-3 text-left w-24 text-primary" title="مجموع بنود العميل (تعتيق + مبيت + تحويلة + دروب + عمولة)">بنود العميل</th>}
                {cols.suppliers && <th scope="col" className="font-medium px-4 py-3 text-left w-24" title="مجموع بنود المقاول (تعتيق + مبيت + تحويلة + دروب + عمولة)">بنود المقاول</th>}
                {cols.freight && <th scope="col" className="font-medium px-4 py-3 text-left w-24">نولون العميل</th>}
                {cols.suppliers && <th scope="col" className="font-medium px-4 py-3 text-left w-24">نولون المقاول</th>}
                {/* إجمالي العميل لكل صف — نولون العميل + بنود العميل الإضافية */}
                {cols.grand && <SortHeader label="إجمالي العميل" k="customerTotal" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="font-semibold text-left w-26 text-primary" title="إجمالي العميل = نولون العميل + بنود العميل" />}
                {/* إجمالي المقاول لكل صف — نولون المقاول + بنود المقاول الإضافية */}
                {cols.suppliers && <SortHeader label="إجمالي المقاول" k="contractorTotal" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="font-semibold text-left w-26 text-foreground" title="إجمالي المقاول = نولون المقاول + بنود المقاول" />}
                {/* صافي الربح يأتي مباشرة بعد الإجماليين اللذين يُحسب منهما — لا صافي بجانب النولون وحده */}
                {cols.margin && <SortHeader label="هامش الربح" k="net" sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} className="text-left w-24" title="هامش الربح = إجمالي العميل − إجمالي المقاول" />}
                {cols.actions && <th scope="col" className="font-medium px-4 py-3 text-center w-24 print:hidden">إجراءات</th>}
              </tr>
            </thead>
            <tbody>
              {isLoading && !data ? (
                Array.from({ length: 10 }).map((_, i) => <tr key={i}><td colSpan={colCount}><Skeleton className="h-12 m-1" /></td></tr>)
              ) : error && !data ? (
                <tr><td colSpan={colCount} className="py-14 text-center text-muted-foreground">تعذّر تحميل البيانات من الخادم — اضغط «إعادة المحاولة» أعلاه</td></tr>
              ) : data && data.items.length > 0 ? (
                data.items.map((s, i) => {
                  const size = s.loadType === '1.5TON' ? '1.5ط' : s.loadType === '3TON' ? '3ط' : s.loadType === '6M' ? '6م' : '-'
                  // B — كل خلايا المبالغ تُقرأ من نفس القيم المحفوظة المضروبة (النموذج الجديد)
                  // حتى تجمع خلايا كل صف إلى صافي الربح المعروض نفسه
                  const rowQty = s.perTruckPricing ? Math.max(1, Number(s.truckCount ?? 1) || 1) : 1
                  const fq = (v: number | null | undefined) => (Number(v ?? 0) || 0) * rowQty
                  const sizeTone = s.loadType === '1.5TON' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                    : s.loadType === '3TON' ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300'
                    : 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                  const sMeta = STATUS_LABEL[s.status] || { label: shipmentStatusLabel(s.status), tone: shipmentStatusDef(s.status)?.tone || '' }
                  // هامش الربح الصحيح = إجمالي العميل − إجمالي المقاول (شامل البنود والعمولة)
                  // لو سالب → خسارة (يظهر أحمر بعلامة السالب تلقائيًا من fmtNum)
                  const tripMargin = s.tripMargin ?? (((s.grand ?? 0) || ((Number(s.freightTotal ?? s.freightCost ?? 0) || 0) + (Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0) + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0) + (Number(s.commissionCustomer ?? 0) || 0)))
                    - ((Number(s.totalSuppliers ?? 0) || 0) + (Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0)))
                  // إجمالي النقلة لهذا الصف فقط — نولون العميل + بنود العميل (للعرض الاحتياطي)
                  const rowTotal = (Number(s.freightTotal ?? s.freightCost ?? 0) || 0)
                    + (Number(s.agingCustomer ?? 0) || 0)
                    + (Number(s.overnightCustomer ?? 0) || 0)
                    + (Number(s.transferCustomer ?? 0) || 0)
                    + (Number(s.dropCustomer ?? 0) || 0)
                    + (Number(s.commissionCustomer ?? 0) || 0)
                  const isSel = selectedIds.has(s.id)
                  return (
                    <tr key={s.id} className={cn('border-t border-border hover:bg-muted/40', i % 2 ? 'bg-card' : 'bg-muted/15', isSel && 'bg-primary/10')}>
                      <td className="px-2 py-3 align-middle text-center print:hidden">
                        <button
                          onClick={(e) => { e.stopPropagation(); toggleOne(s.id, s.status) }}
                          aria-label="تحديد الشحنة"
                          role="checkbox"
                          aria-checked={isSel}
                          className={cn('inline-flex items-center justify-center size-5 rounded-md border-2', isSel ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-300 dark:border-slate-600')}
                        >
                          {isSel && <CheckSquare className="size-3.5" />}
                        </button>
                      </td>
                      {cols.shipmentNo && (
                        <td className="px-4 py-3 align-middle text-center cursor-pointer" onClick={() => setSelected(s.id)}>
                          <div className="font-mono text-xs font-bold truncate-1">{s.shipmentNo}</div>
                          {s.deliveryNumber && s.deliveryNumber !== s.shipmentNo && (
                            <div className="text-[10px] text-muted-foreground tnum truncate-1">ديليفري: {s.deliveryNumber}</div>
                          )}
                          {s.billNo && <div className="text-[10px] text-muted-foreground tnum truncate-1">بوليصة: {s.billNo}</div>}
                          {s.shipPart && <div className="text-[10px] text-muted-foreground tnum truncate-1" title="Ship Part — رقم أمر الشحن عند العميل">أمر الشحن: {s.shipPart}</div>}
                        </td>
                      )}
                      {cols.customer && (
                        <td className="px-4 py-3 align-middle cursor-pointer" onClick={() => setSelected(s.id)}>
                          <div className="font-medium truncate-1" title={s.customer?.name || s.recipientName || ''}>
                            {s.customer?.name || s.recipientName || '-'}
                          </div>
                        </td>
                      )}
                      {cols.destination && (
                        <td className="px-4 py-3 align-middle cursor-pointer" onClick={() => setSelected(s.id)}>
                          <div className="font-medium truncate-1">{s.destination ?? '-'}</div>
                          {s.destinationEn
                            ? <div className="text-[10px] text-muted-foreground truncate-1 num-ltr" dir="ltr">{s.destinationEn}</div>
                            : s.routeCode && <div className="text-[10px] text-muted-foreground truncate-1">كود: {s.routeCode}</div>}
                        </td>
                      )}
                      {/* كام قطعة — عمود مستقل في جدول الصباح */}
                      {cols.pieces && (
                        <td className="px-4 py-3 align-middle text-center tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="كام قطعة">
                          <span className="num-ltr">{s.policyQty != null ? fmtNum(s.policyQty) : '-'}</span>
                        </td>
                      )}
                      {/* أدوات التحميل / نوع الحمولة */}
                      {cols.loadType && (
                        <td className="px-4 py-3 align-middle text-center whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="أدوات التحميل">
                          <Badge variant="outline" className={cn('font-bold', sizeTone)}>{size}</Badge>
                        </td>
                      )}
                      {/* نوع الشاحنة — أول صف من truckRows المخزن (الاسم الحي أو المخزن احتياطًا)،
                          وللشحنات القديمة من أعمدة المقاسات. عد للقيمة المحفوظة كما هي تمامًا */}
                      {cols.loadType && (
                        <td className="px-4 py-3 align-middle text-center whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="نوع الشاحنة">
                          <span className="text-xs font-medium">{shipmentTruckTypeName(s, listTruckTypes) || '-'}</span>
                        </td>
                      )}
                      {/* عدد العربيات — القيمة المحفوظة، أو 1 للشحنات القديمة بلا عدد (متوافق) */}
                      {cols.loadType && (
                        <td className="px-4 py-3 align-middle text-center tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="عدد العربيات">
                          <span className="num-ltr">{fmtNum(s.truckCount ?? 1)}</span>
                        </td>
                      )}
                      {cols.contractor && (
                        <td className="px-4 py-3 align-middle text-xs cursor-pointer" onClick={() => setSelected(s.id)}><span className="truncate-1 block">{s.contractor?.name ?? '-'}</span></td>
                      )}
                      {cols.date && (
                        <td className="px-4 py-3 align-middle text-xs tnum text-center whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)}>{fmtDate(s.date)}</td>
                      )}
                      {cols.status && (
                        <td className="px-2 py-3 align-middle text-center overflow-hidden cursor-pointer" onClick={() => setSelected(s.id)}>
                          {/* الشارات تتراكم عموديًا داخل الخلية — النص الطويل يلتف داخل الشارة ولا يتداخل على الأعمدة المجاورة */}
                          <div className="flex flex-col items-center gap-1 min-w-0 max-w-full">
                            <Badge variant="outline" className={cn('max-w-full whitespace-normal leading-tight text-[11px] px-2 break-words', sMeta.tone)}>{sMeta.label}</Badge>
                            {s.isTest && (
                              <Badge variant="outline" className="max-w-full whitespace-normal leading-tight text-[11px] px-2 font-bold break-words bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-600" title="صف تجريبي — مستبعد من كل الإجماليات والتقارير">
                                تجريبية
                              </Badge>
                            )}
                            {s.stopped && (
                              <Badge variant="outline" className="max-w-full whitespace-normal leading-tight text-[11px] px-2 font-bold break-words bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-900/60" title="لم تُحمّل في يومها — متوقفة عن التحميل (بتقف تاني يوم)">
                                بتقف تاني يوم
                              </Badge>
                            )}
                          </div>
                        </td>
                      )}
                      {cols.aging && (
                        <td className="px-4 py-3 align-middle text-left tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="التعتيق">
                          <span className="num-ltr">{s.aging != null ? fmtNum(fq(s.aging)) : '-'}</span>
                        </td>
                      )}
                      {cols.overnight && (
                        <td className="px-4 py-3 align-middle text-left tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="المبيت">
                          <span className="num-ltr">{s.overnight != null ? fmtNum(fq(s.overnight)) : '-'}</span>
                        </td>
                      )}
                      {cols.transfer && (
                        <td className="px-4 py-3 align-middle text-left tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="التحويلة">
                          <span className="num-ltr">{s.transfer != null ? fmtNum(fq(s.transfer)) : '-'}</span>
                        </td>
                      )}
                      {cols.drop && (
                        <td className="px-4 py-3 align-middle text-left tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="الدروب">
                          <span className="num-ltr">{s.drop != null ? fmtNum(fq(s.drop)) : '-'}</span>
                        </td>
                      )}
                      {cols.customerExtras && (
                        <td className="px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap text-primary cursor-pointer" onClick={() => setSelected(s.id)} title="مجموع بنود العميل (تعتيق + مبيت + تحويلة + دروب + عمولة)">
                          {(() => {
                            const ce = fq((Number(s.agingCustomer ?? 0) || 0) + (Number(s.overnightCustomer ?? 0) || 0) + (Number(s.transferCustomer ?? 0) || 0) + (Number(s.dropCustomer ?? 0) || 0) + (Number(s.commissionCustomer ?? 0) || 0))
                            return <span className="num-ltr">{ce > 0 ? fmtNum(ce) : '-'}</span>
                          })()}
                        </td>
                      )}
                      {cols.suppliers && (
                        <td className="px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)} title="مجموع بنود المقاول (تعتيق + مبيت + تحويلة + دروب + عمولة)">
                          {(() => {
                            const ce = fq((Number(s.aging ?? 0) || 0) + (Number(s.overnight ?? 0) || 0) + (Number(s.transfer ?? 0) || 0) + (Number(s.drop ?? 0) || 0) + (Number(s.commission ?? 0) || 0))
                            return <span className="num-ltr">{ce > 0 ? fmtNum(ce) : '-'}</span>
                          })()}
                        </td>
                      )}
                      {cols.freight && (
                        <td className="px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)}>
                          <span className="num-ltr">{(s.freightTotal ?? s.freightCost) != null ? fmtNum(fq(s.freightTotal ?? s.freightCost)) : '-'}</span>
                        </td>
                      )}
                      {cols.suppliers && (
                        <td className="px-4 py-3 align-middle text-left tnum whitespace-nowrap cursor-pointer" onClick={() => setSelected(s.id)}>
                          <span className="num-ltr">{s.totalSuppliers != null ? fmtNum(fq(s.totalSuppliers)) : '-'}</span>
                        </td>
                      )}
                      {cols.grand && (
                        <td className="px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap text-primary cursor-pointer" onClick={() => setSelected(s.id)} title="إجمالي العميل = نولون العميل + بنود العميل (تعتيق + مبيت + تحويلة + دروب)">
                          <span className="num-ltr">{fmtNum(s.grand ?? rowTotal)}</span>
                        </td>
                      )}
                      {cols.suppliers && (
                        <td className="px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap text-foreground cursor-pointer" onClick={() => setSelected(s.id)} title="إجمالي المقاول = نولون المقاول + بنود المقاول (تعتيق + مبيت + تحويلة + دروب + عمولة)">
                          {(() => {
                            const conTotal = s.contractorTotal ?? ((Number(s.totalSuppliers ?? 0) || 0)
                              + (Number(s.aging ?? 0) || 0)
                              + (Number(s.overnight ?? 0) || 0)
                              + (Number(s.transfer ?? 0) || 0)
                              + (Number(s.drop ?? 0) || 0)
                              + (Number(s.commission ?? 0) || 0))
                            return <span className="num-ltr">{conTotal > 0 ? fmtNum(conTotal) : '-'}</span>
                          })()}
                        </td>
                      )}
                      {/* صافي الربح — مباشرة بعد الإجماليين اللذين يُحسب منهما (نفس رقم الخادم) */}
                      {cols.margin && (
                        <td className={cn('px-4 py-3 align-middle text-left font-bold tnum whitespace-nowrap', tripMargin >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')} title="هامش الربح = إجمالي العميل − إجمالي المقاول">
                          <span className="num-ltr">{fmtNum(tripMargin)}</span>
                        </td>
                      )}
                      {cols.actions && (
                        <td className="px-4 py-3 align-middle text-center whitespace-nowrap print:hidden">
                          <div className="flex items-center justify-center gap-0.5">
                            {s.stopped && has('shipments.edit') && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2 text-[11px] font-bold text-rose-700 border-rose-300 hover:bg-rose-50 dark:text-rose-300 dark:border-rose-900/60 dark:hover:bg-rose-950/40"
                                disabled={reschedulingId === s.id}
                                onClick={(e) => { e.stopPropagation(); reschedule(s.id) }}
                                title="إعادة الجدولة لليوم — إلغاء الإيقاف وترخيص التحميل"
                              >
                                جدولة لليوم
                              </Button>
                            )}
                            {has('shipments.print') && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={(e) => { e.stopPropagation(); setWaybillShipment(s) }}
                                title="طباعة بوليصة الشحن"
                              >
                                <Printer className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })
              ) : (
                <tr><td colSpan={colCount} className="py-14 text-center text-muted-foreground">
                  <div className="flex flex-col items-center gap-2 max-w-md mx-auto">
                    <span className="flex items-center justify-center size-12 rounded-full bg-muted/70 text-muted-foreground/70">
                      <PackageSearch className="size-6" />
                    </span>
                    <div className="text-sm font-semibold text-foreground mt-1">
                      {hasFilters ? 'مفيش شحنات مطابقة للبحث ده' : 'لسه مفيش شحنات مسجّلة'}
                    </div>
                    <div className="text-xs">
                      {hasFilters
                        ? 'جرّب تغيّر كلمة البحث أو الفلاتر — أو سجّل شحنة جديدة لو متوقعة'
                        : 'سجّل أول شحنة برقم الديليفري واختار المقاول — هتظهر هنا فورًا'}
                    </div>
                    {has('shipments.create') && (
                      <Button size="sm" onClick={() => setAddOpen(true)} className="mt-1.5 min-h-[40px]">
                        <Plus className="size-4" /> تسجيل شحنة جديدة
                      </Button>
                    )}
                  </div>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        {/* Pagination — flush footer of the table card (server-side) */}
        {data && (
          <DataTablePagination
            currentPage={data.page}
            totalPages={data.totalPages}
            totalItems={data.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1) }}
            itemLabel="شحنة"
          />
        )}
      </Card>

      {/* Mobile empty state */}
      {data && data.items.length === 0 && !isLoading && (
        <Card className="md:hidden"><CardContent className="py-12 px-6 text-center text-muted-foreground">
          <div className="flex flex-col items-center gap-2 max-w-md mx-auto">
            <span className="flex items-center justify-center size-12 rounded-full bg-muted/70 text-muted-foreground/70">
              <PackageSearch className="size-6" />
            </span>
            <div className="text-sm font-semibold text-foreground mt-1">
              {hasFilters ? 'مفيش شحنات مطابقة للبحث ده' : 'لسه مفيش شحنات مسجّلة'}
            </div>
            <div className="text-xs">
              {hasFilters
                ? 'جرّب تغيّر كلمة البحث أو الفلاتر — أو سجّل شحنة جديدة لو متوقعة'
                : 'سجّل أول شحنة برقم الديليفري واختار المقاول — هتظهر هنا فورًا'}
            </div>
            {has('shipments.create') && (
              <Button size="sm" onClick={() => setAddOpen(true)} className="mt-1.5 min-h-[40px]">
                <Plus className="size-4" /> تسجيل شحنة جديدة
              </Button>
            )}
          </div>
        </CardContent></Card>
      )}

      {/* Mobile: totals card (إجمالي العميل + المقاول) */}
      {totals && data && data.items.length > 0 && (
        <div className="md:hidden rounded-2xl border border-border bg-muted/40 elev-sm p-3 print:hidden">
          <div className="text-xs font-bold text-foreground mb-2">الإجماليات — لـ {fmtNum(totals.shipments)} شحنة</div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {cols.pieces && (
              <div className="rounded-lg bg-card px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">القطع</div>
                <div className="text-xs font-bold tnum num-ltr">{fmtNum(totals.pieces)}</div>
              </div>
            )}
            {cols.aging && (
              <div className="rounded-lg bg-card px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">تعتيق المقاول</div>
                <div className="text-xs font-bold tnum num-ltr">{fmtNum(totals.aging ?? 0)}</div>
              </div>
            )}
            {cols.overnight && (
              <div className="rounded-lg bg-card px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">مبيت المقاول</div>
                <div className="text-xs font-bold tnum num-ltr">{fmtNum(totals.overnight ?? 0)}</div>
              </div>
            )}
            {cols.transfer && (
              <div className="rounded-lg bg-card px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">تحويلة المقاول</div>
                <div className="text-xs font-bold tnum num-ltr">{fmtNum(totals.transfer ?? 0)}</div>
              </div>
            )}
            {cols.drop && (
              <div className="rounded-lg bg-card px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">دروب المقاول</div>
                <div className="text-xs font-bold tnum num-ltr">{fmtNum(totals.drop ?? 0)}</div>
              </div>
            )}
            {cols.grand && totals.grand != null && (
              <div className="rounded-lg bg-primary/10 px-2 py-1.5 border border-primary/30">
                <div className="text-[10px] text-primary/80">إجمالي العميل</div>
                <div className="text-xs font-bold text-primary tnum num-ltr">{fmtNum(totals.grand)} ج.م</div>
              </div>
            )}
            {cols.suppliers && totals.contractorTotal != null && (
              <div className="rounded-lg bg-muted px-2 py-1.5 border border-border/60">
                <div className="text-[10px] text-muted-foreground">إجمالي المقاول</div>
                <div className="text-xs font-bold text-foreground tnum num-ltr">{fmtNum(totals.contractorTotal)} ج.م</div>
              </div>
            )}
            {cols.grand && cols.suppliers && totals.tripMargin != null && (
              <div className={cn('rounded-lg px-2 py-1.5 border', (totals.tripMargin ?? 0) >= 0 ? 'bg-emerald-50 border-emerald-300 dark:bg-emerald-950/30 dark:border-emerald-900/50' : 'bg-rose-50 border-rose-300 dark:bg-rose-950/30 dark:border-rose-900/50')}>
                <div className="text-[10px] text-muted-foreground">صافي المكسب</div>
                <div className={cn('text-xs font-bold tnum num-ltr', (totals.tripMargin ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>{fmtNum(totals.tripMargin)} ج.م</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile: pagination bar below the cards */}
      {data && data.items.length > 0 && (
        <div className="md:hidden rounded-2xl border border-border bg-card elev-sm overflow-hidden print:hidden">
          <DataTablePagination
            currentPage={data.page}
            totalPages={data.totalPages}
            totalItems={data.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1) }}
            itemLabel="شحنة"
            className="border-t-0"
          />
        </div>
      )}

      {/* Add dialog */}
      <ShipmentCreateDialog open={addOpen} onOpenChange={setAddOpen} onCreated={() => { mutate(); toast({ title: 'تم إنشاء الشحنة بنجاح' }) }} onViewExisting={(dn) => { setQ(dn); setStatus('all'); setDestination('all'); setContractor('all'); setProvince('all'); setDateFilter(''); setStoppedOnly(false) }} />

      {/* F — إصلاح المبيت المكرر (لمرة واحدة): معاينة ← تأكيد ← تطبيق + فحص القيود */}
      <RepairDupOvernightDialog open={repairOpen} onOpenChange={setRepairOpen} onDone={() => mutate()} />

      {/* تقارير جودة البيانات — الشحنات متعددة الشاحنات + التواريخ غير الصالحة */}
      <DataQualityDialog
        open={dqOpen}
        onOpenChange={setDqOpen}
        onOpenShipment={(sid) => { setDqOpen(false); setSelected(sid) }}
      />

      {/* Waybill print dialog */}
      <WaybillPrint
        shipment={waybillShipment}
        open={!!waybillShipment}
        onOpenChange={(v) => { if (!v) setWaybillShipment(null) }}
      />

      {/* Bulk action dialogs */}
      <Dialog open={bulkActionOpen === 'status'} onOpenChange={(v) => !v && setBulkActionOpen(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تغيير الحالة دفعة ({selectedIds.size} شحنة)</DialogTitle>
            <DialogDescription>سيتم تحديث حالة جميع الشحنات المحددة إلى الحالة الجديدة وإضافة سجل لكل شحنة.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {bulkBlocked ? (
              <div className="text-xs leading-relaxed text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2.5 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-900/50">
                لا توجد انتقالات حالة متاحة مشتركة للشحنات المحددة — حالاتها الحالية لا تلتقي عند انتقال موحّد (بعضها قد يكون في حالة نهائية مثل ملغاة/مشطوبة).
              </div>
            ) : (
              <Select value={bulkStatus} onValueChange={setBulkStatus}>
                <SelectTrigger><SelectValue placeholder="اختر الحالة الجديدة (الانتقالات المسموحة فقط)..." /></SelectTrigger>
                <SelectContent>
                  {bulkAllowedOptions.map((o) => (
                    <SelectItem key={o.key} value={o.key}>{STATUS_LABEL[o.key]?.label ?? o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Textarea value={bulkNotes} onChange={(e) => setBulkNotes(e.target.value)} placeholder="ملاحظات للسجل (اختياري)..." rows={2} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkActionOpen(null)}>إلغاء</Button>
            <Button onClick={runBulkStatus} disabled={!bulkStatus || bulkBlocked || bulkLoading}>{bulkLoading ? 'جاري التطبيق...' : `تطبيق على ${selectedIds.size} شحنة`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkActionOpen === 'assign'} onOpenChange={(v) => !v && setBulkActionOpen(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>إسناد شحنات لمقاول ({selectedIds.size} شحنة)</DialogTitle>
            <DialogDescription>سيتم تحديث المقاول المسؤول عن كل الشحنات المحددة. مفيد لتجميع شحنات رحلة واحدة.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Select value={bulkContractor} onValueChange={setBulkContractor}>
              <SelectTrigger><SelectValue placeholder="اختر المقاول..." /></SelectTrigger>
              <SelectContent>
                {contractorsList.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkActionOpen(null)}>إلغاء</Button>
            <Button onClick={runBulkAssign} disabled={!bulkContractor || bulkLoading}>{bulkLoading ? 'جاري الإسناد...' : `إسناد ${selectedIds.size} شحنة`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// =========================================================================
// تقارير جودة البيانات — تقريران للمراجعة اليدوية فقط (لا تصحيح تلقائي):
//  1) الشحنات المحفوظة بأكثر من صف شاحنات (نوعين فأكثر) — النموذج الحالي نقلة
//     نوع واحد، وهذه شحنات قديمة تبقى بإجمالياتها المخزنة وصافيها كما هي حتى
//     يفتحها المالك ويصححها يدويًا واحدة تلو الأخرى.
//  2) الشحنات بتاريخ غير صالح (مستقبلي أو أقدم من سنة) — برقمها وتاريخها المخزن.
// المبالغ تظهر لمن يملك صلاحية الأسعار فقط (الخادم يفرض ذلك في التقرير نفسه).
// =========================================================================
function DataQualityDialog({ open, onOpenChange, onOpenShipment }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onOpenShipment: (id: string) => void
}) {
  const { data, error, isLoading } = useSWR<any>(open ? '/api/shipments/data-quality' : null, fetcher, { revalidateOnFocus: false })
  const multi: any[] = data?.multiTruck ?? []
  const bad: any[] = data?.badDates ?? []
  // المبالغ يعيدها الخادم لمن يملك صلاحية الأسعار فقط — تُعرض إن وُجدت
  const showMoney = multi.length > 0 && multi.every((r: any) => r.net != null)
  const issueLabel: Record<string, string> = { future: 'تاريخ في المستقبل', too_old: 'أقدم من سنة' }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>تقارير جودة البيانات</DialogTitle>
          <DialogDescription>
            تقريران للمراجعة اليدوية — لا تصحيح تلقائي: الشحنات المحفوظة بأكثر من نوع شاحنة (النموذج الحالي نقلة نوع واحد)، والشحنات بتاريخ مستقبلي أو أقدم من سنة.
          </DialogDescription>
        </DialogHeader>
        {isLoading && <Skeleton className="h-40 rounded-xl" />}
        {error && !data && (
          <div className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">تعذّر تحميل التقرير — {error?.message || 'خطأ غير متوقع'}</div>
        )}
        {data && (
          <div className="space-y-5 py-1">
            {/* 1 — الشحنات بأكثر من صف شاحنات */}
            <section className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Truck className="size-4" />
                <h3 className="text-sm font-bold">الشحنات المحفوظة بأكثر من نوع شاحنة</h3>
                <Badge variant="outline" className="tnum">{fmtNum(multi.length)}</Badge>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                الصفوف والإجماليات والصافي المعروضة هي القيم المخزنة نفسها — لن تتغير حتى تُفتح الشحنة وتُصحّح يدويًا (نوع واحد وعدده ثم حفظ).
              </p>
              {multi.length === 0 ? (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                  لا توجد شحنات بأكثر من نوع شاحنة — كل النقلات محفوظة بنوع واحد.
                </div>
              ) : (
                <div className="rounded-lg border border-border overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-right font-medium">رقم الشحنة</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">العميل</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">صفوف الشاحنات المخزنة</th>
                        {showMoney && <th scope="col" className="px-3 py-2 text-left font-medium">إجمالي العميل</th>}
                        {showMoney && <th scope="col" className="px-3 py-2 text-left font-medium">إجمالي المقاول</th>}
                        {showMoney && <th scope="col" className="px-3 py-2 text-left font-medium">الصافي</th>}
                        <th scope="col" className="px-3 py-2 text-center font-medium w-16">فتح</th>
                      </tr>
                    </thead>
                    <tbody>
                      {multi.map((r: any) => (
                        <tr key={r.id} className="border-t border-border">
                          <td className="px-3 py-2 font-mono font-bold">{r.shipmentNo}</td>
                          <td className="px-3 py-2">{r.customerName ?? '-'}</td>
                          <td className="px-3 py-2">
                            {(r.rows ?? []).map((row: any) => `${row.name} ×${fmtNum(row.count)}`).join('، ')}
                            <span className="text-muted-foreground tnum"> (العدد الكلي المحفوظ: {fmtNum(r.truckCount ?? 0)})</span>
                          </td>
                          {showMoney && <td className="px-3 py-2 text-left tnum num-ltr whitespace-nowrap">{fmtNum(r.customerTotal)} ج.م</td>}
                          {showMoney && <td className="px-3 py-2 text-left tnum num-ltr whitespace-nowrap">{fmtNum(r.contractorTotal)} ج.م</td>}
                          {showMoney && (
                            <td className={cn('px-3 py-2 text-left tnum num-ltr font-bold whitespace-nowrap', Number(r.net) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
                              {fmtNum(r.net)} ج.م
                            </td>
                          )}
                          <td className="px-3 py-2 text-center">
                            <Button variant="outline" size="sm" className="min-h-[36px]" onClick={() => onOpenShipment(r.id)}>فتح</Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {/* 2 — التواريخ غير الصالحة */}
            <section className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <AlertTriangle className="size-4 text-amber-600" />
                <h3 className="text-sm font-bold">الشحنات بتاريخ غير صالح (مستقبلي أو أقدم من سنة)</h3>
                <Badge variant="outline" className="tnum">{fmtNum(bad.length)}</Badge>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                القاعدة من الآن: تاريخ الشحنة لا يمكن أن يكون في المستقبل ولا أقدم من سنة — الشحنات المخزنة المخالفة تُعرض هنا ولا تُصحّح تلقائيًا، فاتحها وصحّح تاريخها من التعديل المسموح.
              </p>
              {bad.length === 0 ? (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                  لا توجد شحنات بتاريخ مستقبلي أو أقدم من سنة — كل التواريخ المخزنة سليمة.
                </div>
              ) : (
                <div className="rounded-lg border border-border overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-right font-medium">رقم الشحنة</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">العميل</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">التاريخ المخزن</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">المشكلة</th>
                        <th scope="col" className="px-3 py-2 text-center font-medium w-16">فتح</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bad.map((r: any) => (
                        <tr key={r.id} className="border-t border-border">
                          <td className="px-3 py-2 font-mono font-bold">{r.shipmentNo}</td>
                          <td className="px-3 py-2">{r.customerName ?? '-'}</td>
                          <td className="px-3 py-2 tnum whitespace-nowrap">{fmtDate(r.date)}</td>
                          <td className="px-3 py-2">
                            <Badge variant="outline" className="font-bold bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-900/60 whitespace-nowrap">
                              {issueLabel[r.issue] ?? r.issue}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-center">
                            <Button variant="outline" size="sm" className="min-h-[36px]" onClick={() => onOpenShipment(r.id)}>فتح</Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>إغلاق</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ShipmentCreateDialog({ open, onOpenChange, onCreated, onViewExisting }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: () => void; onViewExisting?: (deliveryNumber: string) => void }) {
  const { toast } = useToast()
  // صلاحية رؤية الأسعار — تتحكم في إظهار حقول المبالغ ومحرك التسعير التلقائي
  const canPrices = useCanPrices()
  const [loading, setLoading] = React.useState(false)
  const [err, setErr] = React.useState('')
  const { data: parties } = useSWR<{ items: any[] }>('/api/parties?type=customer', fetcher)
  const { data: contractors } = useSWR<{ items: any[] }>('/api/parties?type=contractor', fetcher)
  const { data: branches } = useSWR<{ items: any[] }>('/api/branches', fetcher)
  const { data: warehousesRes } = useSWR<{ items: any[] }>('/api/warehouses', fetcher)
  // C — حقل نوع الحمولة مدموج في «نوع الشاحنة»؛ القائمة القديمة لم تعد تُستخدم في النموذج
  // صلاحية إدارة أنواع الشاحنات — نفس من يملك إنشاء/تعديل الشحنات
  const { has } = useAuth()
  // أنواع الشاحنات من قاعدة البيانات — تُقرأ حيًّا في كل صفوف القسم
  const { types: truckTypes, ready: truckTypesReady } = useTruckTypes()
  const [manageTypesOpen, setManageTypesOpen] = React.useState(false)

  const [v, setV] = React.useState<any>(emptyCreateForm())
  // صفوف الشاحنات الديناميكية — تُزامَن مع الحقول المخزنة (ton15/ton3/m6/truckCount/truckRows) عند كل تغيير
  const [truckRows, setTruckRows] = React.useState<TruckRow[]>([])
  // خطأ تاريخ الشحنة — لا مستقبل ولا أقدم من سنة (خطأ فوري تحت الحقل + منع الحفظ)
  const [dateErr, setDateErr] = React.useState('')
  // بناء الصف الافتراضي بعد تحميل الأنواع من قاعدة البيانات (مرة واحدة لكل فتح)
  const truckRowsInitRef = React.useRef(false)
  // بيانات الشحنة المكررة (رقم الديليفري موجود مسبقًا) — لعرض رابط سريع لعرضها
  const [dupInfo, setDupInfo] = React.useState<null | { existingShipmentNo?: string; existingContractor?: string | null }>(null)
  // محرك التسعير التلقائي: تتبّع تعديل المستخدم لحقل النولون + السعر المقترح من جدول النولون
  const freightTouchedRef = React.useRef(false)
  const [suggested, setSuggested] = React.useState<{ routeName: string; sellPrice: number } | null>(null)
  const quoteSeqRef = React.useRef(0)

  React.useEffect(() => {
    if (open) {
      setV(emptyCreateForm())
      setTruckRows([])
      truckRowsInitRef.current = false
      freightTouchedRef.current = false
      setSuggested(null)
      setErr('')
      setDupInfo(null)
      setDateErr('')
    }
  }, [open])

  // الصف الافتراضي للنموذج الجديد: نوع واحد (أول نوع متاح) + عدد عربيات = 1
  React.useEffect(() => {
    if (!open || truckRowsInitRef.current || !truckTypesReady) return
    const t = firstFreeTruckType([], truckTypes)
    setTruckRows(t ? [{ typeId: t.id, count: '1', name: t.name }] : [])
    // زامن الحقول المخزنة فورًا (truckCount=1 + truckRows JSON + الأعمدة القديمة + loadType المشتق)
    if (t) setV((prev: any) => ({ ...prev, ...truckRowsToFields([{ typeId: t.id, count: '1', name: t.name }], truckTypes), loadType: loadTypeFromTruckType(t) }))
    truckRowsInitRef.current = true
  }, [open, truckTypesReady, truckTypes])

  // تغيير نوع الشاحنة الواحد — يبني صفًا واحدًا ويزامن الحقول المخزنة + نوع الحمولة المشتق (C)
  const onSingleTruckType = (id: string, name: string) => {
    const t = truckTypes.find((x) => x.id === id)
    const next: TruckRow[] = [{ typeId: id, count: String(Math.max(1, Number(truckRows[0]?.count) || 1)), name }]
    setTruckRows(next)
    setV((prev: any) => ({ ...prev, ...truckRowsToFields(next, truckTypes), loadType: loadTypeFromTruckType(t) }))
  }
  // تغيير عدد العربيات — يحدّث الصف الواحد ويزامن truckCount + truckRows
  const onSingleTruckCount = (count: string) => {
    const c = String(count)
    const row = truckRows[0]
    const typeId = row?.typeId ?? (firstFreeTruckType([], truckTypes)?.id ?? '')
    const name = row?.name ?? (truckTypes.find((t) => t.id === typeId)?.name ?? '')
    const next: TruckRow[] = typeId ? [{ typeId, count: c, name }] : []
    setTruckRows(next)
    setV((prev: any) => ({ ...prev, ...truckRowsToFields(next, truckTypes) }))
  }

  // محرك التسعير — يجلب السعر المقترح من جدول النولون (لمن يملك صلاحية الأسعار فقط)
  const lookupQuote = React.useCallback(async (dest: string, lt: string) => {
    const destination = String(dest ?? '').trim()
    if (!destination || !canPrices) { setSuggested(null); return }
    const seq = ++quoteSeqRef.current
    try {
      const res = await fetcher(`/api/freight/quote?destination=${encodeURIComponent(destination)}&loadType=${encodeURIComponent(String(lt ?? ''))}`)
      if (seq !== quoteSeqRef.current) return
      const price = res?.matched ? res.price : null
      // تعبئة تلقائية فقط إذا كان الحقل فارغًا أو لم يلمسه المستخدم — لا نكتب أبدًا فوق إدخال يدوي
      if (price && price.sellPrice != null && !freightTouchedRef.current) {
        setV((prev: any) => ({ ...prev, freightTotal: String(price.sellPrice) }))
        setSuggested({ routeName: String(price.routeName ?? price.regionAr ?? ''), sellPrice: Number(price.sellPrice) })
      } else {
        setSuggested(null)
      }
    } catch { /* تجاهل أخطاء التسعير — الإدخال اليدوي يبقى متاحًا */ }
  }, [canPrices])

  // استدعاء التسعير تلقائيًا (debounce 400ms) عند تغيير الوجهة أو نوع الحمولة
  React.useEffect(() => {
    if (!open || !canPrices) return
    const dest = String(v.destination ?? '').trim()
    if (!dest) { setSuggested(null); return }
    const t = setTimeout(() => { lookupQuote(v.destination, v.loadType) }, 400)
    return () => clearTimeout(t)
  }, [open, canPrices, v.destination, v.loadType, lookupQuote])

  const submit = async () => {
    setLoading(true); setErr(''); setDupInfo(null)
    try {
      // تحقق سريع قبل الإرسال: المقاول إلزامي + لا مبالغ سالبة (بأسماء الحقول العربية)
      if (!v.contractorId) { setErr('اختيار المقاول مطلوب — عيّن مقاول النقل قبل حفظ الشحنة'); setLoading(false); return }
      const neg = firstNegativeError(v)
      if (neg) { setErr(neg); setLoading(false); return }
      // قاعدة تاريخ الشحنة: لا مستقبل ولا أقدم من سنة — خطأ فوري تحت الحقل والحفظ ممنوع
      const dErr = shipmentDateError(v.date)
      if (dErr) { setDateErr(dErr); setErr(dErr); setLoading(false); return }
      setDateErr('')
      // الحالة تُفرض دائمًا من الخادم (جديدة) — ونمرر الحقول المالية الكاملة + علم النموذج الجديد
      // (perTruckPricing=true) حتى تُحسب الإجماليات = عدد العربيات × قيمة العربة على الخادم
      await apiPost('/api/shipments', { ...v, perTruckPricing: true })
      onOpenChange(false); onCreated()
    } catch (e: any) {
      setErr(e.message)
      if (e?.details?.code === 'DUPLICATE_DELIVERY_NUMBER') setDupInfo(e.details)
    } finally { setLoading(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>إنشاء شحنة جديدة</DialogTitle>
          <DialogDescription>أدخل بيانات الشحنة. الحقول النجمية مطلوبة.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
          <div>
            <label className="text-xs font-medium">رقم الديليفري</label>
            <Input
              value={v.deliveryNumber}
              onChange={(e) => setV({ ...v, deliveryNumber: e.target.value })}
              placeholder="يُولّد تلقائيًا إن تُرك فارغًا"
            />
            <div className="text-[10px] text-muted-foreground mt-1">رقم الإذن الورقي مع المقاول — فريد للنظام كله، ويُمنع التكرار</div>
          </div>
          <div>
            <label className="text-xs font-medium">المقاول / الناقل *</label>
            <Select value={v.contractorId || '__'} onValueChange={(val) => setV({ ...v, contractorId: val === '__' ? '' : val })}>
              <SelectTrigger><SelectValue placeholder="اختر المقاول..." /></SelectTrigger>
              <SelectContent>
                {(contractors?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="text-[10px] text-muted-foreground mt-1">مطلوب — مستحقات النولون تُسجل على حساب المقاول المختار</div>
            {contractors && !(contractors?.items ?? []).length && (
              <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-900/50">
                لا يوجد مقاولون بعد — أضف مقاولًا من شاشة «الأطراف» أولًا
              </div>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-medium">العميل / المستلم *</label>
            <CustomerCombobox
              items={parties?.items ?? []}
              value={v.customerId}
              selectedName={v.customerId ? parties?.items.find((p: any) => p.id === v.customerId)?.name : v.recipientName}
              onSelect={(id, name) => setV({ ...v, customerId: id, recipientName: name })}
              onClear={() => setV({ ...v, customerId: '', recipientName: '' })}
              placeholder="اكتب اسم العميل أو اختر من القائمة — Enter لإضافة جديد"
              resetKey={open ? 'open' : 'closed'}
            />
            <div className="text-[10px] text-muted-foreground mt-1">لو الاسم جديد، اكتبه واضغط Enter — هيتسجل كعميل تلقائيًا</div>
          </div>
          <div>
            <label className="text-xs font-medium">الوجهة (المدينة)</label>
            <Input
              value={v.destination}
              onChange={(e) => setV({ ...v, destination: e.target.value })}
              onBlur={() => lookupQuote(v.destination, v.loadType)}
              placeholder="القاهرة، الإسكندرية..."
            />
          </div>
          <div>
            <label className="text-xs font-medium">الوجهة (EN)</label>
            <Input
              value={v.destinationEn}
              onChange={(e) => setV({ ...v, destinationEn: e.target.value })}
              placeholder="Cairo, Alexandria..."
              dir="ltr"
            />
            <div className="text-[10px] text-muted-foreground mt-1">الوجهة بالإنجليزية — عمود Destination 2 في شيت التوزيع</div>
          </div>
          {/* C — حقل نوع الحمولة مدموج في «نوع الشاحنة» (حقل واحد للنقلة): نوع الحمولة
              يُشتق تلقائيًا من النوع المختار عند الحفظ، فلا قائمتَي خيارات مختلفتين */}
          <div>
            <label className="text-xs font-medium">الفرع</label>
            <Select value={v.branchId} onValueChange={(val) => setV({ ...v, branchId: val === '__' ? '' : val })}>
              <SelectTrigger><SelectValue placeholder="اختر فرعًا..." /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__">— بدون —</SelectItem>
                {(branches?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium">المخزن</label>
            <Select value={v.warehouseId} onValueChange={(val) => setV({ ...v, warehouseId: val === '__' ? '' : val })}>
              <SelectTrigger><SelectValue placeholder="اختر مخزنًا..." /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__">— بدون —</SelectItem>
                {(warehousesRes?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium">رقم أمر الشحن (Ship Part)</label>
            <Input
              value={v.shipPart}
              onChange={(e) => setV({ ...v, shipPart: e.target.value })}
              placeholder="79859"
              className="tnum"
            />
            <div className="text-[10px] text-muted-foreground mt-1">الرقم المرجعي عند العميل — عمود Ship Part في شيت التوزيع، وقابل للبحث</div>
          </div>
          <div>
            <label className="text-xs font-medium">العامل</label>
            <Input
              value={v.worker}
              onChange={(e) => setV({ ...v, worker: e.target.value })}
              placeholder="اسم العامل المسؤول عن التحميل"
            />
          </div>
          <div>
            <label className="text-xs font-medium">تاريخ الشحن</label>
            <Input
              type="date"
              value={v.date}
              onChange={(e) => { setV({ ...v, date: e.target.value }); setDateErr(shipmentDateError(e.target.value)) }}
              aria-invalid={!!dateErr}
            />
            {/* خطأ تاريخ الشحنة فوري تحت الحقل — مستقبلي أو أقدم من سنة: الحفظ ممنوع */}
            {dateErr && <div className="text-[11px] text-destructive mt-1" role="alert">{dateErr}</div>}
          </div>
          {/* التسعير المزدوج — سعر النولون للعميل (بيع) + سعر النولون للمقاول (تكلفة) + هامش الربح */}
          {canPrices && (
            <div className="sm:col-span-2 rounded-lg border border-primary/20 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <HandCoins className="size-4" />
                التسعير المزدوج — نولون العميل ونولون المقاول
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium">سعر النولون للعميل (بيع)</label>
                  <Input
                    type="number"
                    value={v.freightTotal}
                    onChange={(e) => { freightTouchedRef.current = true; setSuggested(null); setV({ ...v, freightTotal: e.target.value }) }}
                    onBlur={() => lookupQuote(v.destination, v.loadType)}
                    placeholder="0"
                  />
                  {suggested && (
                    <div className="flex items-center justify-between gap-2 mt-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 dark:border-emerald-900/50 dark:bg-emerald-900/20">
                      <span className="text-[11px] text-emerald-700 truncate-1 dark:text-emerald-300">
                        سعر مقترح: {suggested.routeName} — {fmtNum(suggested.sellPrice)}
                      </span>
                      <button
                        type="button"
                        onClick={() => { setV((prev: any) => ({ ...prev, freightTotal: '' })); setSuggested(null) }}
                        className="shrink-0 min-h-[40px] px-2 text-[11px] font-medium text-emerald-800 underline-offset-2 hover:underline dark:text-emerald-200"
                      >
                        تراجع
                      </button>
                    </div>
                  )}
                  <div className="text-[10px] text-muted-foreground mt-1">المبلغ اللي هتاخده من العميل — ده الإيراد</div>
                </div>
                <div>
                  <label className="text-xs font-medium">سعر النولون للمقاول (تكلفة)</label>
                  <Input
                    type="number"
                    value={v.totalSuppliers}
                    onChange={(e) => setV({ ...v, totalSuppliers: e.target.value })}
                    placeholder="0"
                  />
                  <div className="text-[10px] text-muted-foreground mt-1">المبلغ اللي هتدفعه للمقاول — ده المستحق على حسابه</div>
                </div>
              </div>
            </div>
          )}
          {/* الحقول المالية الممتدة — تُعرض فقط لمن يملك صلاحية الأسعار */}
          {canPrices && (
            <>
              {/* E — حقول مرجعية: ظاهرة وقابلة للتعديل لكنها خارج كل حسابات الإجماليات */}
              <div>
                <label className="text-xs font-medium">سعر البيع</label>
                <Input type="number" value={v.salePrice} onChange={(e) => setV({ ...v, salePrice: e.target.value })} placeholder="0" />
                <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
              </div>
              <div>
                <label className="text-xs font-medium">مدفوع من العميل</label>
                <Input type="number" value={v.customerPay} onChange={(e) => setV({ ...v, customerPay: e.target.value })} placeholder="0" />
                <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
              </div>
              <div>
                <label className="text-xs font-medium">مرتجعات</label>
                <Input type="number" value={v.returns} onChange={(e) => setV({ ...v, returns: e.target.value })} placeholder="0" />
                <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
              </div>
              <div>
                <label className="text-xs font-medium">أخرى</label>
                <Input type="number" value={v.other} onChange={(e) => setV({ ...v, other: e.target.value })} placeholder="0" />
                <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
              </div>
              {/* بنود النقلة الإضافية — بلوك بنود العميل فوق بنود المقاول، كل واحد بعرض كامل */}
              <div className="sm:col-span-2 space-y-3">
                {/* بلوك بنود العميل (إيراد) — أعلى */}
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                    <HandCoins className="size-4" />
                    بنود العميل (إيراد)
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
                    {([
                      { key: 'agingCustomer', label: 'تعتيق' },
                      { key: 'overnightCustomer', label: 'مبيت' },
                      { key: 'transferCustomer', label: 'تحويلة' },
                      { key: 'dropCustomer', label: 'دروب' },
                      { key: 'commissionCustomer', label: 'عمولة' },
                    ] as const).map((r) => (
                      <div key={r.key} className="space-y-1">
                        <label className="text-xs font-medium block">{r.label}</label>
                        <Input
                          type="number"
                          value={(v as any)[r.key] ?? ''}
                          onChange={(e) => setV({ ...v, [r.key]: e.target.value })}
                          placeholder=""
                          className="tnum h-11 min-h-[44px] w-full text-sm rounded-[8px]"
                        />
                      </div>
                    ))}
                  </div>
                  {(() => {
                    const ce = Number(v.agingCustomer ?? 0) + Number(v.overnightCustomer ?? 0) + Number(v.transferCustomer ?? 0) + Number(v.dropCustomer ?? 0) + Number(v.commissionCustomer ?? 0)
                    return ce > 0 ? (
                      <div className="flex items-center justify-between pt-2 border-t border-primary/20 text-xs">
                        <span className="text-muted-foreground">إجمالي بنود العميل</span>
                        <b className="text-primary tnum num-ltr">{fmtNum(ce)} ج.م</b>
                      </div>
                    ) : null
                  })()}
                </div>
                {/* بلوك بنود المقاول (تكلفة) — أسفل */}
                <div className="rounded-lg border border-muted-foreground/30 bg-muted/30 p-4 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Truck className="size-4" />
                    بنود المقاول (تكلفة)
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
                    {([
                      { key: 'aging', label: 'تعتيق' },
                      { key: 'overnight', label: 'مبيت' },
                      { key: 'transfer', label: 'تحويلة' },
                      { key: 'drop', label: 'دروب' },
                      { key: 'commission', label: 'عمولة' },
                    ] as const).map((r) => (
                      <div key={r.key} className="space-y-1">
                        <label className="text-xs font-medium block">{r.label}</label>
                        <Input
                          type="number"
                          value={(v as any)[r.key] ?? ''}
                          onChange={(e) => setV({ ...v, [r.key]: e.target.value })}
                          placeholder=""
                          className="tnum h-11 min-h-[44px] w-full text-sm rounded-[8px]"
                        />
                      </div>
                    ))}
                  </div>
                  {(() => {
                    const ce = Number(v.aging ?? 0) + Number(v.overnight ?? 0) + Number(v.transfer ?? 0) + Number(v.drop ?? 0) + Number(v.commission ?? 0)
                    return ce > 0 ? (
                      <div className="flex items-center justify-between pt-2 border-t border-muted-foreground/20 text-xs">
                        <span className="text-muted-foreground">إجمالي بنود المقاول</span>
                        <b className="text-foreground tnum num-ltr">{fmtNum(ce)} ج.م</b>
                      </div>
                    ) : null
                  })()}
                </div>
                {/* ملخص الإجماليات والربح النهائي — النموذج الجديد: قيمة العربة × عدد العربيات = الإجمالي */}
                {(() => {
                  const count = Math.max(1, Number(v.truckCount ?? truckRows[0]?.count ?? 1) || 1)
                  const freight = Number(v.freightTotal ?? 0) || 0
                  const cost = Number(v.totalSuppliers ?? 0) || 0
                  const custItems = Number(v.agingCustomer ?? 0) + Number(v.overnightCustomer ?? 0) + Number(v.transferCustomer ?? 0) + Number(v.dropCustomer ?? 0) + Number(v.commissionCustomer ?? 0)
                  const conItems = Number(v.aging ?? 0) + Number(v.overnight ?? 0) + Number(v.transfer ?? 0) + Number(v.drop ?? 0) + Number(v.commission ?? 0)
                  const perTruckCust = Math.round((freight + custItems) * 100) / 100
                  const perTruckCon = Math.round((cost + conItems) * 100) / 100
                  const custTotal = Math.round(perTruckCust * count * 100) / 100
                  const conTotal = Math.round(perTruckCon * count * 100) / 100
                  if (!custTotal && !conTotal) return null
                  const profit = Math.round((custTotal - conTotal) * 100) / 100
                  // عرض الحسبة بجوار الإجمالي: «قيمة العربة × العدد = الإجمالي»
                  const perTruckHint = (perTruck: number) => (count > 1 && perTruck > 0 ? `${fmtNum(perTruck)} × ${fmtNum(count)}` : '')
                  return (
                    <div className="rounded-lg border border-primary/30 bg-card p-2.5 space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className="text-[10px] text-muted-foreground">إجمالي العميل</div>
                          <div className="text-sm font-bold tnum num-ltr text-primary">{fmtNum(custTotal)} ج.م</div>
                          {perTruckHint(perTruckCust) && <div className="text-[10px] text-muted-foreground tnum num-ltr">{perTruckHint(perTruckCust)}</div>}
                        </div>
                        <div>
                          <div className="text-[10px] text-muted-foreground">إجمالي المقاول</div>
                          <div className="text-sm font-bold tnum num-ltr text-foreground">{fmtNum(conTotal)} ج.م</div>
                          {perTruckHint(perTruckCon) && <div className="text-[10px] text-muted-foreground tnum num-ltr">{perTruckHint(perTruckCon)}</div>}
                        </div>
                        <div>
                          <div className="text-[10px] text-muted-foreground">صافي الربح</div>
                          <div className={cn('text-sm font-bold tnum num-ltr', profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
                            {profit < 0 ? '−' : ''}{fmtNum(Math.abs(profit))} ج.م
                          </div>
                          {count > 1 && <div className="text-[10px] text-muted-foreground">للعربة × {fmtNum(count)}</div>}
                        </div>
                      </div>
                      <div className="text-[10px] text-muted-foreground border-t border-primary/15 pt-1.5">
                        المبالغ بالأعلى لـ عربة واحدة — الإجماليات = عدد العربيات ({fmtNum(count)}) × قيمة العربة
                      </div>
                    </div>
                  )
                })()}
              </div>
            </>
          )}
          <div>
            <label className="text-xs font-medium">عدد القطع</label>
            <Input type="number" value={v.policyQty} onChange={(e) => setV({ ...v, policyQty: e.target.value })} placeholder="0" />
          </div>
          {/* قسم الشاحنة الواحدة — النموذج الجديد: نوع واحد + عدد عربيات. المبالغ لـ عربة
              واحدة والإجماليات = عدد العربيات × قيمة العربة (تُحفظ perTruckPricing=true) */}
          <SingleTruckSection
            typeId={truckRows[0]?.typeId ?? ''}
            count={truckRows[0]?.count ?? '1'}
            onTypeChange={onSingleTruckType}
            onCountChange={onSingleTruckCount}
            types={truckTypes}
            typesReady={truckTypesReady}
            onManage={() => setManageTypesOpen(true)}
            canManage={has('shipments.create') || has('shipments.edit')}
          />
          <div className="sm:col-span-2">
            <label className="text-xs font-medium">ملاحظات</label>
            <Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} rows={2} />
          </div>
        </div>
        {err && <div className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">{err}</div>}
        {dupInfo && (
          <div className="flex items-center justify-between gap-2 flex-wrap rounded-md border border-amber-300 bg-amber-50 px-3 py-2 dark:border-amber-900/60 dark:bg-amber-950/30">
            <span className="text-xs text-amber-800 dark:text-amber-200">
              الشحنة المسجلة: <b className="tnum">{dupInfo.existingShipmentNo}</b>{dupInfo.existingContractor ? ` — ${dupInfo.existingContractor}` : ''}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="min-h-[36px]"
              onClick={() => {
                onOpenChange(false)
                if (v.deliveryNumber) onViewExisting?.(String(v.deliveryNumber).trim())
              }}
            >
              عرض الشحنة المسجلة
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button>
          <Button onClick={submit} disabled={loading || !v.recipientName || !v.contractorId}>{loading ? 'جاري الحفظ...' : 'حفظ الشحنة'}</Button>
        </DialogFooter>
      </DialogContent>
      {/* إدارة أنواع الشاحنات — تُفتح من زر الترس في قسم الشاحنات */}
      <TruckTypesManageDialog open={manageTypesOpen} onOpenChange={setManageTypesOpen} />
    </Dialog>
  )
}

function ShipmentDetail({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged?: () => void }) {
  const { toast } = useToast()
  const { has } = useAuth()
  const { confirmDelete, confirm: confirmDialog } = useConfirm()
  // صلاحية رؤية الأسعار — تتحكم في إظهار المبالغ المالية في بطاقة الشحنة
  const canPrices = useCanPrices()
  // صلاحية رؤية بنود النقلة الإضافية (تعتيق/مبيت/تحويلة/دروب) — تشغيلية منفصلة
  const canExtras = useCanExtras()
  // رؤية الأعمدة المستقلة (shipcols.*) — تُوحَّد مع الجدول والخادم في كل شاشات العرض
  const cols = useShipmentCols()
  // صلاحيات التشغيل — يفرضها الخادم أيضًا (تعديل الحقول البيضاء / تغيير الحالة)
  const canEdit = has('shipments.edit')
  const canChangeStatus = has('shipments.status')
  const { data: shipment, error: shipmentError, mutate } = useSWR<any>(`/api/shipments/${id}`, fetcher)
  const { items: statusItems } = useLookup('shipment_status')
  const { items: collectionItems } = useLookup('collection_status')
  // خيارات نافذة التعديل — أطراف/فروع/مخازن/أنواع الحمولة
  const { data: editParties } = useSWR<{ items: any[] }>('/api/parties?type=customer', fetcher)
  const { data: editContractors } = useSWR<{ items: any[] }>('/api/parties?type=contractor', fetcher)
  const { data: editBranches } = useSWR<{ items: any[] }>('/api/branches', fetcher)
  const { data: editWarehouses } = useSWR<{ items: any[] }>('/api/warehouses', fetcher)
  // أنواع الشاحنات من قاعدة البيانات — لصفوف التعديل وعرض توزيع الشاحنات في التفاصيل
  const { types: truckTypes, ready: truckTypesReady } = useTruckTypes()
  const [manageTypesOpen, setManageTypesOpen] = React.useState(false)
  const [statusOpen, setStatusOpen] = React.useState(false)
  const [newStatus, setNewStatus] = React.useState('')
  const [statusNotes, setStatusNotes] = React.useState('')
  const [waybillOpen, setWaybillOpen] = React.useState(false)
  const [codOpen, setCodOpen] = React.useState(false)
  const [codCustomerAmount, setCodCustomerAmount] = React.useState('')
  const [codContractorAmount, setCodContractorAmount] = React.useState('')
  // نافذة تعديل الشحنة — الحقول البيضاء المتوافقة مع الخادم
  const [editOpen, setEditOpen] = React.useState(false)
  const [editLoading, setEditLoading] = React.useState(false)
  const [editErr, setEditErr] = React.useState('')
  const [ev, setEv] = React.useState<any>(null)
  // نموذج الشحنة: قسم الشاحنة الواحدة في نافذة التعديل — تُفتح بنوع الشحنة المخزن وعدده
  // (JSON الصفوف أو أعمدة المقاسات للشحنات القديمة) بعد تحميل قائمة الأنواع من قاعدة البيانات
  const [editTruckRows, setEditTruckRows] = React.useState<TruckRow[]>([])
  const editTruckRowsInitRef = React.useRef(false)
  // شحنات قديمة محفوظة بأكثر من نوع شاحنة: لا يوجد «نوع واحد» تُفتح به صامتًا — تُفتح
  // القائمة بلا نوع مختار مع تحذير يعرض الصفوف المخزنة، والمالك يصححها يدويًا (نوع واحد
  // وعدده ثم حفظ). لا دمج ولا حذف ولا إعادة حساب صامتة — ولا يُرسل شيء دون لمس القسم.
  const [editMultiRows, setEditMultiRows] = React.useState<TruckRow[]>([])
  // هل لمس المالك قسم الشاحنة في نافذة التعديل؟ بدون لمس: لا يُرسل truckRows فتبقى
  // الصفوف والإجماليات المخزنة كما هي تمامًا
  const editTruckTouchedRef = React.useRef(false)
  // مزامنة الصف الواحد إلى الحقول المخزنة (truckCount + truckRows + الأعمدة القديمة +
  // نوع الحمولة المشتق) — بصف صحيح فقط (نوع مختار) حتى لا يُمس المخزون بلا قرار صريح
  const syncEditTruckFields = (row: TruckRow | null) => {
    setEv((prev: any) => {
      if (!prev || !row || !row.typeId) return prev
      const derived = loadTypeFromTruckType(truckTypes.find((t) => t.id === row.typeId))
      return { ...prev, ...truckRowsToFields([row], truckTypes), ...(derived !== null ? { loadType: derived } : {}) }
    })
  }
  React.useEffect(() => {
    if (!editOpen) { editTruckRowsInitRef.current = false; return }
    if (editTruckRowsInitRef.current || !truckTypesReady || !shipment) return
    if (canPrices) {
      const rows = truckRowsFromShipment(shipment, truckTypes)
      if (rows.length > 1) {
        // أكثر من نوع مخزن — تُفتح القائمة بلا نوع مختار (العدد = الكمية الكلية المحفوظة
        // حتى لا تتغير الإجماليات إلا بقرار صريح) مع تحذير يعرض الصفوف المخزنة
        const savedQty = Math.max(1, Number(shipment?.truckCount ?? 1) || 1)
        setEditMultiRows(rows)
        setEditTruckRows([{ typeId: '', count: String(savedQty), name: '' }])
      } else {
        setEditMultiRows([])
        setEditTruckRows(rows)
      }
    }
    editTruckRowsInitRef.current = true
  }, [editOpen, truckTypesReady, shipment, canPrices, truckTypes])
  // تغيير نوع الشاحنة الواحد في نافذة التعديل — يبني الصف الواحد ويزامن الحقول المخزنة (C)
  const onEditTruckType = (id: string, name: string) => {
    editTruckTouchedRef.current = true
    const count = String(Math.max(1, Number(editTruckRows[0]?.count) || 1))
    const next: TruckRow[] = [{ typeId: id, count, name }]
    setEditTruckRows(next)
    // صُحّحت لصف واحد — تحذير الصفوف المتعددة لم مهم بعد الحفظ
    setEditMultiRows([])
    syncEditTruckFields(next[0])
  }
  // تغيير عدد العربيات في نافذة التعديل — يحدّث الصف الواحد ويزامن truckCount + truckRows
  // (بصف صحيح فقط: تغيير العدد قبل اختيار النوع لا يمس المخزون حتى يُختار النوع)
  const onEditTruckCount = (count: string) => {
    editTruckTouchedRef.current = true
    const row = editTruckRows[0]
    const next: TruckRow[] = [{ typeId: row?.typeId ?? '', count, name: row?.name ?? '' }]
    setEditTruckRows(next)
    syncEditTruckFields(next[0].typeId ? next[0] : null)
  }
  // إعادة الجدولة لليوم (بتقف تاني يوم) — hook قبل أي early return
  const [rescheduleLoading, setRescheduleLoading] = React.useState(false)
  // حماية من الضغط المكرر — كل عملية تُنفّذ مرة واحدة حتى مع النقر المتكرر
  const [statusLoading, setStatusLoading] = React.useState(false)
  const [codLoading, setCodLoading] = React.useState(false)
  const [deleteLoading, setDeleteLoading] = React.useState(false)

  React.useEffect(() => {
    if (shipment && codOpen) {
      setCodCustomerAmount(String(shipment.freightTotal ?? 0))
      setCodContractorAmount(String(shipment.totalSuppliers ?? shipment.freightCost ?? 0))
    }
  }, [shipment, codOpen])

  // خطأ التحميل — بدل تعليق المستخدم على هيكل تحميل إلى الأبد (مثل شحنة حُذفت من جهاز آخر
  // أو انقطاع شبكة): رسالة واضحة + إعادة محاولة + رجوع — لا طريق مسدود
  if (shipmentError) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between print:hidden">
          <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="size-4" /> رجوع للقائمة</Button>
        </div>
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="p-6 flex flex-col items-center gap-3 text-center">
            <AlertTriangle className="size-8 text-destructive" />
            <div className="text-sm font-semibold">تعذّر تحميل بيانات الشحنة</div>
            <div className="text-xs text-muted-foreground">
              {shipmentError?.message || 'خطأ غير متوقع'} — قد تكون الشحنة حُذفت أو الرابط غير صحيح.
            </div>
            <div className="flex gap-2 flex-wrap justify-center">
              <Button variant="outline" size="sm" onClick={() => mutate()} className="min-h-[40px]">إعادة المحاولة</Button>
              <Button variant="outline" size="sm" onClick={onBack} className="min-h-[40px]">رجوع للقائمة</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }
  // أثناء التحميل — زر رجوع ظاهر دائمًا حتى لو تأخر الرد (لا حبس المستخدم بلا مخرج)
  if (!shipment) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between print:hidden">
          <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="size-4" /> رجوع للقائمة</Button>
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    )
  }

  const STATUS_LOOKUP: Record<string, { label: string; tone: string }> = Object.fromEntries(
    statusItems.map((i) => [i.key, { label: i.label, tone: i.tone || '' }]),
  )
  const COLLECTION_LOOKUP: Record<string, { label: string; tone: string }> = Object.fromEntries(
    collectionItems.map((i) => [i.key, { label: i.label, tone: i.tone || '' }]),
  )
  const sMeta = STATUS_LOOKUP[shipment.status] || { label: shipment.status, tone: '' }
  const cMeta = COLLECTION_LOOKUP[shipment.collectionStatus] || { label: shipment.collectionStatus, tone: '' }
  // هامش الربح الصحيح = إجمالي العميل − إجمالي المقاول (شامل البنود والعمولة) — يظهر سالب أحمر لو خسارة
  const tripMargin = shipment.tripMargin ?? (((shipment.grand ?? 0) || ((Number(shipment.freightTotal ?? shipment.freightCost ?? 0) || 0) + (Number(shipment.agingCustomer ?? 0) || 0) + (Number(shipment.overnightCustomer ?? 0) || 0) + (Number(shipment.transferCustomer ?? 0) || 0) + (Number(shipment.dropCustomer ?? 0) || 0) + (Number(shipment.commissionCustomer ?? 0) || 0)))
    - ((Number(shipment.totalSuppliers ?? 0) || 0) + (Number(shipment.aging ?? 0) || 0) + (Number(shipment.overnight ?? 0) || 0) + (Number(shipment.transfer ?? 0) || 0) + (Number(shipment.drop ?? 0) || 0) + (Number(shipment.commission ?? 0) || 0)))
  // النموذج الجديد: عدد العربيات المحفوظ هو المضاعِف (للحسبة الظاهرة «قيمة العربة × العدد»)
  const detailQty = shipment.perTruckPricing ? Math.max(1, Number(shipment.truckCount ?? 1) || 1) : 1
  // تفاصيل بطاقات الإجماليات — الأرقام نفسها التي يُحسب منها صافي الربح:
  // إجمالي العميل = (نولون العميل + بنود العميل) × عدد العربيات — وكذلك المقاول.
  // النولون وحده يظهر سطرًا تفصيليًا داخل البطاقة — لا رقم رئيسي بنولون فقط ولا إجمالي صامت
  const r2d = (x: number) => Math.round(x * 100) / 100
  const detailCustItems = (Number(shipment.agingCustomer ?? 0) || 0) + (Number(shipment.overnightCustomer ?? 0) || 0) + (Number(shipment.transferCustomer ?? 0) || 0) + (Number(shipment.dropCustomer ?? 0) || 0) + (Number(shipment.commissionCustomer ?? 0) || 0)
  const detailConItems = (Number(shipment.aging ?? 0) || 0) + (Number(shipment.overnight ?? 0) || 0) + (Number(shipment.transfer ?? 0) || 0) + (Number(shipment.drop ?? 0) || 0) + (Number(shipment.commission ?? 0) || 0)
  const detailCustFreight = Number(shipment.freightTotal ?? shipment.freightCost ?? 0) || 0
  const detailConFreight = Number(shipment.totalSuppliers ?? 0) || 0
  const detailCustTotal = shipment.grand != null ? r2d(Number(shipment.grand)) : r2d((detailCustFreight + detailCustItems) * detailQty)
  const detailConTotal = shipment.contractorTotal != null ? r2d(Number(shipment.contractorTotal)) : r2d((detailConFreight + detailConItems) * detailQty)
  const detailTripMargin = shipment.tripMargin != null ? r2d(Number(shipment.tripMargin)) : r2d(detailCustTotal - detailConTotal)
  // بنود النقلة داخل البطاقات تُعرض لمن يملك صلاحية الأسعار أو البنود (نفس حُكم بطاقة المبالغ أدناه)
  const detailShowItems = canPrices || canExtras
  // تحقق فوري لمبالغ تسوية COD — منع الإرسال بمبالغ غير صالحة برسالة واضحة قبل الخادم
  // (الخادم يرفض صفر/سالب — كان المستخدم يكتشف ذلك بعد الحفظ فقط)
  const codCustomerNum = Number(codCustomerAmount)
  const codContractorNum = Number(codContractorAmount)
  const codError = !codCustomerAmount || !Number.isFinite(codCustomerNum) || codCustomerNum <= 0
    ? 'مبلغ تحصيل العميل يجب أن يكون أكبر من صفر'
    : !codContractorAmount || !Number.isFinite(codContractorNum) || codContractorNum < 0
      ? 'مبلغ صرف المقاول لا يمكن أن يكون سالبًا أو فارغًا'
      : ''
  // قاعدة «بتقف تاني يوم» — الشحنة متوقفة عن التحميل لأنها لم تُحمّل في يومها
  const stopped = isShipmentStoppedNextDay(shipment)
  const reschedule = async () => {
    const ok = await confirmDialog({
      title: 'إعادة جدولة الشحنة لليوم',
      message: 'هيتم تحديث تاريخ الشحنة لليوم وإلغاء الإيقاف (بتقف تاني يوم) — وبكذا تسمح بالتحميل النهارده. متابعة؟',
      variant: 'primary',
      confirmText: 'جدولة لليوم',
    })
    if (!ok) return
    setRescheduleLoading(true)
    try {
      await apiPost(`/api/shipments/${id}/reschedule`, {})
      toast({ title: 'تمت إعادة الجدولة لليوم — الشحنة مسموح تحميلها' })
      mutate()
      onChanged?.()
    } catch (e: any) {
      toast({ title: 'تعذّرت إعادة الجدولة', description: e.message, variant: 'destructive' })
    } finally { setRescheduleLoading(false) }
  }
  // آلة الحالات الصارمة: الحالات النهائية لا تقبل التغيير، والانتقالات تقتصر على الجدول المعتمد
  const isTerminal = isTerminalShipmentStatus(shipment.status)
  const allowedNext = allowedShipmentTransitions(shipment.status).map((key) => ({
    key,
    label: STATUS_LOOKUP[key]?.label ?? shipmentStatusLabel(key),
    tone: STATUS_LOOKUP[key]?.tone || shipmentStatusDef(key)?.tone || '',
  }))

  const changeStatus = async () => {
    if (!newStatus || isTerminal) return
    // تأكيد قبل تغيير الحالة — تشغيلية جوهرية (primary)
    const targetLabel = STATUS_LOOKUP[newStatus]?.label ?? shipmentStatusLabel(newStatus)
    const ok = await confirmDialog({
      title: 'تغيير حالة الشحنة',
      message: `سيتم تغيير حالة الشحنة إلى «${targetLabel}». هل تريد المتابعة؟`,
      variant: 'primary',
      confirmText: 'تغيير الحالة',
    })
    if (!ok) return
    if (statusLoading) return
    setStatusLoading(true)
    try {
      // الخادم يفرض آلة الحالات — 409 برسالة عربية عند انتقال غير مسموح
      await apiPost(`/api/shipments/${id}/status`, { status: newStatus, notes: statusNotes })
      toast({ title: 'تم تحديث الحالة' })
      setStatusOpen(false); setNewStatus(''); setStatusNotes('')
      mutate()
      onChanged?.()
    } catch (e: any) {
      toast({ title: 'تعذّر تغيير الحالة', description: e.message, variant: 'destructive' })
    } finally { setStatusLoading(false) }
  }

  const settleCOD = async () => {
    if (codLoading) return
    setCodLoading(true)
    try {
      const res = await apiPost(`/api/shipments/${id}/settle-cod`, {
        customerAmount: Number(codCustomerAmount) || 0,
        contractorAmount: Number(codContractorAmount) || 0,
      })
      toast({ title: 'تمت تسوية COD', description: `قبض ${res.receiptVoucherNo ?? '—'} • صرف ${res.paymentVoucherNo ?? '—'}` })
      setCodOpen(false)
      mutate()
      onChanged?.()
    } catch (e: any) { toast({ title: 'خطأ', description: e.message, variant: 'destructive' }) }
    finally { setCodLoading(false) }
  }

  const remove = async () => {
    const ok = await confirmDelete({
      title: 'حذف الشحنة',
      message: 'هل تريد حذف هذه الشحنة؟ لا يمكن التراجع.',
    })
    if (!ok) return
    if (deleteLoading) return
    setDeleteLoading(true)
    try {
      await apiDelete(`/api/shipments/${id}`)
      toast({ title: 'تم الحذف' })
      onChanged?.()
      onBack()
    } catch (e: any) { toast({ title: 'خطأ', description: e.message, variant: 'destructive' }) }
    finally { setDeleteLoading(false) }
  }

  // فتح نافذة التعديل — الحقول البيضاء المتوافقة مع الخادم
  // الحقول التشغيلية (عدد القطع/الشاحنات) للجميع — كانت تُملأ للمستخدم بدون صلاحية الأسعار
  // ثم تُسقط بصمت عند الحفظ (تعديل ضائع) — تُصلح الآن بإرسالها فعليًا
  const openEdit = () => {
    if (!shipment) return
    setEv({
      billNo: shipment.billNo ?? '', recipientName: shipment.recipientName ?? '', deliveryPhones: shipment.deliveryPhones ?? '',
      destination: shipment.destination ?? '', destinationEn: shipment.destinationEn ?? '', routeCode: shipment.routeCode ?? '',
      loadType: shipment.loadType ?? '', customerId: shipment.customerId ?? '', contractorId: shipment.contractorId ?? '',
      branchId: shipment.branchId ?? '', warehouseId: shipment.warehouseId ?? '', notes: shipment.notes ?? '',
      vehicleNo: shipment.vehicleNo ?? '', shipToParty: shipment.shipToParty ?? '',
      shipPart: shipment.shipPart ?? '', worker: shipment.worker ?? '',
      policyQty: shipment.policyQty ?? '', truckCount: shipment.truckCount ?? '',
      ...(canPrices ? {
        freightCost: shipment.freightCost ?? '', freightTotal: shipment.freightTotal ?? '', totalSuppliers: shipment.totalSuppliers ?? '',
        salePrice: shipment.salePrice ?? '', customerPay: shipment.customerPay ?? '',
        aging: shipment.aging ?? '', overnight: shipment.overnight ?? '', returns: shipment.returns ?? '',
        transfer: shipment.transfer ?? '', other: shipment.other ?? '', drop: shipment.drop ?? '',
        agingCustomer: shipment.agingCustomer ?? '', overnightCustomer: shipment.overnightCustomer ?? '',
        transferCustomer: shipment.transferCustomer ?? '', dropCustomer: shipment.dropCustomer ?? '',
        commission: shipment.commission ?? '', commissionCustomer: shipment.commissionCustomer ?? '',
        ton15: shipment.ton15 ?? '', ton3: shipment.ton3 ?? '', m6: shipment.m6 ?? '',
      } : {}),
    })
    // قسم الشاحنة الواحدة — يُبنى تلقائيًا بعد تحميل قائمة الأنواع (JSON الصفوف أو
    // الأعمدة القديمة، وتحذير الصفوف المتعددة للشحنات القديمة المخزنة بأكثر من نوع)
    setEditTruckRows([])
    setEditMultiRows([])
    editTruckTouchedRef.current = false
    editTruckRowsInitRef.current = false
    setEditErr('')
    setEditOpen(true)
  }

  const submitEdit = async () => {
    if (!ev) return
    setEditLoading(true); setEditErr('')
    try {
      // تحقق الأرقام السالبة قبل الإرسال — رسالة عربية بأسماء الحقول بدل انتظار رفض الخادم
      const neg = firstNegativeError(ev)
      if (neg) { setEditErr(neg); setEditLoading(false); return }
      // قسم الشاحنة الواحدة: لو لمس المالك النوع/العدد دون اختيار نوع صحيح وعدد ≥ ١
      // → منع الحفظ برسالة واضحة (لا يُحفظ تعديل جزئي يُفسد صفوف الشاحنات المخزنة).
      // عدم لمس القسم إطلاقًا يترك المخزون كما هو تمامًا — لا إرسال ولا تغيير.
      if (editTruckTouchedRef.current) {
        if (!editTruckRows[0]?.typeId) {
          setEditErr('اختر نوع الشاحنة الصحيح وعدد العربيات ثم احفظ — لا يُحفظ قسم الشاحنة بلا نوع مختار')
          setEditLoading(false); return
        }
        const cnt = Number(editTruckRows[0]?.count)
        if (!Number.isFinite(cnt) || cnt < 1) {
          setEditErr('عدد العربيات يجب أن يكون ١ على الأقل — أدخل العدد الصحيح ثم احفظ')
          setEditLoading(false); return
        }
      }
      const payload: Record<string, unknown> = {}
      for (const k of SHIPMENT_EDIT_TEXT_FIELDS) payload[k] = ev[k] ?? ''
      // الشحنات القديمة (perTruckPricing=false): المبالغ المخزنة لكل النقلة بعدد محفوظ —
      // تغيير عدد العربيات يعني إعادة كتابة الإجماليات بالعدد الجديد: المخزن × (الجديد ÷ المحفوظ)
      // بنفس نسبة المعاينة الحية في الملخص — المخزون القديم لا يتغير إلا هنا (عند الحفظ الفعلي)،
      // والحقول المرجعية (سعر البيع/التحصيل/المرتجع/أخرى) وتكلفة النولون الاحتياطية لا تُضرب
      const legacyShipment = !(shipment as any)?.perTruckPricing
      const savedQty = Math.max(1, Number(shipment?.truckCount ?? 1) || 1)
      const newQtyRaw = Number(ev.truckCount)
      const newQty = Math.max(1, Number.isFinite(newQtyRaw) && newQtyRaw > 0 ? newQtyRaw : savedQty)
      const LEGACY_SCALE_FIELDS = new Set<string>([
        'freightTotal', 'totalSuppliers', 'aging', 'overnight', 'transfer', 'drop', 'commission',
        'agingCustomer', 'overnightCustomer', 'transferCustomer', 'dropCustomer', 'commissionCustomer',
      ])
      // الحقول التشغيلية (كميات) تُرسل لكل من يملك التعديل — المبالغ والبنود لمن يملك صلاحية الأسعار
      for (const k of SHIPMENT_EDIT_NUM_FIELDS) {
        if (!canPrices && !(SHIPMENT_EDIT_COUNT_FIELDS as readonly string[]).includes(k)) continue
        let v: unknown = ev[k] ?? ''
        if (legacyShipment && canPrices && LEGACY_SCALE_FIELDS.has(k) && v !== '' && v != null) {
          const n = Number(v)
          if (Number.isFinite(n)) v = String(Math.round(n * newQty / savedQty * 100) / 100)
        }
        payload[k] = v
      }
      // A1/A2 — صفوف الشاحنات تُرسل فقط عند لمسها: تعديل العدد في نافذة التعديل كان
      // يُحدّث truckCount ويترك JSON الصفوف ستاليًا — فتظهر التفاصيل «جامبو ×2» لشحنة
      // محفوظة بكمية 1. إرسال JSON المتزامن يُبقي الكمية والصفوف متطابقين دائمًا
      if (ev.truckRows !== undefined && ev.truckRows !== null) payload.truckRows = ev.truckRows
      // 409: حماية الخادم للمبالغ على الشحنات المحصّلة/المرحّلة قيدها — رسالة الخادم عربية
      await apiPatch(`/api/shipments/${id}`, payload)
      toast({ title: 'تم حفظ التعديلات بنجاح' })
      setEditOpen(false)
      mutate()
      onChanged?.()
    } catch (e: any) {
      setEditErr(e.message)
    } finally { setEditLoading(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="size-4" /> رجوع للقائمة</Button>
        <div className="flex gap-2 flex-wrap items-center">
          {has('shipments.print') && (
            <Button variant="outline" size="sm" className="min-h-[40px]" onClick={() => setWaybillOpen(true)}><Printer className="size-4" /> طباعة بوليصة</Button>
          )}
          {/* إعادة الجدولة لليوم — إلغاء إيقاف «بتقف تاني يوم» */}
          {stopped && canEdit && (
            <Button variant="outline" size="sm" className="min-h-[40px] font-bold text-rose-700 border-rose-300 hover:bg-rose-50 dark:text-rose-300 dark:border-rose-900/60 dark:hover:bg-rose-950/40" disabled={rescheduleLoading} onClick={reschedule}>
              جدولة لليوم
            </Button>
          )}
          {/* تسوية COD تتطلب صلاحية الأسعار + صلاحية التسوية (الخادم يفرضها — الآن الواجهة مطابقة) */}
          {canPrices && has('shipments.settle') && <Button variant="outline" size="sm" className="min-h-[40px]" onClick={() => setCodOpen(true)}><Banknote className="size-4" /> تسوية COD</Button>}
          {/* تعديل الشحنة — الحقول البيضاء المتوافقة مع الخادم */}
          {canEdit && <Button variant="outline" size="sm" className="min-h-[40px]" onClick={openEdit}><Pencil className="size-4" /> تعديل</Button>}
          {/* آلة الحالات الصارمة: الحالة النهائية لا تقبل التغيير */}
          {isTerminal && <span className="text-[11px] text-muted-foreground">حالة نهائية — لا يمكن التغيير</span>}
          {canChangeStatus && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-[40px]"
              onClick={() => { setNewStatus(''); setStatusNotes(''); setStatusOpen(true) }}
              disabled={isTerminal}
              title={isTerminal ? 'حالة نهائية — لا يمكن التغيير' : undefined}
            >
              تغيير الحالة
            </Button>
          )}
          {has('shipments.delete') && (
            <Button variant="outline" size="sm" className="text-destructive min-h-[40px]" disabled={deleteLoading} onClick={remove}>
              {deleteLoading ? 'جاري الحذف...' : <><Trash2 className="size-4" /> حذف</>}
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardContent className="p-5">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div>
              <div className="text-xs text-muted-foreground">رقم الشحنة</div>
              <div className="text-2xl font-bold font-mono">{shipment.shipmentNo}</div>
              {shipment.billNo && <div className="text-sm text-muted-foreground tnum mt-1">بوليصة: {shipment.billNo}</div>}
            </div>
            <div className="flex gap-2 flex-wrap">
              <Badge variant="outline" className={cn('font-bold', sMeta.tone)}>{sMeta.label}</Badge>
              <Badge variant="outline" className={cn('font-bold', cMeta.tone)}>{cMeta.label}</Badge>
              {stopped && (
                <Badge variant="outline" className="font-bold bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-900/60">
                  متوقفة — بتقف تاني يوم
                </Badge>
              )}
            </div>
          </div>
          {stopped && (
            <div className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
              الشحنة متوقفة عن التحميل (بتقف تاني يوم) — بتاريخ {shipment.date ? fmtDate(shipment.date) : '—'} ولم تُحمّل في يومها.
              إما إعادة جدولتها لليوم من زر «جدولة لليوم» أو تسجيلها مبيت/تعتيق/مؤجلة وفق الواقع.
            </div>
          )}
        </CardContent>
      </Card>

      {/* شريط الإجماليات — كل بطاقة تُظهر الإجمالي نفسه الذي يُحسب منه صافي الربح
          (نولون + بنود × عدد العربيات) مع الحسبة الظاهرة، والنولون وحده سطر تفصيلي
          داخل البطاقة — لا رقم رئيسي بنولون فقط ولا إجمالي صامت */}
      {(cols.freight || cols.suppliers || cols.margin) && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
            {cols.freight && (
              <div>
                <div className="text-xs text-muted-foreground">إجمالي العميل (نولون + بنود العميل){detailQty > 1 ? ` — ${fmtNum(detailQty)} عربيات` : ''}</div>
                <div className="text-lg font-bold tnum num-ltr text-primary">{fmtNum(detailCustTotal)} ج.م</div>
                <div className="text-[10px] text-muted-foreground tnum num-ltr">
                  نولون العميل: {fmtNum(detailCustFreight)}{detailQty > 1 && detailCustFreight > 0 ? ` × ${fmtNum(detailQty)} = ${fmtNum(r2d(detailCustFreight * detailQty))}` : ''}
                </div>
                {detailShowItems && detailCustItems > 0 && (
                  <div className="text-[10px] text-muted-foreground tnum num-ltr">
                    بنود العميل: {fmtNum(detailCustItems)}{detailQty > 1 ? ` × ${fmtNum(detailQty)} = ${fmtNum(r2d(detailCustItems * detailQty))}` : ''}
                  </div>
                )}
              </div>
            )}
            {cols.suppliers && (
              <div className={cn(cols.freight && 'sm:border-x sm:border-border/60')}>
                <div className="text-xs text-muted-foreground">إجمالي المقاول (نولون + بنود المقاول){detailQty > 1 ? ` — ×${fmtNum(detailQty)}` : ''}</div>
                <div className="text-lg font-bold tnum num-ltr">{fmtNum(detailConTotal)} ج.م</div>
                <div className="text-[10px] text-muted-foreground tnum num-ltr">
                  نولون المقاول: {fmtNum(detailConFreight)}{detailQty > 1 && detailConFreight > 0 ? ` × ${fmtNum(detailQty)} = ${fmtNum(r2d(detailConFreight * detailQty))}` : ''}
                </div>
                {detailShowItems && detailConItems > 0 && (
                  <div className="text-[10px] text-muted-foreground tnum num-ltr">
                    بنود المقاول: {fmtNum(detailConItems)}{detailQty > 1 ? ` × ${fmtNum(detailQty)} = ${fmtNum(r2d(detailConItems * detailQty))}` : ''}
                  </div>
                )}
              </div>
            )}
            {cols.margin && (
              <div>
                <div className="text-xs text-muted-foreground">صافي الربح (إجمالي العميل − إجمالي المقاول)</div>
                <div className={cn('text-lg font-bold tnum num-ltr', detailTripMargin >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
                  {fmtNum(detailTripMargin)} ج.م
                </div>
                <div className="text-[10px] text-muted-foreground tnum num-ltr">
                  {fmtNum(detailCustTotal)} − {fmtNum(detailConTotal)} = {fmtNum(detailTripMargin)}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-4 space-y-2 text-sm">
            <h3 className="font-semibold mb-2">بيانات العميل والتسليم</h3>
            <Row label="العميل" value={shipment.customer?.name || shipment.recipientName || '-'} />
            <Row label="جهة الشحن" value={shipment.shipToParty || '-'} />
            <Row label="هاتف التوصيل" value={shipment.deliveryPhones || '-'} ltr />
            <Row label="رقم أمر الشحن عند العميل" value={shipment.shipPart || '-'} ltr />
            <Row label="العامل" value={shipment.worker || '-'} />
            <Row label="الوجهة" value={shipment.destination || '-'} />
            <Row label="الوجهة (EN)" value={shipment.destinationEn || '-'} ltr />
            <Row label="خط السير/التكويد" value={shipment.routeCode || '-'} />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-2 text-sm">
            <h3 className="font-semibold mb-2">بيانات التشغيل</h3>
            <Row label="الفرع" value={shipment.branch?.name || '-'} />
            <Row label="المخزن" value={shipment.warehouse?.name || '-'} />
            <Row label="المقاول" value={shipment.contractor?.name || '-'} />
            <Row label="نوع الحمولة" value={shipment.loadType || '-'} />
            <Row label="رقم السيارة" value={shipment.vehicleNo || '-'} ltr />
            <Row label="الكمية (سياسات)" value={fmtNum(shipment.policyQty)} />
            <Row
              label="عدد الشاحنات"
              value={fmtNum(shipment.truckCount ?? (((shipment.ton15 ?? 0) + (shipment.ton3 ?? 0) + (shipment.m6 ?? 0)) || null))}
            />
            {/* الشاحنات — أسماء وعدد من صفوف النقلة المخزنة (الأنواع الديناميكية)؛
                الشحنات القديمة بدون JSON تُعرض بتوزيع المقاسات القديم كما هي تمامًا */}
            {(() => {
              const breakdown = shipmentTruckBreakdown(shipment, truckTypes)
              if (breakdown) return <Row label="الشاحنات (الأنواع)" value={breakdown} />
              return <Row label="توزيع المقاسات (1.5ط / 3ط / 6م)" value={`${fmtNum(shipment.ton15)} / ${fmtNum(shipment.ton3)} / ${fmtNum(shipment.m6)}`} />
            })()}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* بطاقة المبالغ المالية — كل سطر يظهر وفق صلاحيته (عمود مستقل shipcols.* أو الفئة الأوسع) */}
        {(() => {
          const showFreightCost = cols.freight
          const showFreightTotal = cols.freight
          const showSalePrice = canPrices
          const showCustomerPay = canPrices
          const showSuppliers = cols.suppliers
          const showAging = canExtras || cols.aging
          const showOvernight = canExtras || cols.overnight
          const showReturns = canExtras
          const showTransfer = canExtras || cols.transfer
          const showOtherDrop = canExtras || cols.drop
          const anyRow = showFreightCost || showFreightTotal || showSalePrice || showCustomerPay || showSuppliers || showAging || showOvernight || showReturns || showTransfer || showOtherDrop
          if (!anyRow) {
            return (
              <Card>
                <CardContent className="p-4 space-y-2 text-sm">
                  <h3 className="font-semibold mb-2">المبالغ المالية</h3>
                  <p className="text-xs text-muted-foreground">المبالغ وبنود النقلة محجوبة — لا تملك صلاحية رؤيتها.</p>
                </CardContent>
              </Card>
            )
          }
          return (
            <Card>
              <CardContent className="p-4 space-y-2 text-sm">
                <h3 className="font-semibold mb-2">المبالغ المالية</h3>
                {showFreightCost && <Row label="تكلفة النولون" value={`${fmtNum(shipment.freightCost)} ج.م`} money />}
                {showFreightTotal && <Row label="إجمالي النولون" value={`${fmtNum(shipment.freightTotal)} ج.م`} money bold />}
                {showSalePrice && <Row label="سعر البيع" value={`${fmtNum(shipment.salePrice ?? 0)} ج.م`} money />}
                {showCustomerPay && <Row label="تحصيل العميل" value={`${fmtNum(shipment.customerPay)} ج.م`} money />}
                {showSuppliers && <Row label="إجمالي الموردين" value={`${fmtNum(shipment.totalSuppliers)} ج.م`} money bold />}
                {showAging && <Row label="التعتيق (للمقاول)" value={`${fmtNum(shipment.aging)} ج.م`} money />}
                {showOvernight && <Row label="المبيت (للمقاول)" value={`${fmtNum(shipment.overnight)} ج.م`} money />}
                {showReturns && <Row label="المرتجع" value={`${fmtNum(shipment.returns)} ج.م`} money />}
                {showTransfer && <Row label="التحويلة (للمقاول)" value={`${fmtNum(shipment.transfer)} ج.م`} money />}
                {showOtherDrop && <Row label="أخرى + دروب (للمقاول)" value={`${fmtNum((shipment.other ?? 0) + (shipment.drop ?? 0))} ج.م`} money />}
                {canPrices && <Row label="عمولة المقاول" value={`${fmtNum(shipment.commission ?? 0)} ج.م`} money />}
                {/* بنود العميل (إيراد) — تسعير مزدوج */}
                {canPrices && (
                  <>
                    <div className="pt-1.5 mt-1.5 border-t border-dashed">
                      <div className="text-[11px] font-semibold text-primary mb-1">بنود العميل (إيراد)</div>
                      {<Row label="تعتيق العميل" value={`${fmtNum(shipment.agingCustomer ?? 0)} ج.م`} money />}
                      {<Row label="مبيت العميل" value={`${fmtNum(shipment.overnightCustomer ?? 0)} ج.م`} money />}
                      {<Row label="تحويلة العميل" value={`${fmtNum(shipment.transferCustomer ?? 0)} ج.م`} money />}
                      {<Row label="دروب العميل" value={`${fmtNum(shipment.dropCustomer ?? 0)} ج.م`} money />}
                      {<Row label="عمولة العميل" value={`${fmtNum(shipment.commissionCustomer ?? 0)} ج.م`} money />}
                    </div>
                    {/* تجميع إجمالي العميل/المقاول/المكسب — من الخادم.
                        النموذج الجديد: إجمالي ظاهر مع الحسبة «قيمة العربة × العدد» — لا إجمالي صامت */}
                    <div className="mt-2 rounded-md border border-primary/20 bg-primary/5 p-2 space-y-1">
                      <Row label={`إجمالي العميل (نولون + بنود + عمولة)${detailQty > 1 ? ` — ${fmtNum(detailQty)} عربيات` : ''}`} value={`${fmtNum(shipment.grand ?? 0)} ج.م`} money bold />
                      {cols.suppliers && <Row label={`إجمالي المقاول (نولون + بنود + عمولة)${detailQty > 1 ? ` — ×${fmtNum(detailQty)}` : ''}`} value={`${fmtNum(shipment.contractorTotal ?? 0)} ج.م`} money bold />}
                      <div className="flex items-center justify-between pt-1 border-t border-primary/20">
                        <span className="text-xs font-semibold">صافي مكسب النقلة (إجمالي العميل − إجمالي المقاول){detailQty > 1 ? ` — ×${fmtNum(detailQty)}` : ''}</span>
                        <span className={`text-sm font-bold tnum num-ltr ${(shipment.tripMargin ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>{fmtNum(shipment.tripMargin ?? 0)} ج.م</span>
                      </div>
                      {detailQty > 1 && (
                        <div className="text-[10px] text-muted-foreground">
                          المبالغ المخزنة لـ عربة واحدة — الإجماليات أعلاه = عدد العربيات ({fmtNum(detailQty)}) × قيمة العربة
                        </div>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          )
        })()}
        <Card>
          <CardContent className="p-4 space-y-2 text-sm">
            <h3 className="font-semibold mb-2">التواريخ والملاحظات</h3>
            <Row label="تاريخ الشحن" value={fmtDate(shipment.date)} />
            <Row label="تاريخ (2)" value={fmtDate(shipment.date2)} />
            <Row label="تاريخ التسليم الفعلي" value={fmtDate(shipment.actualDeliveryDate)} />
            <Row label="ملاحظات" value={shipment.notes || '-'} />
            <Row label="ملاحظة ص" value={shipment.note1 || '-'} />
          </CardContent>
        </Card>
      </div>

      {/* Linked vouchers */}
      <Card>
        <CardContent className="p-4">
          <h3 className="font-semibold mb-3 text-sm flex items-center gap-2">
            <Link2 className="size-4 text-muted-foreground" /> السندات المرتبطة بالشحنة
          </h3>
          {(shipment.vouchers ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">لا توجد سندات مرتبطة بهذه الشحنة. استخدم «تسوية COD» لتوليد سندات قبض/صرف تلقائية.</p>
          ) : (
            <div className="space-y-2">
              {(shipment.vouchers ?? []).map((v: any) => (
                <div key={v.id} className="flex items-center justify-between gap-3 text-sm border-b last:border-0 pb-2 last:pb-0">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={v.type === 'receipt' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'}>
                      {v.type === 'receipt' ? 'قبض' : 'صرف'}
                    </Badge>
                    <span className="font-mono text-xs font-bold">{v.voucherNo}</span>
                    <span className="text-xs text-muted-foreground truncate-1">{v.description || '-'}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* مبلغ السند — يُعرض فقط لمن يملك صلاحية الأسعار */}
                    {canPrices && <span className="tnum font-bold text-sm">{fmtNum(v.amount)} ج.م</span>}
                    <span className="text-[10px] text-muted-foreground tnum">{fmtDate(v.date)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Status history */}
      <Card>
        <CardContent className="p-4">
          <h3 className="font-semibold mb-3 text-sm flex items-center gap-2">
            <Layers className="size-4 text-muted-foreground" /> سجل تغييرات الحالة
          </h3>
          {shipment.statusHistory?.length === 0 ? (
            <p className="text-sm text-muted-foreground">لا يوجد سجل تغييرات.</p>
          ) : (
            <div className="space-y-2">
              {(shipment.statusHistory ?? []).map((h: any, i: number) => {
                const statusKey = h.toStatus ?? h.status
                const statusLabel = STATUS_LOOKUP[statusKey]?.label || statusKey
                const statusTone = STATUS_LOOKUP[statusKey]?.tone || ''
                return (
                  <div key={h.id ?? i} className="flex items-center gap-3 text-sm border-b last:border-0 pb-2 last:pb-0 flex-wrap">
                    <Badge variant="outline" className={statusTone}>{statusLabel}</Badge>
                    {h.fromStatus && <span className="text-muted-foreground text-xs">من {STATUS_LOOKUP[h.fromStatus]?.label || h.fromStatus}</span>}
                    <span className="text-xs text-muted-foreground tnum">{fmtDateTime(h.changedAt ?? h.date)}</span>
                    <span className="text-xs text-muted-foreground">— {h.userName}</span>
                    {h.notes && <span className="text-xs text-muted-foreground">• {h.notes}</span>}
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Status change dialog — الانتقالات المسموحة فقط (آلة الحالات الصارمة) */}
      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>تغيير حالة الشحنة</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            {isTerminal ? (
              <div className="text-xs leading-relaxed text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2.5 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-900/50">
                حالة نهائية — لا يمكن التغيير
              </div>
            ) : allowedNext.length === 0 ? (
              <div className="text-xs leading-relaxed text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2.5 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-900/50">
                لا توجد انتقالات مسموحة من الحالة الحالية.
              </div>
            ) : (
              <>
                <Select value={newStatus} onValueChange={setNewStatus}>
                  <SelectTrigger><SelectValue placeholder="اختر الحالة الجديدة (الانتقالات المسموحة فقط)..." /></SelectTrigger>
                  <SelectContent>
                    {allowedNext.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">التسلسل القياسي: جديدة ← مستلمة ← محمّلة/في الطريق ← تم التسليم أو مرتجع</p>
              </>
            )}
            <Textarea value={statusNotes} onChange={(e) => setStatusNotes(e.target.value)} placeholder="ملاحظات (اختياري)..." rows={2} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusOpen(false)}>إلغاء</Button>
            <Button onClick={changeStatus} disabled={isTerminal || !newStatus || statusLoading}>{statusLoading ? 'جاري التغيير...' : 'تأكيد'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog — الحقول البيضاء المتوافقة مع الخادم (المبالغ لمن يملك صلاحية الأسعار) */}
      <Dialog open={editOpen} onOpenChange={(v2) => { if (!v2) setEditOpen(false) }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تعديل الشحنة {shipment.shipmentNo}</DialogTitle>
            <DialogDescription>
              تعديل بيانات الشحنة ضمن الحقول المسموحة. لا يمكن تعديل مبالغ الشحنات المحصّلة أو التي رُحّل قيدها المحاسبي (409 من الخادم).
            </DialogDescription>
          </DialogHeader>
          {ev && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
              <div>
                <label className="text-xs font-medium">رقم البوليصة</label>
                <Input value={ev.billNo} onChange={(e) => setEv({ ...ev, billNo: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium">اسم المستلم</label>
                <Input value={ev.recipientName} onChange={(e) => setEv({ ...ev, recipientName: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium">هواتف التوصيل</label>
                <Input value={ev.deliveryPhones} onChange={(e) => setEv({ ...ev, deliveryPhones: e.target.value })} className="dir-ltr" />
              </div>
              <div>
                <label className="text-xs font-medium">رقم السيارة</label>
                <Input value={ev.vehicleNo} onChange={(e) => setEv({ ...ev, vehicleNo: e.target.value })} className="dir-ltr" />
              </div>
              <div>
                <label className="text-xs font-medium">الوجهة (المدينة)</label>
                <Input value={ev.destination} onChange={(e) => setEv({ ...ev, destination: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium">الوجهة (EN)</label>
                <Input value={ev.destinationEn} onChange={(e) => setEv({ ...ev, destinationEn: e.target.value })} className="dir-ltr" />
              </div>
              <div>
                <label className="text-xs font-medium">كود الخط/التكويد</label>
                <Input value={ev.routeCode} onChange={(e) => setEv({ ...ev, routeCode: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium">جهة الشحن</label>
                <Input value={ev.shipToParty} onChange={(e) => setEv({ ...ev, shipToParty: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium">رقم أمر الشحن (Ship Part)</label>
                <Input value={ev.shipPart} onChange={(e) => setEv({ ...ev, shipPart: e.target.value })} className="tnum" placeholder="79859" />
              </div>
              <div>
                <label className="text-xs font-medium">العامل</label>
                <Input value={ev.worker} onChange={(e) => setEv({ ...ev, worker: e.target.value })} />
              </div>
              {/* C — حقل نوع الحمولة مدموج في «الشاحنات» أدناه: النوع واحد ويُشتق منه
                  نوع الحمولة تلقائيًا عند تعديل الشاحنات، والقيمة المحفوظة تبقى كما هي */}
              <div>
                <label className="text-xs font-medium">العميل</label>
                <CustomerCombobox
                  items={editParties?.items ?? []}
                  value={ev.customerId || ''}
                  selectedName={ev.customerId ? editParties?.items.find((p: any) => p.id === ev.customerId)?.name : ev.recipientName}
                  onSelect={(id, name) => setEv({ ...ev, customerId: id, recipientName: name })}
                  onClear={() => setEv({ ...ev, customerId: '', recipientName: '' })}
                  placeholder="اكتب اسم العميل أو اختر من القائمة"
                  resetKey={editOpen ? 'edit-open' : 'edit-closed'}
                />
              </div>
              <div>
                <label className="text-xs font-medium">المقاول/الناقل</label>
                <Select value={ev.contractorId || '__'} onValueChange={(val) => setEv({ ...ev, contractorId: val === '__' ? '' : val })}>
                  <SelectTrigger><SelectValue placeholder="اختر مقاولًا..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__">— بدون —</SelectItem>
                    {(editContractors?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium">الفرع</label>
                <Select value={ev.branchId || '__'} onValueChange={(val) => setEv({ ...ev, branchId: val === '__' ? '' : val })}>
                  <SelectTrigger><SelectValue placeholder="اختر فرعًا..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__">— بدون —</SelectItem>
                    {(editBranches?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium">المخزن</label>
                <Select value={ev.warehouseId || '__'} onValueChange={(val) => setEv({ ...ev, warehouseId: val === '__' ? '' : val })}>
                  <SelectTrigger><SelectValue placeholder="اختر مخزنًا..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__">— بدون —</SelectItem>
                    {(editWarehouses?.items ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {/* أعداد تشغيلية — ظاهرة للجميع وقابلة للحفظ فعليًا (كميات لا مبالغ) */}
              <div>
                <label className="text-xs font-medium">عدد القطع</label>
                <Input type="number" value={ev.policyQty ?? ''} onChange={(e) => setEv({ ...ev, policyQty: e.target.value })} placeholder="0" />
              </div>
              {/* قسم الشاحنة الواحدة — النموذج نفسه في الإنشاء والتعديل: نوع واحد + عدد عربيات
                  لمن يملك صلاحية الأسعار (يُحفظ JSON في الشحنة + الأعمدة القديمة للأنواع
                  الأصلية)، وبدون الصلاحية يبقى إدخال عدد الشاحنات اليدوي كما كان */}
              {canPrices ? (
                <>
                  {/* شحنة قديمة محفوظة بأكثر من نوع شاحنة — تحذير يعرض الصفوف المخزنة كما هي:
                      لا دمج ولا حذف ولا إعادة حساب صامتة، والمالك يصححها يدويًا بنوع واحد وعدده */}
                  {editMultiRows.length > 0 && (
                    <div className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200" role="alert">
                      <b>هذه الشحنة محفوظة بأكثر من نوع شاحنة:</b>{' '}
                      <span className="tnum">{editMultiRows.map((r) => `${r.name || 'شاحنة'} ×${fmtNum(Number(r.count) || 0)}`).join('، ')}</span>
                      {' '}(العدد الكلي المحفوظ: {fmtNum(Number(shipment.truckCount ?? 0) || 0)} شاحنة).
                      الإجماليات المخزنة لن تتغير إلا عند الحفظ — اختر النوع الصحيح وعدده ثم احفظ للتصحيح.
                    </div>
                  )}
                  <SingleTruckSection
                    typeId={editTruckRows[0]?.typeId ?? ''}
                    count={editTruckRows[0]?.count ?? '1'}
                    onTypeChange={onEditTruckType}
                    onCountChange={onEditTruckCount}
                    types={truckTypes}
                    typesReady={truckTypesReady}
                    onManage={() => setManageTypesOpen(true)}
                    canManage={has('shipments.create') || has('shipments.edit')}
                  />
                </>
              ) : (
                <div>
                  <label className="text-xs font-medium">عدد الشاحنات</label>
                  <Input type="number" value={ev.truckCount ?? ''} onChange={(e) => setEv({ ...ev, truckCount: e.target.value })} placeholder="" className="tnum" />
                </div>
              )}
              {/* المبالغ المالية — تُعرض فقط لمن يملك صلاحية الأسعار */}
              {canPrices && (
                <>
                  {/* التسعير المزدوج — سعر العميل (بيع) + سعر المقاول (تكلفة) + هامش الربح */}
                  <div>
                    <label className="text-xs font-medium">سعر النولون للعميل (بيع)</label>
                    <Input type="number" value={ev.freightTotal ?? ''} onChange={(e) => setEv({ ...ev, freightTotal: e.target.value })} placeholder="0" />
                  </div>
                  <div>
                    <label className="text-xs font-medium">سعر النولون للمقاول (تكلفة)</label>
                    <Input type="number" value={ev.totalSuppliers ?? ''} onChange={(e) => setEv({ ...ev, totalSuppliers: e.target.value })} placeholder="0" />
                  </div>
                  <div>
                    <label className="text-xs font-medium">تكلفة النولون (احتياطي)</label>
                    <Input type="number" value={ev.freightCost ?? ''} onChange={(e) => setEv({ ...ev, freightCost: e.target.value })} placeholder="0" />
                  </div>
                  <div>
                    <label className="text-xs font-medium">سعر البيع</label>
                    <Input type="number" value={ev.salePrice ?? ''} onChange={(e) => setEv({ ...ev, salePrice: e.target.value })} placeholder="0" />
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
                  </div>
                  <div>
                    <label className="text-xs font-medium">مدفوع من العميل</label>
                    <Input type="number" value={ev.customerPay ?? ''} onChange={(e) => setEv({ ...ev, customerPay: e.target.value })} placeholder="0" />
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
                  </div>
                  <div>
                    <label className="text-xs font-medium">مرتجعات</label>
                    <Input type="number" value={ev.returns ?? ''} onChange={(e) => setEv({ ...ev, returns: e.target.value })} placeholder="0" />
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
                  </div>
                  <div>
                    <label className="text-xs font-medium">أخرى</label>
                    <Input type="number" value={ev.other ?? ''} onChange={(e) => setEv({ ...ev, other: e.target.value })} placeholder="0" />
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">للمراجعة فقط — لا يدخل الحسابات</div>
                  </div>
                  {/* بنود النقلة الإضافية — بلوك بنود العميل فوق بنود المقاول، كل واحد بعرض كامل */}
                  <div className="sm:col-span-2 space-y-3">
                    {/* بلوك بنود العميل (إيراد) — أعلى */}
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                        <HandCoins className="size-4" />
                        بنود العميل (إيراد)
                      </div>
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
                        {([
                          { key: 'agingCustomer', label: 'تعتيق' },
                          { key: 'overnightCustomer', label: 'مبيت' },
                          { key: 'transferCustomer', label: 'تحويلة' },
                          { key: 'dropCustomer', label: 'دروب' },
                          { key: 'commissionCustomer', label: 'عمولة' },
                        ] as const).map((r) => (
                          <div key={r.key} className="space-y-1">
                            <label className="text-xs font-medium block">{r.label}</label>
                            <Input
                              type="number"
                              value={(ev as any)[r.key] ?? ''}
                              onChange={(e) => setEv({ ...ev, [r.key]: e.target.value })}
                              placeholder=""
                              className="tnum h-11 min-h-[44px] w-full text-sm rounded-[8px]"
                            />
                          </div>
                        ))}
                      </div>
                      {(() => {
                        const ce = Number(ev?.agingCustomer ?? 0) + Number(ev?.overnightCustomer ?? 0) + Number(ev?.transferCustomer ?? 0) + Number(ev?.dropCustomer ?? 0) + Number(ev?.commissionCustomer ?? 0)
                        return ce > 0 ? (
                          <div className="flex items-center justify-between pt-2 border-t border-primary/20 text-xs">
                            <span className="text-muted-foreground">إجمالي بنود العميل</span>
                            <b className="text-primary tnum num-ltr">{fmtNum(ce)} ج.م</b>
                          </div>
                        ) : null
                      })()}
                    </div>
                    {/* بلوك بنود المقاول (تكلفة) — أسفل */}
                    <div className="rounded-lg border border-muted-foreground/30 bg-muted/30 p-4 space-y-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Truck className="size-4" />
                        بنود المقاول (تكلفة)
                      </div>
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
                        {([
                          { key: 'aging', label: 'تعتيق' },
                          { key: 'overnight', label: 'مبيت' },
                          { key: 'transfer', label: 'تحويلة' },
                          { key: 'drop', label: 'دروب' },
                          { key: 'commission', label: 'عمولة' },
                        ] as const).map((r) => (
                          <div key={r.key} className="space-y-1">
                            <label className="text-xs font-medium block">{r.label}</label>
                            <Input
                              type="number"
                              value={(ev as any)[r.key] ?? ''}
                              onChange={(e) => setEv({ ...ev, [r.key]: e.target.value })}
                              placeholder=""
                              className="tnum h-11 min-h-[44px] w-full text-sm rounded-[8px]"
                            />
                          </div>
                        ))}
                      </div>
                      {(() => {
                        const ce = Number(ev?.aging ?? 0) + Number(ev?.overnight ?? 0) + Number(ev?.transfer ?? 0) + Number(ev?.drop ?? 0) + Number(ev?.commission ?? 0)
                        return ce > 0 ? (
                          <div className="flex items-center justify-between pt-2 border-t border-muted-foreground/20 text-xs">
                            <span className="text-muted-foreground">إجمالي بنود المقاول</span>
                            <b className="text-foreground tnum num-ltr">{fmtNum(ce)} ج.م</b>
                          </div>
                        ) : null
                      })()}
                    </div>
                    {/* ملخص الإجماليات والربح النهائي — A3: النموذج الجديد يضرب في عدد العربيات
                        مع إظهار الحسبة «قيمة العربة × العدد = الإجمالي» بجوار كل إجمالي.
                        الشحنات القديمة (perTruckPricing=false): المبالغ المخزنة لكل النقلة بعدد
                        محفوظ — الحسبة الحية = (المخزن ÷ العدد المحفوظ) × العدد الحالي، وسعر
                        العربة المشتق يُعرض مقرّبًا ومعلمًا «مشتق» دون كتابته على الخادم —
                        لا يتغير أي مخزون إلا عند الحفظ */}
                    {(() => {
                      const freight = Number(ev?.freightTotal ?? 0) || 0
                      const cost = Number(ev?.totalSuppliers ?? 0) || 0
                      const custItems = Number(ev?.agingCustomer ?? 0) + Number(ev?.overnightCustomer ?? 0) + Number(ev?.transferCustomer ?? 0) + Number(ev?.dropCustomer ?? 0) + Number(ev?.commissionCustomer ?? 0)
                      const conItems = Number(ev?.aging ?? 0) + Number(ev?.overnight ?? 0) + Number(ev?.transfer ?? 0) + Number(ev?.drop ?? 0) + Number(ev?.commission ?? 0)
                      const isPerTruck = !!(shipment as any)?.perTruckPricing
                      const savedQty = isPerTruck ? 1 : Math.max(1, Number(shipment?.truckCount ?? 1) || 1)
                      const qty = isPerTruck
                        ? Math.max(1, Number(ev?.truckCount ?? 1) || 1)
                        : Math.max(1, Number(ev?.truckCount ?? 0) || savedQty)
                      const div = isPerTruck ? 1 : savedQty
                      const custSum = freight + custItems
                      const conSum = cost + conItems
                      // قيمة العربة للعرض (مقرّبة) — للقديم تُشتق من المخزن ÷ العدد المحفوظ
                      const perTruckCust = Math.round(custSum / div * 100) / 100
                      const perTruckCon = Math.round(conSum / div * 100) / 100
                      // الإجمالي الحي من النسبة الدقيقة للمخزن (المخزن × العدد الحالي ÷ العدد المحفوظ) — لا تغيير بالتقريب
                      const custTotal = Math.round(custSum * qty / div * 100) / 100
                      const conTotal = Math.round(conSum * qty / div * 100) / 100
                      // المخزن لا يقسم على العدد المحفوظ قسمة سليمة؟ قيمة العربة تُعرض مقرّبة ومعلمة «مشتق»
                      const custDerived = !isPerTruck && Math.abs(perTruckCust * div - custSum) > 0.005
                      const conDerived = !isPerTruck && Math.abs(perTruckCon * div - conSum) > 0.005
                      if (!custTotal && !conTotal) return null
                      const profit = Math.round((custTotal - conTotal) * 100) / 100
                      const perTruckHint = (perTruck: number, derived: boolean) => {
                        if (qty > 1 && perTruck > 0) return `${fmtNum(perTruck)} × ${fmtNum(qty)}${derived ? ' (مشتق)' : ''}`
                        if (derived && perTruck > 0) return `${fmtNum(perTruck)} (مشتق)`
                        return ''
                      }
                      return (
                        <div className="rounded-lg border border-primary/30 bg-card p-2.5 space-y-2">
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <div className="text-[10px] text-muted-foreground">إجمالي العميل</div>
                              <div className="text-sm font-bold tnum num-ltr text-primary">{fmtNum(custTotal)} ج.م</div>
                              {perTruckHint(perTruckCust, custDerived) && <div className="text-[10px] text-muted-foreground tnum num-ltr">{perTruckHint(perTruckCust, custDerived)}</div>}
                            </div>
                            <div>
                              <div className="text-[10px] text-muted-foreground">إجمالي المقاول</div>
                              <div className="text-sm font-bold tnum num-ltr text-foreground">{fmtNum(conTotal)} ج.م</div>
                              {perTruckHint(perTruckCon, conDerived) && <div className="text-[10px] text-muted-foreground tnum num-ltr">{perTruckHint(perTruckCon, conDerived)}</div>}
                            </div>
                            <div>
                              <div className="text-[10px] text-muted-foreground">صافي الربح</div>
                              <div className={cn('text-sm font-bold tnum num-ltr', profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
                                {profit < 0 ? '−' : ''}{fmtNum(Math.abs(profit))} ج.م
                              </div>
                              {qty > 1 && <div className="text-[10px] text-muted-foreground">للعربة × {fmtNum(qty)}</div>}
                            </div>
                          </div>
                          {(qty > 1 || (!isPerTruck && qty !== savedQty)) && (
                            <div className="text-[10px] text-muted-foreground border-t border-primary/15 pt-1.5">
                              {isPerTruck
                                ? `المبالغ بالأعلى لـ عربة واحدة — الإجماليات = عدد العربيات (${fmtNum(qty)}) × قيمة العربة`
                                : `المبالغ المخزنة لكل النقلة (عدد محفوظ: ${fmtNum(savedQty)}) — الإجماليات = (المخزن ÷ ${fmtNum(savedQty)}) × العدد الحالي (${fmtNum(qty)}) — لا يتغير المخزون إلا بالحفظ`}
                            </div>
                          )}
                        </div>
                      )
                    })()}
                  </div>
                </>
              )}
              <div className="sm:col-span-2">
                <label className="text-xs font-medium">ملاحظات</label>
                <Textarea value={ev.notes} onChange={(e) => setEv({ ...ev, notes: e.target.value })} rows={2} />
              </div>
            </div>
          )}
          {editErr && <div className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">{editErr}</div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>إلغاء</Button>
            <Button onClick={submitEdit} disabled={editLoading}>{editLoading ? 'جاري الحفظ...' : 'حفظ التعديلات'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* COD settlement dialog */}
      <Dialog open={codOpen} onOpenChange={setCodOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تسوية الدفع عند الاستلام (COD)</DialogTitle>
            <DialogDescription>
              يصدر النظام سند قبض من العميل بقيمة نولون العميل وسند صرف للمقاول بقيمة نولون المقاول — مع قيود يومية تلقائية — ويُحدّث حالة التحصيل.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div>
              <label className="text-xs font-medium">سند قبض من العميل (ج.م)</label>
              <Input type="number" value={codCustomerAmount} onChange={(e) => setCodCustomerAmount(e.target.value)} min="0" />
              <p className="text-[10px] text-muted-foreground mt-0.5">قيمة نولون العميل — يصدر سند قبض للعميل ويُرحّل في الصندوق ومديونية العميل.</p>
            </div>
            <div>
              <label className="text-xs font-medium">سند صرف للمقاول (ج.م)</label>
              <Input type="number" value={codContractorAmount} onChange={(e) => setCodContractorAmount(e.target.value)} min="0" />
              <p className="text-[10px] text-muted-foreground mt-0.5">قيمة نولون المقاول — يصدر سند صرف للمقاول ويُرحّل في الصندوق ومستحقات المقاولين.</p>
            </div>
            {codError && <div className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2 sm:col-span-2">{codError}</div>}
          </div>
          <div className="text-xs text-muted-foreground bg-muted/30 rounded-md p-2">
            العميل: <b>{shipment.customer?.name || shipment.recipientName || '-'}</b> — المقاول: <b>{shipment.contractor?.name || '-'}</b>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCodOpen(false)}>إلغاء</Button>
            <Button onClick={settleCOD} disabled={codLoading || !!codError}><Banknote className="size-4" /> {codLoading ? 'جاري التسوية...' : 'تأكيد التسوية'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Waybill print */}
      <WaybillPrint shipment={shipment} open={waybillOpen} onOpenChange={setWaybillOpen} />
      {/* إدارة أنواع الشاحنات — تُفتح من زر الترس في قسم الشاحنات بنافذة التعديل */}
      <TruckTypesManageDialog open={manageTypesOpen} onOpenChange={setManageTypesOpen} />
    </div>
  )
}

function Row({ label, value, ltr, money, bold }: { label: string; value: string; ltr?: boolean; money?: boolean; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 border-b last:border-0">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className={cn('text-right', ltr && 'dir-ltr font-mono', money && 'tnum', bold && 'font-bold')} dir={ltr ? 'ltr' : undefined}>{value}</span>
    </div>
  )
}
