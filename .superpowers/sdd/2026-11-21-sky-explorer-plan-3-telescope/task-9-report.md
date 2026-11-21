# Task 9 report

Status: DONE. Files: src/ui/target-list.{ts,css,test.ts}, src/ui/telescope-prompt.{ts,test.ts}, src/app.ts, src/app.test.ts (7 tests added), src/main.ts (css import).
No existing test was changed.

## Design notes
- telescope-prompt takes an extra optional `suppressed()` dep and returns `{ sync(), destroy() }`; app calls sync() from the overlays subscription (hidden while a screen or modal is open).
- Prompt `onUse` (both null and id) opens the list for now; marked in app.ts as replaced by observe(id) in Task 10.
- App has one `observe(id)` hook (target sheet 관측 and list row pick): setTarget, hide sheet, close list.
- `goTo(instant)` shared by sheet and list (stopPlayback then setInstant).
- Focus returns to the opener only on a 'user' close with no other screen open.
- List: rows built once; state text updated in place; DOM re-ordered only when order changed and >= 1 s since last reorder (injected now()); focus restored after moving nodes. suggest() runs on open, place change, or when no-good newly becomes true; one SkyTable per place.

## Checks
npm test: 78 files, 1172 tests passed; typecheck and build exit 0.

## Smoke check (headless Playwright, vite preview :4175, stopped afterwards)
Walk W 1.2 s: "망원경 보기" visible at both sizes; 29 rows; first rows 알마크, 이중성단, 달 (good); last row (omega-centauri) clicked -> store.targetId = omega-centauri.
- 360x640: top panel bottom 116, list scroll region 176..516, bottom panel top 524; 닫기 124..168 (inside viewport 640); scrollHeight 1786 vs clientHeight 340.
- 640x360: top panel bottom 66, scroll region 126..286, bottom panel top 294; 닫기 74..118 (viewport 360); scrollHeight 921 vs clientHeight 160.
Header (닫기) lies below the top panel and the whole screen above the bottom panel at both sizes.

## Concerns
None. (Tests were written before the modules, but I did not run them against missing modules separately.)

## Fix round 1
Commit: "fix: finish throttled re-ordering of the target list and keep presses stable".
1. Trailing re-order: when a re-order is skipped by the 1 s throttle one is scheduled for the window's end (injectable `schedule`, default setTimeout); cancelled when order matches again, on close and on destroy.
2. Re-order moves only rows whose position changed (insertBefore walk); nodes are never recreated.
3. Focus restored with `focus({ preventScroll: true })`.
4. Tests: node identity (`toBe`), MutationObserver move counts (0 when unchanged, 1 for a swap), 29 observability calls/tick, 120 ticks in 0.9 s -> 0 re-orders then exactly 1, trailing/clear tests, suggest null/neverRises/noNight/none show the sentence with no button, goTo shows the button and calls onGoTo.
5. app.ts no longer uses document.activeElement; focus returns to the prompt when it opened the list and the close reason is 'user' with no screen open. Found while testing: on Escape the coordinator calls the close callback before it re-applies state, so the prompt was still hidden; the app now calls `prompt.sync()` before `prompt.focus()` (new `focus()` on the prompt).
6. Prompt `suppressed` = `ov.isOpen()` (any overlay). Tests: sheet, bag, modal.
7. target-list.css: `@media (max-height: 480px)` 8 px top/bottom padding, 4 px gap (same insets as map-screen's narrow rule).
Failing-first: the 6 new reorder/trailing tests were run against the old target-list.ts and failed.
Smoke (4175, stopped): night playback running, list reopened via the prompt each time, click at a fixed screen point on a middle row, 10 clicks 300 ms apart: 360x640 10/10 and 640x360 10/10 selected the row under the pointer (at 360 the row under the point changed neptune -> pleiades -> saturn as the order changed). After stopping playback, rows were sorted by state (0..3 non-decreasing) within 1.2 s at both sizes. Layout unchanged: 360x640 top panel 116 / bottom panel 524, 닫기 124-168; 640x360 top 66 / bottom 294, 닫기 66-110.
Note: in the browser run the order changed during a night run only across reopen; a live in-list order change under a finger is covered by the unit tests, not by the browser run.
