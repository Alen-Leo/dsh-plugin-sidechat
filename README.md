English | [简体中文](README.zh-CN.md)

# dsh-plugin-sidechat

DSH plugin that opens **side conversations** in the right Sidebar of the current session. A side conversation inherits the session's context — it is a fork child seeded with every completed turn — so you can ask a follow-up question without adding it to the main transcript. It never appears in the workspace list; closing its tab stops it, and deleting it (or archiving the session) removes its files.

**Compatibility**: `engines.dsh` `>=0.2.2-rc.5 <0.3.0`; verified against dsh `0.2.2-rc.5` (Desktop runtime).

## What it does

- **Header entry** — the speech-bubble button in the conversation header, right after *More* and before the Sidebar toggle (and the *Side chat* card on the right Sidebar's guide page), opens a start panel with one text field.
- **First message creates the conversation** — the Host starts a continuable child of the current session through the subagent runtime (provider `sidechat`), seeded with the parent's completed turns (the turn in progress is excluded, like `subagent_fork`). The panel is replaced in place by the conversation tab, which is the shipped subagent-chat view: full transcript, composer, Stop.
- **Same model, preset, tools, and permission mode** as the parent session (true fork semantics).
- **Hidden from the workspace** — like every subagent child, DSH keeps it out of the session list. It is listed in the parent session's *subagents* menu (header count) as `Side chat: <first message>`, where it can be reopened or continued.
- **Close = stop** — closing the tab interrupts a running turn and leaves the child cold; the transcript stays and the conversation remains resumable.
- **Delete** — the end of the tab's *…* menu offers **Delete side chat**; a notice asks you to confirm, then the transcript directory and its cached projections are removed. Archiving the parent session deletes all of its side conversations the same way.
- **Framing** — the child receives one runtime-context note so the model answers directly instead of reporting to a "lead".

Nothing is written until the first message is sent; an untouched start panel leaves no files. The start panel says so up front when the session has no completed turn to inherit.

## Install

**Option 1 — the "Plugins" page.** Web and Desktop expose **Plugins** in the sidebar; install from the local path `/Users/alen/Code/dsh/dsh-plugin-sidechat`.

**Option 2 — manual.** In a DSH session:

```text
install_bundle  target=/Users/alen/Code/dsh/dsh-plugin-sidechat
```

The Host half applies live; the browser half arrives through the page's HMR connection — refresh the page on Web, or restart the app on Desktop if the header button does not appear.

## Known limitations

- **Context is a snapshot.** The side conversation sees the parent's turns completed at the time it was created; nothing logged afterwards is shared. A session without a completed turn has nothing to inherit, and the start panel says so.
- **The subagent menu is append-only.** DSH records every child in the parent's log; a deleted side conversation keeps a row there (it fails to open). Closing instead of deleting keeps the row valid.
- **The parent must be live** to continue a cold side conversation (DSH requires the subagent tree root); it is, whenever the session is on screen.
- **Deletion requires the JSONL persistence backend** (the shipped one); another backend without a per-session `location` leaves the transcript in place.

## Development

```bash
pnpm install
pnpm test        # typecheck + build + unit tests (Host logic on a real cordis Context with fake services;
                 # browser bundle wiring and React components with react-test-renderer)
```

- `src/provider.ts` — the `sidechat` subagent backend (seed rule, label, framing text);
- `src/service.ts` — the `sidechat` Remote service (`create` / `stop` / `remove`) and the archive sweep; parameters keep plain identifier names because the Host Gateway reads them from the compiled signature;
- `src/index.ts` — plugin entry: provider, service, per-agent framing, archive hook;
- `lib/client.js` — browser half (prebuilt lazy-CJS bundle): tab type + start panel, header entry, close handler, delete action.

After changing the code, rebuild (`pnpm build`), toggle the `sidechat` entry off and on (or restart the app), then refresh the page on Web or restart the app on Desktop.
