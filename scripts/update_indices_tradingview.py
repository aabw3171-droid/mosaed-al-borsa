"""تحميل مؤشرات EGX30 وEGX70 EWI وEGX100 EWI من TradingView إلى index_prices."""
import os
import json
import time
import random
import string
import urllib.request
import urllib.error
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import websocket

SUPABASE = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
BARS = max(60, min(int(os.environ.get("BARS", "365")), 5000))
CAIRO = ZoneInfo("Africa/Cairo")

# رموز TradingView الرسمية للمؤشرات المصرية.
INDICES = {
    "EGX30": "EGX:EGX30",
    "EGX70EWI": "EGX:EGX70EWI",
    "EGX100EWI": "EGX:EGX100EWI",
    "SHARIAH33": "EGX:SHARIAH",
}

def frame(method, params):
    body = json.dumps({"m": method, "p": params}, separators=(",", ":"))
    return f"~m~{len(body)}~m~{body}"

def unpack(raw):
    import re
    messages = []
    for match in re.finditer(r"~m~(\d+)~m~", raw):
        try:
            messages.append(json.loads(raw[match.end():match.end() + int(match.group(1))]))
        except Exception:
            pass
    return messages

def fetch_once(index_code, tv_symbol):
    ws = websocket.create_connection(
        "wss://data.tradingview.com/socket.io/websocket",
        timeout=20,
        origin="https://www.tradingview.com",
        header=["User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"]
    )
    ws.settimeout(15)
    chart = "cs_" + "".join(random.choices(string.ascii_lowercase, k=14))
    rows = {}
    try:
        ws.send(frame("set_auth_token", ["unauthorized_user_token"]))
        ws.send(frame("chart_create_session", [chart, ""]))
        ws.send(frame("resolve_symbol", [
            chart, "symbol_1",
            "=" + json.dumps({"symbol": tv_symbol, "adjustment": "splits", "session": "regular"})
        ]))
        ws.send(frame("create_series", [chart, "s1", "s1", "symbol_1", "1D", BARS]))
        deadline = time.time() + 120
        while time.time() < deadline:
            try:
                raw = ws.recv()
            except websocket.WebSocketTimeoutException:
                continue
            if not isinstance(raw, str):
                raw = raw.decode("utf-8", errors="ignore")
            if raw.startswith("~h~"):
                ws.send(raw)
                continue
            for message in unpack(raw):
                method = message.get("m")
                params = message.get("p", [])
                if method == "timescale_update" and len(params) > 1:
                    series = params[1].get("s1", {}).get("s", [])
                    for item in series:
                        values = item.get("v", [])
                        if len(values) >= 5 and values[4] is not None:
                            day = datetime.fromtimestamp(
                                int(values[0]), timezone.utc
                            ).astimezone(CAIRO).date().isoformat()
                            rows[day] = {
                                "index_code": index_code,
                                "trade_date": day,
                                "close": float(values[4]),
                                "source": "tradingview"
                            }
                elif method in ("symbol_error", "critical_error"):
                    raise RuntimeError(f"{tv_symbol}: {params}")
                elif method == "series_completed":
                    if rows:
                        result = sorted(rows.values(), key=lambda row: row["trade_date"])
                        return result[-BARS:]
        raise RuntimeError(f"انتهت مهلة TradingView دون بيانات للرمز {tv_symbol}")
    finally:
        try:
            ws.close()
        except Exception:
            pass

def fetch_index(index_code, tv_symbol):
    last_error = None
    for attempt in range(1, 4):
        try:
            print(f"جلب {index_code} من {tv_symbol} - محاولة {attempt}/3")
            return fetch_once(index_code, tv_symbol)
        except Exception as exc:
            last_error = exc
            print("تعذر الجلب:", str(exc))
            if attempt < 3:
                time.sleep(attempt * 7)
    raise RuntimeError(f"فشل جلب {index_code}: {last_error}")

def save(rows):
    url = SUPABASE + "/rest/v1/index_prices?on_conflict=index_code,trade_date"
    headers = {
        "apikey": KEY,
        "Authorization": "Bearer " + KEY,
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal"
    }
    for start in range(0, len(rows), 200):
        request = urllib.request.Request(
            url,
            data=json.dumps(rows[start:start + 200]).encode(),
            headers=headers,
            method="POST"
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                if response.status not in (200, 201, 204):
                    raise RuntimeError("Supabase HTTP " + str(response.status))
        except urllib.error.HTTPError as exc:
            raise RuntimeError("فشل حفظ المؤشرات في Supabase: " + exc.read().decode(errors="replace"))

def main():
    all_rows = []
    failures = []
    for index_code, tv_symbol in INDICES.items():
        try:
            rows = fetch_index(index_code, tv_symbol)
            if not rows:
                raise RuntimeError("لم تصل جلسات تاريخية")
            print(index_code, len(rows), "جلسة", rows[0]["trade_date"], "إلى", rows[-1]["trade_date"])
            all_rows.extend(rows)
        except Exception as exc:
            failures.append(index_code)
            print("INDEX_FAILED", index_code, str(exc))
    if all_rows:
        save(all_rows)
        print("تم حفظ", len(all_rows), "سجل مؤشر في index_prices من TradingView.")
    if failures:
        raise RuntimeError("فشل تحديث المؤشرات التالية: " + ", ".join(failures))

if __name__ == "__main__":
    main()
