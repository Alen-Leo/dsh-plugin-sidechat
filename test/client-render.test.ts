/**
 * The React components of the browser bundle, rendered with real React and
 * driven through their props: the start panel's states and submit path, the
 * header utility's visibility, and the localized tab title.
 * @module dsh-plugin-sidechat/tests/client-render
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import * as React from 'react'
import { forkTab, loadClient, sideChatTab, type ClientHarness, type TestTab } from './client-harness.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Outcome = ClientHarness['rpcResult']
const t = (key: string, params?: Record<string, unknown>) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`)
const mount = async (component: React.ComponentType<never>, props: Record<string, unknown>) => {
  let renderer!: ReactTestRenderer
  await act(async () => {
    renderer = create(React.createElement(component as React.ComponentType<Record<string, unknown>>, props))
  })
  return renderer
}

/** One mounted start panel with its recorded effects. */
interface Panel {
  readonly renderer: ReactTestRenderer
  readonly harness: ClientHarness
  readonly created: string[]
  /** Model selection sent with each create call (undefined = inherit the parent). */
  readonly selections: unknown[]
  /** Permission preset sent with each create call (undefined = mirror the parent). */
  readonly presets: unknown[]
  /** Whether each create call inherits the parent's context. */
  readonly inherits: unknown[]
  readonly opened: Array<{ address: string, options: unknown }>
  readonly textarea: ReactTestInstance
  readonly button: ReactTestInstance
}

/** The session projections a start panel reads read-only, as the composer meter does. */
interface Projections {
  contextPressure?: { pressureTokens?: number, projectedTokens?: number, contextWindow?: number }
  permissions?: { currentValue: string }
  modelSelection?: { lastUsed?: unknown, next?: unknown }
}

/** Address a start panel is opened at when its tab is the page occurrence. */
const PAGE_ADDRESS = 'dsh-resource://page/sidechat'

async function mountPanel(options: {
  session?: { blank?: boolean, awaitingFirstTurn?: boolean }
  create?: (text: string, selection?: unknown) => Promise<Outcome>
  harness?: ClientHarness
  projections?: Projections
  /** Preset display names the process catalog would report, by value. */
  presetNames?: Map<string, string>
  /** Presets the panel may start a conversation on. */
  presetOptions?: Array<{ value: string, name: string }>
  /** Record whether the panel asked for the catalog once. */
  loads?: { count: number }
  /** The occurrence's address: where quotes for this panel are filed. */
  contentId?: string
  /** The process model catalog the panel reads names from. */
  models?: Map<string, unknown>
} = {}): Promise<Panel> {
  const harness = options.harness ?? await loadClient()
  const created: string[] = []
  const selections: unknown[] = []
  const presets: unknown[] = []
  const inherits: unknown[] = []
  const opened: Array<{ address: string, options: unknown }> = []
  const presetNames = options.presetNames ?? new Map<string, string>()
  const renderer = await mount(harness.components.get('sidebar.right.pane.tab')!, {
    sessionId: 'session-1',
    useSession: (selector: (snapshot: object) => unknown) => selector({ blank: false, awaitingFirstTurn: false, ...options.session }),
    useProjection: (key: keyof Projections) => (options.projections ?? {})[key],
    usePermissionCatalog: (selector: (state: { names: Map<string, string>, options: Array<{ value: string, name: string }> }) => unknown) => selector({
      names: presetNames,
      options: options.presetOptions ?? [],
    }),
    loadPermissions: () => {
      if (options.loads !== undefined) options.loads.count += 1
    },
    useModels: (selector: (models: Map<string, unknown>) => unknown) => selector(options.models ?? new Map()),
    loadModels: () => {},
    useTabInfo: () => ({
      tab: {
        visible: true,
        contentId: options.contentId ?? PAGE_ADDRESS,
        actions: { openResource: (address: string, options: unknown) => { opened.push({ address, options }) } },
      },
    }),
    t,
    create: async (text: string, selection?: unknown, preset?: unknown, inherit?: unknown) => {
      created.push(text)
      selections.push(selection)
      presets.push(preset)
      inherits.push(inherit)
      return options.create === undefined ? harness.rpcResult : options.create(text, selection)
    },
  })
  const textarea = () => renderer.root.findByType('textarea')
  const button = () => renderer.root.findByProps({ className: 'dsh-sidechat-send' })
  return {
    renderer, harness, created, selections, presets, inherits, opened,
    get textarea() { return textarea() },
    get button() { return button() },
  }
}

/** The quote cards the start panel shows, in order. */
const quoteCards = (panel: Panel) => panel.renderer.root.findAllByProps({ 'data-quote-preview': '' })

const type = (panel: Panel, value: string) => act(async () => { panel.textarea.props.onChange({ target: { value } }) })
const clickSend = (panel: Panel) => act(async () => { await panel.button.props.onClick() })
const press = (panel: Panel, key: string, shiftKey: boolean) => act(async () => {
  panel.textarea.props.onKeyDown({ key, shiftKey, nativeEvent: { isComposing: false }, preventDefault: () => {} })
})
const alertText = (panel: Panel) => panel.renderer.root.findByProps({ role: 'alert' }).children.join('')

describe('start panel', () => {
  it('explains itself briefly and keeps the button disabled until there is a message', async () => {
    const panel = await mountPanel()
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-hint' }).children.join(''), 'start.hint')
    strictEqual(panel.button.props.disabled, true)
    strictEqual(panel.renderer.root.findAllByProps({ role: 'status' }).length, 0)
  })

  it('says up front that a session without a completed turn has no context to inherit', async () => {
    const panel = await mountPanel({ session: { awaitingFirstTurn: true } })
    strictEqual(panel.renderer.root.findByProps({ role: 'status' }).children.join(''), 'start.no-context')
    strictEqual(panel.textarea.props.disabled, true)
    strictEqual(panel.button.props.disabled, true)
  })

  it('starts on an inherited context and only a blank one needs no parent turn', async () => {
    const inherited = await mountPanel({ session: { awaitingFirstTurn: true } })
    strictEqual(inherited.button.props.disabled, true)
    // A blank conversation can start without any completed parent turn.
    const harness = inherited.harness
    const blank = await mountPanel({ harness, session: { awaitingFirstTurn: true } })
    await act(async () => { blank.renderer.root.findByProps({ className: 'dsh-sidechat-contextchip' }).props.onClick() })
    await act(async () => { blank.renderer.root.findByProps({ 'data-menu-item': 'blank' }).props.onClick() })
    strictEqual(blank.textarea.props.disabled, false)
    strictEqual(blank.renderer.root.findAllByProps({ role: 'status' }).length, 0)
    await type(blank, 'no context needed')
    strictEqual(blank.button.props.disabled, false)
    await clickSend(blank)
    deepStrictEqual(blank.inherits, [false])
    deepStrictEqual(blank.created, ['no context needed'])
    // The default is inheritance, sent explicitly.
    const plain = await mountPanel()
    await type(plain, 'hi')
    await clickSend(plain)
    deepStrictEqual(plain.inherits, [true])
  })

  it('creates the side conversation with the trimmed message and opens it in place', async () => {
    const panel = await mountPanel()
    await type(panel, '  Why exclude the open turn? ')
    strictEqual(panel.button.props.disabled, false)
    await clickSend(panel)
    deepStrictEqual(panel.created, ['Why exclude the open turn?'])
    strictEqual(panel.opened.length, 1)
    strictEqual(panel.opened[0]!.address, 'dsh-resource://subagentchat/session/child-side?parent=session-1&mode=continuable')
    deepStrictEqual(panel.opened[0]!.options, { replaceTab: true })
  })

  it('locks the draft and shows progress while the Host creates the conversation', async () => {
    let release!: (outcome: Outcome) => void
    const panel = await mountPanel({ create: () => new Promise<Outcome>((resolve) => { release = resolve }) })
    await type(panel, 'slow')
    let submission!: Promise<void>
    await act(async () => {
      submission = Promise.resolve(panel.button.props.onClick())
      await Promise.resolve()
    })
    strictEqual(panel.button.props['aria-busy'], 'true')
    strictEqual(panel.button.props['aria-label'], 'start.creating')
    strictEqual(panel.renderer.root.findAllByProps({ className: 'dsh-sidechat-spin' }).length, 1)
    strictEqual(panel.textarea.props.readOnly, true)
    strictEqual(panel.button.props.disabled, true)
    release({ ok: true, value: { childSessionId: 'child-side' } })
    await act(async () => { await submission })
    strictEqual(panel.opened.length, 1)
  })

  it('sends with the composer\'s arrow, beside the inherited permission and context', async () => {
    const loads = { count: 0 }
    const panel = await mountPanel({
      loads,
      projections: { contextPressure: { pressureTokens: 30_000, contextWindow: 200_000 }, permissions: { currentValue: 'workspace-write' } },
    })
    // The arrow control carries no label text, only its accessible name.
    strictEqual(panel.renderer.root.findAllByProps({ className: 'dsh-sidechat-send-glyph' }).length, 1)
    strictEqual(panel.button.props['aria-label'], 'start.send')
    // The permission chip reads the parent's preset with the composer's wording and glyph.
    const chip = panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission' })
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission-label' }).children.join(''), 'preset.workspaceWrite')
    strictEqual(chip.props['aria-label'], 'permission.pick:{"name":"preset.workspaceWrite"}')
    strictEqual(panel.renderer.root.findAllByProps({ 'data-glyph': 'workspace-write' }).length, 1)
    // The context reading matches the composer meter: 30k of a 200k window.
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-context' }).props['aria-label'], 'context.inherited:{"percent":"15"}')
    strictEqual(panel.renderer.root.findAllByProps({ className: 'dsh-sidechat-ring-fill' }).length, 1)
    strictEqual(loads.count, 1)
  })

  it('starts on the main session\'s model and sends the model picked in the panel', async () => {
    const route = (id: string, efforts: Array<{ id: string, name: string }> = []) =>
      ({ provider: 'prov', id, name: id === 'deep' ? 'Deep' : 'Fast', providerName: 'Prov', efforts })
    const panel = await mountPanel({
      projections: { modelSelection: { next: { provider: 'prov', model: 'deep', reasoningEffort: 'high' } } },
      models: new Map([['prov/deep', route('deep', [{ id: 'high', name: 'High' }])], ['prov/fast', route('fast')]]),
    })
    // The inherited route is what the panel shows before the first message.
    const label = () => panel.renderer.root.findByProps({ className: 'dsh-sidechat-model-label' }).children.join('')
    const effort = () => panel.renderer.root.findByProps({ className: 'dsh-sidechat-effort-label' }).children.join('')
    const trigger = () => panel.renderer.root.findByProps({ className: 'dsh-sidechat-model-trigger' })
    strictEqual(label(), 'Deep')
    strictEqual(effort(), 'High')
    // The menu mirrors the composer's: a Model row and a Reasoning level row.
    await act(async () => { trigger().props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'model' }).props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'prov/fast' }).props.onClick() })
    strictEqual(label(), 'Fast')
    await act(async () => { trigger().props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'model' }).props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'prov/deep' }).props.onClick() })
    await act(async () => { trigger().props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'effort' }).props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'high' }).props.onClick() })
    strictEqual(effort(), 'High')
    await type(panel, 'hello')
    await clickSend(panel)
    deepStrictEqual(panel.created, ['hello'])
    deepStrictEqual(panel.selections, [{ provider: 'prov', model: 'deep', reasoningEffort: 'high' }])
  })

  it('sends the parent\'s current route when nothing is picked, and no route without one', async () => {
    const panel = await mountPanel({
      projections: { modelSelection: { next: { provider: 'prov', model: 'deep' } } },
      models: new Map([['prov/deep', { provider: 'prov', id: 'deep', name: 'Deep', providerName: 'Prov', efforts: [] }]]),
    })
    await type(panel, 'hi')
    await clickSend(panel)
    // The parent's latest route is sent explicitly: a pending switch on the
    // parent would otherwise be missed by the runtime's own inheritance.
    deepStrictEqual(panel.selections, [{ provider: 'prov', model: 'deep' }])
    const bare = await mountPanel()
    await type(bare, 'hi')
    await clickSend(bare)
    deepStrictEqual(bare.selections, [undefined])
  })

  it('starts on the main session\'s permission unless another one is picked here', async () => {
    const panel = await mountPanel({
      projections: { permissions: { currentValue: 'workspace-write' } },
      presetNames: new Map([['workspace-write', 'Workspace Write'], ['danger-full-access', 'Full access']]),
      presetOptions: [{ value: 'workspace-write', name: 'Workspace Write' }, { value: 'danger-full-access', name: 'Full access' }],
    })
    const chip = () => panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission' })
    // The inherited preset is what the chip shows first.
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission-label' }).children.join(''), 'preset.workspaceWrite')
    await act(async () => { chip().props.onClick() })
    await act(async () => { panel.renderer.root.findByProps({ 'data-menu-item': 'danger-full-access' }).props.onClick() })
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission-label' }).children.join(''), 'preset.fullAccess')
    await type(panel, 'hi')
    await clickSend(panel)
    deepStrictEqual(panel.selections, [undefined])
    deepStrictEqual(panel.presets, ['danger-full-access'])
  })

  it('labels a preset the deployment renamed with its own name and no glyph', async () => {
    const panel = await mountPanel({
      projections: { permissions: { currentValue: 'acme-locked' } },
      presetNames: new Map([['acme-locked', 'Acme Locked']]),
    })
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-permission-label' }).children.join(''), 'Acme Locked')
    strictEqual(panel.renderer.root.findAllByProps({ 'data-glyph': 'acme-locked' }).length, 0)
  })

  it('falls back to the derived value when the catalog has no name, and shows no readings without projections', async () => {
    const derived = await mountPanel({ projections: { permissions: { currentValue: 'custom' } } })
    strictEqual(derived.renderer.root.findByProps({ className: 'dsh-sidechat-permission-label' }).children.join(''), 'Custom')
    const bare = await mountPanel()
    strictEqual(bare.renderer.root.findAllByProps({ className: 'dsh-sidechat-permission' }).length, 0)
    strictEqual(bare.renderer.root.findAllByProps({ className: 'dsh-sidechat-context' }).length, 0)
  })

  it('sends on Enter but keeps Shift+Enter for a new line', async () => {
    const panel = await mountPanel()
    await type(panel, 'second message')
    await press(panel, 'Enter', true)
    deepStrictEqual(panel.created, [])
    await press(panel, 'Enter', false)
    deepStrictEqual(panel.created, ['second message'])
  })

  it('shows the Host failure in place instead of opening anything', async () => {
    const panel = await mountPanel()
    panel.harness.rpcResult = { ok: false, error: { code: 'sidechat/no-context', message: 'x' } }
    await type(panel, 'third')
    await clickSend(panel)
    strictEqual(alertText(panel), 'error.no-context')
    strictEqual(panel.opened.length, 0)
  })

  it('shows any other failure with the Host message', async () => {
    const panel = await mountPanel()
    panel.harness.rpcResult = { ok: false, error: { code: 'gateway/internal', message: 'boom' } }
    await type(panel, 'fourth')
    await clickSend(panel)
    strictEqual(alertText(panel), 'error.generic:{"message":"boom"}')
  })

  it('recovers from a carrier failure and lets the user retry', async () => {
    let fail = true
    const panel = await mountPanel({
      create: async () => {
        if (fail) throw new Error('transport failure')
        return { ok: true, value: { childSessionId: 'child-side' } }
      },
    })
    await type(panel, 'fifth')
    await clickSend(panel)
    strictEqual(alertText(panel), 'error.generic:{"message":"transport failure"}')
    strictEqual(panel.button.props.disabled, false)
    fail = false
    await clickSend(panel)
    strictEqual(panel.opened.length, 1)
  })
})

describe('header utility', () => {
  const mountHeader = async (subagent: unknown, opened: string[]) => {
    const harness = await loadClient()
    return mount(harness.components.get('conversation.session.header.utilities')!, {
      useSession: (selector: (snapshot: { subagent: unknown }) => unknown) => selector({ subagent }),
      t,
      openStart: () => { opened.push('open') },
    })
  }

  it('opens the start panel of the on-screen session from an icon-only button', async () => {
    const opened: string[] = []
    const renderer = await mountHeader(null, opened)
    const button = renderer.root.findByType('button')
    strictEqual(button.props['aria-label'], 'header.label')
    await act(async () => { button.props.onClick() })
    deepStrictEqual(opened, ['open'])
  })

  it('stays out of subagent children', async () => {
    const renderer = await mountHeader({ address: { mode: 'continuable' } }, [])
    strictEqual(renderer.toJSON(), null)
  })
})

describe('tab title', () => {
  const title = async (tab: TestTab) => {
    const harness = await loadClient()
    const registration = harness.registrations.find(entry => entry.name === 'sidebar.right.pane.tab.title')!
    const injected = (registration.inject as () => { labelOf: (address: string) => string | undefined })()
    const renderer = await mount(harness.components.get('sidebar.right.pane.tab.title')!, {
      useTabInfo: () => ({ tab: { ...tab, title: 'captured title', visible: true } }),
      t,
      labelOf: injected.labelOf,
    })
    return renderer.toJSON()
  }

  it('titles a side conversation in the UI language, without its first message', async () => {
    strictEqual(JSON.stringify(await title(sideChatTab)), '"tab.title"')
  })

  it('keeps the captured title for any other subagent conversation', async () => {
    strictEqual(JSON.stringify(await title(forkTab)), '"captured title"')
  })
})

describe('text-selection popup', () => {
  type Session = { removed?: boolean, subagent?: null | { address: { mode: string } } }

  /** One mounted popup over `harness`, with its surface verbs and composer action recorded. */
  async function mountPopup(
    harness: ClientHarness,
    options: { session?: Session, selected?: string | null, accepts?: boolean } = {},
  ) {
    const verbs: string[] = []
    const quotes: string[] = []
    const injected = (harness.registrations.find(entry => entry.name === 'conversation.chat.text-interaction')!.inject as () => { openSideChat: (sessionId: string, text: string) => void })()
    const renderer = await mount(harness.components.get('conversation.chat.text-interaction')!, {
      sessionId: 'session-1',
      useSession: (selector: (snapshot: Session) => unknown) => selector({ removed: false, subagent: null, ...options.session }),
      readText: () => options.selected === undefined ? 'the answer is 42' : options.selected,
      dismiss: () => { verbs.push('dismiss') },
      clearSelection: () => { verbs.push('clearSelection') },
      inputActions: { insertQuote: (text: string) => { quotes.push(text); return options.accepts ?? true } },
      openSideChat: (sessionId: string, text: string) => { injected.openSideChat(sessionId, text) },
      t,
    })
    const actions = () => renderer.root.findAllByType('button')
    const click = async (index: number) => { await act(async () => { actions()[index]!.props.onClick() }) }
    return { renderer, verbs, quotes, actions, click }
  }

  it('offers both actions in place of the shipped Quote action, as one pill', async () => {
    const popup = await mountPopup(await loadClient())
    deepStrictEqual(popup.actions().map(button => button.children.join('')), ['quote.add', 'quote.sidechat'])
    strictEqual(popup.renderer.root.findAllByProps({ className: 'dsh-sidechat-quote' }).length, 1)
    strictEqual(popup.renderer.root.findAllByProps({ className: 'dsh-sidechat-quote-divider' }).length, 1)
  })

  it('offers no side-chat action inside a subagent conversation', async () => {
    const popup = await mountPopup(await loadClient(), { session: { subagent: { address: { mode: 'continuable' } } } })
    deepStrictEqual(popup.actions().map(button => button.children.join('')), ['quote.add'])
    strictEqual(popup.renderer.root.findAllByProps({ className: 'dsh-sidechat-quote-divider' }).length, 0)
  })

  it('quotes into this conversation as the shipped action did, then clears the selection and dismisses', async () => {
    const popup = await mountPopup(await loadClient())
    await popup.click(0)
    deepStrictEqual(popup.quotes, ['the answer is 42'])
    deepStrictEqual(popup.verbs, ['clearSelection', 'dismiss'])
  })

  it('keeps the selection and the surface when the composer refuses the quote', async () => {
    const popup = await mountPopup(await loadClient(), { accepts: false })
    await popup.click(0)
    deepStrictEqual(popup.verbs, [])
  })

  it('only dismisses when the selection is gone', async () => {
    const popup = await mountPopup(await loadClient(), { selected: null })
    await popup.click(1)
    deepStrictEqual(popup.verbs, ['dismiss'])
    deepStrictEqual(popup.renderer.root.findAllByType('button').length, 2)
  })

  it('hides, and dismisses the surface, where the shipped action hid', async () => {
    const harness = await loadClient()
    for (const session of [{ removed: true }, { subagent: { address: { mode: 'one-shot' } } }, { subagent: { address: { mode: 'unknown' } } }]) {
      const popup = await mountPopup(harness, { session })
      strictEqual(popup.renderer.toJSON(), null)
      deepStrictEqual(popup.verbs, ['dismiss'])
    }
  })

  it('opens a fresh start-panel occurrence with the selection as its quote card', async () => {
    const harness = await loadClient()
    const popup = await mountPopup(harness)
    await popup.click(1)
    // A page would be revealed instead of opened; the quote needs its own occurrence.
    deepStrictEqual(harness.opened, [])
    strictEqual(harness.openedResources.length, 1)
    const address = harness.openedResources[0]!.address
    strictEqual(address.startsWith('dsh-resource://sidechat/open/'), true)
    deepStrictEqual(harness.openedResources[0]!.options, { kind: 'sidechat', revealIfOpened: false })
    deepStrictEqual(popup.verbs, ['clearSelection', 'dismiss'])
    const panel = await mountPanel({ harness, contentId: address })
    await type(panel, 'earlier draft')
    deepStrictEqual(quoteCards(panel).map(card => card.props['data-quote-text']), ['the answer is 42'])
    strictEqual(panel.textarea.props.value, 'earlier draft')
    await clickSend(panel)
    deepStrictEqual(panel.created, ['> the answer is 42\n\nearlier draft'])
    // Taken once: nothing stays filed for a panel mounted at the same address.
    strictEqual(quoteCards(await mountPanel({ harness, contentId: address })).length, 0)
  })

  it('keeps a multi-line selection in one card and sends the composer\'s blockquote', async () => {
    const harness = await loadClient()
    const popup = await mountPopup(harness, { selected: 'first\r\nsecond\n\nthird' })
    await popup.click(1)
    const panel = await mountPanel({ harness, contentId: harness.openedResources[0]!.address })
    deepStrictEqual(quoteCards(panel).map(card => card.props['data-quote-text']), ['first\r\nsecond\n\nthird'])
    await clickSend(panel)
    deepStrictEqual(panel.created, ['> first\n> second\n> \n> third'])
  })

  it('joins several quotes in order in the start panel already showing', async () => {
    const harness = await loadClient()
    // The panel is the Sidebar's open page: quoting again builds the same conversation.
    harness.open.tab = { id: 'tab-panel', kind: 'sidechat', contentId: PAGE_ADDRESS }
    const panel = await mountPanel({ harness, contentId: PAGE_ADDRESS })
    await mountPopup(harness, { selected: 'alpha' }).then(popup => popup.click(1))
    await mountPopup(harness, { selected: 'beta' }).then(popup => popup.click(1))
    strictEqual(harness.openedResources.length, 0)
    strictEqual(quoteCards(panel).length, 2)
    await type(panel, 'why?')
    await clickSend(panel)
    deepStrictEqual(panel.created, ['> alpha\n\n> beta\n\nwhy?'])
  })

  it('quotes into the side conversation the Sidebar currently shows, without opening a panel', async () => {
    const harness = await loadClient()
    harness.open.tab = sideChatTab
    const popup = await mountPopup(harness)
    await popup.click(1)
    deepStrictEqual(harness.quotes, ['the answer is 42'])
    deepStrictEqual(harness.opened, [])
    deepStrictEqual(harness.openedResources, [])
    deepStrictEqual(popup.verbs, ['clearSelection', 'dismiss'])
  })

  it('expands a collapsed Sidebar before quoting into the open side conversation', async () => {
    const harness = await loadClient()
    harness.open.tab = sideChatTab
    harness.open.expanded = false
    const popup = await mountPopup(harness)
    await popup.click(1)
    deepStrictEqual(harness.toggled, ['expand'])
    deepStrictEqual(harness.quotes, ['the answer is 42'])
  })

  it('opens a new side conversation when the open page is a file view', async () => {
    const harness = await loadClient()
    harness.open.tab = { id: 'tab-file', kind: 'files', contentId: 'dsh-resource://file/session/x/a.md' }
    const popup = await mountPopup(harness)
    await popup.click(1)
    deepStrictEqual(harness.quotes, [])
    deepStrictEqual(harness.opened, [])
    strictEqual(harness.openedResources.length, 1)
    deepStrictEqual(
      quoteCards(await mountPanel({ harness, contentId: harness.openedResources[0]!.address })).map(card => card.props['data-quote-text']),
      ['the answer is 42'],
    )
  })

  it('opens a new side conversation when the open page is another subagent\'s chat', async () => {
    const harness = await loadClient()
    harness.open.tab = forkTab
    const popup = await mountPopup(harness)
    await popup.click(1)
    deepStrictEqual(harness.quotes, [])
    deepStrictEqual(harness.opened, [])
    strictEqual(harness.openedResources.length, 1)
  })

  it('falls back to the start panel when the open side conversation refuses the quote', async () => {
    const harness = await loadClient()
    harness.open.tab = sideChatTab
    harness.open.acceptsQuote = false
    const popup = await mountPopup(harness)
    await popup.click(1)
    deepStrictEqual(harness.quotes, [])
    deepStrictEqual(harness.opened, [])
    strictEqual(harness.openedResources.length, 1)
    strictEqual(quoteCards(await mountPanel({ harness, contentId: harness.openedResources[0]!.address })).length, 1)
  })

  it('removes a quote card without touching the question', async () => {
    const harness = await loadClient()
    await mountPopup(harness).then(popup => popup.click(1))
    const panel = await mountPanel({ harness, contentId: harness.openedResources[0]!.address })
    await type(panel, 'keep me')
    strictEqual(quoteCards(panel).length, 1)
    await act(async () => { panel.renderer.root.findByProps({ 'data-remove-quote': '' }).props.onClick() })
    strictEqual(quoteCards(panel).length, 0)
    strictEqual(panel.textarea.props.value, 'keep me')
    await clickSend(panel)
    deepStrictEqual(panel.created, ['keep me'])
  })
})

describe('model chip', () => {
  type Route = {
    provider: string
    id: string
    name: string
    providerName: string
    efforts: Array<{ id: string, name: string }>
  }
  const CATALOG = new Map<string, Route>([
    ['prov/fast', { provider: 'prov', id: 'fast', name: 'Fast', providerName: 'Prov', efforts: [] }],
    ['prov/deep', { provider: 'prov', id: 'deep', name: 'Deep', providerName: 'Prov', efforts: [{ id: 'high', name: 'High' }] }],
  ])
  const projection = (selection: unknown) => ({ lastUsed: selection, next: selection })

  /** One mounted chip over `harness`, with its picks and notices recorded. */
  async function mountChip(harness: ClientHarness, over: Record<string, unknown> = {}) {
    const picks: unknown[] = []
    const notices: Array<{ text: string, success: boolean }> = []
    const renderer = await mount(harness.components.get('conversation.input.right')!, {
      sessionId: 'child-side',
      useProjection: (key: string) => (key === 'modelSelection' ? projection({ provider: 'prov', model: 'deep', reasoningEffort: 'high' }) : undefined),
      useModels: (selector: (models: Map<string, Route>) => unknown) => selector(CATALOG),
      loadModels: () => {},
      selectModel: async (selection: unknown) => { picks.push(selection) },
      isSideChat: () => true,
      notify: (text: string, success: boolean) => { notices.push({ text, success }) },
      t,
      ...over,
    })
    const button = (className: string) => renderer.root.findByProps({ className })
    return { renderer, picks, notices, button }
  }

  it('shows the route and its reasoning, and switches the model alone or with effort', async () => {
    const chip = await mountChip(await loadClient())
    strictEqual(chip.renderer.root.findByProps({ className: 'dsh-sidechat-model-label' }).children.join(''), 'Deep')
    strictEqual(chip.renderer.root.findByProps({ className: 'dsh-sidechat-effort-label' }).children.join(''), 'High')
    // Root menu: the composer's two rows; each drills into its list.
    await act(async () => { chip.button('dsh-sidechat-model-trigger').props.onClick() })
    strictEqual(chip.renderer.root.findAllByProps({ 'data-menu-item': 'model' }).length, 1)
    strictEqual(chip.renderer.root.findAllByProps({ 'data-menu-item': 'effort' }).length, 1)
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'model' }).props.onClick() })
    const rows = chip.renderer.root.findAllByProps({ 'data-menu-item': 'prov/fast' })
    strictEqual(rows.length, 1)
    await act(async () => { rows[0]!.props.onClick() })
    deepStrictEqual(chip.picks, [{ provider: 'prov', model: 'fast' }])
    // Reasoning pane: back row, the default, and each effort.
    await act(async () => { chip.button('dsh-sidechat-model-trigger').props.onClick() })
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'effort' }).props.onClick() })
    strictEqual(chip.renderer.root.findAllByProps({ 'data-menu-item': 'back' }).length, 1)
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'high' }).props.onClick() })
    await act(async () => { chip.button('dsh-sidechat-model-trigger').props.onClick() })
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'effort' }).props.onClick() })
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': '' }).props.onClick() })
    deepStrictEqual(chip.picks.slice(1), [
      { provider: 'prov', model: 'deep', reasoningEffort: 'high' },
      { provider: 'prov', model: 'deep' },
    ])
  })

  it('reports a failed switch instead of silently dropping it', async () => {
    const chip = await mountChip(await loadClient(), {
      selectModel: async () => { throw new Error('route gone') },
    })
    await act(async () => { chip.button('dsh-sidechat-model-trigger').props.onClick() })
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'model' }).props.onClick() })
    await act(async () => { chip.renderer.root.findByProps({ 'data-menu-item': 'prov/fast' }).props.onClick() })
    strictEqual(chip.notices.length, 1)
    strictEqual(chip.notices[0]!.text, 'model.failure:{"message":"route gone"}')
    strictEqual(chip.notices[0]!.success, false)
  })

  it('renders nothing off a side conversation, and nothing before the session has a route', async () => {
    const offChat = await mountChip(await loadClient(), { isSideChat: () => false })
    strictEqual(offChat.renderer.toJSON(), null)
    const noRoute = await mountChip(await loadClient(), {
      useProjection: () => ({ lastUsed: null, next: null }),
    })
    strictEqual(noRoute.renderer.toJSON(), null)
  })
})
