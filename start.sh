#!/bin/sh
# Chat RPG server: ./start.sh [--demo] [--port 8090]
cd "$(dirname "$0")"
exec node server/server.js "$@"
