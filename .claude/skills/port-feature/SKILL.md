---
name: port-feature
description: Reproduce a change made in one Diffactly app (macOS in Diffactly/, or Windows/Linux in desktop/) in the other, using the parity tracker. Use when asked to port, sync or bring a feature to macOS, Windows or Linux, or to check what the two apps are missing.
---

# Port a feature between the Diffactly apps

Follow "Keeping the apps in step" and "Porting a change" in AGENTS.md. In short:

1. `node scripts/parity.mjs` — list what is pending. With an argument (a sha or a feature name), work on that; otherwise take the oldest.
2. `node scripts/parity.mjs show <sha>` — the files changed, the feature area and the counterpart files to edit. `git show <sha>` for the diff and the commit message.
3. Read the counterpart files, then reproduce the behaviour in the other app (labels, help texts, shortcuts, edge cases, tests) using the translation table in AGENTS.md.
4. Port the tests, run the checks for that app (AGENTS.md "Checks") and look at the result with `desktop/test/smoke.sh` or by running the Mac app.
5. Add any new files to `parity/features.json`.
6. Commit only if the user asked you to, with the trailer `Ports: <sha>` (one per ported commit, comma-separated). For a change that only makes sense on one platform, suggest `node scripts/parity.mjs mark <sha> --skip --note "…"` instead.
7. Finish with `node scripts/parity.mjs` and report what is still pending.

Several pending changes in different feature areas can be ported in parallel; changes to the same area go in order.
