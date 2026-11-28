/**
 * Delivery policy of a side conversation's activation.
 *
 * The subagent runtime reports a settled child to its parent by default: the
 * notice opens a turn of the main conversation. Caller-delivered activations
 * are exempt, but only a child's FIRST activation is created that way — a cold
 * resume takes the parent default, because the policy is not durable and
 * `SubagentActivationSpec` exposes no later setter. Flipping the live
 * activation before the child settles is therefore the only way to keep the
 * main conversation completely untouched: the manager reads this field exactly
 * once, in `notifySettlement`.
 *
 * The field is private in dsh-subagent, so the probe is optional and guarded.
 * A runtime that moves it leaves the pre-step filter in `notices.ts` as the
 * fallback; a contentless turn may then still appear in the parent.
 * @module dsh-plugin-sidechat/delivery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** The one activation field this plugin adjusts. */
interface ResidentActivation {
  delivery: 'parent' | 'caller'
}

/** The manager face reached through the subagent service. */
interface SubagentManagerFace {
  readonly resident: ReadonlyMap<SessionId, ResidentActivation>
}

/** The subagent service's private manager field, probed at runtime. */
interface SubagentServiceFace {
  readonly manager: SubagentManagerFace | undefined
}

/**
 * Mark one live activation as caller-delivered, so its settlement never opens
 * a turn in the parent session.
 * @param ctx - plugin context carrying the subagent service.
 * @param id - the side conversation's session id.
 * @returns whether the activation was found and marked; false on a runtime
 *   that does not expose the field, which the pre-step filter still covers.
 */
export function markCallerDelivery(ctx: Context, id: SessionId): boolean {
  let manager: SubagentManagerFace | undefined
  try {
    manager = (ctx.subagents as unknown as SubagentServiceFace | undefined)?.manager
  } catch {
    // A service that reads clients differently is simply not a shape this probe knows.
    return false
  }
  const activation = manager?.resident.get(id)
  if (activation === undefined) return false
  activation.delivery = 'caller'
  return true
}
