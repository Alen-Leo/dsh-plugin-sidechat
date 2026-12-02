/**
 * Browser-half wiring against a recording Client context, with a fresh
 * context per test: the bundle's registrations, the close handler's Host
 * call, and the tab-menu action's visibility, position, and two-step deletion.
 * @module dsh-plugin-sidechat/tests/client
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { afterEach, describe, it } from 'node:test'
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

describe('side conversation identity', () => {
  it('offers its model chip only on an addressed side conversation, never on a session forked from one', async () => {
    const harness = await loadClient()
    const registration = harness.registrations.find(entry => entry.name === 'conversation.input.right')!
    const { isSideChat } = (registration.inject as (sessionId: string) => { isSideChat: (id: string) => boolean })('child-side')
    strictEqual(isSideChat('child-side'), true)
    // Another backend's child is not a side conversation.
    strictEqual(isSideChat('child-fork'), false)
    // A fork copies the side conversation's log, so its label still reads
    // "Side chat", but it is an ordinary session with no parent address: the
    // shipped model selector serves it, and a second entry here would double it.
    strictEqual(isSideChat('child-side-fork'), false)
    strictEqual(isSideChat('session-1'), false)
  })
})

describe('+ menu image action', () => {
  /** The least element the picker and the style effect need from `document`. */
  interface FakeElement {
    readonly tag: string
    setAttribute: () => void
    textContent: string
    remove: () => void
    isConnected: boolean
    type: string
    accept: string
    multiple: boolean
    hidden: boolean
    value: string
    files: File[]
    clicks: number
    onchange?: () => void
    click: () => void
  }

  /** Install a fake `document`; every element it creates is returned in creation order. */
  function installDocument(): FakeElement[] {
    const created: FakeElement[] = []
    Object.assign(globalThis, {
      document: {
        createElement: (tag: string) => {
          const element: FakeElement = {
            tag, setAttribute: () => {}, textContent: '', remove: () => {}, isConnected: true,
            type: '', accept: '', multiple: false, hidden: false, value: '', files: [], clicks: 0,
            click: () => { element.clicks += 1 },
          }
          created.push(element)
          return element
        },
        head: { append: () => {} },
        body: { append: () => {} },
      },
    })
    return created
  }

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document
  })

  /** The bundle's image contribution over `harness`. */
  function imageAction(harness: Awaited<ReturnType<typeof loadClient>>) {
    const contribution = harness.contributions.find(entry => entry.name === 'sidechat-image')
    strictEqual((contribution?.ui as { kind?: string } | undefined)?.kind, 'action')
    return contribution as unknown as {
      label: () => string
      description: () => string
      icon: unknown
      available: (session: { sessionId: string }) => boolean
      ui: { run: (session: { sessionId: string }) => void }
    }
  }

  const file = (type: string, name: string): File => ({ type, name } as unknown as File)

  it('contributes "Add image" to the + menu, offered on a side conversation only', async () => {
    const action = imageAction(await loadClient())
    strictEqual(action.label(), 'image.add')
    strictEqual(typeof action.description(), 'string')
    strictEqual(typeof action.icon, 'function')
    strictEqual(action.available({ sessionId: 'child-side' }), true)
    // Not on the main session, another backend's child, or a fork of a side
    // conversation: the shipped file action already serves ordinary sessions.
    strictEqual(action.available({ sessionId: 'session-1' }), false)
    strictEqual(action.available({ sessionId: 'child-fork' }), false)
    strictEqual(action.available({ sessionId: 'child-side-fork' }), false)
  })

  it('registers nothing when the deployment has no command surface', async () => {
    const harness = await loadClient({ without: ['commandUi'] })
    deepStrictEqual(harness.contributions, [])
    // The rest of the bundle still applied.
    strictEqual(harness.components.has('conversation.input.right'), true)
  })

  it('files picked images into the side conversation\'s composer as inline drafts', async () => {
    const created = installDocument()
    const harness = await loadClient()
    imageAction(harness).ui.run({ sessionId: 'child-side' })

    const picker = created.find(element => element.tag === 'input')!
    strictEqual(picker.accept, 'image/*')
    strictEqual(picker.multiple, true)
    strictEqual(picker.clicks, 1)
    const png = file('image/png', 'shot.png')
    picker.files = [png]
    picker.onchange!()

    // No upload: a side conversation's images travel inline with the prompt,
    // and the composer prunes ids it cannot resolve, so they register with the
    // conversation's own draft registry before they enter the input machine.
    deepStrictEqual(harness.drafts, [{ sessionId: 'child-side', files: [png], uploadImages: false }])
    deepStrictEqual(harness.attachments, [{ ids: ['draft-1'], accepted: true }])
    deepStrictEqual(harness.released, [])
    deepStrictEqual(harness.notices, [])
    // The picker is reused, and its value reset so the same file can be picked again.
    imageAction(harness).ui.run({ sessionId: 'child-side' })
    strictEqual(created.filter(element => element.tag === 'input').length, 1)
    strictEqual(picker.clicks, 2)
    strictEqual(picker.value, '')
  })

  it('drops any other file with a notice, before it reaches the draft', async () => {
    const created = installDocument()
    const harness = await loadClient()
    imageAction(harness).ui.run({ sessionId: 'child-side' })
    const picker = created.find(element => element.tag === 'input')!

    picker.files = [file('image/webp', 'a.webp'), file('application/pdf', 'paper.pdf')]
    picker.onchange!()
    // The runtime refuses a generic file on a subagent continuation.
    deepStrictEqual(harness.drafts.map(draft => draft.files.map(picked => picked.name)), [['a.webp']])
    picker.files = [file('application/pdf', 'paper.pdf')]
    picker.onchange!()
    deepStrictEqual(harness.drafts.map(draft => draft.files.map(picked => picked.name)), [['a.webp']])
    deepStrictEqual(harness.notices.map(notice => notice.text), ['image.onlyImages', 'image.onlyImages'])
    for (const notice of harness.notices) strictEqual(notice.success, false)
  })

  it('gives the drafts back while the composer is mid-submission, with a notice', async () => {
    const created = installDocument()
    const harness = await loadClient()
    harness.composer.acceptsAttachments = false
    imageAction(harness).ui.run({ sessionId: 'child-side' })
    const picker = created.find(element => element.tag === 'input')!
    picker.files = [file('image/png', 'shot.png')]
    picker.onchange!()

    deepStrictEqual(harness.attachments, [{ ids: ['draft-1'], accepted: false }])
    // Refused ids never enter the draft, so their previews are released at once.
    deepStrictEqual(harness.released.map(list => (list as Array<{ id: string }>).map(draft => draft.id)), [['draft-1']])
    deepStrictEqual(harness.notices.map(notice => notice.text), ['image.busy'])
  })

  /** Pick `files` through the bundle's picker over `created`. */
  async function pick(created: FakeElement[], harness: Awaited<ReturnType<typeof loadClient>>, ...files: File[]) {
    imageAction(harness).ui.run({ sessionId: 'child-side' })
    const picker = created.find(element => element.tag === 'input')!
    picker.files = files
    picker.onchange!()
    return picker
  }

  it('reports a failure, releasing the drafts, when the session has no composer to take them', async () => {
    const created = installDocument()
    const harness = await loadClient()
    const input = (harness.conversation as { input: { for: (scope: unknown) => unknown } }).input
    input.for = () => { throw new Error('no input shell') }
    await pick(created, harness, file('image/png', 'shot.png'))
    deepStrictEqual(harness.released.map(list => (list as Array<{ id: string }>).map(draft => draft.id)), [['draft-1']])
    deepStrictEqual(harness.notices.map(notice => notice.text), ['image.failure'])
  })

  it('reports a failure when the conversation service cannot register drafts', async () => {
    const created = installDocument()
    const harness = await loadClient()
    delete harness.conversation.createDrafts
    await pick(created, harness, file('image/png', 'shot.png'))
    deepStrictEqual(harness.drafts, [])
    deepStrictEqual(harness.notices.map(notice => notice.text), ['image.failure'])
  })
})
