/**
 * Shared test doubles: minimal Host services over a real cordis `Context`.
 * @module dsh-plugin-sidechat/tests/helpers
 */

import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence'
import type { SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'
import type { SubagentActivationSpec, SubagentDescendantListEntry, SubagentProvider } from '@deepseek-ai/dsh-subagent'
import { SIDECHAT_PROVIDER } from '../lib/provider.js'

/** Brand a test id. */
export const sid = (id: string): SessionId => id as SessionId

/** A cancellation signal for direct Remote-method calls. */
export const signal = (): AbortSignal => new AbortController().signal

/** One log event with only the fields the plugin reads. */
export function event(type: string, seq: number): SessionEvent {
  return { type, seq, time: seq, data: {} } as unknown as SessionEvent
}

/** A parent log with `completed` closed turns and, optionally, one open turn. */
export function parentLog(completed: number, openTurn = false): SessionEvent[] {
  const events: SessionEvent[] = []
  let seq = 0
  for (let turn = 0; turn < completed; turn++) {
    events.push(event('turn/start', seq++), event('user/message', seq++), event('assistant/message', seq++), event('turn/end', seq++))
  }
  if (openTurn) events.push(event('turn/start', seq++), event('user/message', seq++), event('tool/call', seq))
  return events
}

/** An agent whose session log is `events`; `onSelect` records model switches. */
export function fakeAgent(id: string, events: SessionEvent[], ctx?: Context, onSelect?: (selection: unknown) => void): Agent {
  const header = { id, createdAt: 0, cwd: '/tmp/project', isSeeded: true } as unknown as SessionHeader
  const model = { current: () => undefined, select: (selection: unknown) => { onSelect?.(selection) } }
  const agent = { id, session: { header, snapshotEvents: () => events }, model }
  return (ctx === undefined ? agent : { ...agent, ctx }) as unknown as Agent
}

/** Everything the fake services recorded. */
export interface FakeCalls {
  readonly providers: SubagentProvider[]
  readonly starts: SubagentActivationSpec[]
  readonly interrupts: string[]
  readonly cacheDeletes: string[]
}

export interface Fakes {
  readonly ctx: Context
  readonly calls: FakeCalls
  /** Live agents by session id; the plugin reads it through `ctx.agents.get`. */
  readonly live: Map<SessionId, Agent>
  /** Live activations the fake manager would hold, by child session id. */
  readonly resident: Map<SessionId, { delivery: 'parent' | 'caller' }>
  /** Children whose interrupt is ignored, as pending inbox work would cause. */
  readonly interruptImmune: Set<SessionId>
  /** Children whose projection-cache delete fails. */
  readonly cacheFailures: Set<SessionId>
  /** Stored child logs by session id; each entry becomes a `SessionLogSnapshot`. */
  readonly logs: Map<SessionId, { readonly header: SessionHeader, readonly ownEvents: SessionEvent[] }>
  /** Stored transcripts by session id, mapped to the artifact path `stat` reports. */
  readonly transcripts: Map<SessionId, string>
  /** Catalog rows `listDescendants` answers for a root session id. */
  readonly catalogs: Map<SessionId, SubagentDescendantListEntry[]>
  /** Descriptors `systemPrompt.context` registered on child contexts. */
  readonly contexts: Array<{ readonly name: string, readonly text: string }>
}

/** Install fake `subagents`, `agents`, `sessions`, `sessionQuery`, `sessionPersistence`, `storageDomain`, and `systemPrompt` services. */
export function installFakes(): Fakes {
  const ctx = new Context()
  const calls: FakeCalls = { providers: [], starts: [], interrupts: [], cacheDeletes: [] }
  const live = new Map<SessionId, Agent>()
  const interruptImmune = new Set<SessionId>()
  const cacheFailures = new Set<SessionId>()
  const logs = new Map<SessionId, { readonly header: SessionHeader, readonly ownEvents: SessionEvent[] }>()
  const transcripts = new Map<SessionId, string>()
  const catalogs = new Map<SessionId, SubagentDescendantListEntry[]>()
  const contexts: Array<{ readonly name: string, readonly text: string }> = []
  const resident = new Map<SessionId, { delivery: 'parent' | 'caller' }>()
  let nextChild = 1

  const subagents = {
    // The private manager face the delivery probe reaches through the service.
    manager: { resident },
    registerProvider(provider: SubagentProvider): () => void {
      calls.providers.push(provider)
      return () => { calls.providers.splice(calls.providers.indexOf(provider), 1) }
    },
    async startActivation(spec: SubagentActivationSpec) {
      calls.starts.push(spec)
      // A reserved id is honored, exactly as the real manager does.
      const childId = (spec as { childId?: SessionId }).childId ?? sid(`child-${nextChild++}`)
      // The manager materializes the child with its descriptor; a live child
      // settles (and leaves the registry) once its turn ends.
      logs.set(childId, {
        header: {
          id: childId, createdAt: 0, cwd: '/tmp/project', parentSession: spec.parent.id,
          origin: 'subagent', isSeeded: true,
        } as unknown as SessionHeader,
        ownEvents: [
          {
            type: 'subagent/descriptor', seq: 0, time: 0,
            data: { version: 3, mode: 'continuable', provider: SIDECHAT_PROVIDER, label: spec.label },
          } as unknown as SessionEvent,
          event('turn/start', 1), event('user/message', 2), event('turn/end', 3),
        ],
      })
      transcripts.set(childId, `/tmp/project/${childId}/session.v4.jsonl.zstd`)
      live.set(childId, fakeAgent(childId, []))
      return { childId, name: childId, result: new Promise(() => {}), dispose: async () => { live.delete(childId) } }
    },
    interrupt(targetSessionId: SessionId): void {
      calls.interrupts.push(targetSessionId)
      const agent = live.get(targetSessionId)
      if (agent === undefined || interruptImmune.has(targetSessionId)) return
      // A cancelled turn settles asynchronously and the agent leaves the registry.
      queueMicrotask(() => {
        live.delete(targetSessionId)
        void ctx.parallel('agent/disposed', { agent })
      })
    },
    async listDescendants(rootSessionId: SessionId): Promise<SubagentDescendantListEntry[]> {
      return catalogs.get(rootSessionId) ?? []
    },
  }
  const agents = { get: (id: SessionId) => live.get(id) }
  const sessionQuery = {
    async readSession(id: SessionId): Promise<SessionLogSnapshot> {
      const stored = logs.get(id)
      if (stored === undefined) throw new Error(`SESSION_QUERY_SESSION_NOT_FOUND: ${id}`)
      return {
        session: stored.header,
        inheritedEventCount: 4 as SessionLogSnapshot['inheritedEventCount'],
        events: [...parentLog(1), ...stored.ownEvents],
      }
    },
  }
  const sessionPersistence = {
    async stat(id: SessionId): Promise<SessionPersistenceSnapshot | undefined> {
      const path = transcripts.get(id)
      return path === undefined
        ? undefined
        : { header: logs.get(id)!.header, revision: 'r' as never, location: { kind: 'jsonl', path } }
    },
  }
  const storageDomain = {
    get: (name: string) => name === 'session_projcache'
      ? {
        table: (table: string) => table === 'sessions'
          ? {
            delete: async (key: string) => {
              if (cacheFailures.has(sid(key))) throw new Error('disk')
              calls.cacheDeletes.push(key)
              return true
            },
          }
          : undefined,
      }
      : undefined,
  }
  const systemPrompt = {
    getContextOrder: () => 300,
    context(definition: { name: string, text: string }): () => void {
      contexts.push({ name: definition.name, text: definition.text })
      return () => { contexts.splice(contexts.findIndex(entry => entry.name === definition.name), 1) }
    },
  }
  ctx.reflect.provide('subagents', subagents as never)
  ctx.reflect.provide('agents', agents as never)
  ctx.reflect.provide('sessions', {} as never)
  ctx.reflect.provide('sessionQuery', sessionQuery as never)
  ctx.reflect.provide('sessionPersistence', sessionPersistence as never)
  ctx.reflect.provide('storageDomain', storageDomain as never)
  ctx.reflect.provide('systemPrompt', systemPrompt as never)
  return { ctx, calls, live, resident, interruptImmune, cacheFailures, logs, transcripts, catalogs, contexts }
}

/** A catalog row for a continuable child of `parentId`. */
export function catalogRow(parentId: string, id: string, label = 'Side chat: hi'): SubagentDescendantListEntry {
  return {
    kind: 'child', id: sid(id), parentId: sid(parentId), depth: 1, hasChildren: false,
    activity: 'inactive', mode: 'continuable', label, name: id,
  } as SubagentDescendantListEntry
}

/** Rewrite the stored descriptor provider of a child, as another backend's child would carry. */
export function withProvider(fakes: Fakes, childId: string, provider: string): void {
  const stored = fakes.logs.get(sid(childId))!
  stored.ownEvents[0] = {
    type: 'subagent/descriptor', seq: 0, time: 0,
    data: { version: 3, mode: 'continuable', provider, label: 'x' },
  } as unknown as SessionEvent
}
