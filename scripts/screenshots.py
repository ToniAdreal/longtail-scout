#!/usr/bin/env python3
"""Serve the static export locally and capture UI screenshots.

Usage: <venv>/bin/python scripts/screenshots.py
Outputs: docs/screenshot-dashboard.png + video/frames/*.png (1920x1080)
"""
import functools
import http.server
import os
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "out")
SERVE_ROOT = "/tmp/lts-serve"
PORT = 8137
BASE = f"http://127.0.0.1:{PORT}/longtail-scout/"


def start_server():
    os.makedirs(SERVE_ROOT, exist_ok=True)
    link = os.path.join(SERVE_ROOT, "longtail-scout")
    if os.path.islink(link) or os.path.exists(link):
        os.remove(link)
    os.symlink(OUT, link)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=SERVE_ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd


def main():
    start_server()
    frames_dir = os.path.join(ROOT, "video", "frames")
    docs_dir = os.path.join(ROOT, "docs")
    os.makedirs(frames_dir, exist_ok=True)
    os.makedirs(docs_dir, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1920, "height": 1080})
        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector("text=Ranked long tail", timeout=30000)
        page.wait_for_timeout(1200)

        def scroll_to(locator):
            box = locator.bounding_box()
            if box:
                page.evaluate(f"window.scrollTo(0, {box['y'] + page.evaluate('window.scrollY') - 16})")
            page.wait_for_timeout(500)

        # 1. Hero: header + agent run
        page.screenshot(path=os.path.join(frames_dir, "01-hero.png"))

        # README screenshot: ranked table area
        scroll_to(page.locator("text=Ranked long tail"))
        page.screenshot(path=os.path.join(docs_dir, "screenshot-dashboard.png"))
        page.screenshot(path=os.path.join(frames_dir, "02-table.png"))

        # 3. Detail: click second row, then show evidence panel top
        rows = page.locator("tbody tr")
        if rows.count() > 1:
            rows.nth(1).click()
            page.wait_for_timeout(600)
        scroll_to(page.locator("text=Asset evidence"))
        page.screenshot(path=os.path.join(frames_dir, "03-detail.png"))

        # 4. Query: tokenized stocks chip, show parse box + filtered table
        scroll_to(page.locator("text=Ask the scout"))
        page.get_by_role("button", name="Tokenized stocks with market cap under $50M and score above 50").click()
        page.wait_for_timeout(800)
        scroll_to(page.locator("text=Interpreted as:"))
        page.screenshot(path=os.path.join(frames_dir, "04-query.png"))

        # 5. Methodology
        scroll_to(page.locator("text=Methodology"))
        page.screenshot(path=os.path.join(frames_dir, "05-method.png"))

        browser.close()
    print("Screenshots written to docs/ and video/frames/")


if __name__ == "__main__":
    main()
