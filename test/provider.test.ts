/**
 * Provider contract and durable marker rules: the continuable declaration, the
 * completed-turn boundary, the fixed label, and the descriptor marker.
 * @module dsh-plugin-sidechat/tests/provider
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import {
  completedTurnPrefix, isSideChatDescriptor, SIDECHAT_LABEL_PREFIX, sideChatLabel, sideChatProvider,
} from '../lib/provider.js'
import { event, fakeAgent, parentLog } from './helpers.ts'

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
  it('declares the local continuable contract and inherits the parent context', () => {
    strictEqual(sideChatProvider.name, 'sidechat')
    strictEqual(sideChatProvider.continuable, true)
    strictEqual(sideChatProvider.inheritsParentContext, true)
    strictEqual(sideChatProvider.start, undefined)
    strictEqual('prepareContinuable' in sideChatProvider, false)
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
