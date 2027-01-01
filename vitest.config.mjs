import { relative } from 'node:path';

import { escapePath } from 'tinyglobby';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * How many processes run durable tests at once. Four of them, with the processes their tests start, were seen to hold
 * 37 database sessions together. PostgreSQL allows 100 unless told otherwise, which suites that run beside each other
 * share.
 */
const durableWorkers = 4;
const durableDirectory = `${import.meta.dirname}/packages/server/test/durable`;
// Absolute, since a relative pattern is read from the directory given with `--dir`. Vitest matches with tinyglobby,
// whose escape keeps a path with pattern characters a path.
// Left out are the files whose fake timers would stop the queue of the SDK runtime that durable tests share, for every
// file after them. They run among the others, each in a process of its own.
const durableTests = `${escapePath(durableDirectory)}/**/!(clock|limit|transport).test.ts`;

/** Vitest does not hand `--dir` on to projects. */
const passDirectory = {
  name: 'pass-directory',
  configureVitest({ vitest, project }) {
    project.config.dir ??= vitest.config.dir;
  },
};

/** An absolute pattern matches outside the directory given with `--dir` too. */
const leaveOutDurableTests = {
  name: 'leave-out-durable-tests',
  configureVitest({ vitest, project }) {
    if (vitest.config.dir && relative(vitest.config.dir, durableDirectory).startsWith('..')) {
      project.config.include = [];
    }
  },
};

/** VITEST_MAX_WORKERS replaces a project's own `maxWorkers`, so the cap is applied to what it set. */
const capDurableWorkers = {
  name: 'cap-durable-workers',
  configureVitest({ project }) {
    const { maxWorkers = durableWorkers } = project.config;
    project.config.maxWorkers = Math.min(maxWorkers, durableWorkers);
  },
};

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [passDirectory],
        test: {
          name: 'default',
          exclude: [...configDefaults.exclude, durableTests],
          // Many tests fill a workspace in PostgreSQL, which can take seconds on a loaded machine.
          testTimeout: 30_000,
        },
      },
      {
        plugins: [passDirectory, leaveOutDurableTests, capDurableWorkers],
        test: {
          name: 'durable',
          include: [durableTests],
          pool: 'forks',
          // Files share their worker's process, and so its one SDK runtime and its database.
          isolate: false,
          // Many tests start processes, which can take seconds on a loaded machine.
          testTimeout: 30_000,
          // Each of those processes loads some 2,800 modules, most of which Node then need not compile again.
          env: { NODE_COMPILE_CACHE: `${import.meta.dirname}/node_modules/.cache/durable-tests` },
          // Projects with different worker counts cannot run side by side.
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
