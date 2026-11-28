/**
 * Host half of dsh-plugin-sidechat.
 *
 * Registers the `sidechat` subagent backend (continuable fork children seeded
 * with the parent's completed turns), the `sidechat` Remote service the browser
 * half drives, and the Host hooks that keep side conversations framed for the
 * model, permitted and routed like their parent, silent in the parent's
 * transcript, and cleaned up when their parent session is archived.
 * @module dsh-plugin-sidechat
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { markCallerDelivery } from './delivery.ts'
import { withoutSideChatNotices } from './notices.ts'
import { inheritParentPermission } from './permission.ts'
import { SIDECHAT_CONTEXT, SIDECHAT_CONTEXT_BLANK, SIDECHAT_PROVIDER, sideChatProvider } from './provider.ts'
import { SideChatService } from './service.ts'

/** Required services: the subagent runtime, the agent registry, and durable session storage. */
export const inject = ['subagents', 'agents', 'sessions', 'sessionQuery', 'sessionPersistence']

/**
 * Register the provider, the Remote service, and the lifecycle hooks.
 * @param ctx - plugin context owning every registration.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.subagents.registerProvider(sideChatProvider), 'sidechat: provider')
  const service = new SideChatService(ctx)

  // Per-agent framing: registered on the child's own context (so it leaves
  // with the agent) and also held here, because unloading this plugin does
  // not dispose agent contexts by itself.
  const framings = new Map<SessionId, () => void>()
  // Every side conversation seen starting, live or cold: the settlement
  // filter below needs a cold child's id before its turn ends.
  const sideChats = new Set<SessionId>()
  ctx.on('subagent/start', (info) => {
    if (info.provider !== SIDECHAT_PROVIDER) return
    sideChats.add(info.id)
    // A resumed side conversation is parent-delivered in the runtime's eyes;
    // switch it back so its settlement never wakes the main conversation.
    markCallerDelivery(ctx, info.id)
    const child = ctx.agents.get(info.id)
    if (child === undefined) return
    framings.set(info.id, child.ctx.effect(
      () => child.ctx.systemPrompt.context({
        name: 'sidechat:framing',
        order: child.ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
        // The child knows which standing it was created with: inherited history or blank.
        text: child.session.header.isSeeded ? SIDECHAT_CONTEXT : SIDECHAT_CONTEXT_BLANK,
      }),
      'sidechat: framing',
    ))
    if (!service.applyPendingPreset(child)) inheritParentPermission(ctx, child, info.parentSessionId)
    // A model choice made while this conversation was cold lands before its
    // first step resolves a route.
    service.applyPendingSelection(child)
  })
  ctx.on('subagent/end', (info) => { framings.delete(info.id) })
  ctx.effect(() => () => {
    for (const dispose of framings.values()) dispose()
    framings.clear()
  }, 'sidechat: framing owners')

  // The main conversation never hears that a side conversation finished: a
  // resumed side conversation is parent-delivered in the runtime's eyes.
  ctx.on('agent/pre-step', (payload, next) => withoutSideChatNotices(sideChats, payload, next))

  ctx.on('workspace/session-archived', ({ sessionId }) => service.removeArchived(sessionId))
}
