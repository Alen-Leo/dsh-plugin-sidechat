// dsh-plugin-sidechat — browser half (prebuilt lazy-CJS bundle).
//
// A side conversation is a fork child of the current session (created by the
// Host half on the first message) shown in the right Sidebar through the
// shipped `subagentchat` tab type. This bundle contributes:
//
//   1. The `sidechat` page tab type: a start panel with one text field. Its
//      first message creates the child on the Host, and the panel is replaced
//      in place by the conversation tab (`replaceTab`).
//   2. A header utility that opens the start panel for the current session.
//   3. A close handler for `subagentchat` tabs: closing a side conversation's
//      tab interrupts it (the Host ignores tabs of other subagents).
//   4. A "Delete" action in the tab menu of a side conversation.
//
// Host calls go through the generic Connection RPC (`sidechat/<method>`),
// which the Host Gateway resolves from the service's source signature.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-sidechat',
  factory(require) {
    const React = require('react')
    const { useEffect, useRef, useState } = React
    const h = React.createElement

    /** Locale namespace of every string below. */
    const NS = 'sidechat'
    /** Implementation id of the page tab type; also the key of its body registration. */
    const TAB_TYPE_ID = 'dsh-plugin-sidechat'
    /** Page kind opened by the header utility and the guide entry. */
    const PAGE_KIND = 'sidechat'
    /** Resource-address prefix of the shipped subagent-chat tab type. */
    const SUBAGENT_CHAT_PREFIX = 'dsh-resource://subagentchat/session/'
    /** Must match the Host's durable label prefix: the client-side marker of a side conversation. */
    const LABEL_PREFIX = 'Side chat'

    const zh = {
      'tab.title': '侧边对话',
      'guide.title': '侧边对话',
      'guide.description': '继承当前会话上下文的临时对话',
      'header.label': '打开侧边对话',
      'start.hint': '继承当前会话到目前为止的上下文（进行中的一轮除外）。关闭标签即停止；记录不会出现在工作区，随主会话归档一并删除。',
      'start.placeholder': '输入第一条消息…',
      'start.send': '开始对话',
      'start.creating': '正在创建…',
      'start.keys': 'Enter 发送 · Shift+Enter 换行',
      'error.no-context': '当前会话还没有完成的轮次，没有可继承的上下文。',
      'error.invalid-prompt': '请先输入消息。',
      'error.generic': '侧边对话创建失败：{message}',
      'menu.delete': '删除侧边对话',
      'menu.delete.failure': '删除侧边对话失败',
      'notify.deleted': '侧边对话已删除',
    }
    const en = {
      'tab.title': 'Side chat',
      'guide.title': 'Side chat',
      'guide.description': 'A temporary conversation that inherits this session\'s context',
      'header.label': 'Open a side chat',
      'start.hint': 'Inherits this session\'s context so far (the turn in progress excluded). Closing the tab stops it; it never appears in the workspace and is deleted when the session is archived.',
      'start.placeholder': 'Type the first message…',
      'start.send': 'Start',
      'start.creating': 'Starting…',
      'start.keys': 'Enter to send · Shift+Enter for a new line',
      'error.no-context': 'This session has no completed turn yet, so there is no context to inherit.',
      'error.invalid-prompt': 'Type a message first.',
      'error.generic': 'Could not create the side chat: {message}',
      'menu.delete': 'Delete side chat',
      'menu.delete.failure': 'Could not delete the side chat',
      'notify.deleted': 'Side chat deleted',
    }

    // Theme tokens only (a renamed token degrades the look, never the rendering).
    const CSS = `
.dsh-sidechat-header { position: relative; margin-left: 4px; }
.dsh-sidechat-trigger { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 28px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.dsh-sidechat-trigger svg { flex: none; }
.dsh-sidechat-trigger:focus-visible { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) { .dsh-sidechat-trigger:hover { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); } }
.dsh-sidechat-start { box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-end; gap: 12px; height: 100%; min-height: 0; padding: 16px; overflow: auto; font-family: var(--dsw-font-family); font-size: var(--dsh-content-font-size, 14px); color: var(--dsw-alias-label-primary); }
.dsh-sidechat-hint { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dsh-sidechat-card { display: flex; flex-direction: column; gap: 8px; padding: 8px 8px 8px 0; border: 0; --dsw-elevation-stroke-color: var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-panel); background: var(--dsw-specific-input-major); box-shadow: var(--dsw-elevation-soft); }
.dsh-sidechat-input { box-sizing: border-box; width: 100%; min-height: 72px; max-height: 40vh; padding: 8px 8px 0 14px; border: 0; outline: none; resize: none; background: transparent; font-family: inherit; font-size: inherit; line-height: 24px; color: var(--dsw-alias-label-primary); caret-color: var(--dsw-alias-state-business-primary); }
.dsh-sidechat-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-sidechat-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 8px 8px 14px; }
.dsh-sidechat-keys { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsh-sidechat-send { display: inline-flex; align-items: center; justify-content: center; flex: none; height: 28px; padding: 0 12px; border: 0; border-radius: 999px; background: var(--dsw-alias-button-info-fill); color: var(--dsw-alias-label-on-color); font: inherit; font-size: 13px; cursor: pointer; transition: background-color 100ms ease; }
.dsh-sidechat-send:disabled { opacity: 0.4; cursor: default; }
.dsh-sidechat-send:hover:not(:disabled) { background: var(--dsw-alias-button-info-hover); }
.dsh-sidechat-error { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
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

    /** Whether a `subagentchat` tab shows a side conversation, by its durable label. */
    function isSideChatTab(ctx, address) {
      const childId = subagentChatChild(address)
      if (childId === undefined) return false
      const label = ctx.sessions.list.getSnapshot().byId[childId]?.projectionValues?.subagent?.label
      return typeof label === 'string' && label.startsWith(LABEL_PREFIX)
    }

    /** Call one Host `sidechat/<method>` Remote; resolves to the Remote outcome. */
    function call(ctx, method, args) {
      return ctx.connection.rpc.call('/api', `sidechat/${method}`, { args })
    }

    /** Localized failure text of a failed `create` call. */
    function createError(t, error) {
      if (error?.code === 'sidechat/no-context') return t('error.no-context')
      if (error?.code === 'sidechat/invalid-prompt') return t('error.invalid-prompt')
      return t('error.generic', { message: error?.message ?? String(error) })
    }

    /** The header utility's glyph: two overlapping speech bubbles. */
    function SideChatIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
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
     * The start panel of one tab occurrence: a single text field whose first
     * message creates the side conversation; the tab then yields its place to
     * the conversation tab. `create` is the injected Host call for this
     * tab's session.
     */
    function SideChatStart({ sessionId, useTabInfo, t, create }) {
      const { tab } = useTabInfo()
      const [text, setText] = useState('')
      const [outcome, setOutcome] = useState({ phase: 'idle' })
      const inputRef = useRef(null)
      useEffect(() => { if (tab.visible) inputRef.current?.focus() }, [tab.visible])

      const start = async () => {
        const message = text.trim()
        if (message === '' || outcome.phase === 'creating') return
        setOutcome({ phase: 'creating' })
        const result = await create(message)
        if (!result.ok) { setOutcome({ phase: 'error', error: result.error }); return }
        tab.actions.openResource(subagentChatAddress(sessionId, result.value.childSessionId), { replaceTab: true })
      }
      const onKeyDown = (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void start()
        }
      }
      const creating = outcome.phase === 'creating'

      return h('div', { className: 'dsh-sidechat-start' },
        h('p', { className: 'dsh-sidechat-hint' }, t('start.hint')),
        outcome.phase === 'error' && h('p', { className: 'dsh-sidechat-error', role: 'alert' }, createError(t, outcome.error)),
        h('div', { className: 'dsh-sidechat-card' },
          h('textarea', {
            ref: inputRef, className: 'dsh-sidechat-input', rows: 3, value: text,
            placeholder: t('start.placeholder'), 'aria-label': t('start.placeholder'),
            onChange: (event) => setText(event.target.value), onKeyDown,
          }),
          h('div', { className: 'dsh-sidechat-row' },
            h('span', { className: 'dsh-sidechat-keys' }, t('start.keys')),
            h('button', {
              type: 'button', className: 'dsh-sidechat-send',
              disabled: text.trim() === '' || creating,
              onClick: () => { void start() },
            }, creating ? t('start.creating') : t('start.send')))))
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'connection', 'contextMenus'],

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
          title: () => t('tab.title'),
          guide: [{
            id: 'sidechat', order: 40,
            title: () => t('guide.title'),
            description: () => t('guide.description'),
          }],
        }), 'sidechat: tab type')

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: TAB_TYPE_ID, locale: NS,
          inject: (sessionId) => ({
            create: (text) => call(ctx, 'create', { agentId: sessionId, text }),
          }),
        }, SideChatStart))

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'sidechat-open', order: -6, locale: NS,
          inject: () => ({ openStart: () => { ctx.sidebarRight.openTab(PAGE_KIND) } }),
        }, SideChatHeaderEntry))

        // Closing a side conversation's tab interrupts it. The Host decides
        // whether the child is a side conversation, so every `subagentchat`
        // tab can be reported.
        ctx.effect(() => ctx.sidebarRight.registerCloseHandler('subagentchat', (sessionId, tab) => {
          const childSessionId = subagentChatChild(tab.contentId)
          if (childSessionId !== undefined) void call(ctx, 'stop', { agentId: sessionId, childSessionId })
        }), 'sidechat: close handler')

        ctx.effect(() => ctx.contextMenus.register({
          id: 'sidechat.delete', target: 'tab', order: 50,
          resolve: ({ sessionId, tab }) => {
            const childSessionId = subagentChatChild(tab.contentId)
            if (tab.kind !== 'subagentchat' || childSessionId === undefined || !isSideChatTab(ctx, tab.contentId)) return []
            return [{
              id: 'delete', label: t('menu.delete'), danger: true, failureLabel: t('menu.delete.failure'),
              run: async () => {
                const result = await call(ctx, 'remove', { agentId: sessionId, childSessionId })
                if (!result.ok) throw new Error(result.error.message)
                ctx.sidebarRight.close(tab.id)
                ctx.contextMenus.notify(t('notify.deleted'), true)
              },
            }]
          },
        }), 'sidechat: delete action')
      },
    }
  },
})
