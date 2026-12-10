#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Unique project and disposable volume keep CI separate from developer data.
project="luminavault-ci-${GITHUB_RUN_ID:-$$}"
export LUMINA_JWT_KEY="ci-only-$(openssl rand -hex 32)"
export LUMINA_SETUP_SECRET="ci-only-$(openssl rand -hex 24)"
export LUMINA_WEB_PORT=0
export LUMINA_SMOKE_PROJECT="$project"
compose=(docker compose -f docker-compose.yml -f scripts/ci/compose-smoke.yml -p "$project")
cleanup() { "${compose[@]}" down --volumes --remove-orphans; docker image rm "$project-backend:smoke" "$project-web:smoke" >/dev/null 2>&1 || true; }
trap cleanup EXIT
"${compose[@]}" up --build --wait --wait-timeout 180
"${compose[@]}" exec -T backend bash -c "exec 3<>/dev/tcp/127.0.0.1/8080; printf 'GET /internal/health HTTP/1.0\r\nHost: localhost\r\n\r\n' >&3; head -n 1 <&3 | grep -q '200 OK'"
"${compose[@]}" exec -T web wget --spider -q http://127.0.0.1:8080/healthz
