import { createRequire } from 'node:module';
import { expect, it, onTestFinished, vi } from 'vite-plus/test';

// The stub that Nitro bundles into a Worker without `nodejs_compat` or the `void/nitro` module.
const requireFromWrangler = createRequire(
  createRequire(import.meta.url).resolve('wrangler/package.json'),
);

it('streams SSE and AI responses with an AsyncLocalStorage that has no snapshot()', async () => {
  const stub = (await import(requireFromWrangler.resolve('unenv/node/async_hooks'))) as {
    AsyncLocalStorage: { snapshot(): unknown };
  };
  expect(() => stub.AsyncLocalStorage.snapshot()).toThrow('not implemented');
  vi.doMock('node:async_hooks', () => stub);
  vi.resetModules();
  onTestFinished(() => {
    vi.doUnmock('node:async_hooks');
    vi.restoreAllMocks();
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { envContext } = await import('../../src/runtime/env/raw.ts');
  const { ai } = await import('../../src/runtime/ai/index.ts');
  const { eventStream } = await import('../../src/runtime/sse/index.ts');

  const events = eventStream((stream) => stream.send({ data: 'hello' }), { keepAlive: false });
  expect(await events.text()).toBe('data: hello\n\n');

  const generation = new ReadableStream({
    pull(stream) {
      stream.error(new Error('provider failed'));
    },
  });
  const answer = await envContext.run(
    { AI: { run: async () => generation, models() {}, toMarkdown() {}, gateway() {} } },
    () => ai.stream('model', {}),
  );
  expect(await answer.text()).toContain('event: void:error');
});
