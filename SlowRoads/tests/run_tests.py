#!/usr/bin/env python3
"""
Browser E2E test runner for SlowRoads (Python 3.11 stdlib only).
Starts a local static HTTP server on 127.0.0.1:0, launches headless Firefox
pointing at tests/test_runner.html, collects POST /__report results, and exits 0/1.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent  # SlowRoads/


def find_firefox() -> str | None:
    candidates = [
        shutil.which("firefox"),
        r"C:\Program Files\Mozilla Firefox\firefox.exe",
        r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return str(path)
    return None


class QuietHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class TestReportHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def __init__(self, *args, directory: str, report_box: dict, report_event: threading.Event, **kwargs) -> None:
        self.report_box = report_box
        self.report_event = report_event
        super().__init__(*args, directory=directory, **kwargs)

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] == "/__report":
            length = int(self.headers.get("Content-Length", "0") or 0)
            body = self.rfile.read(length)
            try:
                self.report_box["data"] = json.loads(body.decode("utf-8"))
            except Exception as exc:
                self.report_box["error"] = f"Invalid JSON report: {exc}"
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')
            self.report_event.set()
            return

        self.send_response(404)
        self.end_headers()

    def log_message(self, format: str, *args) -> None:
        # Suppress noisy per-request logs
        pass


def main() -> int:
    firefox = find_firefox()
    if not firefox:
        print("[FAIL] Firefox binary not found via PATH or standard Windows install paths.")
        return 1

    report_box: dict = {}
    report_event = threading.Event()

    handler = functools.partial(
        TestReportHandler,
        directory=str(ROOT_DIR),
        report_box=report_box,
        report_event=report_event,
    )

    server = QuietHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    url = f"http://127.0.0.1:{port}/tests/test_runner.html"
    profile_dir = tempfile.mkdtemp(prefix="sr_ff_profile_")
    proc: subprocess.Popen[bytes] | None = None

    try:
        print(f"Serving {ROOT_DIR} at http://127.0.0.1:{port}/")
        print(f"Launching headless Firefox: {firefox}")
        env = os.environ.copy()
        env["MOZ_HEADLESS"] = "1"
        proc = subprocess.Popen(
            [
                firefox,
                "-headless",
                "-no-remote",
                "-profile",
                profile_dir,
                url,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            env=env,
        )

        received = report_event.wait(timeout=25.0)
        if not received:
            stderr_out = ""
            if proc.poll() is not None and proc.stderr:
                stderr_out = proc.stderr.read().decode("utf-8", errors="replace").strip()
            print("[FAIL] Timed out waiting for /__report from headless Firefox.")
            if stderr_out:
                print(f"Browser stderr: {stderr_out}")
            print("Note: If running inside a restricted sandbox, loopback sockets from child browsers may be blocked.")
            return 1

        if "error" in report_box:
            print(f"[FAIL] {report_box['error']}")
            return 1

        summary = report_box.get("data", {})
        results = summary.get("results", [])
        passed = summary.get("passed", 0)
        failed = summary.get("failed", 0)
        total = summary.get("total", 0)

        for item in results:
            badge = "PASS" if item.get("status") == "pass" else "FAIL"
            print(f"  [{badge}] {item.get('name')} ({item.get('durationMs', '?')} ms)")
            if item.get("error"):
                print(f"    {item['error']}")

        print(f"\nBrowser Summary: {passed}/{total} passed, {failed} failed")
        return 0 if (failed == 0 and total > 0) else 1
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        server.shutdown()
        server.server_close()
        shutil.rmtree(profile_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
