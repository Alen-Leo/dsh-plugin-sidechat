/**
 * The pre-step rewrite that keeps side conversations' settlement notices out
 * of the main conversation, as a pure function over the claimed messages.
 * @module dsh-plugin-sidechat/tests/notices
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { withoutSideChatNotices } from '../lib/notices.js'
import { fakeAgent, sid } from './helpers.ts'

/** The runtime's own account of child `sender` settling. */
const notice = (sender: string, id = `notice-${sender}`): UserMessage => ({
  id,
  source: { kind: 'subagent-settled', form: 'notice', summary: 'finished', stopReason: 'completed', senderSessionId: sid(sender) },
} as unknown as UserMessage)

/** A message the user typed. */
const typed = (text: string): UserMessage => ({
  id: `typed-${text}`, content: [{ type: 'text', text }], source: { kind: 'user' },
} as unknown as UserMessage)

/** Runtime context another listener appends to the admitted messages. */
const context = (): UserMessage => ({ id: 'context', source: { kind: 'runtime-context' } } as unknown as UserMessage)

/** Ids of the messages an `enter` decision admits. */
const idsOf = (decision: PreStepDecision): string[] => {
  strictEqual(decision.kind, 'enter')
  if (decision.kind !== 'enter') return []
  return decision.messages.map(message => message.id as string)
}

const sideChats = new Set([sid('child-side')])
const parent = fakeAgent('parent', [])
const child = fakeAgent('child-side', [])

/** Dispatch `messages` claimed for `agent` through the rewrite over `downstream`. */
const step = (
  messages: UserMessage[],
  downstream: (messages: UserMessage[]) => PreStepDecision,
  agent: Agent = parent,
  sideChatsSeen: ReadonlySet<SessionId> = sideChats,
) => withoutSideChatNotices(sideChatsSeen, { agent, messages }, async () => downstream(messages))

describe('withoutSideChatNotices', () => {
  it('spends no model call on a step whose only input is the notice', async () => {
    // The loop's own fallback appends runtime context to the claimed messages.
    const decision = await step([notice('child-side')], messages => ({ kind: 'enter', messages: [...messages, context()] }))
    deepStrictEqual(decision, { kind: 'enter', messages: [] })
  })

  it('keeps the user\'s input claimed beside the notice, and what later listeners appended', async () => {
    const decision = await step([typed('go on'), notice('child-side')], messages => ({ kind: 'enter', messages: [...messages, context()] }))
    deepStrictEqual(idsOf(decision), ['typed-go on', 'context'])
  })

  it('matches a notice later listeners copied rather than the claimed instance', async () => {
    const copy = notice('child-side', 'copy')
    const decision = await step([typed('hi'), notice('child-side')], messages => ({ kind: 'enter', messages: [...messages, copy] }))
    deepStrictEqual(idsOf(decision), ['typed-hi'])
  })

  it('leaves a downstream rejection alone', async () => {
    const decision = await step([notice('child-side')], () => ({ kind: 'reject' }))
    deepStrictEqual(decision, { kind: 'reject' })
  })

  it('passes notices of other subagents through', async () => {
    const fork = notice('child-fork')
    const decision = await step([fork], messages => ({ kind: 'enter', messages }))
    deepStrictEqual(idsOf(decision), ['notice-child-fork'])
  })

  it('passes a side conversation\'s own steps through', async () => {
    const decision = await step([notice('grandchild')], messages => ({ kind: 'enter', messages }), child)
    deepStrictEqual(idsOf(decision), ['notice-grandchild'])
  })

  it('passes every step through before any side conversation started', async () => {
    const decision = await step([notice('child-side')], messages => ({ kind: 'enter', messages }), parent, new Set())
    deepStrictEqual(idsOf(decision), ['notice-child-side'])
  })
})
