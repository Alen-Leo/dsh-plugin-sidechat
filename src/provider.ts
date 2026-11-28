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
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type {
  ContinuableCreateRequest,
  ContinuableCreateSpec,
  SubagentDescriptorData,
  SubagentProvider,
} from '@deepseek-ai/dsh-subagent'

/** Provider name recorded in every side conversation's descriptor. */
export const SIDECHAT_PROVIDER = 'sidechat'

/**
 * Durable label of every side conversation. Short by design: the parent's
 * subagent menu renders this label as its row title, and a message excerpt
 * there is truncated long before it identifies anything, while the child's
 * own name already distinguishes the rows.
 */
export const SIDECHAT_LABEL_PREFIX = 'Side chat'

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

/**
 * Seed choices made for a conversation that does not exist yet, by reserved
 * child id. Creation decides between inheriting the parent's completed turns
 * and starting blank; the choice is consumed by the provider below.
 */
const seedChoices = new Map<SessionId, boolean>()

/**
 * Record whether the next conversation under `childId` inherits its parent's
 * completed turns.
 * @param childId - the reserved child identity.
 * @param inherit - `false` starts the conversation with no inherited history.
 */
export function rememberSeedChoice(childId: SessionId, inherit: boolean): void {
  seedChoices.set(childId, inherit)
}

/** Drop a choice whose creation failed, so its id can be reused. */
export function forgetSeedChoice(childId: SessionId): void {
  seedChoices.delete(childId)
}

/** Take one creation's seed choice; omission inherits, as every earlier build did. */
function takeSeedChoice(childId: SessionId): boolean {
  const inherit = seedChoices.get(childId)
  seedChoices.delete(childId)
  return inherit ?? true
}

/** The registered backend: continuable children, seeded with the parent's completed turns unless the user asked for a blank one. */
export const sideChatProvider: SubagentProvider = {
  name: SIDECHAT_PROVIDER,
  capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: false },
  inheritsParentContext: true,
  prepareContinuable(request: ContinuableCreateRequest): Promise<ContinuableCreateSpec> {
    if (!takeSeedChoice(request.sessionId)) return Promise.resolve({})
    // Captured once at creation: the prefix becomes the child's own durable
    // transcript, so a later cold resume replays it instead of re-forking.
    const seed = completedTurnPrefix(request.parent)
    return Promise.resolve(seed.length > 0 ? { seed } : {})
  },
}

/**
 * The durable label of one side conversation: the fixed prefix, nothing else.
 * The first message stays out of every shared surface that renders this label.
 * @returns the label recorded in the child's descriptor and the parent's catalog.
 */
export function sideChatLabel(): string {
  return SIDECHAT_LABEL_PREFIX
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

/**
 * Framing of a side conversation the user started with a blank context: the
 * same standing as {@link SIDECHAT_CONTEXT}, without the inherited history.
 */
export const SIDECHAT_CONTEXT_BLANK
  = 'This conversation is a side conversation the user opened from their main session, '
    + 'started with no inherited history. Answer the user directly here as their assistant, '
    + 'and ask for any context you need. There is no delegating agent to report back to: '
    + 'a permission prompt reaches the user in this conversation, and an operation that is '
    + 'denied is reported to the user here.'
