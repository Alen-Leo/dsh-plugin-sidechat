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
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { SubagentDescriptorData, SubagentProvider } from '@deepseek-ai/dsh-subagent';
/** Provider name recorded in every side conversation's descriptor. */
export declare const SIDECHAT_PROVIDER = "sidechat";
/** Start of every side conversation's durable label (catalog row and tab chip). */
export declare const SIDECHAT_LABEL_PREFIX = "Side chat";
/**
 * The balanced completed-turn prefix of the parent's log: every event up to
 * and including the last `turn/end`. The in-flight turn is excluded because an
 * open tool-call turn cannot be replayed as a valid child session.
 * @param parent - the agent whose session log is sliced.
 * @returns the seed events, contiguous from seq 0; empty before any completed turn.
 */
export declare function completedTurnPrefix(parent: Agent): SessionEvent[];
/** The registered backend: continuable children seeded with the parent's completed turns. */
export declare const sideChatProvider: SubagentProvider;
/**
 * The durable label of one side conversation: the fixed prefix plus a
 * one-line excerpt of the first message.
 * @param prompt - the first message the user typed.
 * @returns the label recorded in the child's descriptor and the parent's catalog.
 */
export declare function sideChatLabel(prompt: string): string;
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
