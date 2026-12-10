#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dotnet restore LuminaVault-Backend.Tests/LuminaVault-Backend.Tests.csproj
dotnet build LuminaVault-Backend.Tests/LuminaVault-Backend.Tests.csproj --no-restore --configuration Release
dotnet test LuminaVault-Backend.Tests/LuminaVault-Backend.Tests.csproj --no-build --configuration Release --collect:"XPlat Code Coverage" --results-directory artifacts/coverage --logger "console;verbosity=normal"
dotnet list LuminaVault-Backend/LuminaVault-Backend.csproj package --vulnerable --include-transitive --format json > artifacts/nuget-audit.json
python3 scripts/ci/check-nuget-audit.py artifacts/nuget-audit.json
