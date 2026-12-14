'use client'

// ============================================================================
// CustomerCombobox — قائمة قابلة للبحث مع إنشاء عميل جديد في مكانه.
//   • يختار من قائمة العملاء الموجودة (فلترة أثناء الكتابة، case-insensitive)
//   • لو الاسم مش موجود، بيظهر خيار «إضافة 'الاسم' كعميل جديد»
//   • عند الإضافة: POST /api/shipments/quick-customer → ينشئ Party بـ isCustomer=true
//     ويرجّع id → onSelect(id, name) — من غير مغادرة النموذج
//   • منع التكرار: الخادم يتحقق case-insensitive و trimmed
// ============================================================================

import * as React from 'react'
import { Search, Plus, Loader2, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { apiPostSync as apiPost } from '@/lib/sync'
import { useToast } from '@/hooks/use-toast'

export interface CustomerLite {
  id: string
  name: string
}

interface Props {
  /** العملاء الموجودون (من /api/parties?type=customer) */
  items: CustomerLite[]
  /** معرّف العميل المحدد حاليًا (controlled) */
  value: string
  /** اسم العميل المحدد حاليًا (لعرضه عند الفتح) */
  selectedName?: string
  /** يستدعى عند اختيار عميل موجود أو جديد (id, name) */
  onSelect: (id: string, name: string) => void
  /** يستدعى عند المسح (اختياري) */
  onClear?: () => void
  placeholder?: string
  disabled?: boolean
  /** مفتاح لإعادة التهيئة عند فتح النموذج */
  resetKey?: string | number
}

export function CustomerCombobox({
  items,
  value,
  selectedName,
  onSelect,
  onClear,
  placeholder = 'اكتب اسم العميل أو اختر من القائمة...',
  disabled,
  resetKey,
}: Props) {
  const { toast } = useToast()
  const [query, setQuery] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [err, setErr] = React.useState('')
  const containerRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

  // إعادة التهيئة عند تغيير resetKey (فتح نافذة جديدة)
  React.useEffect(() => {
    setQuery('')
    setOpen(false)
    setErr('')
  }, [resetKey])

  // إغلاق القائمة عند النقر خارجها
  React.useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  const trimmedQuery = query.trim()
  const queryLower = trimmedQuery.toLowerCase()

  // فلترة العملاء الموجودين (case-insensitive و trimmed)
  const filtered = React.useMemo(() => {
    if (!trimmedQuery) return items.slice(0, 50)
    return items
      .filter((p) => p.name.toLowerCase().includes(queryLower))
      .slice(0, 50)
  }, [items, trimmedQuery, queryLower])

  // هل الاسم المكتوب يطابق عميل موجود بالفعل؟ (case-insensitive و trimmed)
  const exactMatch = React.useMemo(
    () => items.find((p) => p.name.toLowerCase() === queryLower),
    [items, queryLower],
  )

  // اسم العميل المحدد حاليًا للعرض عند الإغلاق
  const selected = items.find((p) => p.id === value)
  const displayValue = open ? query : (selected?.name ?? selectedName ?? '')

  const addNew = async () => {
    if (!trimmedQuery || exactMatch) return
    setCreating(true); setErr('')
    try {
      const res: any = await apiPost('/api/shipments/quick-customer', { name: trimmedQuery })
      onSelect(res.id, res.name)
      setQuery('')
      setOpen(false)
      toast({ title: res.created ? 'تم إضافة العميل' : 'العميل موجود بالفعل', description: res.name })
    } catch (e: any) {
      setErr(e?.message || 'تعذّر إنشاء العميل')
    } finally {
      setCreating(false)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (exactMatch) {
        onSelect(exactMatch.id, exactMatch.name)
        setQuery(''); setOpen(false)
      } else if (trimmedQuery) {
        addNew()
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <div className="relative">
        <Search className="absolute top-1/2 -translate-y-1/2 start-2.5 size-3.5 text-muted-foreground pointer-events-none" />
        <Input
          ref={inputRef}
          type="text"
          value={displayValue}
          disabled={disabled || creating}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => { setOpen(true); setQuery('') }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="ps-8 pe-8"
          aria-label="اختيار أو إضافة عميل"
          dir="rtl"
        />
        {(selected || value) && onClear && (
          <button
            type="button"
            onClick={() => { onClear(); setQuery(''); inputRef.current?.focus() }}
            className="absolute top-1/2 -translate-y-1/2 end-2 size-5 rounded-full flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="مسح"
            tabIndex={-1}
          >
            <X className="size-3.5" />
          </button>
        )}
        {creating && <Loader2 className="absolute top-1/2 -translate-y-1/2 end-2 size-3.5 animate-spin text-primary" />}
      </div>

      {err && <div className="text-[10px] text-destructive mt-1">{err}</div>}

      {open && !disabled && !creating && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border border-border bg-popover shadow-md max-h-64 overflow-y-auto">
          {filtered.length === 0 && !trimmedQuery ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">مفيش عملاء بعد — اكتب اسم لإضافته</div>
          ) : filtered.length === 0 && trimmedQuery ? (
            <button
              type="button"
              onClick={addNew}
              className="w-full text-start px-3 py-2 text-xs hover:bg-muted flex items-center gap-2 text-primary"
            >
              <Plus className="size-3.5" />
              إضافة «{trimmedQuery}» كعميل جديد
            </button>
          ) : (
            <>
              {filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { onSelect(p.id, p.name); setQuery(''); setOpen(false) }}
                  className={cn(
                    'w-full text-start px-3 py-2 text-xs hover:bg-muted flex items-center justify-between gap-2',
                    p.id === value && 'bg-primary/10 text-primary font-medium',
                  )}
                >
                  <span className="truncate">{p.name}</span>
                  {p.id === value && <span className="text-[10px]">محدد</span>}
                </button>
              ))}
              {/* خيار إضافة جديد لو الاسم مش في النتائج بالظبط */}
              {trimmedQuery && !exactMatch && (
                <button
                  type="button"
                  onClick={addNew}
                  className="w-full text-start px-3 py-2 text-xs hover:bg-muted flex items-center gap-2 text-primary border-t border-border"
                >
                  <Plus className="size-3.5" />
                  إضافة «{trimmedQuery}» كعميل جديد
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
