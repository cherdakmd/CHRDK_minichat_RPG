#!/usr/bin/env python3
"""Мини-сервер для локального просмотра Chat RPG.

Запуск: python3 serve.py [порт]   (по умолчанию 8080)
Корень (/) открывает игру в демо-режиме (?demo=1) — с ботами-зрителями,
MiniChat для этого не нужен. Сама игра — index.html (в OBS — как локальный файл).
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path in ('/', '/index.html'):
            self.send_response(302)
            self.send_header('Location', '/index.html?demo=1')
            self.end_headers()
            return
        super().do_GET()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    with ThreadingHTTPServer(('0.0.0.0', PORT), Handler) as server:
        print(f'Chat RPG: http://localhost:{PORT}/  (демо-режим, Ctrl+C — остановить)')
        server.serve_forever()
