---
# lensing-6150
title: Weather alert banner too big, covers the clock
status: completed
type: bug
created_at: 2026-11-26T15:06:07Z
updated_at: 2026-11-26T15:06:07Z
---

Full-width 88px fixed banner sat over the header row and hid the utility clock. Restyled as a compact two-line card in the header's top-left corner, max-width calc(50% - 140px) so it stops short of the centered clock.

## Summary of Changes
- WeatherAlertBanner.svelte: 88px full-width bar at 2.25rem became a ~66px rounded card (event 1.375rem bold, 'until …  · +N more' 1.0625rem), fixed at top 22px / left 16px.
- Verified at 1080x1920 against the Pi's live layout and Rip Current alert: clock visible, card clear of it.
- Rebuilt apps/display/build.
