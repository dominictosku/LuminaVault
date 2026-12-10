"""Fail CI on advisories; dotnet list itself returns success even when it finds them."""
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
vulnerabilities = []
for project in report.get("projects", []):
    for framework in project.get("frameworks", []):
        for group in ("topLevelPackages", "transitivePackages"):
            for package in framework.get(group, []):
                for vulnerability in package.get("vulnerabilities", []):
                    vulnerabilities.append(f"{package['id']}: {vulnerability['severity']} {vulnerability['advisoryurl']}")
if report.get("logs"):
    errors = [log for log in report["logs"] if str(log.get("level", "")).lower() == "error"]
    if errors:
        raise SystemExit(f"Dependency audit failed: {errors}")
if vulnerabilities:
    raise SystemExit("\n".join(vulnerabilities))
print("No vulnerable NuGet dependencies found.")
