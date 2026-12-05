#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
1C (OData) → POWERFUL (Supabase) sinxronizatsiya — "Savdo dasturi" konfiguratsiyasi uchun.

Nima qiladi:
  1. 1C dan mahsulotlar (Catalog_Товарлар), ombor qoldiqlari
     (AccumulationRegister_ТоварларХаракатиРегистри/Balance) va kirim hujjatlarini
     (Document_ТоварКирим, qatorlari bilan) o'qiydi.
  2. Supabase'dagi onec_ingest funksiyasiga yuboradi. Funksiya har yozuvni 1C GUID
     bo'yicha tekshiradi: yo'g'ini qo'shadi, o'zgarganini yangilaydi, o'zgarmaganiga
     tegmaydi — dublikat bo'lmaydi.
  3. Natijani konsolga, logs/sync_1c.log ga va Supabase'dagi onec_sync_log ga yozadi.

Maxfiy service_role kaliti KERAK EMAS: ochiq (publishable) kalit + sinx tokeni ishlatiladi,
token faqat onec_* jadvallariga yozishga ruxsat beradi.

  python sync_1c.py               # bir marta
  python sync_1c.py --loop 15     # har 15 daqiqada
  python sync_1c.py --full        # kirimlarni boshidan qayta o'qish
  python sync_1c.py --since 2026-01-01
  python sync_1c.py --edits-only  # faqat POWERFUL'dagi tahrirlarni 1C ga yozish (tez, har 2 daqiqada)

POWERFUL → 1C tahrirlari (ism, telefon, manzil, mas'ul shaxs, izoh):
  POWERFUL'dagi «1C maʼlumotlari» bo'limida tahrirlangan qiymat navbatga yoziladi. Skript uni oladi,
  1C dagi joriy qiymat xodim ko'rgan qiymat bilan bir xilligini tekshiradi (boshqa joyda o'zgargan
  bo'lsa — ustidan YOZMAYDI, «ziddiyat» deb belgilaydi), 1C ga yozadi va qayta o'qib tasdiqlaydi.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from urllib.parse import quote

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv(*_a, **_k):
        return False

HERE = Path(__file__).resolve().parent
log = logging.getLogger("sync_1c")


class Config:
    def __init__(self) -> None:
        load_dotenv(HERE / ".env")
        e = os.environ.get
        self.onec_url = (e("ONEC_BASE_URL") or "").rstrip("/") + "/"
        self.onec_user = e("ONEC_USER", "")
        self.onec_password = e("ONEC_PASSWORD", "")
        self.timeout = int(e("ONEC_TIMEOUT", "180"))
        self.products_entity = e("ONEC_PRODUCTS_ENTITY", "Catalog_Товарлар")
        self.stock_entity = e("ONEC_STOCK_ENTITY", "AccumulationRegister_ТоварларХаракатиРегистри")
        self.receipt_entity = e("ONEC_RECEIPT_ENTITY", "Document_ТоварКирим")
        # Savdo (sotuv) hujjati. Bo'sh bo'lsa — 1C dagi hujjatlar ro'yxatidan avtomatik topiladi (SALE_CANDIDATES).
        self.sale_entity = e("ONEC_SALE_ENTITY", "")
        self.sales_since = e("SALES_SINCE", "")
        self.sales_overlap_days = int(e("SALES_OVERLAP_DAYS", "30"))
        self.receipts_since = e("RECEIPTS_SINCE", "")
        self.receipts_overlap_days = int(e("RECEIPTS_OVERLAP_DAYS", "30"))
        self.sb_url = (e("POWERFUL_API_URL") or "").rstrip("/")
        self.sb_key = e("POWERFUL_PUBLIC_KEY", "")
        self.token = e("ONEC_SYNC_TOKEN", "")
        self.log_file = str((HERE / e("LOG_FILE", "logs/sync_1c.log")).resolve())
        self.state_file = str((HERE / e("STATE_FILE", "sync_state.json")).resolve())

    def check(self) -> None:
        miss = [n for n, v in [("ONEC_BASE_URL", self.onec_url != "/"), ("ONEC_USER", self.onec_user),
                               ("POWERFUL_API_URL", self.sb_url), ("POWERFUL_PUBLIC_KEY", self.sb_key),
                               ("ONEC_SYNC_TOKEN", self.token)] if not v]
        if miss:
            raise SystemExit(f".env faylida yetishmaydi: {', '.join(miss)}")


def setup_logging(path: str) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
    fh = RotatingFileHandler(path, maxBytes=5 * 1024 * 1024, backupCount=10, encoding="utf-8")
    fh.setFormatter(fmt)
    ch = logging.StreamHandler(sys.stdout)
    ch.setFormatter(fmt)
    log.handlers[:] = [fh, ch]
    log.setLevel(logging.INFO)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass


def session(retry_post: bool) -> requests.Session:
    s = requests.Session()
    methods = ["GET", "POST"] if retry_post else ["GET"]
    r = Retry(total=4, backoff_factor=2, status_forcelist=[429, 500, 502, 503, 504],
              allowed_methods=frozenset(methods), raise_on_status=False)
    s.mount("http://", HTTPAdapter(max_retries=r))
    s.mount("https://", HTTPAdapter(max_retries=r))
    return s


class OneCRejected(RuntimeError):
    """1C so'rovni qabul qildi, lekin yozishni rad etdi (masalan, ruxsat yo'q yoki qiymat noto'g'ri)."""


class OneC:
    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg
        self.s = session(False)
        self.s.auth = (cfg.onec_user, cfg.onec_password)
        self.s.headers["Accept"] = "application/json"

    def get(self, path: str, params: dict | None = None) -> list:
        q = {"$format": "json", **(params or {})}
        # $ belgisi kodlanmaydi — 1C ba'zi versiyalarda %24filter ni tanimaydi
        qs = "&".join(f"{k}={quote(str(v), safe=chr(39) + '()=,:_-')}" for k, v in q.items())
        url = self.cfg.onec_url + quote(path, safe="/()_=',$") + "?" + qs
        r = self.s.get(url, timeout=self.cfg.timeout)
        if r.status_code == 401:
            raise RuntimeError("1C: login yoki parol noto'g'ri (401)")
        if r.status_code >= 400:
            raise RuntimeError(f"1C {r.status_code} [{path}]: {r.text[:300]}")
        return r.json().get("value", [])

    def _entity_url(self, path: str) -> str:
        return self.cfg.onec_url + quote(path, safe="/()_=',$") + "?$format=json"

    def get_one(self, path: str) -> dict | None:
        """Bitta yozuv (masalan Catalog_X(guid'...')). Topilmasa — None."""
        r = self.s.get(self._entity_url(path), timeout=self.cfg.timeout)
        if r.status_code == 404:
            return None
        if r.status_code == 401:
            raise RuntimeError("1C: login yoki parol noto'g'ri (401)")
        if r.status_code >= 400:
            raise RuntimeError(f"1C {r.status_code} [{path}]: {r.text[:300]}")
        return r.json()

    def patch(self, path: str, changes: dict) -> None:
        r = self.s.patch(self._entity_url(path), data=json.dumps(changes, ensure_ascii=False).encode(),
                         headers={"Content-Type": "application/json"}, timeout=self.cfg.timeout)
        if r.status_code >= 400:
            raise OneCRejected(f"1C yozishni rad etdi ({r.status_code}): {r.text[:500]}")

    def all(self, entity: str, page: int, flt: str | None = None) -> list:
        """Sahifama-sahifa, Ref_Key bo'yicha saralab (saralashsiz 1C sahifalarni takrorlaydi)."""
        out, skip = [], 0
        while True:
            p = {"$orderby": "Ref_Key", "$top": page, "$skip": skip}
            if flt:
                p["$filter"] = flt
            rows = self.get(entity, p)
            out += rows
            if len(rows) < page:
                break
            skip += page
        uniq = {r.get("Ref_Key") for r in out}
        if len(uniq) != len(out):
            raise RuntimeError(f"{entity}: sahifalashda takrorlanish ({len(out)} ta, noyob {len(uniq)})")
        return out


# Qo'shimcha ma'lumotlar: spravochniklar (telefon, turi) va registr qoldiqlari (qarz, diller hisobi).
# "Фойдаланувчи" (parollar bor) ATAYLAB yo'q — server ham uni rad etadi.
CATALOGS = ["Catalog_Контрагентлар", "Catalog_Хамкорлар", "Catalog_Омборлар", "Catalog_Кассалар",
            "Catalog_Харажатлар", "Catalog_Комиссия"]
BALANCES = ["AccumulationRegister_ДиллерларХисоби", "AccumulationRegister_КонтрагентларХаракатиРегистри",
            "AccumulationRegister_ЙўлдагиТоварлар"]


# Savdo hujjati: "Savdo dasturi" konfiguratsiyasidagi ehtimoliy nomlar (birinchi topilgani olinadi).
SALE_CANDIDATES = ["Document_ТоварСотиш", "Document_Сотиш", "Document_ТоварСотуви", "Document_Сотув", "Document_Савдо",
                   "Document_ТоварЧиким", "Document_ТоварЧиқим", "Document_Чиким", "Document_РеализацияТоваровУслуг"]
SALE_HINTS = ("Сотиш", "Сотув", "Савдо", "Чиким", "Чиқим", "Реализац")
SALE_FIELDS = {
    "customer_key": ("Контрагент_Key", "Харидор_Key", "Мижоз_Key", "Диллер_Key"),
    "warehouse_key": ("Омбор_Key", "Склад_Key"),
    "total": ("ЖамиСумма", "СуммаДокумента", "Суммаси", "СуммаВалюта", "Сумма"),
    "lines": ("Рўйхат", "Товарлар", "Товары"),
    "product_key": ("ТоварНоми_Key", "Товар_Key", "Номенклатура_Key"),
    "qty": ("Микдори", "Количество"),
    "price": ("Нархи", "Цена"),
    "amount": ("Суммаси", "Сумма"),
}


def _first(r: dict, keys: tuple):
    for k in keys:
        v = r.get(k)
        if v not in (None, "", "00000000-0000-0000-0000-000000000000"):
            return v
    return None


def sale_row(d: dict) -> dict:
    """1C sotuv hujjatini onec_ingest_sales kutgan oddiy ko'rinishga o'giradi (maydon nomlari konfiguratsiyaga qarab)."""
    lines = _first(d, SALE_FIELDS["lines"])
    lines = lines if isinstance(lines, list) else []
    items = []
    for i, ln in enumerate(lines, 1):
        items.append({"line": int(ln.get("LineNumber") or i), "product_key": _first(ln, SALE_FIELDS["product_key"]),
                      "qty": _first(ln, SALE_FIELDS["qty"]), "price": _first(ln, SALE_FIELDS["price"]),
                      "amount": _first(ln, SALE_FIELDS["amount"])})
    total = _first(d, SALE_FIELDS["total"])
    if total is None and items:
        total = round(sum(float(x["amount"] or 0) for x in items), 2)
    return {"ref_key": d.get("Ref_Key"), "number": d.get("Number"), "date": d.get("Date"),
            "posted": bool(d.get("Posted")), "deleted": bool(d.get("DeletionMark")),
            "customer_key": _first(d, SALE_FIELDS["customer_key"]), "warehouse_key": _first(d, SALE_FIELDS["warehouse_key"]),
            "total": total, "items": items}


class Powerful:
    def __init__(self, cfg: Config, dry: bool) -> None:
        self.cfg, self.dry = cfg, dry
        self.s = session(True)  # onec_ingest idempotent — qayta urinish xavfsiz
        self.s.headers.update({"apikey": cfg.sb_key, "Authorization": f"Bearer {cfg.sb_key}",
                               "Content-Type": "application/json"})

    def push(self, kind: str, rows: list) -> dict:
        if self.dry:
            return {"kind": kind, "keldi": len(rows), "dry_run": True}
        r = self.s.post(self.cfg.sb_url + "/rest/v1/rpc/onec_ingest",
                        data=json.dumps({"p_token": self.cfg.token, "p_kind": kind, "p_rows": rows},
                                        ensure_ascii=False).encode(), timeout=300)
        if r.status_code >= 400:
            raise RuntimeError(f"POWERFUL {r.status_code} [{kind}]: {r.text[:400]}")
        return r.json()

    def ext(self, kind: str, entity: str, rows: list) -> dict:
        if self.dry:
            return {"kind": kind, "entity": entity, "keldi": len(rows), "dry_run": True}
        r = self.s.post(self.cfg.sb_url + "/rest/v1/rpc/onec_ingest_ext",
                        data=json.dumps({"p_token": self.cfg.token, "p_kind": kind, "p_entity": entity, "p_rows": rows},
                                        ensure_ascii=False).encode(), timeout=300)
        if r.status_code >= 400:
            raise RuntimeError(f"POWERFUL {r.status_code} [{entity}]: {r.text[:400]}")
        return r.json()

    def rpc(self, name: str, args: dict):
        r = self.s.post(self.cfg.sb_url + f"/rest/v1/rpc/{name}",
                        data=json.dumps({"p_token": self.cfg.token, **args}, ensure_ascii=False).encode(), timeout=120)
        if r.status_code >= 400:
            raise RuntimeError(f"POWERFUL {r.status_code} [{name}]: {r.text[:400]}")
        return r.json()

    def push_chunks(self, kind: str, rows: list, size: int) -> dict:
        tot: dict = {}
        for i in range(0, len(rows), size):
            res = self.push(kind, rows[i:i + size])
            for k, v in res.items():
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    tot[k] = tot.get(k, 0) + v
        return tot


EDIT_ENTITIES = {"Catalog_Контрагентлар", "Catalog_Хамкорлар", "Catalog_Омборлар"}


def _same(a, b) -> bool:
    return str(a if a is not None else "").strip() == str(b if b is not None else "").strip()


def process_edits(o: OneC, p: Powerful, dry: bool = False) -> dict:
    """POWERFUL'dagi tahrirlarni 1C ga yozadi. Ziddiyatda (1C da boshqa qiymat) — ustidan yozmaydi."""
    st = {"olindi": 0, "yozildi": 0, "ziddiyat": 0, "xato": 0, "keyinroq": 0}
    if dry:
        return st
    edits = p.rpc("onec_edits_take", {"p_limit": 20}) or []
    st["olindi"] = len(edits)
    for e in edits:
        eid, entity, ref = e["id"], e["entity"], e["ref_key"]
        changes, old = e.get("changes") or {}, e.get("old_values") or {}
        path = f"{entity}(guid'{ref}')"

        def done(status, error=None, raw=None):
            p.rpc("onec_edit_result", {"p_id": eid, "p_status": status, "p_error": error, "p_raw": raw})

        try:
            if entity not in EDIT_ENTITIES or not changes:
                done("error", "Bu obyektni tahrirlash ruxsat etilmagan")
                st["xato"] += 1
                continue
            cur = o.get_one(path)
            if cur is None:
                done("error", "Yozuv 1C da topilmadi (o'chirilgan bo'lishi mumkin)")
                st["xato"] += 1
                continue
            if all(_same(cur.get(k), v) for k, v in changes.items()):
                done("done", raw=cur)  # allaqachon yozilgan (qayta urinish) — takror yozilmaydi
                st["yozildi"] += 1
                continue
            conflicts = [k for k in changes if k in old and not _same(cur.get(k), old.get(k)) and not _same(cur.get(k), changes[k])]
            if conflicts:
                msg = "; ".join(f"{k}: 1C da hozir «{str(cur.get(k) or '').strip()}»" for k in conflicts)
                done("conflict", f"1C da shu orada boshqa qiymat kiritilgan — ustidan yozilmadi. {msg}")
                st["ziddiyat"] += 1
                log.warning("Tahrir #%s: ziddiyat (%s)", eid, msg)
                continue
            o.patch(path, changes)
            after = o.get_one(path) or {}
            if not all(_same(after.get(k), v) for k, v in changes.items()):
                done("error", "1C yozuvni qabul qildi, lekin qiymat o'zgarmadi (maydon nomi yoki ruxsatni tekshiring)")
                st["xato"] += 1
                continue
            done("done", raw=after)
            st["yozildi"] += 1
            log.info("Tahrir #%s 1C ga yozildi: %s", eid, ", ".join(changes))
        except OneCRejected as ex:
            done("error", str(ex))
            st["xato"] += 1
            log.error("Tahrir #%s: %s", eid, ex)
        except Exception as ex:  # tarmoq/1C vaqtincha ishlamayapti — navbatga qaytariladi
            try:
                done("pending" if int(e.get("attempts") or 0) < 5 else "error", f"Vaqtincha xato: {ex}")
            except Exception:
                pass  # javob yozilmasa ham 10 daqiqadan keyin qayta olinadi
            st["keyinroq"] += 1
            log.warning("Tahrir #%s keyinroq qayta urinadi: %s", eid, ex)
    if edits:
        log.info("Tahrirlar: %s", st)
    return st


def sync_products(o: OneC, p: Powerful, cfg: Config) -> dict:
    rows = o.all(cfg.products_entity, 500)
    if not rows:
        raise RuntimeError("1C dan 0 ta mahsulot keldi — to'xtatildi")
    st = p.push_chunks("products", rows, 500)
    log.info("Mahsulotlar: %s", st)
    return st


def sync_stock(o: OneC, p: Powerful, cfg: Config) -> dict:
    rows = o.get(f"{cfg.stock_entity}/Balance()")
    agg: dict = {}  # partiyalar bo'yicha qatorlar mahsulot+ombor bo'yicha yig'iladi (miqdor + tannarx)
    for r in rows:
        k = (r.get("Товар_Key"), r.get("Омбор_Key"))
        a = agg.setdefault(k, [0.0, 0.0, 0.0])
        a[0] += float(r.get("МикдориBalance") or 0)
        a[1] += float(r.get("СуммаВалютаBalance") or 0)
        a[2] += float(r.get("СуммаСумBalance") or 0)
    full = [{"Товар_Key": a, "Омбор_Key": b, "МикдориBalance": round(v[0], 3),
             "СуммаВалютаBalance": round(v[1], 2), "СуммаСумBalance": round(v[2])} for (a, b), v in agg.items() if a]
    st = p.push("stock", [{k: r[k] for k in ("Товар_Key", "Омбор_Key", "МикдориBalance")} for r in full])
    p.ext("balance", cfg.stock_entity, full)  # tannarx bilan (1C "Бош сахифа" dagi ombor qiymati)
    st["1c_qatorlar"] = len(rows)
    log.info("Qoldiqlar: %s", st)
    return st


def sync_extra(o: OneC, p: Powerful, cfg: Config) -> dict:
    st = {}
    for e in CATALOGS:
        res = p.ext("catalog", e, o.all(e, 1000))
        st[e.split("_", 1)[1]] = {k: res.get(k) for k in ("keldi", "qoshildi", "yangilandi")}
    for e in BALANCES:
        res = p.ext("balance", e, o.get(f"{e}/Balance()"))
        st[e.split("_", 1)[1]] = {"qatorlar": res.get("keldi")}
    log.info("Hamkorlar, kontragentlar, dillerlar, qarzlar: %s", st)
    return st


def find_sale_entity(o: OneC, cfg: Config) -> str:
    if cfg.sale_entity:
        return cfg.sale_entity
    names = [v.get("name") or v.get("url") or "" for v in o.get("")]
    docs = [n for n in names if n.startswith("Document_") and "_" not in n[len("Document_"):]]
    for c in SALE_CANDIDATES:
        if c in docs:
            return c
    hits = [n for n in docs if any(h in n for h in SALE_HINTS)]
    if len(hits) == 1:
        return hits[0]
    raise RuntimeError("Savdo hujjati topilmadi. .env da ONEC_SALE_ENTITY ni yozing. 1C dagi hujjatlar: "
                       + (", ".join(docs[:40]) or "yo'q (OData'da hujjatlar yoqilmagan)"))


def sync_sales(o: OneC, p: Powerful, cfg: Config, since: datetime) -> dict:
    entity = find_sale_entity(o, cfg)
    flt = f"Date ge datetime'{since.strftime('%Y-%m-%dT%H:%M:%S')}'"
    docs = o.all(entity, 100, flt)
    rows = [sale_row(d) for d in docs if d.get("Ref_Key")]
    st = {"entity": entity, "keldi": 0, "qoshildi": 0, "yangilandi": 0, "qatorlar": 0, "davr_boshi": since.strftime("%Y-%m-%d")}
    for i in range(0, len(rows), 200):
        if p.dry:
            st["keldi"] += len(rows[i:i + 200])
            continue
        try:
            res = p.rpc("onec_ingest_sales", {"p_entity": entity, "p_rows": rows[i:i + 200]}) or {}
        except RuntimeError as ex:
            if "onec_ingest_sales" in str(ex) and ("404" in str(ex) or "PGRST202" in str(ex)):
                raise RuntimeError("Supabase'da 62-migratsiya (1C savdo) hali qo'llanmagan") from ex
            raise
        for k in ("keldi", "qoshildi", "yangilandi", "qatorlar"):
            st[k] += int(res.get(k) or 0)
    log.info("Savdo (%s, %s dan): %s", entity, since.strftime("%Y-%m-%d"), st)
    return st


def sales_since(cfg: Config, state: dict, args) -> datetime:
    if args.since:
        return datetime.strptime(args.since, "%Y-%m-%d")
    if args.full or not state.get("last_sales_sync"):
        return datetime.strptime(cfg.sales_since, "%Y-%m-%d") if cfg.sales_since else datetime(2000, 1, 1)
    return datetime.fromisoformat(state["last_sales_sync"]) - timedelta(days=cfg.sales_overlap_days)


def sync_receipts(o: OneC, p: Powerful, cfg: Config, since: datetime) -> dict:
    flt = f"Date ge datetime'{since.strftime('%Y-%m-%dT%H:%M:%S')}'"
    rows = o.all(cfg.receipt_entity, 100, flt)
    st = p.push_chunks("receipts", rows, 100)
    st["davr_boshi"] = since.strftime("%Y-%m-%d")
    log.info("Kirimlar (%s dan): %s", since.strftime("%Y-%m-%d"), st)
    return st


def load_state(path: str) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return {}


def receipts_since(cfg: Config, state: dict, args) -> datetime:
    if args.since:
        return datetime.strptime(args.since, "%Y-%m-%d")
    if args.full or not state.get("last_receipts_sync"):
        return datetime.strptime(cfg.receipts_since, "%Y-%m-%d") if cfg.receipts_since else datetime(2000, 1, 1)
    return datetime.fromisoformat(state["last_receipts_sync"]) - timedelta(days=cfg.receipts_overlap_days)


def run_once(cfg: Config, args) -> int:
    started = datetime.now(timezone.utc).isoformat()
    t0 = time.time()
    o, p = OneC(cfg), Powerful(cfg, args.dry_run)
    state = load_state(cfg.state_file)
    stats, errors = {}, []
    log.info("═══ Sinxronizatsiya boshlandi%s ═══", " (DRY-RUN)" if args.dry_run else "")
    for name, fn in [("tahrirlar", lambda: process_edits(o, p, args.dry_run)),
                     ("mahsulotlar", lambda: sync_products(o, p, cfg)),
                     ("qoldiqlar", lambda: sync_stock(o, p, cfg)),
                     ("hamkorlar_qarzlar", lambda: sync_extra(o, p, cfg)),
                     ("kirimlar", lambda: sync_receipts(o, p, cfg, receipts_since(cfg, state, args))),
                     ("savdo", lambda: sync_sales(o, p, cfg, sales_since(cfg, state, args)))]:
        try:
            run_at = datetime.now().isoformat(timespec="seconds")
            stats[name] = fn()
            if name == "kirimlar" and not args.dry_run:
                state["last_receipts_sync"] = run_at
            if name == "savdo" and not args.dry_run:
                state["last_sales_sync"] = run_at
        except Exception as ex:
            errors.append(f"{name}: {ex}")
            log.error("%s bosqichida xato: %s", name, ex)
            if "401" in str(ex):
                break
    status = "ok" if not errors else ("partial" if stats else "error")
    stats["davomiylik_sek"] = round(time.time() - t0, 1)
    if not args.dry_run:
        Path(cfg.state_file).write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            p.push("log", [{"started_at": started, "status": status, "stats": stats, "error": "\n".join(errors) or None}])
        except Exception as ex:
            log.warning("onec_sync_log ga yozilmadi: %s", ex)
    log.info("═══ Tugadi: %s, %.1f sek ═══", status.upper(), stats["davomiylik_sek"])
    return 0 if status == "ok" else 1


class RunLock:
    def __init__(self, path: Path) -> None:
        self.path = path

    def __enter__(self):
        if self.path.exists() and time.time() - self.path.stat().st_mtime < 2 * 3600:
            raise SystemExit(f"Boshqa sinxronizatsiya ishlayapti ({self.path}).")
        self.path.write_text(str(os.getpid()))
        return self

    def __exit__(self, *_):
        self.path.unlink(missing_ok=True)


def main() -> None:
    ap = argparse.ArgumentParser(description="1C → POWERFUL sinxronizatsiya")
    ap.add_argument("--loop", type=int, metavar="DAQIQA")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--since")
    ap.add_argument("--edits-only", action="store_true", help="faqat POWERFUL'dagi tahrirlarni 1C ga yozish")
    args = ap.parse_args()
    cfg = Config()
    setup_logging(cfg.log_file)
    cfg.check()
    lock = Path(cfg.state_file).with_suffix(".lock")
    edits_lock = Path(cfg.state_file).with_suffix(".edits.lock")
    if args.edits_only:
        with RunLock(edits_lock):
            st = process_edits(OneC(cfg), Powerful(cfg, args.dry_run), args.dry_run)
            sys.exit(0 if not st["xato"] else 1)
    if not args.loop:
        with RunLock(lock):
            sys.exit(run_once(cfg, args))
    log.info("Doimiy rejim: to'liq sinx har %d daqiqada, tahrirlar har daqiqada (to'xtatish: Ctrl+C)", args.loop)
    next_full = 0.0
    while True:
        try:
            if time.time() >= next_full:
                with RunLock(lock):
                    run_once(cfg, args)
                next_full = time.time() + args.loop * 60
                args.full, args.since = False, None
            else:
                with RunLock(edits_lock):
                    process_edits(OneC(cfg), Powerful(cfg, args.dry_run), args.dry_run)
        except SystemExit as ex:
            log.warning("%s", ex)
        except Exception as ex:
            log.exception("Kutilmagan xato: %s", ex)
        time.sleep(60)


if __name__ == "__main__":
    main()
