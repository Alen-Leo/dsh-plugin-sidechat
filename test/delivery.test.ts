/**
 * The guarded probe that makes a side conversation's settlement caller-delivered.
 * @module dsh-plugin-sidechat/tests/delivery
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { markCallerDelivery } from '../lib/delivery.js'
import { sid } from './helpers.ts'

/** A plugin context whose subagent service is `service`. */
const ctxWith = (service: unknown): Context => ({ subagents: service }) as unknown as Context

/** One live activation the manager would hold, on its default delivery. */
const activation = (): { delivery: 'parent' | 'caller' } => ({ delivery: 'parent' })

describe('markCallerDelivery', () => {
  it('flips one live activation to caller delivery', () => {
    const resident = new Map([[sid('child-1'), activation()]])
    strictEqual(markCallerDelivery(ctxWith({ manager: { resident } }), sid('child-1')), true)
    strictEqual(resident.get(sid('child-1'))!.delivery, 'caller')
  })

  it('reports an absent activation, an absent manager, and an unreadable service without throwing', () => {
    const resident = new Map([[sid('child-1'), activation()]])
    strictEqual(markCallerDelivery(ctxWith({ manager: { resident } }), sid('child-2')), false)
    strictEqual(markCallerDelivery(ctxWith({}), sid('child-1')), false)
    strictEqual(markCallerDelivery(ctxWith(undefined), sid('child-1')), false)
    const unreadable = { get subagents(): never { throw new Error('not composed') } } as unknown as Context
    strictEqual(markCallerDelivery(unreadable, sid('child-1')), false)
    // Nothing was flipped on the failure paths.
    deepStrictEqual([...resident.values()].map(entry => entry.delivery), ['parent'])
  })
})
