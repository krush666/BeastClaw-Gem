#!/usr/bin/env python3
"""
fetch_stock.py - Retrieve the latest price for one or more stock ticker symbols.

This script uses the free, public Yahoo Finance data accessed via the
`yfinance` Python package. No API key or paid subscription is required.

Usage:
    python fetch_stock.py AAPL MSFT GOOGL

Output:
    AAPL: $174.23
    MSFT: $329.11
    GOOGL: $124.56
"""

import sys
from typing import List

import yfinance as yf


def get_latest_price(ticker: str) -> float:
    """
    Fetch the most recent price for a ticker.

    If the market is open, the live price is returned.
    If the market is closed, the last close price is returned.
    """
    try:
        ticker_obj = yf.Ticker(ticker)
        data = ticker_obj.history(period="1d")
        if data.empty:
            raise ValueError("No data returned")
        # Prefer the live price if available
        live_price = ticker_obj.info.get("regularMarketPrice")
        if live_price is not None:
            return float(live_price)
        # Fallback to the most recent close price
        return float(data["Close"][-1])
    except Exception as e:
        raise RuntimeError(f"Failed to retrieve price for {ticker}: {e}")


def main(symbols: List[str]) -> None:
    if not symbols:
        print("Usage: python fetch_stock.py SYMBOL [SYMBOL ...]")
        sys.exit(1)

    for sym in symbols:
        try:
            price = get_latest_price(sym.upper())
            print(f"{sym.upper()}: ${price:,.2f}")
        except Exception as err:
            print(f"{sym.upper()}: ERROR - {err}")

if __name__ == "__main__":
    main(sys.argv[1:])
