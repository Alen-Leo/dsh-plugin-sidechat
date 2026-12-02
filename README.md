English | [简体中文](README.zh-CN.md)

# dsh-plugin-sidechat

DSH plugin that opens **side conversations** in the right Sidebar of the current session. A side conversation inherits the session's context — it is a fork child seeded with every completed turn — so you can ask a follow-up question without adding it to the main transcript. It never appears in the workspace list; closing its tab stops it, and deleting it (or archiving the session) removes its files.

**Compatibility**: `engines.dsh` `>=0.2.2-rc.5 <0.3.0`; verified against dsh `0.2.2-rc.5` (Desktop runtime).

## What it does

- **Header entry** — the speech-bubble button in the conversation header, right after *More* and before the Sidebar toggle (and the *Side chat* card on the right Sidebar's guide page), opens a start panel with one text field. The panel carries the composer's own controls: the permission the conversation will start with (the main session's, or another one picked here), whether it inherits the main session's context or starts blank, and the model with its reasoning level (one trigger, then the same `Model`/`Reasoning level` rows the composer's menu has). It submits with the composer's arrow.
- **First message creates the conversation** — the Host starts a continuable child of the current session through the subagent runtime (provider `sidechat`), seeded with the parent's completed turns (the turn in progress is excluded, like `subagent_fork`) unless the panel was set to a blank context. The panel is replaced in place by the conversation tab, which is the shipped subagent-chat view: full transcript, composer, Stop.
- **Same model, preset, and tools** as the parent session at creation (true fork semantics), and **the parent's permission preset**: the runtime pins every delegated child to *never ask*, which matches no asking preset and would show as *Custom*; a side conversation is the user's own, so it mirrors the parent's preset instead — and the start panel can pin another preset for the conversation before its first message (`Auto` is not offered there: it keeps its own admission gate). A permission prompt reaches you in the side conversation.
- **Model and reasoning** — the side conversation starts on the main session's model and reasoning effort, and both can be changed before the first message (the start panel's own chips) and at any time inside the conversation (the composer row the main model selector occupies). Switches go through the plugin: a live conversation records them durably at once, and a pick made while it is cold is applied when it next starts (kept in memory, so a Host restart in that window drops it). A pick made in the start panel is recorded the same way the moment the conversation starts: its inherited prefix carries the main session's last request header, and the loop reads that fold ahead of the creation options, so the pick has to land on the child's own log to win.
- **Add image** — the side conversation's `+` menu offers **Add image**. The shipped menu is empty inside a subagent (commands and skills answer nothing there, and the shipped file action is disabled for every subagent), so the button would otherwise do nothing. Picked images enter the composer as the same inline drafts a pasted image does. A session forked *from* a side conversation is an ordinary session again: the shipped model selector and file action serve it, and this plugin's chip and row stay out.
- **Silent in the main conversation** — the subagent runtime reports every settled child to its parent as a waking notice, which is what opens a turn there ("subagent finished"). A side conversation is switched to caller delivery before it settles, so it never opens such a turn and never hands its closing message to the main model; a pre-step filter keeps that true if a runtime build moves the field.
- **Hidden from the workspace** — like every subagent child, DSH keeps it out of the session list. It is listed in the parent session's *subagents* menu (header count) as `Side chat` — a short fixed label, so no truncated first message sits in that menu — where it can be reopened or continued.
- **Close = stop** — closing the tab interrupts a running turn and leaves the child cold; the transcript stays and the conversation remains resumable.
- **Delete** — the end of the tab's *…* menu offers **Delete side chat**; a notice asks you to confirm, then the transcript directory and its cached projections are removed. Archiving the parent session deletes all of its side conversations the same way.
- **Quote in side chat** — selecting text in the main conversation offers **Quote in side chat** beside the shipped **Quote text**. When the right Sidebar currently shows a side conversation, the excerpt lands in that conversation's composer as the same quote card the main composer uses. When it shows a start panel, the excerpt joins that panel. When it shows anything else (files, a preview, another subagent's chat), a new start panel opens — always its own occurrence, even while other side conversations stay open — with the excerpt as the same card and the text field left for your question. The sent message is the Markdown blockquote the main composer sends.
- **Framing** — the child receives one runtime-context note so the model answers directly instead of reporting to a "lead", and brings denials and permission prompts to you.

Nothing is written until the first message is sent; an untouched start panel leaves no files. The start panel says so up front when the session has no completed turn to inherit; a blank conversation needs none.

## Install

**Option 1 — the "Plugins" page.** Web and Desktop expose **Plugins** in the sidebar; install from the local path `/Users/alen/Code/dsh/dsh-plugin-sidechat`.

**Option 2 — manual.** In a DSH session:

```text
install_bundle  target=/Users/alen/Code/dsh/dsh-plugin-sidechat
```

The Host half applies live; the browser half arrives through the page's HMR connection — refresh the page on Web, or restart the app on Desktop if the header button does not appear.

## Known limitations

- **Context is a snapshot, or absent.** An inheriting side conversation sees the parent's turns completed at the time it was created; nothing logged afterwards is shared. A session without a completed turn has nothing to inherit and the start panel says so — a blank conversation starts with no history at all.
- **The subagent menu is append-only.** DSH records every child in the parent's log; a deleted side conversation keeps a row there (it fails to open). Closing instead of deleting keeps the row valid.
- **The parent must be live** to continue a cold side conversation (DSH requires the subagent tree root); it is, whenever the session is on screen.
- **Deletion requires the JSONL persistence backend** (the shipped one); another backend without a per-session `location` leaves the transcript in place.
- **A cold model switch is in-memory until the next start.** The runtime owns a cold side conversation's log, so the plugin remembers the pick until `subagent/start` applies it; a Host restart in between reverts to the previous model.
- **The silence probe is version-pinned.** Caller delivery lives in a private field of the subagent manager, so `engines.dsh` bounds the version range it was verified on. On a runtime that moves the field, the pre-step filter still drops the notice before the model sees it, but the main session may show a contentless turn.
- **Permission mirroring is one-time.** It happens when a side conversation's permission derives *Custom*; a preset you pick inside the side conversation stays, and so does one the parent had when *Auto* (which keeps its own admission gate).
- **Quote in side chat follows the Sidebar's open page.** A side conversation behind it takes the quote, a start panel behind it takes the card, and any other page starts a new conversation — so a quote never lands in a side conversation you are not looking at, and never reuses a start panel you opened elsewhere. A composer that refuses input (a submission in flight) falls back to a new start panel instead of waiting.
- **Images only.** The runtime admits images alone on a subagent continuation: a generic file is refused on the wire, and the composer disables its file input for every subagent. The side conversation's `+` therefore files picked images inline and announces anything else it drops; name another file by its path in the message instead.

## Development

```bash
pnpm install
pnpm test        # typecheck + build + unit tests (Host logic on a real cordis Context with fake services;
                 # browser bundle wiring and React components with react-test-renderer)
```

- `src/provider.ts` — the `sidechat` subagent backend (seed rule, label, framing text);
- `src/service.ts` — the `sidechat` Remote service (`create` / `stop` / `remove`) and the archive sweep; parameters keep plain identifier names because the Host Gateway reads them from the compiled signature;
- `src/delivery.ts` — the guarded probe that marks a side conversation caller-delivered, so its settlement never wakes the parent;
- `src/notices.ts` — the pre-step rewrite that keeps settlement notices out of the main conversation when that probe cannot reach the field;
- `src/permission.ts` — mirroring the parent's permission preset onto a side conversation;
- `src/index.ts` — plugin entry: provider, service, per-agent framing, permission mirroring, settlement filter, archive hook;
- `lib/client.js` — browser half (prebuilt lazy-CJS bundle): tab type + start panel (permission, context, and model readings, quote cards, arrow submit), header entry, localized chat title, close handler, delete action, the two-action text-selection popup, the side conversation's model/reasoning chips, and its `+`-menu image row.

After changing the code, rebuild (`pnpm build`), toggle the `sidechat` entry off and on (or restart the app), then refresh the page on Web or restart the app on Desktop.
