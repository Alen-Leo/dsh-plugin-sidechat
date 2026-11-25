/**
 * Permission mirroring of a side conversation onto its parent's preset.
 * @module dsh-plugin-sidechat/tests/permission
 */

import { deepStrictEqual, strictEqual } from 'node:assert'
import { describe, it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { AUTO_PRESET, CUSTOM_PRESET, inheritParentPermission } from '../lib/permission.js'
import { fakeAgent, sid } from './helpers.ts'

/** A permission-presets service over per-session current values, recording every switch. */
function presets(current: Record<string, string>, names = ['workspace-write', 'danger-full-access', 'auto']) {
  const switches: Array<{ session: Session, name: string }> = []
  return {
    switches,
    service: {
      current: (session: Session) => current[session.header.id] ?? CUSTOM_PRESET,
      names,
      set: (session: Session, name: string) => { switches.push({ session, name }) },
    },
  }
}

/** A plugin context whose `agents` know `live` sessions and whose presets service is `service` (or none). */
function pluginCtx(live: Map<string, ReturnType<typeof fakeAgent>>, service: unknown): Context {
  return {
    get: (name: string) => (name === 'permissionPresets' ? service : undefined),
    agents: { get: (id: string) => live.get(id) },
  } as unknown as Context
}

const boot = (current: Record<string, string>, live: string[], withService = true) => {
  const { switches, service } = presets(current)
  const agents = new Map(live.map(id => [id, fakeAgent(id, [])]))
  return { switches, ctx: pluginCtx(agents, withService ? service : undefined) }
}

describe('inheritParentPermission', () => {
  it('mirrors the parent\'s preset onto a side conversation that derives custom', () => {
    const { ctx, switches } = boot({ parent: 'workspace-write' }, ['parent', 'child'])
    strictEqual(inheritParentPermission(ctx, fakeAgent('child', []), sid('parent')), 'workspace-write')
    deepStrictEqual(switches.map(entry => `${entry.session.header.id}←${entry.name}`), ['child←workspace-write'])
  })

  it('leaves a side conversation that already matches a preset alone', () => {
    // Full access and Auto inherit as themselves; a choice made inside the side conversation persists too.
    for (const value of ['danger-full-access', AUTO_PRESET, 'workspace-write']) {
      const { ctx, switches } = boot({ parent: 'danger-full-access', child: value }, ['parent', 'child'])
      strictEqual(inheritParentPermission(ctx, fakeAgent('child', []), sid('parent')), undefined)
      deepStrictEqual(switches, [])
    }
  })

  it('never installs Auto, whose admission belongs to its own integration', () => {
    const { ctx, switches } = boot({ parent: AUTO_PRESET }, ['parent', 'child'])
    strictEqual(inheritParentPermission(ctx, fakeAgent('child', []), sid('parent')), undefined)
    deepStrictEqual(switches, [])
  })

  it('needs a parent that is live and runs a listed preset', () => {
    const cold = boot({ parent: 'workspace-write' }, ['child'])
    strictEqual(inheritParentPermission(cold.ctx, fakeAgent('child', []), sid('parent')), undefined)
    const unlisted = boot({ parent: 'retired-preset' }, ['parent', 'child'])
    strictEqual(inheritParentPermission(unlisted.ctx, fakeAgent('child', []), sid('parent')), undefined)
    const custom = boot({}, ['parent', 'child'])
    strictEqual(inheritParentPermission(custom.ctx, fakeAgent('child', []), sid('parent')), undefined)
    deepStrictEqual([...cold.switches, ...unlisted.switches, ...custom.switches], [])
  })

  it('does nothing without the permission-presets service', () => {
    const { ctx, switches } = boot({ parent: 'workspace-write' }, ['parent', 'child'], false)
    strictEqual(inheritParentPermission(ctx, fakeAgent('child', []), sid('parent')), undefined)
    deepStrictEqual(switches, [])
  })
})
