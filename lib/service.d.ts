/**
 * The `sidechat` Remote service: the browser half's three operations on side
 * conversations plus the archive sweep.
 *
 * - `create` starts a side conversation as a continuable fork child of the
 *   caller's session with the user's first message.
 * - `stop` interrupts a running side conversation and lets its agent settle
 *   back to a cold record; the transcript stays on disk and the conversation
 *   can be reopened from the parent's subagent menu.
 * - `remove` additionally deletes the transcript and its derived records.
 * @module dsh-plugin-sidechat/service
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** The side-conversation Remote face, when dsh-plugin-sidechat is composed. */
        sidechat: SideChatService;
    }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface RemoteErrorDetailsMap {
        /** The first message is blank. */
        'sidechat/invalid-prompt': Record<never, never>;
        /** The session has no completed turn whose context a side conversation could inherit. */
        'sidechat/no-context': Record<never, never>;
        /** The addressed session is not a side conversation of the caller's session. */
        'sidechat/not-side-chat': {
            readonly childSessionId: SessionId;
        };
        /** The side conversation kept running past the interruption wait; retry later. */
        'sidechat/busy': {
            readonly childSessionId: SessionId;
        };
    }
}
/** How long an interrupted side conversation may take to settle before `stop`/`remove` gives up. */
export declare const SETTLE_TIMEOUT_MS = 15000;
/** Identity of the side conversation `create` started. */
export interface SideChatCreated {
    readonly childSessionId: SessionId;
}
/**
 * Remote face of the plugin, registered as the `sidechat` Cordis service.
 * Parameters keep plain identifier names: the Gateway reads them from the
 * compiled signature (`agent` resolves to the live Agent, a trailing `signal`
 * is the carrier's cancellation).
 */
export declare class SideChatService extends TypertRemoteService {
    constructor(ctx: Context);
    /**
     * Start a side conversation of `agent`'s session with the user's first message.
     * @param agent - the session the conversation is opened from.
     * @param text - the first message.
     * @param signal - carrier cancellation.
     * @returns the child identity, for the `subagentchat` sidebar address.
     */
    create(agent: Agent, text: string, signal: AbortSignal): Promise<SideChatCreated>;
    /**
     * Interrupt a running side conversation; a cold one is left as it is.
     * Other subagent children are ignored, so the browser half can call this for
     * every closed `subagentchat` tab.
     * @param agent - the parent session.
     * @param childSessionId - the side conversation.
     * @param signal - carrier cancellation.
     */
    stop(agent: Agent, childSessionId: SessionId, signal: AbortSignal): Promise<void>;
    /**
     * Delete a side conversation: its transcript directory and cached projections.
     * @param agent - the parent session.
     * @param childSessionId - the side conversation.
     * @param signal - carrier cancellation.
     */
    remove(agent: Agent, childSessionId: SessionId, signal: AbortSignal): Promise<void>;
    /**
     * Delete every side conversation of one session; runs when that session is archived.
     * @param parentSessionId - the archived session.
     */
    removeArchived(parentSessionId: SessionId): Promise<void>;
    /** Whether `childSessionId` is a side conversation whose durable parent is `agent`'s session. */
    private owns;
    /** The child's header plus the descriptor folded from its own (non-inherited) events; undefined when unreadable. */
    private readOwn;
    /**
     * Interrupt a live side conversation and wait until its agent has left the
     * registry, so no writer is left behind before its files are deleted.
     * A side conversation that is already cold needs nothing.
     */
    private settle;
    /** Delete the transcript directory and the cached projections of one session. */
    private deleteRecords;
}
