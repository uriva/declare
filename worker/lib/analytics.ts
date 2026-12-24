import type { Env } from "../types";

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export interface ServerEventContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface ServerEventInput {
  distinctId: string;
  event: string;
  properties?: Record<string, unknown>;
}

export const getSafeExecutionCtx = (c: {
  executionCtx: ServerEventContext;
}): ServerEventContext | undefined => {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
};

export const captureServerEvent = (
  env: Pick<Env, "POSTHOG_PROJECT_TOKEN" | "POSTHOG_HOST">,
  ctx: ServerEventContext | null | undefined,
  input: ServerEventInput,
  fetchFn: typeof fetch = fetch,
): void => {
  const token = env.POSTHOG_PROJECT_TOKEN?.trim();
  if (!token || !input.distinctId) return;

  const host = (env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST).replace(
    /\/$/,
    "",
  );

  let task: Promise<unknown>;
  try {
    task = Promise.resolve(
      fetchFn(`${host}/capture/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: token,
          event: input.event,
          distinct_id: input.distinctId,
          properties: {
            $lib: "declare-worker",
            ...input.properties,
          },
        }),
      }),
    )
      .then((res) => {
        void res?.body?.cancel?.();
      })
      .catch(() => {});
  } catch {
    return;
  }

  if (ctx?.waitUntil) {
    try {
      ctx.waitUntil(task);
      return;
    } catch {
      // Fall through if waitUntil is unavailable or throws
    }
  }
  void task;
};
