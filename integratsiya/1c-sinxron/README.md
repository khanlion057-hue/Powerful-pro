# 1C → POWERFUL sinxronizatsiya (61-migratsiya)

`sync_1c.py` 1C'dan OData orqali to'rt xil ma'lumotni o'qiydi: mahsulotlar, omborlar, ombor qoldiqlari va kirim hujjatlari (sanasi va qatorlari bilan). Ularni POWERFUL Supabase'idagi alohida `onec_*` jadvallariga yozadi.

| 1C | POWERFUL jadvali | Kalit (dublikat yo'q) |
|---|---|---|
| `Catalog_Номенклатура` | `onec_products` | 1C GUID (yoki Artikul) |
| `Catalog_Склады` | `onec_warehouses` | 1C GUID |
| `AccumulationRegister_…/Balance()` | `onec_stock` | `mahsulot_guid:ombor_guid` |
| `Document_ПриобретениеТоваровУслуг` | `onec_receipts` | 1C GUID |
| … uning `Товары` qatorlari | `onec_receipt_items` | `hujjat_guid:qator` |

**Muhim:** bu jadvallar POWERFUL hisobiga tegmaydi. `app_data.products`, `batches`, `stock_ledger`, qarz va kassa jurnallari o'zgarmaydi, ular faqat 1C'ning nusxasini saqlaydi. 1C kirimini POWERFUL kirimiga aylantirish (partiya, tannarx, ta'minotchi qarzi) alohida bosqich: u server amali orqali qilinadi va egasining qarori kerak.

Skript qanday ishlaydi:
- **Upsert:** yozuv bor va o'zgargan bo'lsa yangilanadi, yo'q bo'lsa qo'shiladi, o'zgarmagan bo'lsa tegilmaydi (`sync_hash`).
- **Kirimlar** faqat oxirgi sinxronizatsiyadan beri o'qiladi (+3 kunlik zaxira bilan). `--full` bo'lsa, boshidan qayta o'qiladi.
- **Qoldig'i tugagan tovar** 0 ga tushiriladi. 1C hujjatidan o'chirilgan qator bu yerdan ham o'chiriladi.
- **Log:** konsolga va `logs/sync.log` fayliga yoziladi (5 MB dan oshsa, yangi fayl ochiladi).

## O'rnatish

1. Supabase → SQL Editor'da `supabase-migration-61-1c-sinxron.sql` faylini ishga tushiring. Uni takror ishga tushirish xavfsiz. Oxirgi qatorda hamma qiymat `true` bo'lishi kerak.
2. Kutubxonalar va sozlamalar:
   ```bash
   cd integratsiya/1c-sinxron
   pip install -r requirements.txt
   cp .env.example .env      # Windows: copy .env.example .env
   ```
   `.env` faylida `ONEC_USER`, `ONEC_PASSWORD`, `SUPABASE_URL` va `SUPABASE_SERVICE_ROLE_KEY` qiymatlarini yozing. Supabase qiymatlari Netlify'dagi bilan bir xil.
   `service_role` kaliti faqat skript turgan kompyuterda saqlanadi. Uni git'ga, `js/` papkasiga yoki chatga qo'ymang.
3. 1C'da: **Администрирование → Общие настройки → Настройка стандартного интерфейса OData**. U yerda `Номенклатура`, `Склады`, qoldiqlar registri va kirim hujjatini belgilang. Skript uchun faqat o'qish huquqi bor alohida 1C foydalanuvchisini oching.

## Ishga tushirish

```bash
python sync_1c.py --check       # 1C ulanishi va qaysi obyektlar yoqilgani
python sync_1c.py --dry-run     # yozmasdan, nima o'zgarishini ko'rsatadi
python sync_1c.py               # bir marta
python sync_1c.py --loop 15     # har 15 daqiqada
python sync_1c.py --full        # kirimlarni RECEIPT_START_DATE'dan qayta o'qish
python sync_1c.py --only stock  # faqat tanlangan bosqich: products,warehouses,stock,receipts
```

Log namunasi:
```
[INFO] Mahsulotlar: 1C'da 2500 ta | yangi qo'shildi: 0 | yangilandi: 1 | o'zgarmagan: 2499
[INFO] Ombor qoldiqlari: 1C'da tugagan 1 ta pozitsiya 0 ga tushiriladi
[INFO] Kirim hujjatlari: 1C'da 1 ta | yangi qo'shildi: 0 | yangilandi: 1 | o'zgarmagan: 0
[INFO] Sinxronizatsiya muvaffaqiyatli tugadi (0.1 s)
```

Xato bo'lsa, skript 1 kodi bilan chiqadi. Bitta bosqichdagi xato boshqa bosqichlarni to'xtatmaydi.

## 1C konfiguratsiyasiga moslash

`--check` 1C'dagi haqiqiy nomlarni ko'rsatadi. Kerak bo'lsa, `.env`'da shu nomlarni o'zgartirasiz:

| Konfiguratsiya | `STOCK_REGISTER` / `STOCK_QTY_FIELD` | `RECEIPT_DOCUMENT` |
|---|---|---|
| УТ 11, КА, ERP | `ТоварыНаСкладах` / `ВНаличииBalance` | `Document_ПриобретениеТоваровУслуг` |
| УНФ | `ЗапасыНаСкладах` / `КоличествоBalance` | `Document_ПриходнаяНакладная` |
| Бухгалтерия 3.0 | qoldiq hisob registrida (skriptni moslash kerak) | `Document_ПоступлениеТоваровУслуг` |

## Avtomatik ishga tushirish

- **Windows (Task Scheduler):** har 15 daqiqada `python sync_1c.py` ni ishga tushiring, "Start in" maydoniga shu papkani yozing.
- **Linux (cron):** `*/15 * * * * cd /opt/powerful-pro/integratsiya/1c-sinxron && python3 sync_1c.py >/dev/null 2>&1`

## Xavfsizlik

1C manzili `http://` (shifrlanmagan), shuning uchun Basic Auth login-paroli tarmoqda ochiq ketadi. Imkon bo'lsa, 1C'ni HTTPS orqali nashr qiling yoki VPN orqali ulaning.

Bu papka `dist/` ga tushmaydi (`scripts/build.js` faqat sayt fayllarini yig'adi), ya'ni internetga chiqmaydi.
