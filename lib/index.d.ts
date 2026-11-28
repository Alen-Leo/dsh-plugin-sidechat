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
import type { Context } from '@deepseek-ai/cordis';
/** Required services: the subagent runtime, the agent registry, and durable session storage. */
export declare const inject: string[];
/**
 * Register the provider, the Remote service, and the lifecycle hooks.
 * @param ctx - plugin context owning every registration.
 */
export declare function apply(ctx: Context): void;
