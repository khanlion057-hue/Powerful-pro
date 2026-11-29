#!/usr/bin/env python3
"""
1C (OData) -> POWERFUL (Supabase yoki REST API) sinxronizatsiya skripti.

Nimalarni ko'chiradi:
  * Mahsulotlar      (Catalog_Номенклатура)         -> onec_products
  * Omborlar         (Catalog_Склады)                -> onec_warehouses
  * Ombor qoldiqlari (AccumulationRegister_.../Balance) -> onec_stock
  * Kirim hujjatlari (Document_ПриобретениеТоваровУслуг + "Товары" qatorlari)
                                                     -> onec_receipts, onec_receipt_items

Jadvallar: supabase-migration-61-1c-sinxron.sql. Ular POWERFUL hisobiga (app_data,
batches, stock_ledger, qarz/kassa jurnallari) tegmaydi - faqat 1C nusxasi.

Dublikat bo'lmasligi uchun har bir yozuv kalit (GUID yoki Artikul) bo'yicha
tekshiriladi: bor bo'lsa va o'zgargan bo'lsa yangilanadi, yo'q bo'lsa
qo'shiladi, o'zgarmagan bo'lsa tegilmaydi (sync_hash orqali).

Ishga tushirish:
  python sync_1c.py                 # bir marta sinxronizatsiya
  python sync_1c.py --loop 15       # har 15 daqiqada takrorlash
  python sync_1c.py --check         # 1C ulanishi va obyekt nomlarini tekshirish
  python sync_1c.py --dry-run       # hech narsa yozmasdan, faqat hisobot
  python sync_1c.py --full          # kirimlarni boshidan qayta o'qish
  python sync_1c.py --only products,stock
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import sys
import time
from datetime import datetime, timedelta
from logging.handlers import RotatingFileHandler
from pathlib import Path
from urllib.parse import quote, unquote

import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

ZERO_GUID = "00000000-0000-0000-0000-000000000000"
log = logging.getLogger("sync_1c")


class SyncError(Exception):
    """Tushunarli xabar bilan to'xtatiladigan xato."""


# --------------------------------------------------------------------------- #
# Sozlamalar
# --------------------------------------------------------------------------- #
def env(name: str, default: str | None = None, required: bool = False) -> str | None:
    value = os.getenv(name, default)
    if isinstance(value, str):
        value = value.strip()
    if required and not value:
        raise SyncError(f".env faylida {name} ko'rsatilmagan")
    return value


class Config:
    def __init__(self) -> None:
        self.onec_url = env("ONEC_ODATA_URL", required=True)
        self.onec_user = env("ONEC_USER", required=True)
        self.onec_password = env("ONEC_PASSWORD", "")
        self.onec_timeout = int(env("ONEC_TIMEOUT", "60"))
        self.onec_page_size = int(env("ONEC_PAGE_SIZE", "1000"))

        self.target = (env("TARGET", "supabase") or "supabase").lower()

        self.product_match_key = (env("PRODUCT_MATCH_KEY", "guid") or "guid").lower()
        self.article_field = env("PRODUCT_ARTICLE_FIELD", "Артикул")

        self.stock_register = env("STOCK_REGISTER", "ТоварыНаСкладах")
        self.stock_qty_field = env("STOCK_QTY_FIELD", "ВНаличииBalance")
        self.stock_product_field = env("STOCK_PRODUCT_FIELD", "Номенклатура_Key")
        self.stock_warehouse_field = env("STOCK_WAREHOUSE_FIELD", "Склад_Key")

        self.receipt_document = env("RECEIPT_DOCUMENT", "Document_ПриобретениеТоваровУслуг")
        self.receipt_table = env("RECEIPT_TABLE", "Товары")
        self.receipt_start = datetime.strptime(env("RECEIPT_START_DATE", "2024-01-01"), "%Y-%m-%d")
        self.receipt_overlap_days = int(env("RECEIPT_OVERLAP_DAYS", "3"))

        self.state_file = BASE_DIR / env("STATE_FILE", "state.json")
        if self.product_match_key not in ("guid", "article"):
            raise SyncError("PRODUCT_MATCH_KEY faqat 'guid' yoki 'article' bo'lishi mumkin")


# --------------------------------------------------------------------------- #
# Log
# --------------------------------------------------------------------------- #
def setup_logging() -> None:
    try:  # Windows konsolida kirill/o'zbek harflari buzilmasligi uchun
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    log_dir = BASE_DIR / (env("LOG_DIR", "logs") or "logs")
    log_dir.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
    log.setLevel((env("LOG_LEVEL", "INFO") or "INFO").upper())
    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(fmt)
    file_handler = RotatingFileHandler(
        log_dir / "sync.log", maxBytes=5_000_000, backupCount=10, encoding="utf-8"
    )
    file_handler.setFormatter(fmt)
    log.handlers[:] = [console, file_handler]


# --------------------------------------------------------------------------- #
# Yordamchi funksiyalar
# --------------------------------------------------------------------------- #
def nz_guid(value):
    """1C dagi bo'sh havola (000...0) ni None ga aylantiradi."""
    if not value or value == ZERO_GUID:
        return None
    return str(value).lower()


def text(value):
    if value is None:
        return None
    value = str(value).strip()
    return value or None


def num(value, digits: int = 3) -> float:
    try:
        return round(float(value or 0), digits)
    except (TypeError, ValueError):
        return 0.0


def chunks(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def row_hash(row: dict) -> str:
    payload = json.dumps(row, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def load_state(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            log.warning("state.json o'qilmadi, yangidan boshlanadi")
    return {}


def save_state(path: Path, state: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _qs(params: dict) -> str:
    # 1C OData probelni "+" emas, "%20" ko'rinishida kutadi.
    return "&".join(
        f"{quote(str(k), safe='$')}={quote(str(v), safe=chr(39) + '(),:-')}"
        for k, v in params.items()
        if v is not None
    )


# --------------------------------------------------------------------------- #
# Manba: 1C OData
# --------------------------------------------------------------------------- #
class OneC:
    def __init__(self, cfg: Config, retries: int = 3) -> None:
        self.base = cfg.onec_url.rstrip("/") + "/"
        self.timeout = cfg.onec_timeout
        self.page_size = cfg.onec_page_size
        self.retries = retries
        self.s = requests.Session()
        self.s.auth = (cfg.onec_user, cfg.onec_password or "")
        self.s.headers["Accept"] = "application/json"

    def _get(self, url: str) -> dict:
        for attempt in range(1, self.retries + 1):
            try:
                r = self.s.get(url, timeout=self.timeout)
                if r.status_code == 401:
                    raise SyncError("1C: login yoki parol noto'g'ri (401)")
                if r.status_code == 404:
                    raise SyncError(
                        "1C: obyekt topilmadi (404). U OData'da yoqilganini va nomi to'g'riligini "
                        f"tekshiring (python sync_1c.py --check): {unquote(url)}"
                    )
                if 400 <= r.status_code < 500:
                    raise SyncError(f"1C so'rovni rad etdi ({r.status_code}): {r.text[:400]}")
                r.raise_for_status()
                return r.json()
            except SyncError:
                raise
            except (requests.RequestException, ValueError) as e:
                if attempt == self.retries:
                    raise SyncError(f"1C ga ulanib bo'lmadi: {e}") from e
                wait = 2 ** attempt
                log.warning(f"1C javob bermadi ({e}); {wait} soniyadan keyin qayta urinish...")
                time.sleep(wait)
        raise SyncError("1C: noma'lum xato")

    def get_all(self, entity: str, filter: str | None = None, orderby: str | None = None) -> list[dict]:
        path = self.base + quote(entity, safe="/()='_:-,.")
        out: list[dict] = []
        skip = 0
        while True:
            params = {
                "$format": "json",
                "$top": self.page_size,
                "$skip": skip,
                "$filter": filter,
                "$orderby": orderby,
            }
            batch = self._get(f"{path}?{_qs(params)}").get("value", [])
            out.extend(batch)
            log.debug(f"  {entity}: +{len(batch)} (jami {len(out)})")
            if len(batch) < self.page_size:
                return out
            skip += self.page_size

    def entity_sets(self) -> list[str]:
        data = self._get(self.base + "?$format=json")
        return [v.get("name") or v.get("url") for v in data.get("value", [])]


# --------------------------------------------------------------------------- #
# Qabul qiluvchilar
# --------------------------------------------------------------------------- #
class SupabaseTarget:
    """Supabase (PostgREST). service_role kaliti faqat serverda saqlanadi."""

    name = "Supabase"

    def __init__(self, retries: int = 3) -> None:
        url = env("SUPABASE_URL", required=True)
        # POWERFUL'ning .env nomi bilan bir xil; eski nom ham qabul qilinadi
        key = env("SUPABASE_SERVICE_ROLE_KEY") or env("SUPABASE_SERVICE_KEY")
        if not key:
            raise SyncError(".env faylida SUPABASE_SERVICE_ROLE_KEY ko'rsatilmagan")
        self.base = url.rstrip("/") + "/rest/v1/"
        self.retries = retries
        self.s = requests.Session()
        self.s.headers.update(
            {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        )

    def _req(self, method: str, table: str, **kw) -> requests.Response:
        for attempt in range(1, self.retries + 1):
            try:
                r = self.s.request(method, self.base + table, timeout=60, **kw)
                if r.status_code >= 500:
                    raise requests.HTTPError(f"{r.status_code} {r.text[:200]}")
                if r.status_code >= 400:
                    raise SyncError(f"Supabase {method} {table}: {r.status_code} {r.text[:400]}")
                return r
            except SyncError:
                raise
            except requests.RequestException as e:
                if attempt == self.retries:
                    raise SyncError(f"Supabase'ga ulanib bo'lmadi: {e}") from e
                time.sleep(2 ** attempt)
        raise SyncError("Supabase: noma'lum xato")

    def fetch_hashes(self, table: str, key: str, keys: list[str]) -> dict[str, str]:
        result: dict[str, str] = {}
        for part in chunks(keys, 100):
            values = ",".join('"' + str(k).replace("\\", "\\\\").replace('"', '\\"') + '"' for k in part)
            r = self._req("GET", table, params={"select": f"{key},sync_hash", key: f"in.({values})"})
            for row in r.json():
                result[str(row[key])] = row.get("sync_hash")
        return result

    def fetch_all(self, table: str, columns: str, order: str) -> list[dict]:
        out: list[dict] = []
        offset = 0
        while True:
            r = self._req(
                "GET", table, params={"select": columns, "order": order, "limit": 1000, "offset": offset}
            )
            batch = r.json()
            out.extend(batch)
            if len(batch) < 1000:
                return out
            offset += 1000

    def upsert(self, table: str, key: str, rows: list[dict]) -> None:
        for part in chunks(rows, 500):
            self._req(
                "POST",
                table,
                params={"on_conflict": key},
                headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
                data=json.dumps(part, ensure_ascii=False, default=str).encode("utf-8"),
            )

    def delete_lines_after(self, receipt_guid: str, max_line: int) -> None:
        self._req(
            "DELETE",
            "onec_receipt_items",
            params={"receipt_guid": f"eq.{receipt_guid}", "line_number": f"gt.{max_line}"},
        )


class RestTarget:
    """
    O'zingizning REST API'ingiz uchun. API quyidagilarni qo'llab-quvvatlashi kerak
    (Authorization: Bearer <REST_API_KEY>):
      GET    {REST_API_URL}/{table}?fields=a,b         -> [{"a":..,"b":..}, ...]
      POST   {REST_API_URL}/{table}/upsert?key=guid    body: [{...}, ...]
      DELETE {REST_API_URL}/onec_receipt_items?receipt_guid=..&line_number_gt=N   (ixtiyoriy)
    """

    name = "REST API"

    def __init__(self) -> None:
        self.base = env("REST_API_URL", required=True).rstrip("/") + "/"
        self.s = requests.Session()
        self.s.headers.update(
            {"Authorization": f"Bearer {env('REST_API_KEY', required=True)}", "Content-Type": "application/json"}
        )

    def _req(self, method: str, path: str, **kw) -> requests.Response:
        try:
            r = self.s.request(method, self.base + path, timeout=60, **kw)
        except requests.RequestException as e:
            raise SyncError(f"REST API'ga ulanib bo'lmadi: {e}") from e
        if r.status_code >= 400:
            raise SyncError(f"REST API {method} {path}: {r.status_code} {r.text[:400]}")
        return r

    def fetch_all(self, table: str, columns: str, order: str) -> list[dict]:
        return self._req("GET", table, params={"fields": columns}).json()

    def fetch_hashes(self, table: str, key: str, keys: list[str]) -> dict[str, str]:
        wanted = set(keys)
        rows = self.fetch_all(table, f"{key},sync_hash", key)
        return {str(r[key]): r.get("sync_hash") for r in rows if str(r[key]) in wanted}

    def upsert(self, table: str, key: str, rows: list[dict]) -> None:
        for part in chunks(rows, 500):
            self._req(
                "POST",
                f"{table}/upsert",
                params={"key": key},
                data=json.dumps(part, ensure_ascii=False, default=str).encode("utf-8"),
            )

    def delete_lines_after(self, receipt_guid: str, max_line: int) -> None:
        try:
            self._req(
                "DELETE", "onec_receipt_items", params={"receipt_guid": receipt_guid, "line_number_gt": max_line}
            )
        except SyncError as e:
            log.debug(f"Ortiqcha qatorlarni o'chirish qo'llab-quvvatlanmaydi: {e}")


def make_target(cfg: Config):
    if cfg.target == "supabase":
        return SupabaseTarget()
    if cfg.target == "rest":
        return RestTarget()
    raise SyncError("TARGET faqat 'supabase' yoki 'rest' bo'lishi mumkin")


# --------------------------------------------------------------------------- #
# Umumiy upsert mantiqi (dublikatsiz)
# --------------------------------------------------------------------------- #
def sync_table(target, table: str, key: str, rows: list[dict], label: str, dry_run: bool) -> dict:
    by_key: dict[str, dict] = {}
    duplicates = missing_key = 0
    for row in rows:
        k = row.get(key)
        if not k:
            missing_key += 1
            continue
        k = str(k)
        if k in by_key:
            duplicates += 1  # 1C ichida bir xil kalit takrorlansa, oxirgisi olinadi
        by_key[k] = row

    for row in by_key.values():
        row["sync_hash"] = row_hash(row)

    existing = target.fetch_hashes(table, key, list(by_key)) if by_key else {}
    new = [r for k, r in by_key.items() if k not in existing]
    changed = [r for k, r in by_key.items() if k in existing and existing[k] != r["sync_hash"]]
    unchanged = len(by_key) - len(new) - len(changed)

    to_write = new + changed
    stamp = now_iso()
    for row in to_write:
        row["synced_at"] = stamp
    if to_write and not dry_run:
        target.upsert(table, key, to_write)

    msg = (
        f"{label}: 1C'da {len(rows)} ta | yangi qo'shildi: {len(new)} | yangilandi: {len(changed)} "
        f"| o'zgarmagan: {unchanged}"
    )
    if duplicates:
        msg += f" | 1C'da takroriy kalit: {duplicates}"
    if missing_key:
        msg += f" | kalitsiz (o'tkazib yuborildi): {missing_key}"
    if dry_run:
        msg += "  [DRY-RUN, hech narsa yozilmadi]"
    log.info(msg)
    return {
        "source": len(rows),
        "new": len(new),
        "updated": len(changed),
        "unchanged": unchanged,
        "duplicates": duplicates,
        "written_keys": [str(r[key]) for r in to_write],
    }


# --------------------------------------------------------------------------- #
# Sinxronizatsiya bosqichlari
# --------------------------------------------------------------------------- #
def step_products(cfg: Config, onec: OneC, target, args) -> dict:
    raw = onec.get_all("Catalog_Номенклатура")
    if raw and cfg.article_field not in raw[0]:
        log.warning(f"Mahsulotlarda '{cfg.article_field}' maydoni yo'q; article bo'sh qoladi")
    rows = [
        {
            "guid": nz_guid(r.get("Ref_Key")),
            "code": text(r.get("Code")),
            "article": text(r.get(cfg.article_field)),
            "name": text(r.get("Description")),
            "full_name": text(r.get("НаименованиеПолное")),
            "parent_guid": nz_guid(r.get("Parent_Key")),
            "unit_guid": nz_guid(r.get("ЕдиницаИзмерения_Key")),
            "is_folder": bool(r.get("IsFolder", False)),
            "deleted": bool(r.get("DeletionMark", False)),
        }
        for r in raw
    ]
    key = "guid" if cfg.product_match_key == "guid" else "article"
    if key == "article":
        rows = [r for r in rows if not r["is_folder"]]  # guruhlarda artikul bo'lmaydi
    return sync_table(target, "onec_products", key, rows, "Mahsulotlar", args.dry_run)


def step_warehouses(cfg: Config, onec: OneC, target, args) -> dict:
    raw = onec.get_all("Catalog_Склады")
    rows = [
        {
            "guid": nz_guid(r.get("Ref_Key")),
            "name": text(r.get("Description")),
            "is_folder": bool(r.get("IsFolder", False)),
            "deleted": bool(r.get("DeletionMark", False)),
        }
        for r in raw
    ]
    return sync_table(target, "onec_warehouses", "guid", rows, "Omborlar", args.dry_run)


def step_stock(cfg: Config, onec: OneC, target, args) -> dict:
    raw = onec.get_all(f"AccumulationRegister_{cfg.stock_register}/Balance()")
    qty_field = cfg.stock_qty_field
    if raw and qty_field not in raw[0]:
        candidates = [k for k in raw[0] if k.endswith("Balance")]
        if not candidates:
            raise SyncError(f"Qoldiq registrida miqdor maydoni topilmadi. Maydonlar: {list(raw[0])}")
        log.warning(f"'{qty_field}' topilmadi, uning o'rniga '{candidates[0]}' ishlatiladi")
        qty_field = candidates[0]

    # Registrda qo'shimcha o'lchovlar (seriya, xarakteristika) bo'lishi mumkin -> yig'amiz
    agg: dict[str, dict] = {}
    for r in raw:
        product = nz_guid(r.get(cfg.stock_product_field))
        if not product:
            continue
        warehouse = nz_guid(r.get(cfg.stock_warehouse_field))
        k = f"{product}:{warehouse or '-'}"
        item = agg.setdefault(k, {"id": k, "product_guid": product, "warehouse_guid": warehouse, "quantity": 0.0})
        item["quantity"] = num(item["quantity"] + num(r.get(qty_field)))

    # 1C'da qoldig'i tugagan (registrdan chiqib ketgan) pozitsiyalarni 0 ga tushiramiz
    zeroed = 0
    for row in target.fetch_all("onec_stock", "id,product_guid,warehouse_guid,quantity", "id"):
        if row["id"] not in agg and num(row.get("quantity")) != 0:
            agg[row["id"]] = {
                "id": row["id"],
                "product_guid": row.get("product_guid"),
                "warehouse_guid": row.get("warehouse_guid"),
                "quantity": 0.0,
            }
            zeroed += 1
    if zeroed:
        log.info(f"Ombor qoldiqlari: 1C'da tugagan {zeroed} ta pozitsiya 0 ga tushiriladi")
    return sync_table(target, "onec_stock", "id", list(agg.values()), "Ombor qoldiqlari", args.dry_run)


def step_receipts(cfg: Config, onec: OneC, target, args) -> dict:
    state = load_state(cfg.state_file)
    if args.full or "receipts_from" not in state:
        start = cfg.receipt_start
    else:
        start = datetime.fromisoformat(state["receipts_from"]) - timedelta(days=cfg.receipt_overlap_days)
    run_started = datetime.now()
    log.info(f"Kirim hujjatlari {start:%Y-%m-%d} sanasidan boshlab o'qilmoqda...")

    docs = onec.get_all(
        cfg.receipt_document,
        filter=f"Date ge datetime'{start:%Y-%m-%dT%H:%M:%S}'",
        orderby="Date",
    )
    heads, items, max_line = [], [], {}
    for d in docs:
        guid = nz_guid(d.get("Ref_Key"))
        if not guid:
            continue
        lines = d.get(cfg.receipt_table)
        lines = lines if isinstance(lines, list) else []
        heads.append(
            {
                "guid": guid,
                "number": text(d.get("Number")),
                "date": d.get("Date"),
                "posted": bool(d.get("Posted", False)),
                "deleted": bool(d.get("DeletionMark", False)),
                "counterparty_guid": nz_guid(d.get("Контрагент_Key")),
                "warehouse_guid": nz_guid(d.get("Склад_Key")),
                "total": num(d.get("СуммаДокумента"), 2),
                "items_count": len(lines),
            }
        )
        max_line[guid] = 0
        for ln in lines:
            line_no = int(ln.get("LineNumber") or 0)
            max_line[guid] = max(max_line[guid], line_no)
            items.append(
                {
                    "id": f"{guid}:{line_no}",
                    "receipt_guid": guid,
                    "line_number": line_no,
                    "product_guid": nz_guid(ln.get("Номенклатура_Key")),
                    "quantity": num(ln.get("Количество")),
                    "price": num(ln.get("Цена"), 2),
                    "amount": num(ln.get("Сумма"), 2),
                }
            )

    head_stats = sync_table(target, "onec_receipts", "guid", heads, "Kirim hujjatlari", args.dry_run)
    item_stats = sync_table(target, "onec_receipt_items", "id", items, "Kirim qatorlari", args.dry_run)

    # 1C'da hujjatdan o'chirilgan qatorlarni POWERFUL'dan ham olib tashlaymiz
    if not args.dry_run:
        touched = set(head_stats["written_keys"]) | {k.rsplit(":", 1)[0] for k in item_stats["written_keys"]}
        for guid in touched:
            if guid in max_line:
                target.delete_lines_after(guid, max_line[guid])
        state["receipts_from"] = run_started.isoformat(timespec="seconds")
        save_state(cfg.state_file, state)
    return {"receipts": head_stats, "items": item_stats}


STEPS = {
    "products": step_products,
    "warehouses": step_warehouses,
    "stock": step_stock,
    "receipts": step_receipts,
}


# --------------------------------------------------------------------------- #
# Ishga tushirish
# --------------------------------------------------------------------------- #
def run_check(cfg: Config) -> bool:
    onec = OneC(cfg)
    log.info(f"1C ga ulanish tekshirilmoqda: {cfg.onec_url}")
    names = onec.entity_sets()
    log.info(f"Ulanish muvaffaqiyatli. OData'da {len(names)} ta obyekt yoqilgan.")
    hints = ("Номенклатура", "Склад", "Приобретение", "Поступление", "AccumulationRegister_")
    for n in sorted(x for x in names if x and any(h in x for h in hints)):
        log.info(f"  - {n}")
    needed = [
        "Catalog_Номенклатура",
        "Catalog_Склады",
        f"AccumulationRegister_{cfg.stock_register}",
        cfg.receipt_document,
    ]
    ok = True
    for n in needed:
        if n not in names:
            log.warning(f"YO'Q: {n} (1C'da OData uchun yoqing yoki .env'da nomini o'zgartiring)")
            ok = False
    return ok


def run_once(cfg: Config, args) -> bool:
    started = time.time()
    log.info("=" * 70)
    log.info(f"Sinxronizatsiya boshlandi (1C -> {cfg.target})" + (" [DRY-RUN]" if args.dry_run else ""))
    onec = OneC(cfg)
    target = make_target(cfg)
    selected = [s.strip() for s in args.only.split(",")] if args.only else list(STEPS)
    failed = []
    for name in selected:
        if name not in STEPS:
            log.error(f"Noma'lum bosqich: {name} (mavjud: {', '.join(STEPS)})")
            failed.append(name)
            continue
        try:
            STEPS[name](cfg, onec, target, args)
        except SyncError as e:
            log.error(f"[{name}] {e}")
            failed.append(name)
        except Exception:
            log.exception(f"[{name}] kutilmagan xato")
            failed.append(name)
    took = time.time() - started
    if failed:
        log.error(f"Sinxronizatsiya XATOLAR bilan tugadi ({took:.1f} s). Muvaffaqiyatsiz: {', '.join(failed)}")
    else:
        log.info(f"Sinxronizatsiya muvaffaqiyatli tugadi ({took:.1f} s)")
    return not failed


def main() -> int:
    p = argparse.ArgumentParser(description="1C (OData) -> POWERFUL sinxronizatsiya")
    p.add_argument("--loop", type=float, metavar="DAQIQA", help="har N daqiqada takrorlash")
    p.add_argument("--check", action="store_true", help="1C ulanishi va obyekt nomlarini tekshirish")
    p.add_argument("--dry-run", action="store_true", help="hech narsa yozmasdan hisobot berish")
    p.add_argument("--full", action="store_true", help="kirimlarni RECEIPT_START_DATE dan qayta o'qish")
    p.add_argument("--only", help="faqat tanlangan bosqichlar: products,warehouses,stock,receipts")
    args = p.parse_args()

    setup_logging()
    try:
        cfg = Config()
        if args.check:
            return 0 if run_check(cfg) else 1
        if not args.loop:
            return 0 if run_once(cfg, args) else 1
        log.info(f"Doimiy rejim: har {args.loop:g} daqiqada. To'xtatish uchun Ctrl+C.")
        while True:
            run_once(cfg, args)
            args.full = False  # --full faqat birinchi aylanishda
            time.sleep(max(args.loop, 1) * 60)
    except SyncError as e:
        log.error(str(e))
        return 1
    except KeyboardInterrupt:
        log.info("To'xtatildi.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
