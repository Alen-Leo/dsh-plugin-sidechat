/**
 * The two React components of the browser bundle, rendered with real React
 * and driven through their props: the start panel's submit path and the
 * header utility's visibility.
 * @module dsh-plugin-sidechat/tests/client-render
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import * as React from 'react'
import { loadClient, type ClientHarness } from './client-harness.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const t = (key: string, params?: Record<string, unknown>) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`)

/** One mounted start panel with its recorded effects. */
interface Panel {
  readonly renderer: ReactTestRenderer
  readonly created: string[]
  readonly opened: Array<{ address: string, options: unknown }>
  readonly harness: ClientHarness
}

async function mountPanel(): Promise<Panel> {
  const harness = await loadClient()
  const created: string[] = []
  const opened: Array<{ address: string, options: unknown }> = []
  const component = harness.components.get('sidebar.right.pane.tab')!
  let renderer!: ReactTestRenderer
  await act(async () => {
    renderer = create(React.createElement(component as React.ComponentType<Record<string, unknown>>, {
      sessionId: 'session-1',
      useTabInfo: () => ({
        tab: {
          visible: true,
          actions: { openResource: (address: string, options: unknown) => { opened.push({ address, options }) } },
        },
      }),
      t,
      create: async (text: string) => {
        created.push(text)
        return harness.rpcResult
      },
    }))
  })
  return { renderer, created, opened, harness }
}

const type = (panel: Panel, value: string) => act(async () => { panel.renderer.root.findByType('textarea').props.onChange({ target: { value } }) })
const clickSend = (panel: Panel) => act(async () => { await panel.renderer.root.findByType('button').props.onClick() })
const press = (panel: Panel, key: string, shiftKey: boolean) => act(async () => {
  panel.renderer.root.findByType('textarea').props.onKeyDown({ key, shiftKey, nativeEvent: { isComposing: false }, preventDefault: () => {} })
})

describe('start panel', () => {
  it('explains itself and keeps the button disabled until there is a message', async () => {
    const panel = await mountPanel()
    strictEqual(panel.renderer.root.findByProps({ className: 'dsh-sidechat-hint' }).children.join(''), 'start.hint')
    strictEqual(panel.renderer.root.findByType('button').props.disabled, true)
  })

  it('creates the side conversation with the trimmed message and opens it in place', async () => {
    const panel = await mountPanel()
    await type(panel, '  Why exclude the open turn? ')
    strictEqual(panel.renderer.root.findByType('button').props.disabled, false)
    await clickSend(panel)
    deepStrictEqual(panel.created, ['Why exclude the open turn?'])
    strictEqual(panel.opened.length, 1)
    strictEqual(panel.opened[0]!.address, 'dsh-resource://subagentchat/session/child-side?parent=session-1&mode=continuable')
    deepStrictEqual(panel.opened[0]!.options, { replaceTab: true })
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
    strictEqual(panel.renderer.root.findByProps({ role: 'alert' }).children.join(''), 'error.no-context')
    strictEqual(panel.opened.length, 0)
  })

  it('shows any other failure with the Host message', async () => {
    const panel = await mountPanel()
    panel.harness.rpcResult = { ok: false, error: { code: 'gateway/internal', message: 'boom' } }
    await type(panel, 'fourth')
    await clickSend(panel)
    strictEqual(panel.renderer.root.findByProps({ role: 'alert' }).children.join(''), 'error.generic:{"message":"boom"}')
  })
})

describe('header utility', () => {
  const render = async (subagent: unknown, opened: string[]) => {
    const harness = await loadClient()
    const component = harness.components.get('conversation.session.header.utilities')!
    let renderer!: ReactTestRenderer
    await act(async () => {
      renderer = create(React.createElement(component as React.ComponentType<Record<string, unknown>>, {
        useSession: (selector: (snapshot: { subagent: unknown }) => unknown) => selector({ subagent }),
        t,
        openStart: () => { opened.push('open') },
      }))
    })
    return renderer
  }

  it('opens the start panel of the on-screen session from an icon-only button', async () => {
    const opened: string[] = []
    const renderer = await render(null, opened)
    const button: ReactTestInstance = renderer.root.findByType('button')
    strictEqual(button.props['aria-label'], 'header.label')
    await act(async () => { button.props.onClick() })
    deepStrictEqual(opened, ['open'])
  })

  it('stays out of subagent children', async () => {
    const renderer = await render({ address: { mode: 'continuable' } }, [])
    strictEqual(renderer.toJSON(), null)
  })
})
