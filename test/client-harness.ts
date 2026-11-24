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
  /** The outcome every Host call answers with; tests reassign it to exercise failures. */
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
  const rpcResult: ClientHarness['rpcResult'] = { ok: true, value: { childSessionId: 'child-side' } }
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
    throw new Error(`unexpected module ${id}`)
  }) as ClientHarness['plugin']
  const ctx = {
    locale: { bind: () => (key: string) => key, register: () => () => {} },
    sessions: { list: { getSnapshot: () => ({ byId }) } },
    sidebarRight: {
      openTab: (kind: string) => { opened.push(`tab:${kind}`) },
      close: (id: string) => { closed.push(id) },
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
          return rpcResult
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
  return { plugin, registrations, components, closeHandlers, menus, calls, closed, notices, opened, rpcResult }
}
