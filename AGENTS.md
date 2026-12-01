# Working on Diffactly

Diffactly ships as two apps with the same features:

| Folder | What | Stack |
| --- | --- | --- |
| `Diffactly/`, `DiffactlyAppTests/`, `Diffactly.xcodeproj` | the macOS app | Swift, SwiftUI, AppKit |
| `desktop/` | the Windows and Linux app | TypeScript, React, CodeMirror, Electron |
| `DiffactlyKit/` | shared by both: the diff engine (`DiffactlyCore`) and the `diffactly` CLI | Swift (macOS, Linux, Windows) |

The desktop app runs the shared engine as a helper process (`diffactly rpc`, JSON lines over stdin/stdout, see `DiffactlyKit/Sources/diffactly/RPC.swift` and `desktop/src/renderer/lib/engine.ts`), so diffs, AI-tell scans and prompts are computed by the same code on every platform.

## Keeping the apps in step

Every user-visible change belongs in both apps. A change to `DiffactlyKit/` reaches both automatically. A change to one app's own folder has to be reproduced in the other, and `scripts/parity.mjs` keeps track of which ones still are:

```sh
node scripts/parity.mjs                     # what still has to be ported, in which direction, which feature
node scripts/parity.mjs show <sha>          # one change: files, feature area, the counterpart files to edit
node scripts/parity.mjs report --out parity/PENDING.md   # a full brief to work from (add --diff to embed the diffs)
node scripts/parity.mjs install-hook        # once per clone: a reminder after each one-platform commit
```

It reads git history since the last point both apps matched (`parity/ledger.json`) and maps files to feature areas with `parity/features.json`. CI runs `node scripts/parity.mjs check` and shows what is pending on every push and pull request.

A one-platform commit is settled when:

- **it is ported**: the commit that reproduces it on the other app has the trailer `Ports: <sha>` (several: `Ports: <sha1>, <sha2>`);
- **it only makes sense on that platform** (installer, macOS-only API, a platform bug): its message has `Parity: skip`;
- **it is recorded by hand**: `node scripts/parity.mjs mark <sha> --by <port sha>` or `mark <sha> --skip --note "why"`.

A commit that changes both apps at once needs nothing more, and that's the best way to make a change.

## Porting a change (for AI agents and people)

1. Run `node scripts/parity.mjs report --out parity/PENDING.md` and take the oldest section. Port changes in the order they were made.
2. Read the original change with the `git show` command in its section, and read the commit message.
3. Read the counterpart files listed for its feature area, and the neighbouring code they call.
4. Reproduce the **behaviour**, not the code line by line: the same labels, help texts, menu items, shortcuts, defaults, edge cases and error messages. Use the translations below.
5. Port the tests too: Swift tests in `DiffactlyAppTests/` ↔ the behaviour scripts in `desktop/test/behaviour/` (they run inside the real app and throw on a failed check).
6. Run the checks for the app you changed (below).
7. If you created files, add them to the right area in `parity/features.json`. `parity.mjs` warns about files that aren't in it.
8. Commit with the trailer `Ports: <original sha>`. Then `node scripts/parity.mjs` no longer lists it.

When there is nothing sensible to port, commit nothing and run `node scripts/parity.mjs mark <sha> --skip --note "…"` instead.

### macOS ↔ Windows/Linux translations

| macOS app | Windows/Linux app |
| --- | --- |
| `ObservableObject`, `@Published` | a class extending `Observable` (`lib/observable.ts`), call `this.changed()`; views use `useModel()` |
| `DiffDocument.swift` and its extensions (comments, marks, links…) | `model/DiffDocument.ts` plus one model per feature, hooked in through `DocumentFeature` |
| SwiftUI views, toolbar, status bar, inspector | React components registered through `app/extensions.ts` (`editorAddons`, `statusItems`, `sidePanels`, `tabSheets`, `toolbarItems`…) and imported in `features.ts` |
| `Commands` (menu bar) | `desktop/src/main/menu.ts` (items and accelerators) + `commands` / `menuState` in `app/extensions.ts` |
| `NSTextView` editor (`CodeEditor.swift`) | CodeMirror (`views/CodeEditor.tsx`): `EditorMark`s, gutter marks, context-menu items |
| `NSRange` (UTF-16) | `Range` `{location, length}`: also UTF-16, the units of JS strings |
| a new DiffactlyCore call | expose it in `RPC.swift` and `lib/engine.ts`, then rebuild the engine (`npm run engine`) |
| `UserDefaults` | `lib/prefs.ts` |
| Keychain | `native.secrets` (encrypted with the OS keystore) |
| `NSOpenPanel` / `NSSavePanel` / `NSAlert` | `native.dialog.open/save/message` |
| `NSPasteboard`, `NSWorkspace` | `native.clipboard`, `native.shell` |
| `⌘` in shortcuts and help texts | Ctrl (use `shortcut("⌥⌘E")` from `lib/platform.ts`); `⌃⌘` becomes Ctrl+Alt; Find Next is F3 |
| "Finder" | `fileManagerName` (Explorer, Files) |
| `DiffPalette` colours | CSS variables in `desktop/src/renderer/styles.css` (light and dark) |

Saved sessions (`.diffactly`) must stay readable by both apps: any change to `SessionArchive.swift` needs the same change in `desktop/src/renderer/model/SessionArchive.ts` and `SessionCapture.ts`.

## Checks

```sh
# Shared engine and CLI
swift test --package-path DiffactlyKit

# macOS app
xcodebuild test -project Diffactly.xcodeproj -scheme Diffactly -destination 'platform=macOS'

# Windows/Linux app
cd desktop
npm ci && npm run engine        # once, and after changing DiffactlyKit
npx tsc --noEmit -p .           # type check
npm test                        # engine protocol tests
npm run build && npm run test:app   # behaviour suites inside the real app (Linux: xvfb-run … --no-sandbox)

# The parity tracker itself
node --test scripts/parity.test.mjs
```

`desktop/test/smoke.sh out.png script.js` launches the app, runs `script.js` in the page (`window.__diffactly.model` is the window), saves a screenshot and quits. Use it to look at what you built.
