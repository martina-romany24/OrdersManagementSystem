# نظام إدارة الطلبات — Orders Management System

## التقنيات المستخدمة

| طبقة | التقنية | السبب |
|------|---------|-------|
| Frontend | React + TypeScript + TanStack Query + TanStack Virtual | Virtual scroll لمئات الآلاف من الصفوف |
| Backend | Node.js + Express + TypeScript | سريع، async-first |
| Real-time | Server-Sent Events (SSE) | أبسط من WebSocket، يدعم reconnect تلقائي |
| Database | PostgreSQL | FOR UPDATE SKIP LOCKED + LISTEN/NOTIFY + transactions |

---

## الإعداد والتشغيل

### 1. إنشاء قاعدة البيانات

```bash
createdb orders_db
```

### 2. Backend

```bash
cd backend
npm install
cp .env.example .env
# عدّل .env بحسب إعدادات Postgres عندك

npm run db:migrate    # ينشئ الجداول والـ triggers والـ indexes
npm run db:seed       # يضيف بيانات تجريبية (5 منتجات، 200 طلب)
npm run dev           # يشغل الخادم على :3001
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev           # يشغل على :5173
```

### 4. Tests

```bash
cd backend  && npm test            # 46 test
cd frontend && npm test            # 25 test
```

---

## القرارات المعمارية الأساسية

### 1. Cursor-Based Pagination بدل OFFSET

المشكلة مع `OFFSET` مع مئات الآلاف من الـ orders:

```sql
-- ❌ القديم: Postgres يقرأ 100,000 row ويرميهم في كل request
SELECT ... OFFSET 100000 LIMIT 50

-- ❌ القديم: full table scan في كل request
SELECT COUNT(*) FROM orders
```

الحل المُطبَّق — Keyset Pagination:

```sql
-- ✅ الجديد: يستخدم الـ index مباشرة بغض النظر عن الموضع في القائمة
WHERE (o.created_at, o.id) < ($cursor_time, $cursor_id)
ORDER BY o.created_at DESC, o.id DESC
LIMIT 51  -- limit+1 لاكتشاف next page بدون COUNT
```

الـ cursor مُشفَّر بـ base64url من آخر عنصر في الصفحة:
```
cursor = base64url("<createdAt_ISO>__<uuid>")
```

الـ response بقى:
```json
{ "orders": [...], "nextCursor": "abc123_or_null", "limit": 50 }
```

بدل:
```json
{ "orders": [...], "total": 500000, "offset": 100000 }
```

الـ indexes اللي بتخلي ده سريع:
```sql
-- composite index على نفس columns الـ WHERE + ORDER BY
CREATE INDEX idx_orders_cursor  ON orders(created_at DESC, id DESC);

-- partial index للـ query الأكتر شيوعًا عند الموظفين
CREATE INDEX idx_orders_pending ON orders(created_at DESC, id DESC)
  WHERE status = 'pending';
```

في الـ Frontend، بدل `offset` number استخدمنا **cursor stack**:
- "التالي" → push الـ nextCursor على الـ stack
- "السابق" → pop آخر cursor من الـ stack
- تغيير الفلتر أو البحث → reset الـ stack لأول صفحة

### 2. منع الـ Race Condition في الـ Claim

```sql
SELECT o.*, p.stock
FROM orders o JOIN products p ON p.id = o.product_id
WHERE o.id = $1
FOR UPDATE SKIP LOCKED
```

- `FOR UPDATE` يمسك row-level lock
- `SKIP LOCKED` يرجع صفر rows فورًا لو حد تاني مسك الـ lock — بدون انتظار
- نتيجة: واحد بس بينجح، التاني بيلاقي `order_locked_or_not_found` في نفس الجزء من الثانية

Optimistic locking بالـ `version` كطبقة حماية إضافية:
```sql
-- الـ client بيبعت الـ version اللي قراه
-- لو اتغير → version_conflict
WHERE id = $1 AND version = $clientVersion
```

### 3. منع الـ Stock يبقى بالسالب

```sql
-- في نفس الـ transaction مع lock الـ order:
UPDATE products
SET stock = stock - 1
WHERE id = $1 AND stock > 0    -- الشرط هو الضمان
RETURNING id, stock

-- + CHECK constraint على مستوى الـ DB كـ safety net:
CONSTRAINT stock_non_negative CHECK (stock >= 0)
```

حتى لو 100 طلب اتعملوا على نفس المنتج في نفس الثانية، بس الأول بينجح — الباقي بيلاقوا `out_of_stock`.

### 4. Real-time بدون Redis

كل backend instance بيعمل `LISTEN order_changes` على Postgres مباشرة.

```
UPDATE/INSERT على orders
        ↓
Postgres Trigger → INSERT في order_events → pg_notify('order_changes', payload)
        ↓
كل الـ backend instances اللي عندها LISTEN بتستقبل في نفس الوقت
        ↓
كل SSE client على كل instance بيتحدث فورًا
```

ده بيخلي الـ horizontal scaling يشتغل بدون Redis pub/sub.

### 5. Reconnection بدون فقدان Data

- كل SSE event عنده `id` = `order_events.id` (BIGSERIAL متسلسل)
- المتصفح بيحتفظ بـ `Last-Event-ID` تلقائيًا عبر الـ EventSource spec
- لما الاتصال ينقطع ويرجع:

```sql
SELECT * FROM order_events
WHERE id > $lastEventId
ORDER BY id ASC
LIMIT 500
```

الـ client بيستقبل كل اللي فاته بالترتيب الصح، بدون تكرار، بدون full reload.

### 6. Virtual Scroll للأداء

`@tanstack/react-virtual` بيرسم بس الـ rows الظاهرة على الشاشة (~20 row).
الـ DOM مش هيبقى فيه 500,000 عنصر — هيبقى فيه 20-30 بس في أي وقت.

الـ SSE updates بتعمل patch على الـ cache في مكانها بدون scroll reset:
```typescript
queryClient.setQueriesData({ queryKey: ['orders'], exact: false }, (old) => ({
  ...old,
  orders: old.orders.map(o => o.id === patch.orderId ? { ...o, ...patch } : o),
}));
```

### 7. Optimistic Updates

لما الموظف يضغط "خذ الطلب":
1. الـ UI بيتحدث فورًا — صفر latency ظاهر
2. الـ HTTP request بيتبعت في الخلفية
3. لو نجح: SSE بيأكد التحديث لكل الموظفين
4. لو فشل (race condition، out of stock...): الـ cache بيرجع للحالة القديمة تلقائيًا والـ error بيظهر

---

## هيكل الملفات

```
orders-system/
├── backend/
│   ├── src/
│   │   ├── db/
│   │   │   ├── pool.ts           # Connection pool + withTransaction
│   │   │   ├── migrate.ts        # Schema + indexes + triggers
│   │   │   └── seed.ts           # بيانات تجريبية
│   │   ├── services/
│   │   │   ├── SSEManager.ts     # إدارة الـ SSE clients + LISTEN
│   │   │   └── ordersService.ts  # list (cursor) + claim + fulfill
│   │   ├── routes/
│   │   │   └── orders.ts         # REST API + SSE endpoint
│   │   ├── types/index.ts
│   │   └── index.ts
│   └── tests/
│       ├── helpers.ts
│       ├── SSEManager.test.ts    #  8 tests
│       ├── ordersService.test.ts # 16 tests
│       └── ordersRoutes.test.ts  # 22 tests
└── frontend/
    └── src/
        ├── api/ordersApi.ts      # HTTP calls (cursor-based)
        ├── hooks/
        │   ├── useOrderSSE.ts    # SSE connection + cache patches
        │   └── useOrders.ts      # cursor stack + mutations
        ├── components/
        │   ├── OrderRow.tsx      # Single row (memoized)
        │   └── OrdersPage.tsx    # Virtual scroll + filters
        ├── types/index.ts
        ├── App.tsx
        └── tests/
            ├── setup.ts
            ├── OrderRow.test.tsx # 10 tests
            └── ordersApi.test.ts # 15 tests
```

---

## API Reference

### `GET /api/orders`

| param | نوع | وصف |
|-------|-----|-----|
| `limit` | number | عدد النتائج (1–200، default 50) |
| `cursor` | string | base64url cursor من الصفحة السابقة — غايب = أول صفحة |
| `status` | string | `pending` \| `claimed` \| `fulfilled` \| `cancelled` |
| `search` | string | بحث في اسم العميل أو المنتج أو الـ SKU |

**Response:**
```json
{
  "orders": [...],
  "nextCursor": "base64url_string_or_null",
  "limit": 50
}
```

### `POST /api/orders/:id/claim`
```json
{ "claimedBy": "worker-name", "version": 0 }
```

**Error reasons:** `already_taken` · `out_of_stock` · `version_conflict` · `order_locked_or_not_found`

### `POST /api/orders/:id/fulfill`
```json
{ "claimedBy": "worker-name" }
```

### `GET /api/orders/events` (SSE)

يُرسل `Last-Event-ID` header تلقائيًا عند الـ reconnect لاسترجاع الـ events الفائتة.

Event types: `connected` · `order_updated` · `keepalive`
