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

import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type { SubagentDescriptorData } from '@deepseek-ai/dsh-subagent'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  completedTurnPrefix, forgetSeedChoice, isSideChatDescriptor, rememberSeedChoice, SIDECHAT_PROVIDER, sideChatLabel,
} from './provider.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The side-conversation Remote face, when dsh-plugin-sidechat is composed. */
    sidechat: SideChatService
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The first message is blank. */
    'sidechat/invalid-prompt': Record<never, never>
    /** The session has no completed turn whose context a side conversation could inherit. */
    'sidechat/no-context': Record<never, never>
    /** The addressed session is not a side conversation of the caller's session. */
    'sidechat/not-side-chat': { readonly childSessionId: SessionId }
    /** The side conversation kept running past the interruption wait; retry later. */
    'sidechat/busy': { readonly childSessionId: SessionId }
    /** The provider/model route is not available on this Host. */
    'sidechat/model-unavailable': { readonly provider: string, readonly model: string }
    /** The requested permission preset is not offered by this deployment. */
    'sidechat/preset-unavailable': { readonly preset: string }
  }
}

/** Preset values a side conversation may be started with; `auto` keeps its own admission. */
const STARTABLE_PRESETS = new Set(['read-only', 'workspace-write', 'danger-full-access'])

/** The one LLM registry call a model choice is validated through. */
interface LlmRouteResolver {
  resolveCallConfig(config: ModelSelection, signal?: AbortSignal): Promise<unknown>
}

/**
 * Normalize a requested model route: a provider and model id, plus an optional
 * reasoning effort. Used by the Host for both a live switch and a cold resume.
 * @param raw - the client's selection, treated as untrusted.
 * @returns the detached selection recorded on the child's log.
 * @throws {RemoteError} `gateway/bad-request` when the intent is incomplete.
 */
function normalizeSelection(raw: ModelSelection): ModelSelection {
  const provider = typeof raw?.provider === 'string' ? raw.provider.trim() : ''
  const model = typeof raw?.model === 'string' ? raw.model.trim() : ''
  const effort = typeof raw?.reasoningEffort === 'string' ? raw.reasoningEffort.trim() : ''
  if (provider === '' || model === '') {
    throw new RemoteError('gateway/bad-request', 'a model selection needs a provider and a model', {})
  }
  return { provider, model, ...(effort === '' ? {} : { reasoningEffort: ReasoningEffortId(effort) }) }
}

/** How long an interrupted side conversation may take to settle before `stop`/`remove` gives up. */
export const SETTLE_TIMEOUT_MS = 15_000

/** Identity of the side conversation `create` started. */
export interface SideChatCreated {
  readonly childSessionId: SessionId
}

/** One session's stored header and the descriptor folded from its own events. */
interface OwnDescriptor {
  readonly session: SessionHeader
  readonly descriptor: SubagentDescriptorData | undefined
}

/**
 * Remote face of the plugin, registered as the `sidechat` Cordis service.
 * Parameters keep plain identifier names: the Gateway reads them from the
 * compiled signature (`agent` resolves to the live Agent, a trailing `signal`
 * is the carrier's cancellation).
 */
export class SideChatService extends TypertRemoteService {
  /**
   * Model choices waiting for a side conversation's own log, applied when it
   * starts: a choice made while it was cold, or the route picked at creation.
   */
  private readonly pendingSelections = new Map<SessionId, ModelSelection>()
  /** Permission presets chosen for a conversation that does not exist yet. */
  private readonly pendingPresets = new Map<SessionId, string>()

  constructor(ctx: Context) {
    super(ctx, 'sidechat')
  }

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
  @Remote({ resources: { session: (agent) => agent } })
  async create(
    agent: Agent,
    text: string,
    selection: ModelSelection | undefined,
    preset: string | undefined,
    inheritContext: boolean | undefined,
    signal: AbortSignal,
  ): Promise<SideChatCreated> {
    const prompt = text.trim()
    if (prompt === '') {
      throw new RemoteError('sidechat/invalid-prompt', 'the first message must not be empty', {})
    }
    const inherit = inheritContext ?? true
    if (inherit && completedTurnPrefix(agent).length === 0) {
      throw new RemoteError(
        'sidechat/no-context',
        'the session has no completed turn yet, so there is no context to inherit',
        {},
      )
    }
    const agentOptions = selection === undefined ? undefined : await this.resolveRoute(selection)
    const chosenPreset = this.resolvePreset(preset)
    // The reserved id is how the seed choice, the model choice, and the preset
    // reach `subagent/start` and the provider: all run inside this call, before
    // it returns.
    const childId = randomUUID() as unknown as SessionId
    rememberSeedChoice(childId, inherit)
    if (agentOptions !== undefined) this.pendingSelections.set(childId, agentOptions)
    if (chosenPreset !== undefined) this.pendingPresets.set(childId, chosenPreset)
    try {
      const activation = await this.ctx.subagents.startActivation({
        provider: SIDECHAT_PROVIDER,
        parent: agent,
        label: sideChatLabel(),
        prompt: [{ type: 'text', text: prompt }],
        ...(agentOptions === undefined ? {} : { agentOptions }),
        childId,
        signal,
        // Caller delivery: the main conversation is never notified about the side conversation.
        delivery: 'caller',
      })
      return { childSessionId: activation.childId }
    } catch (error: unknown) {
      forgetSeedChoice(childId)
      this.pendingSelections.delete(childId)
      this.pendingPresets.delete(childId)
      throw error
    }
  }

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
  @Remote({ resources: { session: (_agent, childSessionId) => childSessionId } })
  async selectModel(agent: Agent, childSessionId: SessionId, selection: ModelSelection, signal: AbortSignal): Promise<void> {
    if (!await this.owns(agent, childSessionId)) {
      throw new RemoteError('sidechat/not-side-chat', 'not a side conversation of this session', { childSessionId })
    }
    signal.throwIfAborted()
    const selected = await this.resolveRoute(selection)
    signal.throwIfAborted()
    const child = this.ctx.agents.get(childSessionId)
    if (child !== undefined) {
      child.model.select(selected)
      return
    }
    this.pendingSelections.set(childSessionId, selected)
  }

  /**
   * Validate one requested model route against the LLM registry.
   * @param selection - untrusted provider/model/effort intent.
   * @returns the detached route.
   * @throws {RemoteError} `gateway/bad-request` for an incomplete intent, or
   *   `sidechat/model-unavailable` when the Host cannot resolve the route.
   */
  private async resolveRoute(selection: ModelSelection): Promise<ModelSelection> {
    const selected = normalizeSelection(selection)
    const llm = this.ctx.get('llm') as unknown as LlmRouteResolver | undefined
    if (llm !== undefined) {
      try {
        await llm.resolveCallConfig(selected)
      } catch (error: unknown) {
        throw new RemoteError('sidechat/model-unavailable', error instanceof Error ? error.message : String(error), {
          provider: selected.provider,
          model: selected.model,
        })
      }
    }
    return selected
  }

  /**
   * Validate one requested permission preset against this deployment's table.
   * `auto` is refused here: its admission is an integration gate that must run
   * on a live session, not inside the creation hook.
   * @param preset - the client's preset name, or omission to mirror the parent.
   * @returns the accepted preset name, or `undefined`.
   * @throws {RemoteError} `gateway/bad-request` for an unknown name and
   *   `sidechat/preset-unavailable` when the deployment does not offer it.
   */
  private resolvePreset(preset: string | undefined): string | undefined {
    if (preset === undefined) return undefined
    const name = typeof preset === 'string' ? preset.trim() : ''
    if (name === '') throw new RemoteError('gateway/bad-request', 'a permission preset needs a name', {})
    const presets = this.ctx.get('permissionPresets')
    if (presets === undefined) {
      throw new RemoteError('sidechat/preset-unavailable', 'this deployment composes no permission presets', { preset: name })
    }
    if (!presets.names.includes(name) || !STARTABLE_PRESETS.has(name)) {
      throw new RemoteError('sidechat/preset-unavailable', `unknown permission preset "${name}"`, { preset: name })
    }
    return name
  }

  /**
   * Apply the preset chosen for a conversation that was just created. Runs from
   * `subagent/start`; a deployment that refuses the switch falls back to the
   * parent mirror.
   * @param child - the side conversation that just started.
   * @returns whether the chosen preset was applied.
   */
  applyPendingPreset(child: Agent): boolean {
    const preset = this.pendingPresets.get(child.id)
    if (preset === undefined) return false
    this.pendingPresets.delete(child.id)
    const presets = this.ctx.get('permissionPresets')
    if (presets === undefined) return false
    try {
      presets.set(child.session, preset)
      return true
    } catch (error: unknown) {
      this.ctx.logger.warn(
        `sidechat: could not apply permission preset "${preset}" to side conversation ${child.id}: `
        + (error instanceof Error ? error.message : String(error)),
      )
      return false
    }
  }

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
  applyPendingSelection(child: Agent): boolean {
    const selected = this.pendingSelections.get(child.id)
    if (selected === undefined) return false
    this.pendingSelections.delete(child.id)
    child.model.select(selected)
    return true
  }

  /**
   * Interrupt a running side conversation; a cold one is left as it is.
   * Other subagent children are ignored, so the browser half can call this for
   * every closed `subagentchat` tab.
   * @param agent - the parent session.
   * @param childSessionId - the side conversation.
   * @param signal - carrier cancellation.
   */
  @Remote({ resources: { session: (_agent, childSessionId) => childSessionId } })
  async stop(agent: Agent, childSessionId: SessionId, signal: AbortSignal): Promise<void> {
    if (await this.owns(agent, childSessionId)) await this.settle(childSessionId, signal)
  }

  /**
   * Delete a side conversation: its transcript directory and cached projections.
   * @param agent - the parent session.
   * @param childSessionId - the side conversation.
   * @param signal - carrier cancellation.
   */
  @Remote({ resources: { session: (_agent, childSessionId) => childSessionId } })
  async remove(agent: Agent, childSessionId: SessionId, signal: AbortSignal): Promise<void> {
    if (!await this.owns(agent, childSessionId)) {
      throw new RemoteError('sidechat/not-side-chat', 'not a side conversation of this session', { childSessionId })
    }
    await this.settle(childSessionId, signal)
    await this.deleteRecords(childSessionId)
  }

  /**
   * Delete every side conversation of one session; runs when that session is archived.
   * @param parentSessionId - the archived session.
   */
  async removeArchived(parentSessionId: SessionId): Promise<void> {
    const entries = await this.ctx.subagents.listDescendants(parentSessionId)
    for (const entry of entries) {
      if (entry.kind !== 'child' || entry.parentId !== parentSessionId) continue
      try {
        if (!isSideChatDescriptor((await this.readOwn(entry.id))?.descriptor)) continue
        await this.settle(entry.id)
        await this.deleteRecords(entry.id)
      } catch (error: unknown) {
        this.ctx.logger.warn(
          `sidechat: removing "${entry.id}" of archived session "${parentSessionId}" failed: ${String(error)}`,
        )
      }
    }
  }

  /** Whether `childSessionId` is a side conversation whose durable parent is `agent`'s session. */
  private async owns(agent: Agent, childSessionId: SessionId): Promise<boolean> {
    const own = await this.readOwn(childSessionId)
    return own !== undefined
      && own.session.parentSession === agent.session.header.id
      && isSideChatDescriptor(own.descriptor)
  }

  /** The child's header plus the descriptor folded from its own (non-inherited) events; undefined when unreadable. */
  private async readOwn(childSessionId: SessionId): Promise<OwnDescriptor | undefined> {
    try {
      const snapshot = await this.ctx.sessionQuery.readSession(childSessionId)
      return {
        session: snapshot.session,
        descriptor: foldSubagentDescriptor(snapshot.events.slice(snapshot.inheritedEventCount)),
      }
    } catch {
      return undefined
    }
  }

  /**
   * Interrupt a live side conversation and wait until its agent has left the
   * registry, so no writer is left behind before its files are deleted.
   * A side conversation that is already cold needs nothing.
   */
  private async settle(childSessionId: SessionId, signal?: AbortSignal): Promise<void> {
    if (this.ctx.agents.get(childSessionId) === undefined) return
    signal?.throwIfAborted()
    const disposed = Promise.withResolvers<void>()
    const dispose = this.ctx.on('agent/disposed', ({ agent }) => {
      if (agent.id === childSessionId) disposed.resolve()
    })
    let timer: NodeJS.Timeout | undefined
    try {
      this.ctx.subagents.interrupt(childSessionId, { kind: 'user' })
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => { resolve('timeout') }, SETTLE_TIMEOUT_MS)
      })
      const aborted = signal === undefined ? undefined : new Promise<'aborted'>((resolve) => {
        signal.addEventListener('abort', () => { resolve('aborted') }, { once: true })
      })
      const outcome = await Promise.race([disposed.promise, timeout, ...(aborted === undefined ? [] : [aborted])])
      if (outcome === 'timeout') {
        throw new RemoteError('sidechat/busy', 'the side conversation did not settle after the interrupt', { childSessionId })
      }
      signal?.throwIfAborted()
    } finally {
      clearTimeout(timer)
      dispose()
    }
  }

  /** Delete the transcript directory and the cached projections of one session. */
  private async deleteRecords(childSessionId: SessionId): Promise<void> {
    this.pendingSelections.delete(childSessionId)
    this.pendingPresets.delete(childSessionId)
    const snapshot = await this.ctx.sessionPersistence.stat(childSessionId)
    if (snapshot?.location !== undefined) {
      // The JSONL backend gives each session a directory of its own below the project directory.
      await rm(dirname(snapshot.location.path), { recursive: true, force: true })
    }
    await this.ctx.get('storageDomain')?.get('session_projcache')?.table('sessions').delete(childSessionId)
  }
}
