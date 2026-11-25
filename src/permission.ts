/**
 * Permission inheritance of a side conversation.
 *
 * DSH seeds every delegated child with the parent's sandbox mode but pins its
 * approval policy to `never`, which matches no preset that asks: the permission
 * projection of a `workspace-write` parent's child derives `custom`. That is
 * right for a child a model delegated to, and wrong for a side conversation,
 * which is the user's own — so it mirrors the parent's preset instead.
 * @module dsh-plugin-sidechat/permission
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
// Type-only: make `ctx.get('permissionPresets')` resolve to its service when composed —
// the documented opportunistic pattern, never a hard dependency.
import type {} from '@deepseek-ai/dsh-permission-presets'

/** The derived value of knob state that matches no preset; never a switch target. */
export const CUSTOM_PRESET = 'custom'

/** The live-review preset, whose delegated form a child already carries. */
export const AUTO_PRESET = 'auto'

/**
 * Mirror the parent session's permission preset onto a side conversation whose
 * permission derives `custom`. A child that already matches a preset (Full
 * access and Auto inherit as themselves), and one the user switched inside
 * the side conversation, is left alone; the mirror therefore happens once per
 * conversation and is durable, so a cold resume replays it.
 * @param ctx - plugin context reading the optional permission-presets service.
 * @param child - the live side conversation.
 * @param parentSessionId - its durable parent session.
 * @returns the preset mirrored onto the child, or undefined when nothing changed.
 */
export function inheritParentPermission(ctx: Context, child: Agent, parentSessionId: SessionId): string | undefined {
  const presets = ctx.get('permissionPresets')
  if (presets === undefined || presets.current(child.session) !== CUSTOM_PRESET) return undefined
  const parent = ctx.agents.get(parentSessionId)
  if (parent === undefined) return undefined
  const preset = presets.current(parent.session)
  // Auto keeps its own admission gate; a preset the table no longer lists cannot be set.
  if (preset === AUTO_PRESET || !presets.names.includes(preset)) return undefined
  presets.set(child.session, preset)
  return preset
}
