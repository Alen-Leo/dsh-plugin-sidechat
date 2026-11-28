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
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session';
import type { SubagentDescriptorData, SubagentProvider } from '@deepseek-ai/dsh-subagent';
/** Provider name recorded in every side conversation's descriptor. */
export declare const SIDECHAT_PROVIDER = "sidechat";
/**
 * Durable label of every side conversation. Short by design: the parent's
 * subagent menu renders this label as its row title, and a message excerpt
 * there is truncated long before it identifies anything, while the child's
 * own name already distinguishes the rows.
 */
export declare const SIDECHAT_LABEL_PREFIX = "Side chat";
/**
 * The balanced completed-turn prefix of the parent's log: every event up to
 * and including the last `turn/end`. The in-flight turn is excluded because an
 * open tool-call turn cannot be replayed as a valid child session.
 * @param parent - the agent whose session log is sliced.
 * @returns the seed events, contiguous from seq 0; empty before any completed turn.
 */
export declare function completedTurnPrefix(parent: Agent): SessionEvent[];
/**
 * Record whether the next conversation under `childId` inherits its parent's
 * completed turns.
 * @param childId - the reserved child identity.
 * @param inherit - `false` starts the conversation with no inherited history.
 */
export declare function rememberSeedChoice(childId: SessionId, inherit: boolean): void;
/** Drop a choice whose creation failed, so its id can be reused. */
export declare function forgetSeedChoice(childId: SessionId): void;
/** The registered backend: continuable children, seeded with the parent's completed turns unless the user asked for a blank one. */
export declare const sideChatProvider: SubagentProvider;
/**
 * The durable label of one side conversation: the fixed prefix, nothing else.
 * The first message stays out of every shared surface that renders this label.
 * @returns the label recorded in the child's descriptor and the parent's catalog.
 */
export declare function sideChatLabel(): string;
/**
 * Whether a child's own descriptor was written by this provider.
 * @param descriptor - the descriptor folded from the child's own events.
 * @returns whether the child is a side conversation.
 */
export declare function isSideChatDescriptor(descriptor: SubagentDescriptorData | undefined): boolean;
/**
 * Model-facing framing of a side conversation, contributed as runtime context
 * on the child agent only. It complements the delegation context every
 * in-process child receives, which alone reads like a task assignment and
 * routes denials to a delegating agent that does not exist here.
 */
export declare const SIDECHAT_CONTEXT: string;
/**
 * Framing of a side conversation the user started with a blank context: the
 * same standing as {@link SIDECHAT_CONTEXT}, without the inherited history.
 */
export declare const SIDECHAT_CONTEXT_BLANK: string;
