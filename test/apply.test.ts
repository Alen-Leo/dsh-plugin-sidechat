/**
 * Composition tests on a real cordis `Context`: provider registration,
 * per-agent framing, permission mirroring, the parent's settlement filter,
 * and the archive sweep wired through `apply`.
 * @module dsh-plugin-sidechat/tests/apply
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { AgentModel, modelSelectionProjectionDefinition } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentOptions, ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import * as sidechat from '../lib/index.js'
import { CUSTOM_PRESET } from '../lib/permission.js'
import { SIDECHAT_CONTEXT, SIDECHAT_CONTEXT_BLANK } from '../lib/provider.js'
import { catalogRow, fakeAgent, installFakes, parentLog, sid, signal } from './helpers.ts'

const started = (provider: string, id: string): SubagentRunInfo =>
  ({ runId: `run-${id}`, provider, parentSessionId: sid('parent'), id: sid(id), local: true }) as SubagentRunInfo

/** A `request/header` event recording the route one request was built under. */
const requestHeader = (config: ModelSelection): SessionEvent =>
  ({ type: 'request/header', seq: 0, time: 0, data: { header: { config } } }) as unknown as SessionEvent

/**
 * A side conversation as the runtime materializes it: seeded with the parent's
 * prefix, whose `request/header` events fold into the child's own
 * `modelSelection` projection, and given `options` as its creation route. Its
 * model is the real `AgentModel` over that fold, so `current()` is the route
 * the loop would resolve for its first step.
 * @param id - the child's session id.
 * @param seed - the inherited prefix.
 * @param options - the route passed to `agents.create`.
 * @param ctx - the child's context.
 * @returns the agent and the events its own log appended after the seed.
 */
function seededChild(id: string, seed: readonly SessionEvent[], options: AgentOptions, ctx: Context): { agent: Agent, own: SessionEvent[] } {
  const own: SessionEvent[] = []
  let state = modelSelectionProjectionDefinition.init({} as never, 0 as never)
  for (const event of seed) state = modelSelectionProjectionDefinition.apply(state, event)
  const session = {
    header: { id, createdAt: 0, cwd: '/tmp/project', isSeeded: true },
    snapshotEvents: () => [...seed, ...own],
    append: (type: string, data: unknown) => {
      const event = { type, seq: seed.length + own.length, time: 0, data } as unknown as SessionEvent
      own.push(event)
      state = modelSelectionProjectionDefinition.apply(state, event)
    },
  }
  const model = new AgentModel(() => state, session as unknown as Session, options)
  return { agent: { id, session, model, ctx } as unknown as Agent, own }
}

/** The runtime's settlement notice of child `sender`, as the manager delivers it to the parent. */
const settlement = (sender: string): UserMessage => ({
  id: `notice-${sender}`,
  source: { kind: 'subagent-settled', form: 'notice', summary: 'finished', stopReason: 'completed', senderSessionId: sid(sender) },
} as unknown as UserMessage)

/** A parent step claiming `messages`, shaped as the agent loop proposes it. */
const proposed = (agent: Agent, messages: UserMessage[]) =>
  ({ agent, messages, turn: 2, step: 1, signal: signal(), modelSelection: { provider: 'p', model: 'm' } as never })

/** Dispatch `messages` claimed by `agent` over the loop's own fallback: enter with the claimed messages. */
const step = (ctx: Context, agent: Agent, messages: UserMessage[]): Promise<PreStepDecision> =>
  ctx.waterfall('agent/pre-step', proposed(agent, messages), () => Promise.resolve({ kind: 'enter', messages }))

describe('apply', () => {
  it('registers the sidechat provider and service for the plugin lifetime', async () => {
    const fakes = installFakes()
    const fiber = await fakes.ctx.plugin(sidechat)
    strictEqual(fakes.calls.providers.map(provider => provider.name).join(), 'sidechat')
    strictEqual(typeof fakes.ctx.sidechat.create, 'function')
    await fiber.dispose()
    strictEqual(fakes.calls.providers.length, 0)
  })

  it('frames only side conversations, on the child agent, until the plugin unloads', async () => {
    const fakes = installFakes()
    const fiber = await fakes.ctx.plugin(sidechat)
    fakes.live.set(sid('child-1'), fakeAgent('child-1', [], fakes.ctx))
    fakes.live.set(sid('child-2'), fakeAgent('child-2', [], fakes.ctx))

    await fakes.ctx.parallel('subagent/start', started('sidechat', 'child-1'))
    await fakes.ctx.parallel('subagent/start', started('fork', 'child-2'))

    deepStrictEqual(fakes.contexts, [{ name: 'sidechat:framing', text: SIDECHAT_CONTEXT }])
    await fiber.dispose()
    deepStrictEqual(fakes.contexts, [])
  })

  it('mirrors the parent\'s permission preset onto a side conversation that derives custom', async () => {
    const fakes = installFakes()
    const switches: Array<{ id: string, name: string }> = []
    fakes.ctx.reflect.provide('permissionPresets', {
      current: (session: { header: { id: string } }) => (session.header.id === 'parent' ? 'workspace-write' : CUSTOM_PRESET),
      names: ['workspace-write', 'danger-full-access'],
      set: (session: { header: { id: string } }, name: string) => { switches.push({ id: session.header.id, name }) },
    } as never)
    await fakes.ctx.plugin(sidechat)
    fakes.live.set(sid('parent'), fakeAgent('parent', parentLog(1)))
    fakes.live.set(sid('child-1'), fakeAgent('child-1', [], fakes.ctx))
    fakes.live.set(sid('child-2'), fakeAgent('child-2', [], fakes.ctx))

    await fakes.ctx.parallel('subagent/start', started('sidechat', 'child-1'))
    await fakes.ctx.parallel('subagent/start', started('fork', 'child-2'))

    deepStrictEqual(switches, [{ id: 'child-1', name: 'workspace-write' }])
  })

  it('starts a conversation on the permission preset picked for it, instead of mirroring the parent', async () => {
    const fakes = installFakes()
    const switches: Array<{ id: string, name: string }> = []
    fakes.ctx.reflect.provide('permissionPresets', {
      names: ['read-only', 'workspace-write', 'danger-full-access'],
      current: (session: { header: { id: string } }) => (session.header.id === 'parent' ? 'workspace-write' : 'custom'),
      set: (session: { header: { id: string } }, name: string) => { switches.push({ id: session.header.id, name }) },
    } as never)
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    fakes.live.set(sid('parent'), parent)

    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', undefined, 'danger-full-access', undefined, signal())
    fakes.live.set(childSessionId, fakeAgent(childSessionId, [], fakes.ctx))
    await fakes.ctx.parallel('subagent/start', started('sidechat', childSessionId))

    deepStrictEqual(switches, [{ id: childSessionId, name: 'danger-full-access' }])
  })

  it('starts the conversation on the model picked for it, not the route the inherited prefix last used', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    fakes.live.set(sid('parent'), parent)
    const picked = { provider: 'chosen', model: 'claude-side', reasoningEffort: ReasoningEffortId('high') }

    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', picked, undefined, undefined, signal())
    // The seed is the parent's log: its last request/header names the main
    // session's route, and the loop reads that fold ahead of the creation options.
    const parentRoute = { provider: 'main', model: 'gpt-parent', reasoningEffort: ReasoningEffortId('low') }
    const child = seededChild(childSessionId, [requestHeader(parentRoute)], fakes.calls.starts[0]!.agentOptions!, fakes.ctx)
    deepStrictEqual(child.agent.model.current(), parentRoute, 'creation options alone leave the parent route in force')
    fakes.live.set(childSessionId, child.agent)

    await fakes.ctx.parallel('subagent/start', started('sidechat', childSessionId))

    deepStrictEqual(child.agent.model.current(), picked)
    deepStrictEqual(child.own.map(event => event.type), ['model/selection'])
  })

  it('leaves a conversation started without a pick on the route its prefix last used', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    fakes.live.set(sid('parent'), parent)
    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', undefined, undefined, undefined, signal())
    const parentRoute = { provider: 'main', model: 'gpt-parent' }
    const child = seededChild(childSessionId, [requestHeader(parentRoute)], { provider: 'unused', model: 'fallback' }, fakes.ctx)
    fakes.live.set(childSessionId, child.agent)

    await fakes.ctx.parallel('subagent/start', started('sidechat', childSessionId))

    deepStrictEqual(child.agent.model.current(), parentRoute)
    deepStrictEqual(child.own, [])
  })

  it('marks a side conversation caller-delivered so its settlement never wakes the main conversation', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    fakes.live.set(sid('child-1'), fakeAgent('child-1', [], fakes.ctx))
    fakes.live.set(sid('child-2'), fakeAgent('child-2', [], fakes.ctx))
    // A resumed activation enters the manager on the parent default.
    fakes.resident.set(sid('child-1'), { delivery: 'parent' })
    fakes.resident.set(sid('child-2'), { delivery: 'parent' })

    await fakes.ctx.parallel('subagent/start', started('sidechat', 'child-1'))
    await fakes.ctx.parallel('subagent/start', started('fork', 'child-2'))

    strictEqual(fakes.resident.get(sid('child-1'))!.delivery, 'caller')
    strictEqual(fakes.resident.get(sid('child-2'))!.delivery, 'parent')
  })

  it('keeps the main conversation\'s steps free of side conversations\' settlement notices', async () => {
    const fakes = installFakes()
    const fiber = await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    fakes.live.set(sid('parent'), parent)
    fakes.live.set(sid('child-1'), fakeAgent('child-1', [], fakes.ctx))
    fakes.live.set(sid('child-2'), fakeAgent('child-2', [], fakes.ctx))
    await fakes.ctx.parallel('subagent/start', started('sidechat', 'child-1'))
    await fakes.ctx.parallel('subagent/start', started('fork', 'child-2'))
    const side = settlement('child-1')
    const fork = settlement('child-2')

    // The side conversation's notice claims a turn of the main session: the step enters empty.
    deepStrictEqual(await step(fakes.ctx, parent, [side]), { kind: 'enter', messages: [] })
    // Any other subagent's notice is the main session's to hear.
    deepStrictEqual(await step(fakes.ctx, parent, [fork]), { kind: 'enter', messages: [fork] })

    await fiber.dispose()
    deepStrictEqual(await step(fakes.ctx, parent, [side]), { kind: 'enter', messages: [side] })
  })

  it('frames a blank side conversation without claiming inherited history', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    fakes.live.set(sid('parent'), parent)
    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', undefined, undefined, false, signal())
    // A blank child carries no fork prefix; its own header records that.
    const child = fakeAgent(childSessionId, [], fakes.ctx)
    ;(child.session.header as { isSeeded: boolean }).isSeeded = false
    fakes.live.set(childSessionId, child)

    await fakes.ctx.parallel('subagent/start', started('sidechat', childSessionId))

    deepStrictEqual(fakes.contexts, [{ name: 'sidechat:framing', text: SIDECHAT_CONTEXT_BLANK }])
  })

  it('deletes the side conversations of an archived session', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', undefined, undefined, undefined, signal())
    fakes.live.delete(childSessionId)
    fakes.catalogs.set(sid('parent'), [catalogRow('parent', childSessionId)])

    await fakes.ctx.parallel('workspace/session-archived', { sessionId: sid('parent') })

    deepStrictEqual(fakes.calls.cacheDeletes, [childSessionId])
  })
})
