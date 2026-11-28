/**
 * Loads the browser bundle with a recording Client context so tests can drive
 * its registrations and render its components with real React.
 * @module dsh-plugin-sidechat/tests/client-harness
 */

import * as React from 'react'

/** One `sidebarRightTabs.register` / `slots.register` / `contextMenus.register` call. */
export interface Registration {
  readonly name: string
  readonly [key: string]: unknown
}

export type TestTab = { id: string, kind?: string, contentId: string }

/**
 * The platform seed module `@deepseek-ai/dsh-client-ui-primitives` a Client
 * half may require: inert stand-ins keep the bundle renderable off-page.
 */
const primitives = {
  Tooltip: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  Menu: ({ open, items = [], selectedId, onSelect, anchor }: {
    open?: boolean
    items?: Array<{ id: string, label: unknown }>
    selectedId?: string
    onSelect?: (id: string) => void
    anchor?: React.ReactNode
  }) => React.createElement('div', { 'data-menu': '' },
    anchor,
    open === true
      ? items.map(item => React.createElement('button', {
        key: item.id,
        type: 'button',
        'data-menu-item': item.id,
        'data-selected': item.id === selectedId ? '' : undefined,
        onClick: () => { onSelect?.(item.id) },
      }, typeof item.label === 'string' ? item.label : item.id))
      : null),
  IconDataOutlineRegular: () => React.createElement('svg', { 'data-glyph': 'model' }),
  IconChevronDownOutlineRegular: () => React.createElement('svg', { 'data-glyph': 'chevron' }),
  QuotePreview: ({ text, removal }: { text: string, removal?: { label: string, onRemove: () => void } }) => React.createElement('span', {
    'data-quote-preview': '',
    'data-quote-text': text,
  }, removal === undefined
    ? null
    : React.createElement('button', {
      type: 'button', 'data-remove-quote': '', 'aria-label': removal.label, onClick: () => { removal.onRemove() },
    })),
  PermissionIconReadOnlyRegular: () => React.createElement('svg', { 'data-glyph': 'read-only' }),
  PermissionIconWorkspaceWriteRegular: () => React.createElement('svg', { 'data-glyph': 'workspace-write' }),
  PermissionIconFullAccessRegular: () => React.createElement('svg', { 'data-glyph': 'full-access' }),
  PermissionIconAutoReviewRegular: () => React.createElement('svg', { 'data-glyph': 'auto' }),
}

export interface ClientHarness {
  readonly plugin: { inject: string[], apply: (ctx: unknown) => void }
  readonly registrations: Registration[]
  /** The component of each `slots.register` call, by slot name. */
  readonly components: Map<string, React.ComponentType<never>>
  readonly closeHandlers: Map<string, (sessionId: string, tab: TestTab) => void>
  readonly menus: Registration[]
  readonly calls: Array<{ endpoint: string, args: Record<string, unknown> }>
  readonly closed: string[]
  readonly notices: Array<{ text: string, success: boolean, action?: { label: string, run: () => Promise<void> } }>
  readonly opened: string[]
  /** State and recordings for the "Sidebar's open page" quoting path. */
  readonly open: { tab: TestTab | undefined, expanded: boolean, acceptsQuote: boolean }
  /** Excerpts the open side conversation's composer accepted. */
  readonly quotes: string[]
  /** Tab ids focused through `sidebarRight.focus`. */
  readonly focused: string[]
  /** Calls to `sidebarRight.toggleExpanded`. */
  readonly toggled: string[]
  /** Resource occurrences the bundle opened through `sidebarRight.openResource`. */
  readonly openedResources: Array<{ address: string, options: unknown }>
  /** Per-endpoint outcomes; an endpoint without one falls back to `rpcResult`. */
  readonly responses: Record<string, { ok: boolean, value?: unknown, error?: { code: string, message: string } }>
  /** The outcome every unconfigured Host call answers with; tests reassign it to exercise failures. */
  rpcResult: { ok: boolean, value?: unknown, error?: { code: string, message: string } }
}

export const sideChatTab: TestTab = {
  id: 'tab-1', kind: 'subagentchat',
  contentId: 'dsh-resource://subagentchat/session/child-side?parent=session-1&mode=continuable',
}
export const forkTab: TestTab = {
  id: 'tab-2', kind: 'subagentchat',
  contentId: 'dsh-resource://subagentchat/session/child-fork?parent=session-1&mode=continuable',
}

/** The bundle's registered factory; `window.__ModuleLoader__.load` receives it once, on first import. */
let definitions: Array<{ factory: (require: (id: string) => unknown) => unknown }> | undefined

export async function loadClient(): Promise<ClientHarness> {
  const registrations: Registration[] = []
  const components = new Map<string, React.ComponentType<never>>()
  const closeHandlers = new Map<string, (sessionId: string, tab: TestTab) => void>()
  const menus: Registration[] = []
  const calls: Array<{ endpoint: string, args: Record<string, unknown> }> = []
  const closed: string[] = []
  const notices: ClientHarness['notices'] = []
  const opened: string[] = []
  const openedResources: Array<{ address: string, options: unknown }> = []
  const open: ClientHarness['open'] = { tab: undefined, expanded: true, acceptsQuote: true }
  const quotes: string[] = []
  const focused: string[] = []
  const toggled: string[] = []
  /** Mutable box so reassigning `harness.rpcResult` reaches the Host call closure. */
  const rpc = { result: { ok: true, value: { childSessionId: 'child-side' } } as ClientHarness['rpcResult'] }
  const responses: ClientHarness['responses'] = {}
  const byId = {
    'child-side': { projectionValues: { subagent: { label: 'Side chat: why?' } } },
    'child-fork': { projectionValues: { subagent: { label: 'task' } } },
  }
  if (definitions === undefined) {
    definitions = []
    Object.assign(globalThis, {
      window: { __ModuleLoader__: { load: (definition: { factory: (require: (id: string) => unknown) => unknown }) => definitions!.push(definition) } },
    })
    // A computed specifier keeps TypeScript from demanding a declaration for the bundle.
    await import(new URL('../lib/client.js', import.meta.url).href)
  }
  const plugin = definitions[0]!.factory((id: string) => {
    if (id === 'react') return React
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`unexpected module ${id}`)
  }) as ClientHarness['plugin']
  const ctx = {
    locale: { bind: () => (key: string) => key, register: () => () => {} },
    sessions: {
      list: { getSnapshot: () => ({ byId }) },
      scope: (id: string) => (id === 'child-side' || id === 'child-fork' ? { scoped: id } : undefined),
      subagentAddress: (id: string) => (id === 'child-side'
        ? { childSessionId: 'child-side', parentSessionId: 'session-1', mode: 'continuable' }
        : undefined),
    },
    conversation: {
      input: {
        for: () => ({
          insertQuote: (text: string) => {
            if (!open.acceptsQuote) return false
            quotes.push(text)
            return true
          },
        }),
      },
    },
    sidebarRight: {
      openTab: (kind: string) => { opened.push(`tab:${kind}`) },
      openResource: (address: string, options: unknown) => { openedResources.push({ address, options }) },
      close: (id: string) => { closed.push(id) },
      active: () => open.tab,
      isExpanded: () => open.expanded,
      toggleExpanded: () => { open.expanded = true; toggled.push('expand') },
      focus: (id: string) => { focused.push(id) },
      registerCloseHandler: (kind: string, handler: (sessionId: string, tab: TestTab) => void) => {
        closeHandlers.set(kind, handler)
        return () => {}
      },
    },
    sidebarRightTabs: { register: (definition: Registration) => { registrations.push(definition); return () => {} } },
    connection: {
      rpc: {
        call: async (_channel: string, endpoint: string, payload: { args: Record<string, unknown> }) => {
          calls.push({ endpoint, args: payload.args })
          return responses[endpoint] ?? rpc.result
        },
      },
    },
    contextMenus: {
      register: (contribution: Registration) => { menus.push(contribution); return () => {} },
      notify: (text: string, success = false, action?: { label: string, run: () => Promise<void> }) => {
        notices.push({ text, success, ...(action === undefined ? {} : { action }) })
      },
    },
    slots: {
      inject: (_slot: string, register: () => () => void) => register(),
      register: (options: Registration, component: React.ComponentType<never>) => {
        registrations.push(options)
        components.set(options.name, component)
        return () => {}
      },
    },
    effect: (body: () => () => void) => body(),
  }
  plugin.apply(ctx)
  return {
    plugin, registrations, components, closeHandlers, menus, calls, closed, notices, opened, openedResources, open, quotes, focused, toggled, responses,
    get rpcResult() { return rpc.result },
    set rpcResult(result: ClientHarness['rpcResult']) { rpc.result = result },
  }
}
