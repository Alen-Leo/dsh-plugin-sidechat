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

import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type { SubagentDescriptorData } from '@deepseek-ai/dsh-subagent'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { completedTurnPrefix, isSideChatDescriptor, SIDECHAT_PROVIDER, sideChatLabel } from './provider.ts'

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
  }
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
  constructor(ctx: Context) {
    super(ctx, 'sidechat')
  }

  /**
   * Start a side conversation of `agent`'s session with the user's first message.
   * @param agent - the session the conversation is opened from.
   * @param text - the first message.
   * @param signal - carrier cancellation.
   * @returns the child identity, for the `subagentchat` sidebar address.
   */
  @Remote({ resources: { session: (agent) => agent } })
  async create(agent: Agent, text: string, signal: AbortSignal): Promise<SideChatCreated> {
    const prompt = text.trim()
    if (prompt === '') {
      throw new RemoteError('sidechat/invalid-prompt', 'the first message must not be empty', {})
    }
    if (completedTurnPrefix(agent).length === 0) {
      throw new RemoteError(
        'sidechat/no-context',
        'the session has no completed turn yet, so there is no context to inherit',
        {},
      )
    }
    const activation = await this.ctx.subagents.startActivation({
      provider: SIDECHAT_PROVIDER,
      parent: agent,
      label: sideChatLabel(prompt),
      prompt: [{ type: 'text', text: prompt }],
      signal,
      // Caller delivery: the main conversation is never notified about the side conversation.
      delivery: 'caller',
    })
    return { childSessionId: activation.childId }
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
    const snapshot = await this.ctx.sessionPersistence.stat(childSessionId)
    if (snapshot?.location !== undefined) {
      // The JSONL backend gives each session a directory of its own below the project directory.
      await rm(dirname(snapshot.location.path), { recursive: true, force: true })
    }
    await this.ctx.get('storageDomain')?.get('session_projcache')?.table('sessions').delete(childSessionId)
  }
}
