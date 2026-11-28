/**
 * Browser-half wiring against a recording Client context, with a fresh
 * context per test: the bundle's registrations, the close handler's Host
 * call, and the tab-menu action's visibility, position, and two-step deletion.
 * @module dsh-plugin-sidechat/tests/client
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import { forkTab, loadClient, sideChatTab } from './client-harness.ts'

type MenuAction = { id: string, danger?: boolean, separatorBefore?: boolean, run: () => Promise<void> }

/** The delete action the menu offers for `tab` of `sessionId`. */
async function deleteAction(tab = sideChatTab) {
  const harness = await loadClient()
  const menu = harness.menus.find(entry => entry.id === 'sidechat.delete')!
  const actions = (menu.resolve as (target: unknown) => MenuAction[])({ sessionId: 'session-1', paneId: 'pane-1', tab })
  return { harness, menu, actions }
}

describe('client bundle', () => {
  it('waits for the services it drives', async () => {
    const harness = await loadClient()
    deepStrictEqual(harness.plugin.inject, ['slots', 'locale', 'sessions', 'conversation', 'sidebarRight', 'sidebarRightTabs', 'connection', 'contextMenus'])
  })

  it('registers the page tab type, its body, the localized chat title, and the header utility', async () => {
    const harness = await loadClient()
    const type = harness.registrations.find(entry => entry.name === undefined && entry.kind === 'sidechat')
    strictEqual(type?.id, 'dsh-plugin-sidechat')
    strictEqual(type?.keepMounted, true)
    deepStrictEqual(
      (type?.guide as Array<{ id: string, order: number, icon: unknown }>).map(entry => `${entry.id}@${entry.order}:${typeof entry.icon}`),
      ['sidechat@40:function'],
    )
    deepStrictEqual(
      harness.registrations.filter(entry => typeof entry.name === 'string').map(entry => `${entry.name}#${entry.key ?? entry.id}`).sort(),
      [
        'conversation.chat.text-interaction#quote',
        'conversation.input.right#sidechat-model',
        'conversation.session.header.utilities#sidechat-open',
        'sidebar.right.pane.tab#dsh-plugin-sidechat',
        'sidebar.right.pane.tab.title#@deepseek-ai/dsh-client-ui-subagent',
      ],
    )
  })

  it('reports every closed subagent-chat tab to the Host as a stop', async () => {
    const harness = await loadClient()
    const handler = harness.closeHandlers.get('subagentchat')
    strictEqual(typeof handler, 'function')
    handler!('session-1', sideChatTab)
    handler!('session-1', { id: 'tab-3', kind: 'subagentchat', contentId: 'dsh-resource://file/session/x/a.md' })
    deepStrictEqual(harness.calls, [{ endpoint: 'sidechat/stop', args: { agentId: 'session-1', childSessionId: 'child-side' } }])
  })

  it('reads the preset catalog once for the start panel\'s permission picker', async () => {
    const harness = await loadClient()
    harness.responses['permissionPresets/catalog'] = {
      ok: true,
      value: { options: [{ value: 'workspace-write', name: 'Workspace Write' }, { value: 'auto', name: 'Auto review' }] },
    }
    const registration = harness.registrations.find(entry => entry.name === 'sidebar.right.pane.tab')!
    const inject = (registration.inject as (sessionId: string) => {
      loadPermissions: () => void
      hooks: { permissionCatalog: { getSnapshot: () => { names: Map<string, string>, options: Array<{ value: string, name: string }> } } }
    })('session-1')
    inject.loadPermissions()
    inject.loadPermissions()
    await new Promise(resolve => setTimeout(resolve, 0))
    deepStrictEqual(harness.calls, [{ endpoint: 'permissionPresets/catalog', args: {} }])
    const state = inject.hooks.permissionCatalog.getSnapshot()
    strictEqual(state.names.get('workspace-write'), 'Workspace Write')
    // Auto cannot start a conversation: it keeps its admission gate on a live session.
    deepStrictEqual(state.options, [{ value: 'workspace-write', name: 'Workspace Write' }])
    strictEqual(state.names.get('auto'), 'Auto review')
  })

  it('offers the delete action last, separated, and only on a side conversation tab', async () => {
    const { harness, menu, actions } = await deleteAction()
    strictEqual(menu.target, 'tab')
    strictEqual(menu.order, 110)
    strictEqual(actions.length, 1)
    strictEqual(actions[0]!.danger, true)
    strictEqual(actions[0]!.separatorBefore, true)
    const resolve = menu.resolve as (target: unknown) => MenuAction[]
    deepStrictEqual(resolve({ sessionId: 'session-1', paneId: 'pane-1', tab: forkTab }), [])
    deepStrictEqual(resolve({ sessionId: 'session-1', paneId: 'pane-1', tab: { ...sideChatTab, kind: 'files' } }), [])
  })

  it('asks for confirmation before it deletes anything', async () => {
    const { harness, actions } = await deleteAction()
    await actions[0]!.run()
    deepStrictEqual(harness.calls, [])
    deepStrictEqual(harness.closed, [])
    strictEqual(harness.notices.length, 1)
    strictEqual(harness.notices[0]!.text, 'menu.delete.confirm')
    strictEqual(harness.notices[0]!.success, false)
    strictEqual(harness.notices[0]!.action?.label, 'menu.delete.action')
  })

  it('deletes on the Host first, then closes the tab and confirms', async () => {
    const { harness, actions } = await deleteAction()
    await actions[0]!.run()
    await harness.notices[0]!.action!.run()
    deepStrictEqual(harness.calls, [{ endpoint: 'sidechat/remove', args: { agentId: 'session-1', childSessionId: 'child-side' } }])
    deepStrictEqual(harness.closed, ['tab-1'])
    deepStrictEqual(harness.notices[1], { text: 'notify.deleted', success: true })
  })
})

  it('sends the first message with the model, permission and context picked in the panel', async () => {
    const harness = await loadClient()
    const registration = harness.registrations.find(entry => entry.name === 'sidebar.right.pane.tab')!
    const inject = (registration.inject as (sessionId: string) => {
      create: (text: string, selection?: unknown, preset?: unknown, inherit?: unknown) => Promise<unknown>
    })('session-1')

    await inject.create('hello', { provider: 'p', model: 'm', reasoningEffort: 'high' }, 'danger-full-access', false)
    // Omission keeps the inheritance default: the fields are absent, not undefined.
    await inject.create('plain')

    deepStrictEqual(harness.calls, [
      {
        endpoint: 'sidechat/create',
        args: {
          agentId: 'session-1',
          text: 'hello',
          selection: { provider: 'p', model: 'm', reasoningEffort: 'high' },
          preset: 'danger-full-access',
          inheritContext: false,
        },
      },
      { endpoint: 'sidechat/create', args: { agentId: 'session-1', text: 'plain' } },
    ])
  })

  it('reads the model catalog once for the model chip, with gateway-shaped arguments', async () => {
    const harness = await loadClient()
    harness.responses['session/modelCatalog'] = {
      ok: true,
      value: { groups: [{ id: 'prov', name: 'Prov', models: [{ id: 'deep', name: 'Deep', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }] }] },
    }
    const registration = harness.registrations.find(entry => entry.name === 'conversation.input.right')!
    const inject = (registration.inject as (sessionId: string) => {
      loadModels: () => void
      hooks: { models: { getSnapshot: () => Map<string, unknown> } }
    })('child-side')
    inject.loadModels()
    inject.loadModels()
    await new Promise(resolve => setTimeout(resolve, 0))
    deepStrictEqual(harness.calls, [{ endpoint: 'session/modelCatalog', args: {} }])
    deepStrictEqual(inject.hooks.models.getSnapshot().get('prov/deep'), {
      provider: 'prov',
      id: 'deep',
      name: 'Deep',
      providerName: 'Prov',
      efforts: [{ id: 'high', name: 'High' }],
    })
  })
