---
# lensing-to77
title: Hide unwanted weather alert types
status: completed
type: feature
created_at: 2026-11-26T15:10:47Z
updated_at: 2026-11-26T15:10:47Z
---

Rip Current Statements sat on the kiosk for days. Added a Hidden Alerts setting to the Weather module.

## Summary of Changes
- types: weather schema gains hiddenAlerts (string, widget category), default 'Rip Current, Beach Hazards, High Surf, Small Craft'.
- core: module-boot passes it as a CSV array; weather-server drops NWS alerts whose event contains any entry, case-insensitive.
- Tests: weather-server filter test, module-boot default/custom test. Full suite, lint and build pass.
