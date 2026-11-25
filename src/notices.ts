/**
 * Keeps side conversations out of the main conversation's transcript.
 *
 * The subagent runtime ends every child by delivering a `subagent-settled`
 * waking message to its parent — a notice that opens a turn of the main
 * session and shows there as "subagent finished" — unless the activation is
 * caller-delivered. Only a side conversation's FIRST activation is: the
 * manager closes a settled child and resumes a cold one as parent-delivered,
 * so every later turn would wake the main conversation. The pre-step waterfall
 * is the one public point where a parent's claimed input can be rewritten: a
 * step whose claimed input was only such notices enters with no messages,
 * which the agent loop closes without a model call.
 * @module dsh-plugin-sidechat/notices
 */

import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'

/**
 * Whether `message` is the runtime's settlement notice of a side conversation.
 * @param message - one message claimed for a step.
 * @param sideChats - session ids of the side conversations seen so far.
 * @returns whether the notice reports one of those children.
 */
function isSideChatSettlement(message: UserMessage, sideChats: ReadonlySet<SessionId>): boolean {
  const { source } = message
  return source.kind === 'subagent-settled' && sideChats.has(source.senderSessionId)
}

/**
 * The pre-step decision for `agent` without the settlement notices of its side
 * conversations. Other input claimed for the same step, and anything later
 * listeners appended to it, is kept.
 * @param sideChats - session ids of the side conversations seen so far.
 * @param payload - the proposed step's agent and claimed messages.
 * @param next - the rest of the waterfall.
 * @returns the downstream decision, rewritten when it carried such a notice.
 */
export async function withoutSideChatNotices(
  sideChats: ReadonlySet<SessionId>,
  payload: { readonly agent: Agent, readonly messages: readonly UserMessage[] },
  next: () => Promise<PreStepDecision>,
): Promise<PreStepDecision> {
  // A side conversation's own steps, and every step while there is none, pass as they are.
  if (sideChats.size === 0 || sideChats.has(payload.agent.id)) return next()
  const { messages } = payload
  if (!messages.some(message => isSideChatSettlement(message, sideChats))) return next()
  const decision = await next()
  if (decision.kind !== 'enter') return decision
  // The notice was the session's whole new input: the step enters with no
  // messages, which the loop closes without a model call, and what later
  // listeners appended to accompany a request goes with it.
  if (messages.every(message => isSideChatSettlement(message, sideChats))) return { ...decision, messages: [] }
  const kept = decision.messages.filter(message => !isSideChatSettlement(message, sideChats))
  return kept.length === decision.messages.length ? decision : { ...decision, messages: kept }
}

