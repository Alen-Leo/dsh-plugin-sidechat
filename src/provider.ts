/**
 * The `sidechat` subagent backend and the durable markers that identify a
 * side conversation.
 *
 * A side conversation is a continuable child of the current session seeded
 * with the parent's completed turns — the same seed rule as the shipped fork
 * backend — so it inherits the conversation context and stays out of the
 * workspace list like every other subagent child.
 * @module dsh-plugin-sidechat/provider
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {
  ContinuableCreateRequest,
  ContinuableCreateSpec,
  SubagentDescriptorData,
  SubagentProvider,
} from '@deepseek-ai/dsh-subagent'

/** Provider name recorded in every side conversation's descriptor. */
export const SIDECHAT_PROVIDER = 'sidechat'

/** Start of every side conversation's durable label (catalog row and tab chip). */
export const SIDECHAT_LABEL_PREFIX = 'Side chat'

/** Longest first-message excerpt kept in the label. */
const LABEL_EXCERPT_LENGTH = 48

/**
 * The balanced completed-turn prefix of the parent's log: every event up to
 * and including the last `turn/end`. The in-flight turn is excluded because an
 * open tool-call turn cannot be replayed as a valid child session.
 * @param parent - the agent whose session log is sliced.
 * @returns the seed events, contiguous from seq 0; empty before any completed turn.
 */
export function completedTurnPrefix(parent: Agent): SessionEvent[] {
  // oxlint-disable-next-line typescript/no-deprecated -- the same read the fork backend uses; migration deferred.
  const events = parent.session.snapshotEvents()
  const lastEnd = events.findLast(event => event.type === 'turn/end')
  if (lastEnd === undefined) return []
  // seq === array index (the append contract), so slice up to and including it.
  return events.slice(0, lastEnd.seq + 1)
}

/** The registered backend: continuable children seeded with the parent's completed turns. */
export const sideChatProvider: SubagentProvider = {
  name: SIDECHAT_PROVIDER,
  capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
  inheritsParentContext: true,
  prepareContinuable(request: ContinuableCreateRequest): Promise<ContinuableCreateSpec> {
    // Captured once at creation: the prefix becomes the child's own durable
    // transcript, so a later cold resume replays it instead of re-forking.
    const seed = completedTurnPrefix(request.parent)
    return Promise.resolve(seed.length > 0 ? { seed } : {})
  },
}

/**
 * The durable label of one side conversation: the fixed prefix plus a
 * one-line excerpt of the first message.
 * @param prompt - the first message the user typed.
 * @returns the label recorded in the child's descriptor and the parent's catalog.
 */
export function sideChatLabel(prompt: string): string {
  const line = prompt.replace(/\s+/gu, ' ').trim()
  const excerpt = line.length > LABEL_EXCERPT_LENGTH
    ? `${line.slice(0, LABEL_EXCERPT_LENGTH)}…`
    : line
  return `${SIDECHAT_LABEL_PREFIX}: ${excerpt}`
}

/**
 * Whether a child's own descriptor was written by this provider.
 * @param descriptor - the descriptor folded from the child's own events.
 * @returns whether the child is a side conversation.
 */
export function isSideChatDescriptor(descriptor: SubagentDescriptorData | undefined): boolean {
  return descriptor?.provider === SIDECHAT_PROVIDER
}

/**
 * Model-facing framing of a side conversation, contributed as runtime context
 * on the child agent only. It complements the delegation context every
 * in-process child receives, which alone reads like a task assignment and
 * routes denials to a delegating agent that does not exist here.
 */
export const SIDECHAT_CONTEXT
  = 'This conversation is a side conversation the user opened from their main session; '
    + 'it inherits that session\'s history up to the point it was opened. Answer the user '
    + 'directly here as their assistant. There is no delegating agent to report back to: '
    + 'a permission prompt reaches the user in this conversation, and an operation that is '
    + 'denied is reported to the user here.'
