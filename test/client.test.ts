/**
 * Browser-half wiring against a recording Client context: the bundle's
 * registrations, the close handler's Host call, and the tab-menu action's
 * visibility and effect.
 * @module dsh-plugin-sidechat/tests/client
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { before, describe, it } from 'node:test'
import { forkTab, loadClient, sideChatTab, type ClientHarness } from './client-harness.ts'

describe('client bundle', () => {
  let harness: ClientHarness
  before(async () => { harness = await loadClient() })

  it('waits for the services it drives', () => {
    deepStrictEqual(harness.plugin.inject, ['slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'connection', 'contextMenus'])
  })

  it('registers the page tab type, its body, and the header utility', () => {
    const type = harness.registrations.find(entry => entry.name === undefined && entry.kind === 'sidechat')
    strictEqual(type?.id, 'dsh-plugin-sidechat')
    deepStrictEqual(
      (type?.guide as Array<{ id: string, order: number }>).map(entry => `${entry.id}@${entry.order}`),
      ['sidechat@40'],
    )
    deepStrictEqual(
      harness.registrations.filter(entry => typeof entry.name === 'string').map(entry => `${entry.name}#${entry.key ?? entry.id}`).sort(),
      ['conversation.session.header.utilities#sidechat-open', 'sidebar.right.pane.tab#dsh-plugin-sidechat'],
    )
    strictEqual(harness.components.has('sidebar.right.pane.tab'), true)
    strictEqual(harness.components.has('conversation.session.header.utilities'), true)
  })

  it('reports every closed subagent-chat tab to the Host as a stop', () => {
    const handler = harness.closeHandlers.get('subagentchat')
    strictEqual(typeof handler, 'function')
    handler!('session-1', sideChatTab)
    handler!('session-1', { id: 'tab-3', kind: 'subagentchat', contentId: 'dsh-resource://file/session/x/a.md' })
    deepStrictEqual(harness.calls, [{ endpoint: 'sidechat/stop', args: { agentId: 'session-1', childSessionId: 'child-side' } }])
  })

  it('offers the delete action only on a side conversation tab', () => {
    const menu = harness.menus.find(entry => entry.id === 'sidechat.delete')
    strictEqual(menu?.target, 'tab')
    const resolve = menu!.resolve as (target: unknown) => Array<{ id: string, danger?: boolean, run?: () => Promise<void> }>
    const actions = resolve({ sessionId: 'session-1', paneId: 'pane-1', tab: sideChatTab })
    strictEqual(actions.length, 1)
    strictEqual(actions[0]!.danger, true)
    deepStrictEqual(resolve({ sessionId: 'session-1', paneId: 'pane-1', tab: forkTab }), [])
    deepStrictEqual(resolve({ sessionId: 'session-1', paneId: 'pane-1', tab: { ...sideChatTab, kind: 'files' } }), [])
  })

  it('deletes on the Host first, then closes the tab and confirms', async () => {
    const menu = harness.menus.find(entry => entry.id === 'sidechat.delete')!
    const actions = (menu.resolve as (target: unknown) => Array<{ run: () => Promise<void> }>)({
      sessionId: 'session-1', paneId: 'pane-1', tab: sideChatTab,
    })
    harness.calls.length = 0
    await actions[0]!.run()
    deepStrictEqual(harness.calls, [{ endpoint: 'sidechat/remove', args: { agentId: 'session-1', childSessionId: 'child-side' } }])
    deepStrictEqual(harness.closed, ['tab-1'])
    deepStrictEqual(harness.notices, ['notify.deleted'])
  })
})
