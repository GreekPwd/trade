import argparse
import json
import sys
import time


def dump_ok(payload):
    print(json.dumps({"ok": True, **payload}, ensure_ascii=False))


def dump_error(code: str, message: str):
    print(json.dumps({"ok": False, "error": {"code": code, "message": message}}, ensure_ascii=False))


def normalize_position(item):
    return {
        "account_id": getattr(item, "account_id", ""),
        "stock_code": getattr(item, "stock_code", ""),
        "instrument_name": getattr(item, "instrument_name", ""),
        "volume": getattr(item, "volume", 0),
        "can_use_volume": getattr(item, "can_use_volume", 0),
        "avg_price": getattr(item, "avg_price", 0),
        "market_value": getattr(item, "market_value", 0),
        "last_price": getattr(item, "last_price", None),
        "profit_rate": getattr(item, "profit_rate", None),
        "float_profit": getattr(item, "float_profit", None),
        "position_profit": getattr(item, "position_profit", None),
    }


def query_positions(userdata_dir: str, account_id: str, account_type: str):
    try:
        from xtquant.xttrader import XtQuantTrader
        from xtquant.xttype import StockAccount
    except Exception as exc:  # pragma: no cover
        dump_error("XTQUANT_IMPORT_FAILED", f"failed to import xtquant: {exc}")
        return 1

    try:
        session_id = int(time.time())
        trader = XtQuantTrader(userdata_dir, session_id)
        trader.start()

        ret = trader.connect()
        if ret != 0:
          dump_error("QMT_CONNECT_FAILED", f"connect returned {ret}")
          return 1

        if account_type != "stock":
            dump_error("QMT_ACCOUNT_TYPE_UNSUPPORTED", f"unsupported account type: {account_type}")
            return 1

        account = StockAccount(account_id)
        sub_ret = trader.subscribe(account)
        if sub_ret != 0:
            dump_error("QMT_SUBSCRIBE_FAILED", f"subscribe returned {sub_ret}")
            return 1

        positions = trader.query_stock_positions(account) or []
        dump_ok({"positions": [normalize_position(item) for item in positions]})
        return 0
    except Exception as exc:  # pragma: no cover
        dump_error("QMT_POSITIONS_FAILED", str(exc))
        return 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["positions"])
    parser.add_argument("--userdata-dir", required=True)
    parser.add_argument("--account-id", required=True)
    parser.add_argument("--account-type", default="stock")
    args = parser.parse_args()

    if args.command == "positions":
        return query_positions(args.userdata_dir, args.account_id, args.account_type)

    dump_error("UNKNOWN_COMMAND", args.command)
    return 1


if __name__ == "__main__":
    sys.exit(main())
