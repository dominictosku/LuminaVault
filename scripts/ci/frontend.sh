#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../LuminaVault-Frontend"
npm ci
node ../scripts/generate-api-types.mjs --check
npm run lint
npm run format:check
npx tsc --noEmit -p tsconfig.app.json
npm test -- --watch=false
npm run build -- --configuration production
