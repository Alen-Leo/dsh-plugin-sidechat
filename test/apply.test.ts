/**
 * Composition tests on a real cordis `Context`: provider registration,
 * per-agent framing, and the archive sweep wired through `apply`.
 * @module dsh-plugin-sidechat/tests/apply
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import type { SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import * as sidechat from '../lib/index.js'
import { SIDECHAT_CONTEXT } from '../lib/provider.js'
import { catalogRow, fakeAgent, installFakes, parentLog, sid, signal } from './helpers.ts'

const started = (provider: string, id: string): SubagentRunInfo =>
  ({ runId: `run-${id}`, provider, parentSessionId: sid('parent'), id: sid(id), local: true }) as SubagentRunInfo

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

  it('deletes the side conversations of an archived session', async () => {
    const fakes = installFakes()
    await fakes.ctx.plugin(sidechat)
    const parent = fakeAgent('parent', parentLog(1))
    const { childSessionId } = await fakes.ctx.sidechat.create(parent, 'hi', signal())
    fakes.live.delete(childSessionId)
    fakes.catalogs.set(sid('parent'), [catalogRow('parent', childSessionId)])

    await fakes.ctx.parallel('workspace/session-archived', { sessionId: sid('parent') })

    deepStrictEqual(fakes.calls.cacheDeletes, [childSessionId])
  })
})
