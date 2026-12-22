import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { expect, it, onTestFinished } from 'vite-plus/test';
import { execFileAsync } from '../../../../test/child-process.ts';
import { createIsolatedPlayground } from '../../../../test/integration-helpers.ts';
import { generateWrapper } from '../../src/cli/wrapper.ts';

const REPO = join(import.meta.dirname, '../../../..');

const FILES = {
  'error.handler.ts': `import { defineErrorHandler } from 'void';
import { run } from './src/run.ts';
export default defineErrorHandler(async (error, context) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await fetch('https://errors.example.com/', {
    method: 'POST',
    body: JSON.stringify({ ...context, message: String(error), run: run.get() }),
  });
});
`,
  'src/run.ts': `import { requestLocal } from 'void';
export const run = requestLocal(() => 'unset');
`,
  'crons/failing.ts': `import { run } from '../src/run.ts';
export const cron = '5 * * * *';
export default async () => { run.set('job'); throw new Error('cron failed'); };
`,
  'queues/emails.ts': `import { run } from '../src/run.ts';
export default async () => { run.set('batch'); throw new Error('queue failed'); };
`,
  'src/pages/background.ts': `import { waitUntil } from 'void';
import { run } from '../run.ts';
export const prerender = false;
export const GET = () => {
  run.set('page');
  waitUntil(Promise.reject(new Error('background failed')));
  return new Response('ok');
};
`,
};

const CRON = { name: 'failing', filePath: 'failing.ts', crons: ['5 * * * *'] };
const QUEUE = { name: 'emails', filePath: 'emails.ts', bindingName: 'QUEUE_EMAILS' };

it('gives the errors of a deployed Astro app to error.handler.ts', async () => {
  const { root, cleanup } = await createIsolatedPlayground(REPO, 'playground/astro');
  onTestFinished(cleanup);
  await rm(join(root, 'crons'), { recursive: true, force: true });
  for (const [path, source] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), source);
  }
  await execFileAsync(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: { ...process.env, ASTRO_DISABLE_UPDATE_CHECK: 'true', VOID_INSPECTOR_PORT: 'false' },
  });
  const server = join(root, 'dist/server');

  const reports: Array<unknown> = [];
  const start = async () => {
    // The entry is the first module.
    const files = await readdir(server, { recursive: true });
    const modules = [
      'entry.mjs',
      ...files.filter((path) => path.endsWith('js') && path !== 'entry.mjs'),
    ];
    const worker = new Miniflare(
      convertV4MiniflareOptions({
        compatibilityDate: '2026-02-24',
        compatibilityFlags: ['nodejs_als'],
        modulesRoot: server,
        modules: modules.map((path) => ({ type: 'ESModule', path: join(server, path) })),
        d1Databases: ['DB'],
        kvNamespaces: ['KV'],
        serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
        outboundService: async (request: { json(): Promise<unknown> }) => {
          reports.push(await request.json());
          return new Response('ok');
        },
      } as never),
    );
    onTestFinished(() => worker.dispose());
    await worker.ready;
    return worker;
  };
  const reported = async (run: () => Promise<unknown>) => {
    reports.length = 0;
    await run();
    await expect.poll(() => reports).not.toEqual([]);
    return [...reports];
  };
  const background = [{ source: 'waitUntil', message: 'Error: background failed', run: 'page' }];

  // An app without crons/ or queues/ has only its requests.
  const app = await start();
  expect(await reported(() => app.dispatchFetch('http://app.example/background'))).toEqual(
    background,
  );
  await app.dispose();

  await generateWrapper(server, 'entry.mjs', root, { crons: [CRON], queues: [QUEUE] });
  expect(await readFile(join(server, 'entry.mjs'), 'utf8')).toContain('handleScheduled');
  const wrapped = await start();
  const worker = await wrapped.getWorker();

  expect(await reported(() => wrapped.dispatchFetch('http://app.example/background'))).toEqual(
    background,
  );
  expect(await reported(() => worker.scheduled({ cron: '5 * * * *' }))).toEqual([
    {
      source: 'cron',
      cron: '5 * * * *',
      job: 'crons/failing.ts',
      message: 'Error: cron failed',
      run: 'job',
    },
  ]);
  const message = { id: 'one', timestamp: new Date(), body: {}, attempts: 1 };
  expect(await reported(() => worker.queue('app-staging-emails', [message]))).toEqual([
    { source: 'queue', queue: 'emails', message: 'Error: queue failed', run: 'batch' },
  ]);
}, 90_000);
