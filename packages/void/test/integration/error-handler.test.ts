import { mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vite-plus/test';
import { execFileAsync, spawnAsync } from '../../../../test/child-process.ts';
import {
  createIsolatedPlayground,
  killChild,
  spawnFixtureServer,
  startServer,
} from '../../../../test/integration-helpers.ts';

const REPO = join(import.meta.dirname, '../../../..');

const errorHandler = (label: string) => `import { defineErrorHandler } from 'void';
export default defineErrorHandler(async (error, context) => {
  const path = 'request' in context ? new URL(context.request.url).pathname : undefined;
  await new Promise((resolve) => setTimeout(resolve, 5));
  console.log(${JSON.stringify(label)} + JSON.stringify({ ...context, request: undefined, path, message: String(error) }));
});
`;

const APP = {
  'vite.config.ts': `import { voidReact } from '@void/react/plugin';
import { voidPlugin } from 'void';
export default { plugins: [voidPlugin(), voidReact()] };
`,
  'void.config.ts': 'export default {};',
  'pages/index.tsx': 'export default function Home() { return <main>Home</main>; }',
  'pages/loader.tsx': 'export default function Page() { return null; }',
  'pages/loader.server.ts': `import { defineHandler } from 'void';
export const loader = defineHandler(() => { throw new Error('loader failed'); });
`,
  'pages/deferred.tsx': `import { Suspense, use } from 'react';
function Slow({ slow }) { return <p>{use(slow)}</p>; }
export default function Page({ slow }) {
  return <Suspense fallback="Loading"><Slow slow={slow} /></Suspense>;
}
`,
  'pages/deferred.server.ts': `import { defer, defineHandler } from 'void';
export const loader = defineHandler(() => ({
  slow: defer(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    throw new Error('deferred failed');
  }),
}));
`,
  'pages/streamed.tsx': `import { Suspense, use } from 'react';
const wait = () => new Promise((resolve) => setTimeout(resolve, 50));
function Late({ ready }) {
  use(ready);
  throw new Error('render failed');
}
export default function Page() {
  return <Suspense fallback="Loading"><Late ready={wait()} /></Suspense>;
}
`,
  'routes/api/route.ts': `import { defineHandler } from 'void';
export const GET = defineHandler(() => { throw new Error('route failed'); });
`,
  'routes/api/missing.ts': `import { defineHandler } from 'void';
import { HTTPException } from 'hono/http-exception';
export const GET = defineHandler(() => { throw new HTTPException(404, { message: 'expected' }); });
`,
  'routes/api/live.ts': `import { defineHandler } from 'void';
import { defineLiveStream } from 'void/live';
const live = defineLiveStream({
  id: 'feed',
  allowAnonymousControl: true,
  onConnect() { throw new Error('live failed'); },
});
export const GET = defineHandler((c) => live.connect(c));
`,
  'routes/api/background.ts': `import { defineHandler, waitUntil } from 'void';
export const GET = defineHandler(() => {
  waitUntil(Promise.reject(new Error('background failed')));
  return 'ok';
});
`,
  'routes/api/enqueue.ts': `import { defineHandler } from 'void';
import { queues } from 'void/queues';
export const GET = defineHandler(async () => {
  await queues.emails.send({});
  return 'ok';
});
`,
  'queues/emails.ts': `import { defineQueue } from 'void';
export const maxRetries = 0;
export default defineQueue(async () => { throw new Error('queue failed'); });
`,
};

async function createApp(files: Record<string, string> = APP) {
  const { root, cleanup } = await createIsolatedPlayground(REPO, 'playground/react-pages');
  onTestFinished(cleanup);
  for (const path of ['db', 'middleware', 'pages', 'public', 'routes', 'src']) {
    await rm(join(root, path), { recursive: true, force: true });
  }
  const write = async (path: string, source: string) => {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  };
  for (const [path, source] of Object.entries(files)) {
    await write(path, source);
  }
  return { root, write };
}

/** A Node app installs `@hono/node-server` itself, and the React playground doesn't have it. */
async function linkNodeServer(root: string) {
  await mkdir(join(root, 'node_modules/@hono'), { recursive: true });
  await symlink(
    await realpath(join(REPO, 'playground/node-app/node_modules/@hono/node-server')),
    join(root, 'node_modules/@hono/node-server'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
}

async function serve(root: string, script: 'dev' | 'preview') {
  const server = await startServer((port) => spawnFixtureServer(root, script, port), 20_000);
  onTestFinished(() => killChild(server.child));
  const load = async (path: string) => {
    const response = await fetch(server.base + path, { headers: { accept: 'text/html' } });
    await response.text();
    return response.status;
  };
  const reported = (label: string) =>
    [...server.output().matchAll(new RegExp(`${label}(\\{.*\\})`, 'g'))].map(
      ([, json]) => JSON.parse(json) as { message: string; errorId?: string },
    );
  return { ...server, load, reported };
}

it('gives each error Void handles in a built app to error.handler.ts once', async () => {
  const { root, write } = await createApp();
  await write('error.handler.ts', errorHandler('reported '));
  await execFileAsync('vp', ['run', 'build'], { cwd: root, stdio: 'pipe' });
  const { load, reported, output } = await serve(root, 'preview');

  expect(await load('/api/missing')).toBe(404);
  expect(await load('/api/route')).toBe(500);
  expect(await load('/loader')).toBe(500);
  expect(await load('/deferred')).toBe(200);
  expect(await load('/streamed')).toBe(200);
  expect(await load('/api/live?connectionId=connection-error-handler')).toBe(500);
  expect(await load('/api/background')).toBe(200);
  expect(await load('/api/enqueue')).toBe(200);

  // The queue delivers its batch last, about a second after the request.
  await expect
    .poll(() => reported('reported ').map(({ message }) => message), { timeout: 10_000 })
    .toContain('Error: queue failed');
  const errors = reported('reported ');
  expect(errors).toHaveLength(7);
  const errorId = expect.any(String);
  expect(Object.fromEntries(errors.map(({ message, ...context }) => [message, context]))).toEqual({
    'Error: route failed': { source: 'request', path: '/api/route', errorId },
    'Error: loader failed': { source: 'request', path: '/loader', errorId },
    'Error: deferred failed': { source: 'stream', path: '/deferred', errorId },
    'Error: render failed': { source: 'stream', path: '/streamed', errorId },
    'Error: live failed': { source: 'live', path: '/api/live' },
    'Error: background failed': { source: 'waitUntil' },
    'Error: queue failed': { source: 'queue', queue: 'emails' },
  });
  // Void's own log line shows the same id.
  for (const { errorId: id } of errors.filter((error) => error.errorId)) {
    expect(output()).toContain(`"id":"${id}"`);
  }
}, 60_000);

it('gets a route error in an app without pages', async () => {
  const { root } = await createApp({
    'vite.config.ts':
      "import { voidPlugin } from 'void'; export default { plugins: [voidPlugin()] };",
    'void.config.ts': 'export default {};',
    'routes/index.ts': 'export const GET = () => "ok";',
    'routes/api/route.ts': APP['routes/api/route.ts'],
    'routes/api/missing.ts': APP['routes/api/missing.ts'],
    'error.handler.ts': errorHandler('reported '),
  });
  await execFileAsync('vp', ['run', 'build'], { cwd: root, stdio: 'pipe' });
  const { load, reported } = await serve(root, 'preview');

  expect(await load('/api/missing')).toBe(404);
  expect(await load('/api/route')).toBe(500);
  await expect
    .poll(() => reported('reported '))
    .toEqual([
      {
        source: 'request',
        path: '/api/route',
        errorId: expect.any(String),
        message: 'Error: route failed',
      },
    ]);
}, 60_000);

it('prints a readable route error in dev in an app without pages', async () => {
  const { root } = await createApp({
    'vite.config.ts':
      "import { voidPlugin } from 'void'; export default { plugins: [voidPlugin()] };",
    'void.config.ts': 'export default {};',
    'routes/api/route.ts': APP['routes/api/route.ts'],
    'error.handler.ts': errorHandler('reported '),
  });
  const { load, reported, output } = await serve(root, 'dev');

  expect(await load('/api/route')).toBe(500);
  await expect.poll(() => reported('reported ')).toHaveLength(1);
  expect(output()).toMatch(/Error: route failed\n\s+at /);
  expect(output()).not.toContain('"msg"');
}, 60_000);

it('sends a failed cron job from a Node script before scheduled() rejects', async () => {
  const { root } = await createApp({
    'vite.config.ts':
      "import { voidPlugin } from 'void'; export default { plugins: [voidPlugin()] };",
    'void.config.ts': "export default { target: 'node' };",
    'routes/index.ts': 'export const GET = () => "ok";',
    'crons/report.ts': `import { requestLocal } from 'void';
export const cron = '0 * * * *';
export const run = requestLocal(() => ({ id: 'none' }));
export default async (controller, env, ctx) => {
  controller.noRetry();
  ctx.waitUntil(Promise.resolve().then(() => { run.get().id = env.RUN_ID; }));
  throw new Error('cron failed');
};
`,
    'error.handler.ts': `import { run } from './crons/report.ts';
export default async (error, context) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  console.log('reported ' + JSON.stringify({ ...context, message: error.message, run: run.get().id }));
};
`,
    'job.mjs': `import { scheduled } from './dist/ssr/app.js';
await scheduled({ cron: '0 0 * * *', scheduledTime: Date.now() }).catch((error) => console.error(error.message));
await scheduled({ cron: '0 * * * *', scheduledTime: Date.now() }).catch(() => process.exit(3));
`,
  });
  await linkNodeServer(root);
  await execFileAsync('vp', ['run', 'build'], { cwd: root, stdio: 'pipe' });

  const job = await spawnAsync(process.execPath, ['job.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, RUN_ID: 'run-1' },
  });
  expect(job.status, job.stderr).toBe(3);
  expect(job.stderr).toContain('No cron handler matches "0 0 * * *"');
  expect(JSON.parse(job.stdout.replace('reported ', ''))).toEqual({
    source: 'cron',
    cron: '0 * * * *',
    job: 'crons/report.ts',
    message: 'cron failed',
    run: 'run-1',
  });
}, 60_000);

it('follows error.handler.ts while the dev server runs', async () => {
  const { root, write } = await createApp();
  const { load, reported } = await serve(root, 'dev');
  const failUntil = (label: string) =>
    expect
      .poll(
        async () => {
          await load('/api/route');
          return reported(label).length;
        },
        { timeout: 10_000, interval: 100 },
      )
      .toBeGreaterThan(0);

  expect(await load('/api/route')).toBe(500);
  await write('error.handler.ts', errorHandler('first '));
  await failUntil('first ');
  await write('error.handler.ts', errorHandler('second '));
  await failUntil('second ');

  const calls = () => reported('first ').length + reported('second ').length;
  await rm(join(root, 'error.handler.ts'));
  await expect
    .poll(
      async () => {
        const before = calls();
        await load('/api/route');
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
        return calls() - before;
      },
      { timeout: 10_000, interval: 100 },
    )
    .toBe(0);
  expect(await load('/api/route')).toBe(500);
}, 60_000);
