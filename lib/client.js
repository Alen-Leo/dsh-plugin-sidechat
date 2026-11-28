// dsh-plugin-sidechat — browser half (prebuilt lazy-CJS bundle).
//
// A side conversation is a fork child of the current session (created by the
// Host half on the first message) shown in the right Sidebar through the
// shipped `subagentchat` tab type. This bundle contributes:
//
//   1. The `sidechat` page tab type: a start panel with one text field. Its
//      first message creates the child on the Host, and the panel is replaced
//      in place by the conversation tab (`replaceTab`).
//   2. A header utility that opens the start panel for the current session,
//      placed after the header's More button and before the Sidebar toggle.
//   3. A localized tab title for side conversations (the durable label is
//      English; the chip follows the UI language).
//   4. A close handler for `subagentchat` tabs: closing a side conversation's
//      tab interrupts it (the Host ignores tabs of other subagents).
//   5. A "Delete side chat" action at the end of a side conversation's tab
//      menu, confirmed through the shared notice before anything is deleted.
//   6. The text-selection popup of the main conversation, shadowing the shipped
//      Quote action: "Quote text" as before, plus "Quote in side chat", which
//      opens (or reveals) the start panel with the selection as a blockquote.
//
// Host calls go through the generic Connection RPC (`sidechat/<method>`),
// which the Host Gateway resolves from the service's source signature.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-sidechat',
  factory(require) {
    const React = require('react')
    const { useEffect, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement
    // The platform module table seeds the shared UI primitives. A deployment
    // without that word still renders the panel — text, meters, and arrow only.
    const primitives = (() => {
      try {
        return require('@deepseek-ai/dsh-client-ui-primitives')
      } catch {
        return {}
      }
    })()
    const Tooltip = primitives.Tooltip ?? (({ children }) => children)
    const Menu = primitives.Menu ?? (() => null)
    /** The composer's quote card, shared with the transcript: same component, same colors. */
    const QuotePreview = primitives.QuotePreview
    /** The model glyph the composer's model selector shows; absent on a bare deployment. */
    const ModelIcon = primitives.IconDataOutlineRegular

    /** Locale namespace of every string below. */
    const NS = 'sidechat'
    /** Implementation id of the page tab type; also the key of its body registration. */
    const TAB_TYPE_ID = 'dsh-plugin-sidechat'
    /** Page kind opened by the header utility and the guide entry. */
    const PAGE_KIND = 'sidechat'
    /** Tab kind and implementation id of the shipped subagent-chat type. */
    const SUBAGENT_CHAT_KIND = 'subagentchat'
    const SUBAGENT_CHAT_TYPE_ID = '@deepseek-ai/dsh-client-ui-subagent'
    /** Resource-address prefix of the shipped subagent-chat tab type. */
    const SUBAGENT_CHAT_PREFIX = 'dsh-resource://subagentchat/session/'
    /** Must match the Host's durable label prefix: the client-side marker of a side conversation. */
    const LABEL_PREFIX = 'Side chat'
    /** The shipped text-interaction owner whose popup this bundle shadows. */
    const TEXT_INTERACTION_SLOT = 'conversation.chat.text-interaction'
    const QUOTE_INTERACTION = 'quote'

    const zh = {
      'tab.title': '侧边对话',
      'guide.title': '侧边对话',
      'guide.description': '继承当前会话上下文的临时对话',
      'header.label': '打开侧边对话',
      'start.hint': '在继承当前会话上下文的对话中追问，不写入主记录。关闭标签页即停止。',
      'start.no-context': '当前会话还没有完成的轮次，没有可继承的上下文。',
      'start.placeholder': '输入第一条消息…',
      'start.send': '开始对话',
      'start.creating': '正在创建…',
      'start.keys': 'Enter 发送 · Shift+Enter 换行',
      'error.invalid-prompt': '请先输入消息。',
      'error.no-context': '当前会话还没有完成的轮次，没有可继承的上下文。',
      'error.generic': '侧边对话创建失败：{message}',
      'menu.delete': '删除侧边对话',
      'menu.delete.confirm': '侧边对话的记录将被永久删除，此操作无法撤销。',
      'menu.delete.action': '删除',
      'menu.delete.failure': '删除侧边对话失败',
      'notify.deleted': '侧边对话已删除',
      'quote.add': '引用文本',
      'quote.sidechat': '在侧边会话引用',
      'quote.remove': '移除引用',
      'preset.readOnly': '仅可查看',
      'preset.workspaceWrite': '工作区内修改',
      'preset.fullAccess': '完全权限',
      'preset.auto': '自动审查',
      'permission.follows': '权限：与主会话一致，创建后可在侧边对话里修改',
      'context.inherited': '将继承的上下文，已用 {percent}%',
      'model.follows': '模型：与主会话一致，创建后可切换模型与思考',
      'model.aria': '模型：{name}',
      'model.effort.aria': '思考：{name}',
      'model.default': '默认',
      'model.failure': '切换模型失败：{message}',
    }
    const en = {
      'tab.title': 'Side chat',
      'guide.title': 'Side chat',
      'guide.description': 'A temporary conversation that inherits this session\'s context',
      'header.label': 'Open a side chat',
      'start.hint': 'Ask about this session without adding to its transcript. Closing the tab stops it.',
      'start.no-context': 'This session has no completed turn yet, so there is no context to inherit.',
      'start.placeholder': 'Type the first message…',
      'start.send': 'Start',
      'start.creating': 'Starting…',
      'start.keys': 'Enter to send · Shift+Enter for a new line',
      'error.invalid-prompt': 'Type a message first.',
      'error.no-context': 'This session has no completed turn yet, so there is no context to inherit.',
      'error.generic': 'Could not create the side chat: {message}',
      'menu.delete': 'Delete side chat',
      'menu.delete.confirm': 'The side chat\'s transcript will be deleted permanently.',
      'menu.delete.action': 'Delete',
      'menu.delete.failure': 'Could not delete the side chat',
      'notify.deleted': 'Side chat deleted',
      'quote.add': 'Quote text',
      'quote.sidechat': 'Quote in side chat',
      'quote.remove': 'Remove quote',
      'preset.readOnly': 'Read Only',
      'preset.workspaceWrite': 'Workspace Write',
      'preset.fullAccess': 'Full access',
      'preset.auto': 'Auto review',
      'permission.follows': 'Permission: same as the main session; change it inside the side chat after it starts',
      'context.inherited': 'Context to inherit, {percent}% used',
      'model.follows': 'Model: same as the main session; switch model and reasoning inside the side chat',
      'model.aria': 'Model: {name}',
      'model.effort.aria': 'Reasoning: {name}',
      'model.default': 'Default',
      'model.failure': 'Could not switch the model: {message}',
    }

    // Theme tokens only (a renamed token degrades the look, never the rendering).
    // The header utility sits in the header's flex row after the owner's More
    // button: `order` moves it past that button without touching host markup.
    const CSS = `
.dsh-sidechat-header { order: 1; position: relative; }
.dsh-sidechat-trigger { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 28px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.dsh-sidechat-trigger svg { flex: none; }
.dsh-sidechat-trigger:focus-visible { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) { .dsh-sidechat-trigger:hover { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); } }
.dsh-sidechat-start { box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-end; gap: 12px; height: 100%; min-height: 0; padding: 16px; overflow: auto; font-family: var(--dsw-font-family); font-size: var(--dsh-content-font-size, 14px); color: var(--dsw-alias-label-primary); }
.dsh-sidechat-hint { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dsh-sidechat-card { display: flex; flex-direction: column; gap: 8px; padding: 8px 8px 8px 0; border: 0; --dsw-elevation-stroke-color: var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-panel); background: var(--dsw-specific-input-major); box-shadow: var(--dsw-elevation-soft); }
.dsh-sidechat-input { box-sizing: border-box; width: 100%; min-height: 72px; max-height: 40vh; padding: 8px 8px 0 14px; border: 0; outline: none; resize: none; background: transparent; font-family: inherit; font-size: inherit; line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: var(--dsw-alias-label-primary); caret-color: var(--dsw-alias-state-business-primary); }
.dsh-sidechat-input::placeholder { color: var(--dsw-alias-label-caption); }
.dsh-sidechat-input:focus-visible { outline: none; }
/* Quoted selections, rendered by the composer's own Quote card. */
.dsh-sidechat-quotes { display: flex; flex-direction: column; gap: 6px; padding: 10px 8px 0 14px; }
.dsh-sidechat-quote-item { display: flex; min-width: 0; }
.dsh-sidechat-quote-fallback { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; white-space: pre-wrap; }
.dsh-sidechat-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 8px 8px 14px; }
/* The composer's tool row, read-only: the permission the side chat will start
   with and the context it inherits from the main session. */
.dsh-sidechat-meta { display: flex; align-items: center; gap: 2px; min-width: 0; overflow: hidden; }
.dsh-sidechat-permission { display: inline-flex; align-items: center; gap: 4px; flex: none; height: 28px; padding: 0 6px; border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-secondary); font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap; }
.dsh-sidechat-permission svg { flex: none; width: 14px; height: 14px; }
.dsh-sidechat-permission-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.dsh-sidechat-context { display: inline-flex; align-items: center; gap: 6px; flex: none; padding: 1px 8px; border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-tertiary); font-size: var(--dsh-content-font-size-secondary, 13px); font-variant-numeric: tabular-nums; line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); white-space: nowrap; }
.dsh-sidechat-ring-track { fill: none; stroke: var(--dsw-alias-border-l3); stroke-width: 2; }
.dsh-sidechat-ring-fill { fill: none; stroke: var(--dsw-alias-label-tertiary); stroke-width: 2; stroke-linecap: round; }
.dsh-sidechat-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.dsh-sidechat-keys { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
/* The shipped send control: a 34px circle with the on-color arrow. */
.dsh-sidechat-send { display: grid; place-items: center; flex: none; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 999px; background: var(--dsw-alias-button-info-fill); color: var(--dsw-alias-label-on-color); font: inherit; cursor: pointer; transition: background-color 100ms ease; }
.dsh-sidechat-send:hover:not(:disabled) { background: var(--dsw-alias-button-info-hover); }
.dsh-sidechat-send:disabled { opacity: 0.4; cursor: default; }
.dsh-sidechat-send[aria-busy="true"] { opacity: 1; cursor: progress; }
.dsh-sidechat-spin { animation: dsh-sidechat-spin 900ms linear infinite; }
@keyframes dsh-sidechat-spin { to { transform: rotate(360deg); } }
.dsh-sidechat-notice { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dsh-sidechat-error { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
/* The text-selection popup: the shipped Quote pill, split into two actions. */
.dsh-sidechat-quote { display: inline-flex; align-items: center; border-radius: 999px; background: var(--dsw-alias-button-floating-fill); --dsw-elevation-stroke-color: var(--dsw-alias-border-l3); box-shadow: var(--dsw-elevation-panel); color: var(--dsw-alias-label-primary); font: var(--dsw-font-xs-13); }
.dsh-sidechat-quote-action { padding: 5px 10px; border: 0; border-radius: 999px; background: transparent; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
.dsh-sidechat-quote-action:focus-visible { background: var(--dsw-alias-button-floating-hover); }
@media (hover: hover) { .dsh-sidechat-quote-action:hover { background: var(--dsw-alias-button-floating-hover); } }
.dsh-sidechat-quote-divider { width: 1px; height: 14px; background: var(--dsw-alias-border-l3); }
/* The side conversation's model and reasoning chips, in the composer tool row. */
.dsh-sidechat-model { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
.dsh-sidechat-model-trigger { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 150px; height: 28px; padding: 0 6px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; cursor: pointer; }
.dsh-sidechat-model-trigger:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
@media (hover: hover) { .dsh-sidechat-model-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
.dsh-sidechat-model-trigger svg { flex: none; width: 14px; height: 14px; }
.dsh-sidechat-model-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-sidechat-effort-trigger { display: inline-flex; align-items: center; height: 28px; padding: 0 6px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 20px; white-space: nowrap; cursor: pointer; }
.dsh-sidechat-effort-trigger:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
@media (hover: hover) { .dsh-sidechat-effort-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
@media (pointer: coarse) {
  .dsh-sidechat-card { font-size: max(16px, var(--dsh-content-font-size, 14px)); }
  .dsh-sidechat-keys { display: none; }
}
`

    /** The shipped subagent-chat address of one continuable child of `parentSessionId`. */
    function subagentChatAddress(parentSessionId, childSessionId) {
      const query = new URLSearchParams({ parent: parentSessionId, mode: 'continuable' })
      return `${SUBAGENT_CHAT_PREFIX}${encodeURIComponent(childSessionId)}?${query}`
    }

    /** The child id a subagent-chat address names; undefined for any other address. */
    function subagentChatChild(address) {
      if (typeof address !== 'string' || !address.startsWith(SUBAGENT_CHAT_PREFIX)) return undefined
      const id = address.slice(SUBAGENT_CHAT_PREFIX.length).split('?')[0]
      return id === '' ? undefined : decodeURIComponent(id)
    }

    /** The projected subagent label of one session, when it is a child of this kind. */
    function subagentLabelOf(ctx, sessionId) {
      const label = ctx.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.subagent?.label
      return typeof label === 'string' ? label : undefined
    }

    /** Whether one session is a side conversation this plugin created. */
    function isSideChatSession(ctx, sessionId) {
      const label = subagentLabelOf(ctx, sessionId)
      return label !== undefined && label.startsWith(LABEL_PREFIX)
    }

    /** The durable label of the side conversation shown in a `subagentchat` tab; undefined for anything else. */
    function sideChatLabelOf(ctx, address) {
      const childId = subagentChatChild(address)
      if (childId === undefined) return undefined
      const label = subagentLabelOf(ctx, childId)
      return label !== undefined && label.startsWith(LABEL_PREFIX) ? label : undefined
    }

    /** Call one Host `sidechat/<method>` Remote; rejects on carrier failure, resolves to the Remote outcome otherwise. */
    function call(ctx, method, args) {
      return ctx.connection.rpc.call('/api', `sidechat/${method}`, { args })
    }

    /** Localized failure text of a failed `create` call. */
    function createError(t, error) {
      if (error?.code === 'sidechat/no-context') return t('error.no-context')
      if (error?.code === 'sidechat/invalid-prompt') return t('error.invalid-prompt')
      return t('error.generic', { message: error?.message ?? String(error) })
    }

    // Quotes waiting for a session's start panel, by session id. "Quote in side
    // chat" files one and opens the panel; the panel takes them into its cards.
    const pendingQuotes = new Map()
    const quoteListeners = new Set()
    /** Stable empty value: an unsubscribed panel must not see a fresh array per render. */
    const NO_QUOTES = []
    /** Stable empty effort list for a route the catalog does not describe. */
    const NO_EFFORTS = []

    /** File one selected excerpt for `sessionId`'s start panel. */
    function fileQuote(sessionId, quote) {
      pendingQuotes.set(sessionId, [...pendingQuotes.get(sessionId) ?? NO_QUOTES, quote])
      for (const listener of quoteListeners) listener()
    }

    /** Take everything filed for `sessionId`. */
    function takeQuotes(sessionId) {
      const quotes = pendingQuotes.get(sessionId) ?? NO_QUOTES
      pendingQuotes.delete(sessionId)
      return quotes
    }

    const subscribeQuotes = (listener) => {
      quoteListeners.add(listener)
      return () => { quoteListeners.delete(listener) }
    }
    const pendingQuotesOf = (sessionId) => pendingQuotes.get(sessionId) ?? NO_QUOTES

    /** The selection as the Markdown blockquote the composer's Quote node sends (its own formatter). */
    function quoteBlock(text) {
      return text.replace(/\r\n?/gu, '\n').split('\n').map(line => `> ${line}`).join('\n')
    }

    /** The first message of `quotes` cards followed by `question`, exactly as the composer would send it. */
    function composeMessage(quotes, question) {
      const quoted = quotes.map(quoteBlock).join('\n\n')
      const asked = question.trim()
      return [quoted, asked].filter(part => part !== '').join('\n\n')
    }

    /** Address prefix under which one quote opens its own start-panel occurrence. */
    const OPEN_PREFIX = 'dsh-resource://sidechat/open/'

    /** A fresh start-panel address, so a quote never lands in an older panel of this kind. */
    function freshOpenAddress() {
      const mint = globalThis.crypto?.randomUUID
      const unique = typeof mint === 'function'
        ? mint.call(globalThis.crypto)
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
      return `${OPEN_PREFIX}${unique}`
    }

    /**
     * Quote into the side conversation the Sidebar currently shows, or open a
     * genuinely new start panel for one. The panel is a resource occurrence, not
     * the single page of its kind, because a page would be revealed instead of
     * opened: a quote always starts its own conversation. A start panel that is
     * already the open page takes the quote itself, so quoting twice builds one
     * conversation rather than two empty panels.
     * @param ctx - client root context.
     * @param text - selected excerpt.
     */
    function quoteInSideChat(ctx, text) {
      // The Sidebar's open page rules the target: a side conversation takes the
      // quote itself; any other page (files, preview, another subagent's chat)
      // gets a fresh start panel, even while other side chats stay open.
      if (quoteIntoOpenSideChat(ctx, text)) return
      const open = ctx.sidebarRight.active()
      if (open !== undefined && open.kind === PAGE_KIND) {
        fileQuote(open.contentId, text)
        return
      }
      const address = freshOpenAddress()
      fileQuote(address, text)
      ctx.sidebarRight.openResource(address, { kind: PAGE_KIND, revealIfOpened: false })
    }

    /** The side conversation whose page the right Sidebar currently shows, if any. */
    function openSideChat(ctx) {
      const tab = ctx.sidebarRight.active()
      if (tab === undefined || tab.kind !== SUBAGENT_CHAT_KIND) return undefined
      const childSessionId = subagentChatChild(tab.contentId)
      // Only this plugin's side conversations: another subagent's chat is not one.
      if (childSessionId === undefined || sideChatLabelOf(ctx, tab.contentId) === undefined) return undefined
      return { tab, childSessionId }
    }

    /**
     * Quote into the side conversation currently open in the Sidebar. Its
     * composer takes the same atomic quote card the main composer takes; a
     * refusal (busy submission, released generation) reports false so the
     * caller falls back to the start panel and never drops the selection.
     * @param ctx - client root context.
     * @param text - selected excerpt.
     * @returns whether the open side conversation's composer accepted the quote.
     */
    function quoteIntoOpenSideChat(ctx, text) {
      const target = openSideChat(ctx)
      if (target === undefined) return false
      const scope = ctx.sessions.scope(target.childSessionId)
      if (scope === undefined || ctx.conversation === undefined) return false
      let input
      try {
        input = ctx.conversation.input.for(scope)
      } catch {
        return false
      }
      // Expand first: expanding moves focus to the pane, and the quote replaces
      // it with the composer caret.
      if (!ctx.sidebarRight.isExpanded()) ctx.sidebarRight.toggleExpanded()
      return input.insertQuote(text)
    }

    /** Ring geometry of the composer's context meter: 14px viewBox, 2px stroke. */
    const RING_RADIUS = 5.5
    const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

    /** Shipped permission glyph per built-in preset; a host-configured name gets none. */
    const PERMISSION_GLYPHS = new Map([
      ['read-only', primitives.PermissionIconReadOnlyRegular],
      ['workspace-write', primitives.PermissionIconWorkspaceWriteRegular],
      ['danger-full-access', primitives.PermissionIconFullAccessRegular],
      ['auto', primitives.PermissionIconAutoReviewRegular],
    ])

    /** The glyph of one preset value, or undefined. */
    function permissionGlyph(value) {
      const glyph = PERMISSION_GLYPHS.get(value)
      return glyph === undefined ? undefined : h(glyph)
    }

    /** Built-in preset labels: the same wording the composer's permission chip shows. */
    const PRESET_LABEL_KEYS = new Map([
      ['read-only', 'preset.readOnly'],
      ['workspace-write', 'preset.workspaceWrite'],
      ['danger-full-access', 'preset.fullAccess'],
      ['auto', 'preset.auto'],
    ])

    /** Title-case a conventional preset key, as the composer chip does for unlisted names. */
    function displayPresetName(name) {
      return /^[a-z0-9]+(-[a-z0-9]+)*$/u.test(name)
        ? name.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
        : name
    }

    /** Label of the main session's permission preset, localized for built-ins. */
    function presetLabel(value, name, t) {
      const key = PRESET_LABEL_KEYS.get(value)
      if (key !== undefined) return t(key)
      return name === undefined ? displayPresetName(value) : name
    }

    /**
     * One session's context occupancy, as the composer's meter reads it: the
     * projected or pressured tokens over the route's context window.
     * @param pressure - the session's `contextPressure` projection value.
     * @returns occupancy, or undefined until numerator and capacity are known.
     */
    function contextOccupancy(pressure) {
      const used = pressure?.projectedTokens ?? pressure?.pressureTokens
      if (used === undefined || pressure === undefined || pressure.contextWindow === undefined) return undefined
      return {
        percent: Math.min(100, Math.round(used / pressure.contextWindow * 100)),
        usedTokens: used,
        contextWindow: pressure.contextWindow,
      }
    }

    /**
     * Preset labels the composer chip would show, read once from the process
     * catalog: a deployment that renames a preset reads the same name on both
     * surfaces. An unavailable catalog leaves the built-in wording in place.
     * @param ctx - client root context carrying the Connection RPC.
     * @returns the lazy loader and the observable the panel reads through.
     */
    function createPermissionNames(ctx) {
      const names = new Map()
      const listeners = new Set()
      let loading = false
      let loaded = false
      const load = () => {
        if (loading || loaded) return
        loading = true
        void ctx.connection.rpc.call('/api', 'permissionPresets/catalog', { args: [] }).then((result) => {
          loading = false
          if (result?.ok !== true || !Array.isArray(result.value?.options)) return
          for (const option of result.value.options) {
            if (typeof option?.value === 'string' && typeof option?.name === 'string') names.set(option.value, option.name)
          }
          loaded = true
          for (const listener of listeners) listener()
        }, () => { loading = false })
      }
      return {
        load,
        store: {
          getSnapshot: () => names,
          subscribe: (listener) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
        },
      }
    }

    /**
     * The process model catalog reduced to what the model chip shows: per-route
     * names, reasoning efforts, and the provider name they belong to. Loaded once
     * from the same Remote the composer's own picker reads (it needs no Session),
     * so both surfaces name a route identically. A failed read leaves the chip
     * with raw ids and no menus instead of hiding it.
     * @param ctx - client root context carrying the Connection RPC.
     * @returns the lazy loader and the observable the chips read through.
     */
    function createModelDirectory(ctx) {
      /** `${provider}/${model}` -> the route's presentation. */
      let models = new Map()
      const listeners = new Set()
      let loading = false
      let loaded = false
      const load = () => {
        if (loading || loaded) return
        loading = true
        void ctx.connection.rpc.call('/api', 'session/modelCatalog', { args: [] }).then((result) => {
          loading = false
          if (result?.ok !== true || !Array.isArray(result.value?.groups)) return
          const next = new Map()
          for (const group of result.value.groups) {
            const providerName = typeof group?.name === 'string' ? group.name : String(group?.id ?? '')
            for (const model of Array.isArray(group?.models) ? group.models : []) {
              if (typeof group?.id !== 'string' || typeof model?.id !== 'string') continue
              next.set(`${group.id}/${model.id}`, {
                provider: group.id,
                id: model.id,
                name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
                providerName,
                efforts: Array.isArray(model.reasoning?.efforts)
                  ? model.reasoning.efforts.filter(effort => typeof effort?.id === 'string' && effort.id !== '')
                    .map(effort => ({ id: effort.id, name: typeof effort.name === 'string' && effort.name !== '' ? effort.name : effort.id }))
                  : [],
              })
            }
          }
          loaded = true
          models = next
          for (const listener of listeners) listener()
        }, () => { loading = false })
      }
      return {
        load,
        store: {
          getSnapshot: () => models,
          subscribe: (listener) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
        },
      }
    }

    /** The route a `modelSelection` projection value currently resolves to. */
    function currentModelOf(projection) {
      if (projection === undefined || projection === null) return undefined
      return projection.next ?? projection.lastUsed ?? undefined
    }

    /** The display name of one route, from the catalog when loaded. */
    function modelNameOf(models, selection) {
      if (selection === undefined) return undefined
      return models.get(`${selection.provider}/${selection.model}`)?.name ?? selection.model
    }

    /** The display name of one reasoning effort, from the catalog when loaded. */
    function effortNameOf(models, selection) {
      if (selection === undefined || selection.reasoningEffort === undefined) return undefined
      const efforts = models.get(`${selection.provider}/${selection.model}`)?.efforts ?? []
      return efforts.find(effort => effort.id === selection.reasoningEffort)?.name ?? selection.reasoningEffort
    }

    /** The feature's glyph: two overlapping speech bubbles. */
    function SideChatIcon({ size = 16, className } = {}) {
      return h('svg', {
        className, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('path', { d: 'M14 9a2 2 0 0 1-2 2H6l-4 4V4c0-1.1.9-2 2-2h8a2 2 0 0 1 2 2z' }),
      h('path', { d: 'M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1' }))
    }

    /**
     * Header utility: opens the start panel for the on-screen session. Hidden
     * inside subagent children, which have no side conversations of their own.
     */
    function SideChatHeaderEntry({ useSession, t, openStart }) {
      const nested = useSession(snapshot => snapshot.subagent !== null)
      if (nested) return null
      const label = t('header.label')
      return h('div', { className: 'dsh-sidechat-header' },
        h('button', { type: 'button', className: 'dsh-sidechat-trigger', 'aria-label': label, title: label, onClick: openStart },
          h(SideChatIcon)))
    }

    /**
     * Tab chip of a `subagentchat` tab: a side conversation is titled in the UI
     * language with its first message; any other subagent conversation keeps the
     * title captured when the tab opened.
     */
    function SideChatTitle({ useTabInfo, t, labelOf }) {
      const { tab } = useTabInfo()
      const label = tab.kind === SUBAGENT_CHAT_KIND ? labelOf(tab.contentId) : undefined
      if (label === undefined) return tab.title
      return `${t('tab.title')}: ${label.slice(LABEL_PREFIX.length + 2)}`
    }

    /**
     * The start panel of one tab occurrence: a single text field whose first
     * message creates the side conversation; the tab then yields its place to
     * the conversation tab. `create` is the injected Host call for this
     * tab's session.
     */
    /**
     * The start panel of one tab occurrence: quoted excerpts as the composer's
     * quote cards, a text field for the question, and the first message it sends
     * creates the side conversation; the tab then yields its place to the
     * conversation tab. `create` is the injected Host call for this tab's session.
     */
    function SideChatStart({ sessionId, useSession, useProjection, useTabInfo, t, create, usePermissionNames, loadPermissionNames, useModels, loadModels }) {
      const { tab } = useTabInfo()
      // Nothing to inherit before the first turn completes (the turn in progress excluded).
      const noContext = useSession(snapshot => snapshot.blank || snapshot.awaitingFirstTurn)
      const [quotes, setQuotes] = useState(NO_QUOTES)
      const [question, setQuestion] = useState('')
      const [outcome, setOutcome] = useState({ phase: 'idle' })
      const inputRef = useRef(null)
      useEffect(() => { if (tab.visible) inputRef.current?.focus() }, [tab.visible])
      // The composer's own read-only readings: the permission this conversation
      // starts with, and the context it inherits from the main session.
      const pressure = typeof useProjection === 'function' ? useProjection('contextPressure') : undefined
      const selection = typeof useProjection === 'function' ? useProjection('permissions') : undefined
      useEffect(() => { loadPermissionNames() }, [loadPermissionNames])
      const presetName = usePermissionNames(names => (selection === undefined ? undefined : names.get(selection.currentValue)))
      // The model this conversation will start with, read from the parent session.
      const models = useModels(entries => entries)
      useEffect(() => { loadModels() }, [loadModels])
      const parentModel = currentModelOf(typeof useProjection === 'function' ? useProjection('modelSelection') : undefined)
      // Quotes filed for THIS panel occurrence: the quote action addresses the
      // panel it is about to open, so an older panel never takes its excerpt.
      const quoteTarget = tab.contentId ?? sessionId
      const pendingQuotes = useSyncExternalStore(subscribeQuotes, () => pendingQuotesOf(quoteTarget))
      useEffect(() => {
        if (pendingQuotes.length === 0) return
        setQuotes(current => [...current, ...takeQuotes(quoteTarget)])
        if (tab.visible) inputRef.current?.focus()
      }, [pendingQuotes, quoteTarget])

      const message = composeMessage(quotes, question)
      const start = async () => {
        if (message === '' || noContext || outcome.phase === 'creating') return
        setOutcome({ phase: 'creating' })
        let result
        try {
          result = await create(message)
        } catch (error) {
          setOutcome({ phase: 'error', error })
          return
        }
        if (!result.ok) { setOutcome({ phase: 'error', error: result.error }); return }
        tab.actions.openResource(subagentChatAddress(sessionId, result.value.childSessionId), { replaceTab: true })
      }
      const onKeyDown = (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void start()
        }
      }
      const removeQuote = (index) => { setQuotes(current => current.filter((_, at) => at !== index)) }
      const creating = outcome.phase === 'creating'
      const occupancy = contextOccupancy(pressure)
      const preset = selection?.currentValue
      const presetText = preset === undefined ? undefined : presetLabel(preset, presetName, t)
      const modelText = modelNameOf(models, parentModel)

      return h('div', { className: 'dsh-sidechat-start' },
        h('p', { className: 'dsh-sidechat-hint' }, t('start.hint')),
        noContext && h('p', { className: 'dsh-sidechat-notice', role: 'status' }, t('start.no-context')),
        outcome.phase === 'error' && h('p', { className: 'dsh-sidechat-error', role: 'alert' }, createError(t, outcome.error)),
        h('div', { className: 'dsh-sidechat-card' },
          quotes.length > 0 && h('div', { className: 'dsh-sidechat-quotes' },
            quotes.map((quote, index) => h('div', { className: 'dsh-sidechat-quote-item', key: `${index}-${quote.slice(0, 24)}` },
              QuotePreview === undefined
                ? h('span', { className: 'dsh-sidechat-quote-fallback' }, quote)
                : h(QuotePreview, {
                  text: quote,
                  removal: { label: t('quote.remove'), onRemove: () => { removeQuote(index) } },
                })))),
          h('textarea', {
            ref: inputRef, className: 'dsh-sidechat-input', rows: 3, value: question,
            placeholder: t('start.placeholder'), 'aria-label': t('start.placeholder'),
            readOnly: creating, disabled: noContext,
            onChange: (event) => setQuestion(event.target.value), onKeyDown,
          }),
          h('div', { className: 'dsh-sidechat-row' },
            h('div', { className: 'dsh-sidechat-meta' },
              presetText !== undefined && h(Tooltip, { label: t('permission.follows'), side: 'top', delayMs: 300, portal: true },
                h('span', { className: 'dsh-sidechat-permission', 'aria-label': t('permission.follows') },
                  permissionGlyph(preset),
                  h('span', { className: 'dsh-sidechat-permission-label' }, presetText))),
              modelText !== undefined && h(Tooltip, { label: t('model.follows'), side: 'top', delayMs: 300, portal: true },
                h('span', { className: 'dsh-sidechat-permission', 'aria-label': t('model.follows') },
                  ModelIcon === undefined ? null : h(ModelIcon),
                  h('span', { className: 'dsh-sidechat-permission-label' }, modelText))),
              occupancy !== undefined && h(Tooltip, {
                label: t('context.inherited', { percent: String(occupancy.percent) }), side: 'top', delayMs: 300, portal: true,
              },
              h('span', {
                className: 'dsh-sidechat-context',
                'aria-label': t('context.inherited', { percent: String(occupancy.percent) }),
              },
              h('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' },
                h('circle', { className: 'dsh-sidechat-ring-track', cx: 7, cy: 7, r: RING_RADIUS }),
                h('circle', {
                  className: 'dsh-sidechat-ring-fill', cx: 7, cy: 7, r: RING_RADIUS,
                  strokeDasharray: `${RING_CIRCUMFERENCE * occupancy.percent / 100} ${RING_CIRCUMFERENCE}`,
                  transform: 'rotate(-90 7 7)',
                })),
              h('span', null, `${occupancy.percent}%`)))),
            h('div', { className: 'dsh-sidechat-actions' },
              h('span', { className: 'dsh-sidechat-keys' }, t('start.keys')),
              h('button', {
                type: 'button', className: 'dsh-sidechat-send',
                'aria-label': creating ? t('start.creating') : t('start.send'),
                title: creating ? t('start.creating') : t('start.send'),
                disabled: noContext || message === '' || creating,
                'aria-busy': creating ? 'true' : undefined,
                onClick: () => { void start() },
              }, creating ? h(SendSpinner) : h(SendArrow))))))
    }

    /** The composer's send arrow at its 16px size. */
    function SendArrow() {
      return h('svg', { className: 'dsh-sidechat-send-glyph', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
        h('path', {
          d: 'M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z',
          fill: 'currentColor',
        }))
    }

    /** The composer's sending arc while the Host creates the conversation. */
    function SendSpinner() {
      return h('svg', { className: 'dsh-sidechat-spin', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeOpacity: '0.35', strokeWidth: 2 }),
        h('path', { d: 'M8 2a6 6 0 0 1 6 6', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }))
    }

    /** Delete the side conversation behind `tab`, then close its tab and confirm. */
    async function removeTab(ctx, t, sessionId, tab, childSessionId) {
      const result = await call(ctx, 'remove', { agentId: sessionId, childSessionId })
      if (!result.ok) throw new Error(result.error.message)
      ctx.sidebarRight.close(tab.id)
      ctx.contextMenus.notify(t('notify.deleted'), true)
    }

    /**
     * The text-selection popup in place of the shipped Quote action: "Quote
     * text" inserts into this conversation's composer as before; "Quote in side
     * chat" files the selection for the start panel and opens it. Hidden where
     * the shipped action hides (a removed or read-only conversation); the
     * side-chat action is not offered inside subagent children.
     */
    function SideChatQuoteActions({ dismiss, readText, clearSelection, inputActions, useSession, sessionId, openSideChat, t }) {
      const enabled = useSession(snapshot => !snapshot.removed
        && (snapshot.subagent === null || snapshot.subagent.address.mode === 'continuable'))
      const nested = useSession(snapshot => snapshot.subagent !== null)
      useEffect(() => { if (!enabled) dismiss() }, [enabled, dismiss])
      if (!enabled) return null
      // A pointer-down would move focus and clear the DOM selection the text is read from.
      const keepSelection = (event) => { event.preventDefault() }
      const act = (use) => {
        const text = readText()
        if (text === null) { dismiss(); return }
        if (!use(text)) return
        clearSelection()
        dismiss()
      }
      return h('div', { className: 'dsh-sidechat-quote' },
        h('button', {
          type: 'button', className: 'dsh-sidechat-quote-action', onPointerDown: keepSelection,
          onClick: () => act(text => inputActions.insertQuote(text)),
        }, t('quote.add')),
        nested ? null : h('span', { className: 'dsh-sidechat-quote-divider', 'aria-hidden': 'true' }),
        nested ? null : h('button', {
          type: 'button', className: 'dsh-sidechat-quote-action', onPointerDown: keepSelection,
          onClick: () => act((text) => { openSideChat(sessionId, text); return true }),
        }, t('quote.sidechat')))
    }

    /**
     * The side conversation's model and reasoning controls, in the composer row
     * where the main session's model selector sits (that selector hides inside
     * subagents). The two menus write through `sidechat/selectModel`; the
     * session's own `modelSelection` projection is the one source the chip
     * displays, so a switch shows up as soon as the Host records it.
     */
    function SideChatModelChip({ sessionId, useProjection, useModels, loadModels, selectModel, isSideChat, notify, t }) {
      const enabled = isSideChat(sessionId)
      const projection = typeof useProjection === 'function' ? useProjection('modelSelection') : undefined
      const models = useModels(entries => entries)
      const [open, setOpen] = useState(null)
      useEffect(() => { loadModels() }, [loadModels])
      if (!enabled) return null
      const current = currentModelOf(projection)
      if (current === undefined) return null
      const entry = models.get(`${current.provider}/${current.model}`)
      const modelLabel = entry === undefined ? current.model : entry.name
      const efforts = entry === undefined ? NO_EFFORTS : entry.efforts
      const effortText = current.reasoningEffort === undefined
        ? (efforts.length === 0 ? undefined : t('model.default'))
        : effortNameOf(models, current)
      const choose = (selection) => {
        setOpen(null)
        void selectModel(selection).catch((error) => {
          notify(t('model.failure', { message: error?.message ?? String(error) }), false)
        })
      }
      // Two models may share a display name; the provider disambiguates them.
      const seen = new Map()
      for (const candidate of models.values()) seen.set(candidate.name, (seen.get(candidate.name) ?? 0) + 1)
      const modelItems = [...models.values()].map(candidate => ({
        id: `${candidate.provider}/${candidate.id}`,
        label: seen.get(candidate.name) > 1 ? `${candidate.name} · ${candidate.providerName}` : candidate.name,
      }))
      const effortItems = [{ id: '', label: t('model.default') }, ...efforts.map(effort => ({ id: effort.id, label: effort.name }))]
      return h('span', { className: 'dsh-sidechat-model' },
        h(Menu, {
          open: open === 'model', onClose: () => { setOpen(null) }, items: modelItems,
          selectedId: `${current.provider}/${current.model}`, side: 'top', portal: true,
          onSelect: (id) => {
            const picked = models.get(id)
            if (picked !== undefined) choose({ provider: picked.provider, model: picked.id })
          },
          anchor: h('button', {
            type: 'button', className: 'dsh-sidechat-model-trigger',
            'aria-label': t('model.aria', { name: modelLabel }), title: t('model.aria', { name: modelLabel }),
            'aria-haspopup': 'menu', disabled: modelItems.length === 0,
            onClick: () => { setOpen(open === 'model' ? null : 'model') },
          }, ModelIcon === undefined ? null : h(ModelIcon), h('span', { className: 'dsh-sidechat-model-label' }, modelLabel)),
        }),
        effortText !== undefined && h(Menu, {
          open: open === 'effort', onClose: () => { setOpen(null) }, items: effortItems,
          selectedId: current.reasoningEffort ?? '', side: 'top', portal: true,
          onSelect: (id) => {
            choose({ provider: current.provider, model: current.model, ...(id === '' ? {} : { reasoningEffort: id }) })
          },
          anchor: h('button', {
            type: 'button', className: 'dsh-sidechat-effort-trigger',
            'aria-label': t('model.effort.aria', { name: effortText }), title: t('model.effort.aria', { name: effortText }),
            'aria-haspopup': 'menu',
            onClick: () => { setOpen(open === 'effort' ? null : 'effort') },
          }, effortText),
        }))
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'conversation', 'sidebarRight', 'sidebarRightTabs', 'connection', 'contextMenus'],

      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'sidechat: dictionaries')

        if (typeof document !== 'undefined') {
          ctx.effect(() => {
            const style = document.createElement('style')
            style.setAttribute('data-dsh-sidechat', '')
            style.textContent = CSS
            document.head.append(style)
            return () => { style.remove() }
          }, 'sidechat: styles')
        }

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_TYPE_ID,
          kind: PAGE_KIND,
          // Keep a typed draft across tab switches, Session changes, and docking.
          keepMounted: true,
          title: () => t('tab.title'),
          // One quote opens its own occurrence under this prefix; the page kind
          // (the header entry) stays the single page of its kind.
          patterns: [`${OPEN_PREFIX}**`],
          canOpen: address => typeof address === 'string' && address.startsWith(OPEN_PREFIX),
          guide: [{
            id: 'sidechat', order: 40, icon: SideChatIcon,
            title: () => t('guide.title'),
            description: () => t('guide.description'),
          }],
        }), 'sidechat: tab type')

        const permissionNames = createPermissionNames(ctx)
        const modelDirectory = createModelDirectory(ctx)
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: TAB_TYPE_ID, locale: NS,
          inject: (sessionId) => ({
            create: (text) => call(ctx, 'create', { agentId: sessionId, text }),
            loadPermissionNames: permissionNames.load,
            loadModels: modelDirectory.load,
            hooks: { permissionNames: permissionNames.store, models: modelDirectory.store },
          }),
        }, SideChatStart))

        // Model and reasoning controls for a side conversation, in the composer
        // row whose own model selector hides itself for subagent sessions.
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right', id: 'sidechat-model', order: 10, locale: NS,
          inject: (sessionId) => ({
            isSideChat: childId => isSideChatSession(ctx, childId),
            loadModels: modelDirectory.load,
            async selectModel(selection) {
              const parentSessionId = ctx.sessions.subagentAddress(sessionId)?.parentSessionId
              if (parentSessionId === undefined) throw new Error('this session is not an addressed subagent')
              const result = await call(ctx, 'selectModel', { agentId: parentSessionId, childSessionId: sessionId, selection })
              if (!result.ok) throw new Error(result.error.message)
            },
            notify: (text, success) => { ctx.contextMenus.notify(text, success) },
            hooks: { models: modelDirectory.store },
          }),
        }, SideChatModelChip))

        // The shipped subagent-chat type registers no title of its own; the chip
        // would otherwise show the durable English label.
        ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title', key: SUBAGENT_CHAT_TYPE_ID, locale: NS,
          inject: () => ({ labelOf: (address) => sideChatLabelOf(ctx, address) }),
        }, SideChatTitle))

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'sidechat-open', order: -6, locale: NS,
          inject: () => ({ openStart: () => { ctx.sidebarRight.openTab(PAGE_KIND) } }),
        }, SideChatHeaderEntry))

        // The shipped Quote action owns the `quote` key of the text-selection
        // surface; a dynamically registered entry wins that cell, so this
        // replaces it with both actions. The explicit rank also breaks a tie
        // should the core ever register this bundle at the shipped default.
        // Without the shipped interaction the key never activates.
        ctx.slots.inject(TEXT_INTERACTION_SLOT, () => ctx.slots.register({
          name: TEXT_INTERACTION_SLOT, key: QUOTE_INTERACTION, priority: -10, locale: NS,
          inject: () => ({ openSideChat: (sessionId, text) => quoteInSideChat(ctx, text) }),
        }, SideChatQuoteActions))

        // Closing a side conversation's tab interrupts it. The Host decides
        // whether the child is a side conversation, so every `subagentchat`
        // tab can be reported.
        ctx.effect(() => ctx.sidebarRight.registerCloseHandler(SUBAGENT_CHAT_KIND, (sessionId, tab) => {
          const childSessionId = subagentChatChild(tab.contentId)
          if (childSessionId !== undefined) void call(ctx, 'stop', { agentId: sessionId, childSessionId })
        }), 'sidechat: close handler')

        ctx.effect(() => ctx.contextMenus.register({
          id: 'sidechat.delete', target: 'tab',
          // After the Sidebar's own Close rows (contributions at order 100).
          order: 110,
          resolve: ({ sessionId, tab }) => {
            const label = tab.kind === SUBAGENT_CHAT_KIND ? sideChatLabelOf(ctx, tab.contentId) : undefined
            if (label === undefined) return []
            const childSessionId = subagentChatChild(tab.contentId)
            return [{
              id: 'delete', label: t('menu.delete'), danger: true, separatorBefore: true,
              failureLabel: t('menu.delete.failure'),
              run: () => {
                // Transcripts are permanent data: confirm through the shared notice first.
                ctx.contextMenus.notify(t('menu.delete.confirm'), false, {
                  label: t('menu.delete.action'),
                  failureLabel: t('menu.delete.failure'),
                  run: () => removeTab(ctx, t, sessionId, tab, childSessionId),
                })
              },
            }]
          },
        }), 'sidechat: delete action')
      },
    }
  },
})
