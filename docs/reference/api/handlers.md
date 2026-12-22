---
description: 'Define HTTP handlers, middleware, validation, scheduled jobs, queues, and rendering.'
outline: deep
---

# Handlers and Middleware {#handlers}

Imported from `"void"` or `"void/handler"`.

## `defineHandler(handler)` {#definehandler-handler}

Wraps a route handler function. The handler receives a [`CloudContext`](./types.md#cloudcontext) and can return a plain value (auto-converted to a Response) or use the Hono `c.json()` / `c.text()` APIs directly.

```ts
import { defineHandler } from 'void';

export const GET = defineHandler((c) => {
  return { message: 'hello' };
});
```

**Signature:**

```ts
function defineHandler<R>(handler: (c: CloudContext) => R): TypedHandler<{}, R>;
```

## `defineHandler(middleware..., handler)` {#definehandler-middleware-handler}

Composes up to 5 per-route middleware with a final handler. Middleware runs in order before the handler.

```ts
export const GET = defineHandler(authMiddleware, rateLimiter, (c) => {
  return { ok: true };
});
```

## `defineHandler.withValidator(validators)` {#definehandler-withvalidator-validators}

Creates a handler with input validation using any [Standard Schema](https://github.com/standard-schema/standard-schema) compatible library (zod, valibot, arktype, etc.). Returns a curried function that accepts the handler.

Validated input is passed as the second argument to the handler.

```ts
import * as v from 'valibot';
import { defineHandler } from 'void';

export const POST = defineHandler.withValidator({
  body: v.object({
    name: v.pipe(v.string(), v.minLength(1)),
    email: v.pipe(v.string(), v.email()),
  }),
})((c, { body }) => {
  return { received: body.name };
});
```

**Signature:**

```ts
function withValidator<V extends ValidatorSlots>(
  validators: V,
): <R>(handler: (c: CloudContext, input: HandlerInput<V>) => R) => TypedHandler<V, R>;
```

**Type: `ValidatorSlots`**

```ts
interface ValidatorSlots {
  body?: StandardSchemaV1;
  query?: StandardSchemaV1;
  params?: StandardSchemaV1;
}
```

**Type: `HandlerInput<V>`**

The inferred output types of each validator slot. For a `ValidatorSlots` with `body` and `query`, the input object has `{ body: ..., query: ... }` with types inferred from the schema output.

## `definePageAction(handler, options)` {#definepageaction-handler-options}

Pass `{ reload: false }` when the caller needs a result and the page's existing data is still current. For example, a client can ask for the server's time while keeping the page open.

```ts
import { defineHandler, definePageAction } from 'void';

export const actions = {
  serverTime: definePageAction(
    defineHandler(() => new Date()),
    { reload: false },
  ),
};
```

On success, `action()` returns the date in `reply.result` and skips the page loader. For a complete server and client example, see [Returning a result without refreshing](../../guide/pages-routing/actions-and-forms.md#returning-a-result-without-refreshing).

## `defineMiddleware(handler)` {#definemiddleware-handler}

Type-safe wrapper for Hono middleware.

```ts
import { defineMiddleware } from 'void';

export default defineMiddleware(async (c, next) => {
  console.log(`${c.req.method} ${c.req.path}`);
  await next();
});
```

**Signature:**

```ts
function defineMiddleware(handler: MiddlewareHandler<CloudEnv>): MiddlewareHandler<CloudEnv>;
```

## `basicAuth(options)` {#basicauth-options}

Built-in Basic authentication middleware for temporary site gates and pre-launch protection. Use it from `middleware/` with credentials from `void/env` to protect the whole app, or pass it to `defineHandler()` for a single route.

Void’s reserved `/__void` endpoints use their own authentication and are excluded from Basic auth.

When credentials come from `void/env`, read them inside synchronous functions so Void can bind the environment before each request. Return a string. Void treats `undefined` as an unset option. Any other non-string value, including a Promise, causes a server error.

An empty or missing `username` allows password-only access. An empty or missing `password` causes a server error.

For app-specific bypasses such as health checks or public webhooks, compose that logic in your own middleware before calling `basicAuth()`.

```ts
// env.ts
import { defineEnv, string } from 'void/env';

export default defineEnv({
  BASIC_AUTH_USERNAME: string(),
  BASIC_AUTH_PASSWORD: string(),
});
```

```ts
// middleware/01.basic-auth.ts
import { basicAuth } from 'void';
import { env } from 'void/env';

export default basicAuth({
  username: () => env.BASIC_AUTH_USERNAME,
  password: () => env.BASIC_AUTH_PASSWORD,
  realm: 'Preview',
});
```

**Signature:**

```ts
function basicAuth(options: {
  username: string | (() => string);
  password: string | (() => string);
  realm?: string | (() => string);
  message?: string | (() => string);
}): MiddlewareHandler<CloudEnv>;
```

## `defineScheduled(handler)` {#definescheduled-handler}

Wraps a Cloudflare [Scheduled handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/) with type inference.

```ts
import { defineScheduled } from 'void';

export default defineScheduled(async (controller, env, ctx) => {
  const { results } = await env.DB.prepare('SELECT * FROM stale').all();
  // ...
});
```

**Signature:**

```ts
function defineScheduled(
  handler: (
    controller: ScheduledController,
    env: CloudEnv['Bindings'],
    ctx: ExecutionContext,
  ) => unknown | Promise<unknown>,
): ScheduledFn;
```

## `defineQueue<T>(handler)` {#definequeue-t-handler}

Wraps a [queue](../../guide/queues.md) consumer handler with typed message bodies. The generic `<T>` defines the message body type, which flows through to the typed `queues` proxy for `send()` calls.

```ts
import { defineQueue } from 'void';

export default defineQueue<{ to: string; subject: string }>(async (batch, env) => {
  for (const msg of batch.messages) {
    console.log(`Send to ${msg.body.to}: ${msg.body.subject}`);
  }
});
```

**Signature:**

```ts
function defineQueue<T>(
  handler: (batch: QueueBatch<T>, env: CloudEnv['Bindings']) => void | Promise<void>,
): TypedQueueHandler<T>;
```

## `defineRender(handler)` {#definerender-handler}

Wraps an SSR render entry. The second argument provides pre-built `<head>` and `<body>` asset tags for injecting client scripts and styles.

```ts
import { defineRender } from "void";
import { renderToString } from "react-dom/server";

export default defineRender((c, assetTags) => {
  const html = renderToString(<App />);
  return c.html(`<!DOCTYPE html>
    <html><head>${assetTags.css}${assetTags.preloads}</head>
    <body><div id="root">${html}</div>${assetTags.body}</body></html>`);
});
```

**Signature:**

```ts
function defineRender(
  handler: (c: CloudContext, assetTags: RenderAssetTags) => Response | Promise<Response>,
): RenderFn;
```

**Type: `RenderAssetTags`**

```ts
interface RenderAssetTags {
  css: string; // Stylesheet links for <head>
  preloads: string; // Modulepreload and dev client tags for <head>
  body: string; // Script tags for before </body>
}
```

## `defineHead<P>(handler)` {#definehead-p-handler}

Use `defineHead<Props>()` in a page’s `.server.ts` file when its title or metadata comes from the loader. The callback receives the request’s [`CloudContext`](./types.md#cloudcontext) and the loader props, and returns a [`HeadConfig`](./types.md#headconfig). Here the browser tab uses the title of the post being read.

```ts
import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import type { PageParams } from 'void/routes';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { slug } = c.req.param() as PageParams<'/posts/[slug]'>;
  const post = await getPost(slug);
  return { post };
});

export const head = defineHead<Props>((c, props) => {
  return {
    title: props.post.title,
    meta: [
      { name: 'description', content: props.post.excerpt },
      { property: 'og:title', content: props.post.title },
    ],
  };
});
```

**Signature:**

```ts
function defineHead<P = Record<string, unknown>>(
  handler: (c: CloudContext, props: P) => HeadConfig | undefined,
): (c: CloudContext, props: P) => HeadConfig | undefined;
```

## `requestLocal<T>(init)` {#requestlocal-t-init}

Creates a value that lives for one request. Declare it once at module scope. `init` runs on the first `.get()` in each request. Both methods throw outside a request. See [Request State](../../guide/request-state.md).

```ts
import { defineHandler, requestLocal } from 'void';

const reads = requestLocal(() => ({ count: 0 }));

export const GET = defineHandler((c) => {
  reads.get().count++;
  return c.json(reads.get());
});
```

**Signature:**

```ts
function requestLocal<T>(init: () => T): RequestLocal<T>;
```

## `RequestLocal<T>` {#requestlocal-t}

```ts
interface RequestLocal<T> {
  /** This request's value. Runs `init` on the first read. Throws outside a request. */
  get(): T;
  /** Replaces this request's value. Throws outside a request. */
  set(value: T): void;
}
```

## `waitUntil(promise)` {#waituntil-promise}

Keeps the current invocation alive until `promise` settles, without delaying the response. Works in any code that runs during a request, including cron jobs, queue consumers, WebSocket hooks and Durable Object methods. A rejection is logged, not thrown. Throws outside a request. See [Background work](../../guide/server-routing.md#background-work).

```ts
import { defineHandler, waitUntil } from 'void';

export const POST = defineHandler(async (c) => {
  const event = await c.req.json<{ name: string }>();
  waitUntil(fetch('https://analytics.example.com/events', { method: 'POST', body: event.name }));
  return c.body(null, 204);
});
```

**Signature:**

```ts
function waitUntil(promise: Promise<unknown>): void;
```

## `defineErrorHandler(handler)` {#defineerrorhandler-handler}

Defines a function that gets each server error Void handles for you, so you can send it to an error monitoring service. Default-export it from `error.handler.ts` in your app's source directory (the project root by default):

```ts
// env.ts
import { defineEnv, string } from 'void/env';

export default defineEnv({
  // Optional, because reading a required value that isn't set throws.
  ERROR_REPORT_URL: string().optional(),
});
```

```ts
// error.handler.ts
import { defineErrorHandler } from 'void';
import { env } from 'void/env';

export default defineErrorHandler(async (error, context) => {
  // Set only in production, so development and tests send nothing.
  if (!env.ERROR_REPORT_URL) return;
  await fetch(env.ERROR_REPORT_URL, {
    method: 'POST',
    body: JSON.stringify({ source: context.source, message: String(error) }),
  });
});
```

On [Node.js, Bun and Deno](../../integrations/nodejs-bun-deno.md#environment-variables), `void/env` isn't available. Leave out `env.ts` and read `process.env.ERROR_REPORT_URL` instead.

`context.source` says what failed:

| `source`    | What failed                                                                                                                                              | Other fields                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `request`   | A route, page or middleware threw.                                                                                                                       | `request`, `errorId`                        |
| `stream`    | A response body failed after the response had started: a deferred prop, a streamed render, `eventStream()`, `ai.stream()` or an image from `void/image`. | `request` and `errorId`, for a page only    |
| `live`      | A [live stream](../../guide/live.md) request failed.                                                                                                     | `request`                                   |
| `queue`     | A queue consumer threw. Called for each attempt.                                                                                                         | `queue`, the name from `queues/`            |
| `cron`      | A scheduled job threw.                                                                                                                                   | `cron`, the expression, and `job`, the file |
| `waitUntil` | A promise passed to `waitUntil()` from `void` rejected.                                                                                                  |                                             |

`errorId` is the id that the [error page and the log](../../guide/pages-routing/errors.md#error-reports) show.

- The handler runs in the request or event that failed, so `requestLocal()` values are available. Void keeps the event alive for a promise it returns, as with `waitUntil()`, and responds without waiting for it. Code before the first `await` runs before the response, so keep it short.
- It can't change the response, and Void still logs the error. If the handler or work it starts fails, Void only logs that.
- **Queues.** If the handler sends errors through a queue, return early for that queue: `if (context.source === 'queue' && context.queue === 'errors') return;`. Otherwise each failed batch sends a new message while the monitoring service is down.
- On native Cloudflare, a failed queue batch ends, and is retried, only after the promise settles. Add the [`queue_consumer_no_wait_for_wait_until`](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) compatibility flag to end it right away.
- Expected responses, such as an `HTTPException`, `c.notFound()` or a usage limit, aren't errors here. Neither is a visitor who stops an `ai.stream()` answer. When a visitor leaves, work that uses the request's `signal` fails, and that abort only goes to the log. Other failures of the request still reach the handler. On Cloudflare, a cancelled upload does too, as `Network connection lost.`, because a binding that loses its connection can fail with the same error.
- The handler doesn't get errors from email handlers, Workflows, Durable Object methods and the WebSocket hooks `onMessage` and `onClose`, which throw to the platform. The other WebSocket hooks fail the request, so their errors do reach it. It doesn't get errors inside Better Auth's own endpoints, which Better Auth logs and answers with a 500.
- A failed cron job or queue batch also throws to Cloudflare, so a tool that wraps the whole Worker sees it a second time. For a queue batch, that is the same error object. For a cron job, it is an `AggregateError` with the original errors in `errors`.
- The handler also runs in development, while pages are prerendered, and in tests. Send errors only when a secret is set, as above. `import.meta.env.PROD` isn't enough, because [`createTestApp()`](../../guide/testing.md#built-app) and prerendering run the production build.
- Framework apps, such as Astro or SvelteKit, handle their own request errors. There the handler gets the errors of `crons/`, `queues/`, `waitUntil()` and `stream`. In Nuxt, Nitro and SvelteKit, import `defineErrorHandler` from `void/handler`. In Nuxt and Analog, add the [`void/nitro`](../../integrations/frameworks/nuxt.md) module, or the handler gets only the errors of `crons/` and `queues/`.
- In a framework app with `crons/` or `queues/`, `void deploy` bundles the file a second time, for the jobs. Use relative imports or package names in it, and in the modules it imports. Path aliases such as `$lib` work in development and then fail the deploy.
- On Cloudflare, a failure in a job's own `ctx.waitUntil()` goes to the platform and not to the handler. Use `waitUntil()` from `void`.

**Signature:**

```ts
type ErrorContext =
  | { source: 'request'; request: Request; errorId: string }
  | { source: 'stream'; request?: Request; errorId?: string }
  | { source: 'live'; request: Request }
  | { source: 'queue'; queue: string }
  | { source: 'cron'; cron: string; job: string }
  | { source: 'waitUntil' };

type ErrorHandler = (error: unknown, context: ErrorContext) => unknown;

function defineErrorHandler(handler: ErrorHandler): ErrorHandler;
```
