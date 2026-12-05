# 1C → POWERFUL sinxronizatsiya ("Savdo dasturi")

**Holat (2026-11-29):** 1C'da OData yoqilgan. Birinchi to'liq yuklash bajarilgan:
1515 mahsulot, 816 mahsulotning qoldig'i (40 ombor/diller), 717 kirim hujjati (2814 qator).

**Qo'shimcha (2026-11-29):** kontragentlar (telefon, turi, qarzi/haqqi), hamkorlar, dillerlar
(diller hisobi + ulardagi tovar tannarxi). Summalar 1C «Бош сахифа» hisoboti bilan sentigacha tekshirilgan.
Ko'rinishlar: `onec_v_umumiy`, `onec_v_dillerlar`, `onec_v_kontragentlar`, `onec_v_hamkorlar`, `onec_v_ombor_qoldiq`.

**Savdo (2026-12-05, 62-migratsiya):** 1C sotuv hujjatlari ham o'qiladi (qatorlari bilan) va POWERFUL'da
«1C maʼlumotlari → Savdo» oynasida ko'rinadi. Hujjat nomi 1C dan avtomatik topiladi (masalan `Document_ТоварСотиш`);
topilmasa — `.env` da `ONEC_SALE_ENTITY=` ga yozing (log'da 1C dagi hujjatlar ro'yxati chiqadi).
Avval Supabase'da `supabase-migration-62-1c-savdo.sql` qo'llanadi.

## Kompyuterda o'rnatish (1C bilan bir tarmoqda — 5 daqiqa)
1. Papkani oching (masalan `Документы\1c-sync`). `.env` allaqachon to'ldirilgan — hech narsa yozish shart emas.
2. Python yo'q bo'lsa — python.org, o'rnatishda «Add Python to PATH».
3. `1-ornatish.bat` → `2-tekshirish.bat` (hech narsa yozmaydi) → `3-ishga-tushirish.bat` → `4-avtomatik-yoqish.bat` (har 15 daqiqa).

## POWERFUL'dan 1C ga tahrir
POWERFUL'dagi «1C maʼlumotlari» bo'limida ism, telefon, manzil, mas'ul shaxs va izohni tahrirlash mumkin
(ruxsat: «onec.edit»). Tahrir navbatga yoziladi, skript har 2 daqiqada uni 1C ga yozadi:
- yozishdan oldin 1C dagi qiymat xodim ko'rgan qiymat bilan solishtiriladi — 1C da shu orada boshqa
  qiymat kiritilgan bo'lsa, ustidan **yozilmaydi** («ziddiyat», POWERFUL'da ko'rinadi);
- yozilgandan keyin 1C dan qayta o'qib tasdiqlanadi;
- qarz, qoldiq va summalar hech qachon bu yo'l bilan o'zgarmaydi.
1C foydalanuvchisi (`ONEC_USER`) 1C da spravochniklarni yozish huquqiga ega bo'lishi kerak.

## Qanday ishlaydi
- 1C OData: `Catalog_Товарлар`, `AccumulationRegister_ТоварларХаракатиРегистри/Balance()`, `Document_ТоварКирим` (qatorlari `Рўйхат`).
- Supabase `onec_ingest(token, tur, yozuvlar)` funksiyasi 1C GUID bo'yicha: yo'g'ini qo'shadi, o'zgarganini yangilaydi, o'zgarmaganiga tegmaydi.
  Qoldiqda ro'yxatdan chiqqan mahsulot 0 ga tushadi. Kirim o'zgarsa — qatorlari qaytadan yoziladi.
- Maxfiy service_role kaliti kerak emas: ochiq kalit + `ONEC_SYNC_TOKEN` (faqat `onec_*` jadvallariga yozadi).
- Natija: konsol, `logs/sync_1c.log`, Supabase'da `select * from onec_sync_log order by id desc;`
- Ko'rish: `select * from onec_products_overview;` (artikul=1C kodi, nom, jami qoldiq, oxirgi kirim sanasi va narxi).

## Eslatmalar
- POWERFUL'ning o'z ombori/kirim jurnaliga to'g'ridan-to'g'ri yozilmaydi (FIFO, qarz va jurnal buzilmasin) —
  1C ma'lumoti `onec_*` jadvallarida. Ilovaga ulash — keyingi bosqich.
- Kirimlar oxirgi sinxdan 30 kun orqaga qayta tekshiriladi; eskiroq hujjat tahrirlansa: `python sync_1c.py --full`.
- OData'ni qayta yoqish kerak bo'lsa: `Документы\ODataYoqish.epf` ni 1C'da Файл → Открыть.
- `.env` da 1C paroli va sinx tokeni bor — boshqalarga bermang.

Sinov: `python tests/test_sync.py`
