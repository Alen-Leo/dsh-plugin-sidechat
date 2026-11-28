/**
 * Provider and label rules: the seed boundary, the label excerpt, and the
 * descriptor marker.
 * @module dsh-plugin-sidechat/tests/provider
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import {
  completedTurnPrefix, isSideChatDescriptor, rememberSeedChoice, SIDECHAT_LABEL_PREFIX, sideChatLabel, sideChatProvider,
} from '../lib/provider.js'
import { event, fakeAgent, parentLog, signal, sid } from './helpers.ts'

describe('completedTurnPrefix', () => {
  it('returns every event through the last turn/end', () => {
    const events = parentLog(2)
    deepStrictEqual(completedTurnPrefix(fakeAgent('p', events)).length, 8)
  })

  it('excludes an open turn', () => {
    const events = parentLog(1, true)
    const seed = completedTurnPrefix(fakeAgent('p', events))
    strictEqual(seed.length, 4)
    strictEqual(seed.at(-1)?.type, 'turn/end')
  })

  it('is empty before the first completed turn', () => {
    const seed = completedTurnPrefix(fakeAgent('p', [event('turn/start', 0), event('user/message', 1)]))
    strictEqual(seed.length, 0)
  })
})

describe('sideChatProvider', () => {
  it('seeds a child with the completed prefix and inherits context', async () => {
    const seed = await sideChatProvider.prepareContinuable!({
      sessionId: sid('c'), cwd: '/tmp', parent: fakeAgent('p', parentLog(1, true)), signal: signal(),
    })
    strictEqual(seed.seed?.length, 4)
    strictEqual(sideChatProvider.inheritsParentContext, true)
  })

  it('starts blank when the creation asked for no inherited history', async () => {
    rememberSeedChoice(sid('blank'), false)
    const spec = await sideChatProvider.prepareContinuable!({
      sessionId: sid('blank'), cwd: '/tmp', parent: fakeAgent('p', parentLog(1)), signal: signal(),
    })
    deepStrictEqual(spec, {})
  })

  it('inherits by default, even when another creation asked for a blank one', async () => {
    rememberSeedChoice(sid('other'), false)
    const spec = await sideChatProvider.prepareContinuable!({
      sessionId: sid('inherit'), cwd: '/tmp', parent: fakeAgent('p', parentLog(1)), signal: signal(),
    })
    strictEqual(spec.seed?.length, 4)
  })

  it('starts a child fresh when the parent has no completed turn', async () => {
    const seed = await sideChatProvider.prepareContinuable!({
      sessionId: sid('c'), cwd: '/tmp', parent: fakeAgent('p', []), signal: signal(),
    })
    deepStrictEqual(seed, {})
  })
})

describe('sideChatLabel', () => {
  it('is the fixed prefix, so no message excerpt reaches the subagent menu', () => {
    strictEqual(sideChatLabel(), SIDECHAT_LABEL_PREFIX)
  })
})

describe('isSideChatDescriptor', () => {
  it('accepts only descriptors written by this provider', () => {
    const descriptor = (provider: string) => foldSubagentDescriptor([{
      type: 'subagent/descriptor', seq: 0, time: 0,
      data: { version: 3, mode: 'continuable', provider, label: 'label' },
    } as never])
    strictEqual(isSideChatDescriptor(descriptor('sidechat')), true)
    strictEqual(isSideChatDescriptor(descriptor('fork')), false)
    strictEqual(isSideChatDescriptor(undefined), false)
  })
})
