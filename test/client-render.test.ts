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
  readonly opened: Array<{ address: string, options: unknown }>
  readonly textarea: ReactTestInstance
  readonly button: ReactTestInstance
}

async function mountPanel(options: {
  session?: { blank?: boolean, awaitingFirstTurn?: boolean }
  create?: (text: string) => Promise<Outcome>
} = {}): Promise<Panel> {
  const harness = await loadClient()
  const created: string[] = []
  const opened: Array<{ address: string, options: unknown }> = []
  const renderer = await mount(harness.components.get('sidebar.right.pane.tab')!, {
    sessionId: 'session-1',
    useSession: (selector: (snapshot: object) => unknown) => selector({ blank: false, awaitingFirstTurn: false, ...options.session }),
    useTabInfo: () => ({
      tab: { visible: true, actions: { openResource: (address: string, options: unknown) => { opened.push({ address, options }) } } },
    }),
    t,
    create: async (text: string) => {
      created.push(text)
      return options.create === undefined ? harness.rpcResult : options.create(text)
    },
  })
  const textarea = () => renderer.root.findByType('textarea')
  const button = () => renderer.root.findByType('button')
  return {
    renderer, harness, created, opened,
    get textarea() { return textarea() },
    get button() { return button() },
  }
}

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
    strictEqual(panel.button.children.join(''), 'start.creating')
    strictEqual(panel.textarea.props.readOnly, true)
    strictEqual(panel.button.props.disabled, true)
    release({ ok: true, value: { childSessionId: 'child-side' } })
    await act(async () => { await submission })
    strictEqual(panel.opened.length, 1)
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

  it('titles a side conversation in the UI language', async () => {
    strictEqual(JSON.stringify(await title(sideChatTab)), '"tab.title: why?"')
  })

  it('keeps the captured title for any other subagent conversation', async () => {
    strictEqual(JSON.stringify(await title(forkTab)), '"captured title"')
  })
})
