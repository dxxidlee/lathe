# Backlog

## Web

Found during the desktop parity baseline and deliberately left for later.

- The Defaults panel and per-tool Advanced sections show some of the same values (e.g. Contrast's dim opacity). Left for David's design overhaul.
- Hidden tools (Cutout, Vectorize, Grid, Resize, Sandbox) are not in Cmd+K; they open by URL.
- Make: the first "Edit" from an empty Make page shows a blank preview until clicked again (`mountInSandbox` returns early because the preview node is not rendered yet, src/routes/Make.tsx ~90).
- Make: the chat input placeholder shows the literal text `Describe a change\u2026` instead of an ellipsis (JSX attribute strings do not process escapes, src/routes/Make.tsx ~337).
- Signed in with tools in the cloud, locally imported tools may not show up (`loadCustomTools` returns only cloud tools).
- Deleting a custom tool leaves its settings, defaults and applied records behind.
- Make builds ids as `custom-${id}` without cleaning the model's id; a non-kebab id lands in a fallback namespace and loses its settings on export/import.
- `saveBoard` shares one debounce timer across boards, so an image on two boards can leave one board's palette unsaved until its next save (src/lib/boards.ts ~140).
- Sandboxed custom tools cannot add to the tray or send to other tools (see DECISIONS.md for the planned validated postMessage bridge).
- The shell renders nothing until saved prefs load from IndexedDB; a hung IndexedDB request leaves a blank page (also true before the deep-link fix). A timeout fallback would make it safer.
- The `check:tokens` baseline is 270 hardcoded values, mostly in tool and shell CSS; bring it down over time.
- Make: re-saving an existing custom tool does not refresh its registry entry until reload, so the tab keeps the old code, name and defaults (`addCustomEntry` returns early for a known id, `src/tools/registry.ts`).
- Importing hand-edited JSON with `versions` but no top-level `defaults` fails to mount the tool (`migrate` in `src/lib/custom-tools.ts` returns it unchanged). Only that tab fails.
