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
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent';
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
        /** The provider/model route is not available on this Host. */
        'sidechat/model-unavailable': {
            readonly provider: string;
            readonly model: string;
        };
        /** The requested permission preset is not offered by this deployment. */
        'sidechat/preset-unavailable': {
            readonly preset: string;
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
    /**
     * Model choices waiting for a side conversation's own log, applied when it
     * starts: a choice made while it was cold, or the route picked at creation.
     */
    private readonly pendingSelections;
    /** Permission presets chosen for a conversation that does not exist yet. */
    private readonly pendingPresets;
    constructor(ctx: Context);
    /**
     * Start a side conversation of `agent`'s session with the user's first message.
     * @param agent - the session the conversation is opened from.
     * @param text - the first message.
     * @param selection - model route chosen for this conversation, or omission to
     *   inherit the parent's current one. Recorded on the child when it starts
     *   (see {@link applyPendingSelection}); also passed as its creation options.
     * @param preset - permission preset chosen for this conversation, or omission
     *   to mirror the parent's.
     * @param inheritContext - `false` starts the conversation with no inherited
     *   history; omission inherits, and then the parent needs a completed turn.
     * @param signal - carrier cancellation.
     * @returns the child identity, for the `subagentchat` sidebar address.
     */
    create(agent: Agent, text: string, selection: ModelSelection | undefined, preset: string | undefined, inheritContext: boolean | undefined, signal: AbortSignal): Promise<SideChatCreated>;
    /**
     * Record a model and reasoning choice for one side conversation. A live child
     * records it durably on its own log, which the next step and every resume read;
     * a cold child keeps the choice in memory until `subagent/start` applies it,
     * because the runtime owns that log and exposes no cold write.
     * @param agent - the parent session.
     * @param childSessionId - the side conversation.
     * @param selection - provider, model, and optional reasoning effort.
     * @param signal - carrier cancellation.
     */
    selectModel(agent: Agent, childSessionId: SessionId, selection: ModelSelection, signal: AbortSignal): Promise<void>;
    /**
     * Validate one requested model route against the LLM registry.
     * @param selection - untrusted provider/model/effort intent.
     * @returns the detached route.
     * @throws {RemoteError} `gateway/bad-request` for an incomplete intent, or
     *   `sidechat/model-unavailable` when the Host cannot resolve the route.
     */
    private resolveRoute;
    /**
     * Validate one requested permission preset against this deployment's table.
     * `auto` is refused here: its admission is an integration gate that must run
     * on a live session, not inside the creation hook.
     * @param preset - the client's preset name, or omission to mirror the parent.
     * @returns the accepted preset name, or `undefined`.
     * @throws {RemoteError} `gateway/bad-request` for an unknown name and
     *   `sidechat/preset-unavailable` when the deployment does not offer it.
     */
    private resolvePreset;
    /**
     * Apply the preset chosen for a conversation that was just created. Runs from
     * `subagent/start`; a deployment that refuses the switch falls back to the
     * parent mirror.
     * @param child - the side conversation that just started.
     * @returns whether the chosen preset was applied.
     */
    applyPendingPreset(child: Agent): boolean;
    /**
     * Apply a choice recorded before the side conversation's own log could take
     * it. Runs from `subagent/start`, before the first step can resolve a model.
     *
     * Creation needs this as much as a cold resume does: the loop reads the
     * session's `modelSelection` projection ahead of the creation options, and
     * an inheriting child is seeded with the parent's log, whose `request/header`
     * events fold into `lastUsed` — the parent's route. `agentOptions` alone is
     * only the fallback for a blank child with nothing recorded. A recorded
     * `model/selection` is `pending` and wins over both; the first `request/header`
     * written under it then retires it, so a cold resume replays the choice.
     * @param child - the side conversation that just started.
     * @returns whether a pending choice was applied.
     */
    applyPendingSelection(child: Agent): boolean;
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
