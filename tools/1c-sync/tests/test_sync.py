# Soxta 1C OData + soxta onec_ingest bilan sinov. Ishga tushirish: python tests/test_sync.py
import json, os, sys, threading, tempfile, types, random
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qsl, unquote
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
G = lambda n: f"00000000-0000-0000-0000-{n:012d}"
ONEC = {
    "Catalog_Товарлар": [{"Ref_Key": G(i), "Code": str(i), "Description": f"Tovar {i}", "IsFolder": False,
                          "DeletionMark": False} for i in range(1, 1201)],
    "AccumulationRegister_ТоварларХаракатиРегистри/Balance()": [
        {"Товар_Key": G(1), "Омбор_Key": G(500), "Партия": "a", "МикдориBalance": 5},
        {"Товар_Key": G(1), "Омбор_Key": G(500), "Партия": "b", "МикдориBalance": 3},
        {"Товар_Key": G(2), "Омбор_Key": G(500), "Партия": "a", "МикдориBalance": 10}],
    "Catalog_Контрагентлар": [{"Ref_Key": G(800), "Description": "Ali 90 123 45 67", "Телефони": ""}],
    "Catalog_Хамкорлар": [], "Catalog_Омборлар": [{"Ref_Key": G(500), "Description": "Asosiy"}],
    "Catalog_Кассалар": [], "Catalog_Харажатлар": [], "Catalog_Комиссия": [],
    "AccumulationRegister_ДиллерларХисоби/Balance()": [{"Диллер_Key": G(500), "СуммаВалютаBalance": -5}],
    "AccumulationRegister_КонтрагентларХаракатиРегистри/Balance()": [{"Контрагент_Key": G(800), "СуммаВалютаBalance": -7}],
    "AccumulationRegister_ЙўлдагиТоварлар/Balance()": [],
    "Document_ТоварКирим": [{"Ref_Key": G(7000 + i), "Number": str(i), "Date": f"2026-11-{10 + i:02d}T12:00:00",
                             "Posted": True, "Рўйхат": [{"LineNumber": "1", "ТоварНоми_Key": G(1), "Микдори": 1}]}
                            for i in range(1, 6)],
    # Savdo: avtomatik topiladi (Document_ТоварСотиш); 2-hujjatda jami summa yo'q — qatorlardan hisoblanadi
    "Document_ТоварСотиш": [{"Ref_Key": G(9000 + i), "Number": f"S-{i}", "Date": f"2026-11-{10 + i:02d}T15:00:00",
                             "Posted": True, "Контрагент_Key": G(800), "Омбор_Key": G(500),
                             **({"ЖамиСумма": 30} if i == 1 else {}),
                             "Рўйхат": [{"LineNumber": "1", "ТоварНоми_Key": G(1), "Микдори": 2, "Нархи": 10, "Суммаси": 20},
                                        {"LineNumber": "2", "ТоварНоми_Key": G(2), "Микдори": 1, "Нархи": 10, "Суммаси": 10}]}
                            for i in range(1, 4)],
}
SALES = {}
CALLS, URLS = [], []
CONTR = {G(800): {"Ref_Key": G(800), "Code": "1", "Description": "Ali 90 123 45 67", "Телефони": "", "Изох": ""},
         G(801): {"Ref_Key": G(801), "Code": "2", "Description": "Vali", "Телефони": "+998901111111", "Изох": ""},
         G(802): {"Ref_Key": G(802), "Code": "3", "Description": "Soli", "Телефони": "", "Изох": ""}}
EDITS = []          # navbat (soxta Supabase)
RESULTS = {}        # id -> (status, error, raw)
PATCHES = []
REJECT_PATCH = set()


class OneCH(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def _one(self, path):
        import re
        m = re.match(r"Catalog_Контрагентлар\(guid'([0-9a-f-]+)'\)$", path)
        return m.group(1) if m else None

    def do_PATCH(self):
        u = urlparse(self.path)
        path = unquote(u.path).split("/standard.odata/", 1)[1]
        ref = self._one(path)
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        PATCHES.append((ref, body))
        if ref in REJECT_PATCH:
            self.send_response(400); self.end_headers(); self.wfile.write(b'{"odata.error":"ruxsat yoq"}'); return
        CONTR[ref].update(body)
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps(CONTR[ref], ensure_ascii=False).encode())

    def do_GET(self):
        URLS.append(self.path)
        u = urlparse(self.path)
        path = unquote(u.path).split("/standard.odata/", 1)[1]
        ref = self._one(path)
        if ref is not None:
            if ref not in CONTR:
                self.send_response(404); self.end_headers(); return
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(json.dumps(CONTR[ref], ensure_ascii=False).encode()); return
        q = dict(parse_qsl(u.query))
        if path == "":  # servis hujjati — obyektlar ro'yxati
            names = [{"name": k} for k in ONEC if "/" not in k] + [{"name": "Document_ТоварСотиш_Рўйхат"}, {"name": "Document_ТоварКирим"}]
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(json.dumps({"value": names}, ensure_ascii=False).encode()); return
        rows = list(ONEC[path])
        if "$filter" in q:
            d = q["$filter"].split("'")[1]
            rows = [r for r in rows if r["Date"] >= d]
        if "$orderby" in q:
            rows.sort(key=lambda r: r["Ref_Key"])
        else:
            random.shuffle(rows)  # saralashsiz — 1C kabi tartib kafolatlanmaydi
        if "$top" in q:
            s = int(q.get("$skip", 0)); rows = rows[s:s + int(q["$top"])]
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"value": rows}, ensure_ascii=False).encode())


class SbH(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_POST(self):
        assert self.headers["apikey"] == "pub"
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert b["p_token"] == "tok"
        if self.path == "/rest/v1/rpc/onec_edits_take":
            out = [e for e in EDITS if e["id"] not in RESULTS or RESULTS[e["id"]][0] == "pending"]
            for e in out:
                e["attempts"] = e.get("attempts", 0) + 1
                RESULTS.pop(e["id"], None)
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(json.dumps(out, ensure_ascii=False).encode()); return
        if self.path == "/rest/v1/rpc/onec_edit_result":
            RESULTS[b["p_id"]] = (b["p_status"], b.get("p_error"), b.get("p_raw"))
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(b'{"ok":true}'); return
        if self.path == "/rest/v1/rpc/onec_ingest_sales":
            assert b["p_entity"] == "Document_ТоварСотиш"
            new = sum(1 for r in b["p_rows"] if r["ref_key"] not in SALES)
            for r in b["p_rows"]:
                SALES[r["ref_key"]] = r
            CALLS.append(("sales", b["p_rows"]))
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(json.dumps({"keldi": len(b["p_rows"]), "qoshildi": new, "yangilandi": 0,
                                         "qatorlar": sum(len(r["items"]) for r in b["p_rows"])}).encode()); return
        assert self.path in ("/rest/v1/rpc/onec_ingest", "/rest/v1/rpc/onec_ingest_ext")
        CALLS.append((b["p_kind"] + (":" + b["p_entity"] if "p_entity" in b else ""), b["p_rows"]))
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"kind": b["p_kind"], "keldi": len(b["p_rows"])}).encode())


def serve(h):
    s = ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]


def main():
    p1, p2 = serve(OneCH), serve(SbH)
    tmp = tempfile.mkdtemp()
    os.environ.update({"ONEC_BASE_URL": f"http://127.0.0.1:{p1}/b/odata/standard.odata/", "ONEC_USER": "u",
                       "ONEC_PASSWORD": "p", "POWERFUL_API_URL": f"http://127.0.0.1:{p2}", "POWERFUL_PUBLIC_KEY": "pub",
                       "ONEC_SYNC_TOKEN": "tok", "LOG_FILE": f"{tmp}/s.log", "STATE_FILE": f"{tmp}/st.json"})
    import sync_1c as S
    cfg = S.Config(); S.setup_logging(cfg.log_file)
    args = types.SimpleNamespace(dry_run=False, full=False, since=None)
    assert S.run_once(cfg, args) == 0
    prods = [r for k, rows in CALLS if k == "products" for r in rows]
    assert len(prods) == 1200 and len({r["Ref_Key"] for r in prods}) == 1200, "takrorlanish"
    stock = [rows for k, rows in CALLS if k == "stock"][0]
    assert {(r["Товар_Key"], r["МикдориBalance"]) for r in stock} == {(G(1), 8.0), (G(2), 10.0)}
    kinds = [k for k, _ in CALLS]
    assert "catalog:Catalog_Контрагентлар" in kinds and "balance:AccumulationRegister_ДиллерларХисоби" in kinds
    assert not any("Фойдаланувчи" in k for k in kinds)
    bal = [rows for k, rows in CALLS if k == "balance:AccumulationRegister_ТоварларХаракатиРегистри"][0]
    assert len(bal) == 2
    rec = [r for k, rows in CALLS if k == "receipts" for r in rows]
    assert len(rec) == 5 and CALLS[-1][0] == "log" and CALLS[-1][1][0]["status"] == "ok"
    assert all("%24" not in u for u in URLS)
    assert len(SALES) == 3, SALES.keys()
    s1, s2 = SALES[G(9001)], SALES[G(9002)]
    assert s1["customer_key"] == G(800) and s1["warehouse_key"] == G(500) and s1["total"] == 30 and s1["number"] == "S-1"
    assert s2["total"] == 30.0 and [i["product_key"] for i in s2["items"]] == [G(1), G(2)] and s2["items"][0]["qty"] == 2
    log_stats = CALLS[-1][1][0]["stats"]
    assert log_stats["savdo"]["entity"] == "Document_ТоварСотиш" and log_stats["savdo"]["qoshildi"] == 3, log_stats["savdo"]
    print("1-ishga tushirish: OK (1200 noyob mahsulot, qoldiq yig'ildi, 5 kirim, 3 savdo, log)")
    CALLS.clear()
    assert S.run_once(cfg, args) == 0
    assert any(k == "receipts" for k, _ in CALLS)
    assert CALLS[-1][1][0]["stats"]["savdo"]["qoshildi"] == 0 and len(SALES) == 3, "savdo takrorlanmadi"
    print("2-ishga tushirish: OK (davr oxirgi sinxdan -30 kun; savdo dublikatsiz)")

    # ── POWERFUL → 1C tahrirlari ──
    E = "Catalog_Контрагентлар"
    EDITS[:] = [
        {"id": 1, "entity": E, "ref_key": G(800), "changes": {"Телефони": "+998 90 123 45 67"}, "old_values": {"Телефони": ""}},
        {"id": 2, "entity": E, "ref_key": G(801), "changes": {"Телефони": "+998902222222"}, "old_values": {"Телефони": "+998900000000"}},  # 1C da boshqasi
        {"id": 3, "entity": E, "ref_key": G(802), "changes": {"Изох": "yangi"}, "old_values": {"Изох": ""}},  # 1C rad etadi
        {"id": 4, "entity": E, "ref_key": G(999), "changes": {"Изох": "x"}, "old_values": {"Изох": ""}},  # 1C da yo'q
        {"id": 5, "entity": "Catalog_Фойдаланувчи", "ref_key": G(800), "changes": {"Пароль": "x"}, "old_values": {}},  # ruxsat yo'q
    ]
    REJECT_PATCH.add(G(802))
    o, p = S.OneC(cfg), S.Powerful(cfg, False)
    st = S.process_edits(o, p)
    assert RESULTS[1][0] == "done" and RESULTS[1][2]["Телефони"] == "+998 90 123 45 67", RESULTS.get(1)
    assert CONTR[G(800)]["Телефони"] == "+998 90 123 45 67"
    assert RESULTS[2][0] == "conflict" and "+998901111111" in RESULTS[2][1], RESULTS.get(2)
    assert CONTR[G(801)]["Телефони"] == "+998901111111", "ziddiyatda ustidan yozilmadi"
    assert RESULTS[3][0] == "error" and "rad etdi" in RESULTS[3][1], RESULTS.get(3)
    assert RESULTS[4][0] == "error" and "topilmadi" in RESULTS[4][1]
    assert RESULTS[5][0] == "error" and not any(r == G(800) and "Пароль" in b for r, b in PATCHES), "foydalanuvchiga yozilmadi"
    assert st == {"olindi": 5, "yozildi": 1, "ziddiyat": 1, "xato": 3, "keyinroq": 0}, st
    # qayta urinish (javob yo'qolgan): 1C da allaqachon yangi qiymat — takror PATCH yo'q, done
    n_patch = len(PATCHES)
    EDITS[:] = [{"id": 6, "entity": E, "ref_key": G(800), "changes": {"Телефони": "+998 90 123 45 67"}, "old_values": {"Телефони": ""}}]
    S.process_edits(o, p)
    assert RESULTS[6][0] == "done" and len(PATCHES) == n_patch, "takror yozilmadi"
    print("Tahrirlar: OK (yozildi, ziddiyat, 1C rad etdi, topilmadi, ruxsatsiz obyekt, takror urinish)")


if __name__ == "__main__":
    main()
