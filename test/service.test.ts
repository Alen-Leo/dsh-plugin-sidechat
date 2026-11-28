/**
 * Remote service behaviour on a real cordis `Context` with fake Host services.
 * The tests run against the compiled `lib/` output because Node cannot execute
 * the decorator syntax the Host source uses.
 * @module dsh-plugin-sidechat/tests/service
 */

import { deepStrictEqual, rejects, strictEqual } from 'node:assert'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it, mock } from 'node:test'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import { SETTLE_TIMEOUT_MS, SideChatService } from '../lib/service.js'
import { catalogRow, fakeAgent, installFakes, parentLog, sid, signal, withProvider } from './helpers.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  mock.timers.reset()
  while (cleanups.length > 0) await cleanups.pop()!()
})

/** Boot the service over fresh fakes with a parent that has `completed` closed turns. */
async function boot(completed = 2) {
  const fakes = installFakes()
  const service = new SideChatService(fakes.ctx)
  const parent = fakeAgent('parent', parentLog(completed))
  return { ...fakes, service, parent }
}

/** Create a side conversation and materialize its transcript below `root`. */
async function sideChatWithTranscript(fakes: Awaited<ReturnType<typeof boot>>, root: string) {
  const { childSessionId } = await fakes.service.create(fakes.parent, 'Why exclude the open turn?', undefined, undefined, undefined, signal())
  const transcript = join(root, childSessionId, 'session.v4.jsonl.zstd')
  await mkdir(join(root, childSessionId))
  await Promise.all([
    writeFile(transcript, 'log'),
    writeFile(join(root, childSessionId, 'session.lock'), ''),
  ])
  fakes.transcripts.set(childSessionId, transcript)
  return childSessionId
}

describe('create', () => {
  it('rejects a blank first message without starting anything', async () => {
    const fakes = await boot()
    await rejects(fakes.service.create(fakes.parent, '   \n ', undefined, undefined, undefined, signal()), { code: 'sidechat/invalid-prompt' })
    strictEqual(fakes.calls.starts.length, 0)
  })

  it('rejects a session without a completed turn', async () => {
    const fakes = await boot(0)
    await rejects(fakes.service.create(fakes.parent, 'hello', undefined, undefined, undefined, signal()), { code: 'sidechat/no-context' })
    strictEqual(fakes.calls.starts.length, 0)
  })

  it('starts a caller-delivered fork child labelled with the first message', async () => {
    const fakes = await boot()
    const { childSessionId } = await fakes.service.create(fakes.parent, '  Why exclude the open turn? ', undefined, undefined, undefined, signal())
    const start = fakes.calls.starts[0]!
    strictEqual(start.provider, 'sidechat')
    strictEqual(start.parent, fakes.parent)
    strictEqual(start.delivery, 'caller')
    strictEqual(start.label, 'Side chat')
    deepStrictEqual(start.prompt, [{ type: 'text', text: 'Why exclude the open turn?' }])
    // The plugin reserves the child id so creation-time choices can address it.
    strictEqual(start.childId, childSessionId)
  })
})

describe('stop', () => {
  it('ignores children of other backends', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    withProvider(fakes, childId, 'fork')
    await fakes.service.stop(fakes.parent, childId, signal())
    strictEqual(fakes.calls.interrupts.length, 0)
  })

  it('ignores children of another parent', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    await fakes.service.stop(fakeAgent('someone-else', parentLog(1)), childId, signal())
    strictEqual(fakes.calls.interrupts.length, 0)
  })

  it('interrupts a running side conversation and waits for its agent to leave', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    await fakes.service.stop(fakes.parent, childId, signal())
    deepStrictEqual(fakes.calls.interrupts, [childId])
    strictEqual(fakes.live.has(childId), false)
    strictEqual(fakes.transcripts.has(childId), true, 'the transcript stays')
    strictEqual(fakes.calls.cacheDeletes.length, 0)
  })

  it('needs nothing for a cold side conversation', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    fakes.live.delete(childId)
    await fakes.service.stop(fakes.parent, childId, signal())
    strictEqual(fakes.calls.interrupts.length, 0)
  })

  it('gives up when the interrupted conversation keeps running', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    // This child ignores the interrupt: pending inbox work would keep it resident.
    fakes.interruptImmune.add(childId)
    const stopping = fakes.service.stop(fakes.parent, childId, signal())
    while (fakes.calls.interrupts.length === 0) await new Promise(resolve => setImmediate(resolve))
    mock.timers.tick(SETTLE_TIMEOUT_MS)
    await rejects(stopping, { code: 'sidechat/busy' })
    strictEqual(fakes.calls.interrupts.length, 1)
  })
})

describe('remove', () => {
  it('refuses children that are not side conversations of the session', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    withProvider(fakes, childId, 'fork')
    await rejects(fakes.service.remove(fakes.parent, childId, signal()), { code: 'sidechat/not-side-chat' })
    strictEqual(fakes.calls.cacheDeletes.length, 0)
  })

  it('settles the conversation, then deletes the transcript directory and the cached projections', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sidechat-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const fakes = await boot()
    const childId = await sideChatWithTranscript(fakes, root)

    await fakes.service.remove(fakes.parent, childId, signal())

    deepStrictEqual(fakes.calls.interrupts, [childId])
    await rejects(access(join(root, childId)))
    deepStrictEqual(fakes.calls.cacheDeletes, [childId])
  })
})

describe('removeArchived', () => {
  it('deletes every direct side conversation and leaves other children alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sidechat-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const fakes = await boot()
    const first = await sideChatWithTranscript(fakes, root)
    const second = await sideChatWithTranscript(fakes, root)
    const fork = await sideChatWithTranscript(fakes, root)
    withProvider(fakes, fork, 'fork')
    fakes.live.clear()
    fakes.catalogs.set(sid('parent'), [
      catalogRow('parent', first),
      catalogRow('parent', fork, 'task'),
      catalogRow('parent', second),
      { ...catalogRow('nested', 'grandchild'), depth: 2 },
    ])

    await fakes.service.removeArchived(sid('parent'))

    await rejects(access(join(root, first)))
    await rejects(access(join(root, second)))
    await access(join(root, fork))
    deepStrictEqual([...fakes.calls.cacheDeletes].sort(), [first, second].sort())
  })

  it('continues past a child whose deletion fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sidechat-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const fakes = await boot()
    const first = await sideChatWithTranscript(fakes, root)
    const second = await sideChatWithTranscript(fakes, root)
    fakes.live.clear()
    // The projection-cache delete fails for `first` only.
    fakes.cacheFailures.add(first)
    fakes.catalogs.set(sid('parent'), [catalogRow('parent', first), catalogRow('parent', second)])

    await fakes.service.removeArchived(sid('parent'))

    await rejects(access(join(root, second)))
  })
})

describe('selectModel', () => {
  it('records the choice on a live side conversation, with its reasoning effort', async () => {
    const fakes = await boot()
    const selected: unknown[] = []
    fakes.ctx.reflect.provide('llm', { resolveCallConfig: async () => ({}) } as never)
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    fakes.live.set(childId, fakeAgent(childId, [], undefined, selection => selected.push(selection)))

    await fakes.service.selectModel(fakes.parent, childId, { provider: 'p', model: 'm', reasoningEffort: ReasoningEffortId('high') }, signal())

    deepStrictEqual(selected, [{ provider: 'p', model: 'm', reasoningEffort: ReasoningEffortId('high') }])
  })

  it('keeps a cold side conversation\'s choice until it starts again, and applies it once', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    fakes.live.delete(childId)

    await fakes.service.selectModel(fakes.parent, childId, { provider: 'p', model: 'm' }, signal())

    const selected: unknown[] = []
    const child = fakeAgent(childId, [], undefined, selection => selected.push(selection))
    strictEqual(fakes.service.applyPendingSelection(child), true)
    deepStrictEqual(selected, [{ provider: 'p', model: 'm' }])
    // Applied exactly once: the next activation has nothing pending.
    strictEqual(fakes.service.applyPendingSelection(child), false)
    deepStrictEqual(selected.length, 1)
  })

  it('refuses another parent\'s child and an incomplete selection', async () => {
    const fakes = await boot()
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    await rejects(
      fakes.service.selectModel(fakeAgent('someone-else', parentLog(1)), childId, { provider: 'p', model: 'm' }, signal()),
      { code: 'sidechat/not-side-chat' },
    )
    await rejects(fakes.service.selectModel(fakes.parent, childId, { provider: ' ', model: 'm' }, signal()), { code: 'gateway/bad-request' })
  })

  it('reports a route the Host cannot resolve', async () => {
    const fakes = await boot()
    fakes.ctx.reflect.provide('llm', { resolveCallConfig: async () => { throw new Error('no such model') } } as never)
    const childId = await fakes.service.create(fakes.parent, 'hi', undefined, undefined, undefined, signal()).then(created => created.childSessionId)
    await rejects(fakes.service.selectModel(fakes.parent, childId, { provider: 'p', model: 'gone' }, signal()), { code: 'sidechat/model-unavailable' })
    strictEqual(fakes.service.applyPendingSelection(fakeAgent(childId, [])), false)
  })
})

describe('create with a model route', () => {
  it('starts the conversation on the model it was given, and leaves the route to inherit otherwise', async () => {
    const fakes = await boot()
    fakes.ctx.reflect.provide('llm', { resolveCallConfig: async () => ({}) } as never)

    await fakes.service.create(fakes.parent, 'hi', { provider: 'p', model: 'm' }, undefined, undefined, signal())
    deepStrictEqual(fakes.calls.starts[0]!.agentOptions, { provider: 'p', model: 'm' })

    await fakes.service.create(fakes.parent, 'again', undefined, undefined, undefined, signal())
    strictEqual(fakes.calls.starts[1]!.agentOptions, undefined)
  })

  it('refuses a creation route the Host cannot resolve, before anything starts', async () => {
    const fakes = await boot()
    fakes.ctx.reflect.provide('llm', { resolveCallConfig: async () => { throw new Error('no such model') } } as never)
    await rejects(fakes.service.create(fakes.parent, 'hi', { provider: 'p', model: 'gone' }, undefined, undefined, signal()), { code: 'sidechat/model-unavailable' })
    strictEqual(fakes.calls.starts.length, 0)
  })
})

describe('create with a blank context', () => {
  it('starts without a completed parent turn when the context is not inherited', async () => {
    const fakes = await boot(0)
    const { childSessionId } = await fakes.service.create(fakes.parent, 'hello', undefined, undefined, false, signal())
    strictEqual(fakes.calls.starts.length, 1)
    strictEqual(fakes.calls.starts[0]!.childId, childSessionId)
    // The same parent cannot start an inheriting conversation.
    await rejects(fakes.service.create(fakes.parent, 'again', undefined, undefined, true, signal()), { code: 'sidechat/no-context' })
    await rejects(fakes.service.create(fakes.parent, 'again', undefined, undefined, undefined, signal()), { code: 'sidechat/no-context' })
  })
})

describe('create with a permission preset', () => {
  it('applies the chosen preset when the conversation starts, instead of mirroring the parent', async () => {
    const fakes = await boot()
    const switches: Array<{ id: string, name: string }> = []
    fakes.ctx.reflect.provide('permissionPresets', {
      names: ['read-only', 'workspace-write', 'danger-full-access', 'auto'],
      current: () => 'custom',
      set: (session: { header: { id: string } }, name: string) => { switches.push({ id: session.header.id, name }) },
    } as never)

    const { childSessionId } = await fakes.service.create(fakes.parent, 'hi', undefined, 'danger-full-access', undefined, signal())
    strictEqual(fakes.calls.starts[0]!.childId, childSessionId)
    strictEqual(fakes.service.applyPendingPreset(fakeAgent(childSessionId, [])), true)
    deepStrictEqual(switches, [{ id: childSessionId, name: 'danger-full-access' }])
    // Applied once: the next activation mirrors the parent again.
    strictEqual(fakes.service.applyPendingPreset(fakeAgent(childSessionId, [])), false)
    deepStrictEqual(switches.length, 1)
  })

  it('refuses a preset this deployment does not offer, before anything starts', async () => {
    const fakes = await boot()
    await rejects(fakes.service.create(fakes.parent, 'hi', undefined, 'workspace-write', undefined, signal()), { code: 'sidechat/preset-unavailable' })
    fakes.ctx.reflect.provide('permissionPresets', {
      names: ['read-only'], current: () => 'custom', set: () => {},
    } as never)
    await rejects(fakes.service.create(fakes.parent, 'hi', undefined, 'workspace-write', undefined, signal()), { code: 'sidechat/preset-unavailable' })
    await rejects(fakes.service.create(fakes.parent, 'hi', undefined, 'auto', undefined, signal()), { code: 'sidechat/preset-unavailable' })
    strictEqual(fakes.calls.starts.length, 0)
  })
})
