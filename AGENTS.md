# AGENTS.md

A guide for coding agents (and people) who change this repository. What the action does for its users, and how they use it, is in [README.md](README.md).

This is a JavaScript GitHub Action, written in TypeScript (ESM, Node 24). It caches the Maven repository `~/.m2/repository` and the Maven wrapper `~/.m2/wrapper` in the GitHub Actions cache. The cache keys come from the git commits that changed the build files.

## Commands

Use Node 24 and install with `npm ci`.

| Task | Command |
| --- | --- |
| Type check, run all tests with coverage | `npm test` |
| Run one test file | `node --experimental-vm-modules node_modules/jest/bin/jest.js __tests__/maven.test.ts` |
| Run one test | add `-t "<test name>"` to the command above |
| Lint | `npm run lint` (`npm run lint -- --fix` sorts imports) |
| Format | `npm run format`, check with `npm run format-check` |
| Bundle into `dist/` | `npm run build` |

Before you finish a change, run `npm run format-check`, `npm run lint` and `npm test`, as CI does in `.github/workflows/test.yml`.

## Rules

- **`dist/` is committed, and it is the code that runs.** `action.yml` runs `dist/restore/index.js` and `dist/save/index.js`, which ncc bundles from `src/`. After you change `src/` or a production dependency, run `npm run build` and commit `dist/` with the change. CI fails when `dist/` does not match the sources. Never edit `dist/` by hand. `lib/` (output of `tsc`) and `coverage/` are not committed.
- **License records:** after you change production dependencies, update `.licenses/` with `licensed cache` ([licensed](https://github.com/licensee/licensed) 5.1.0, run with `LANG=C.UTF-8`). CI runs `licensed status`. The allowed licenses are listed in `.licensed.yml`.
- **`action.yml` defaults:** keep each input's `default` in single quotes, on a line of its own with 4 spaces of indentation. The tests read the defaults with a regular expression (`setDefaultInputs()` in `__tests__/support/environment.ts`).
- **New inputs** go in `action.yml`, in the `Inputs` enum in `src/constants.ts`, and in the list of inputs in `README.md`.
- **The build must not fail because of the cache.** A cache service that cannot be reached, a cache that cannot be saved or an agent that cannot be downloaded is logged, and the build goes on without the cache or without the cleanup.
- **Style:** Prettier formats the code (4 spaces, double quotes, no trailing commas), and ESLint requires sorted imports (`simple-import-sort`).

## How it works

`action.yml` gives the action a main entry point and a post step:

| Entry point | Runs | Does |
| --- | --- | --- |
| `src/restore.ts` → `run()` in `src/restoreImpl.ts` | every time the action is used, with `step: restore` or `step: save` | `restore`: restores the cache and prepares the cleanup. `save`: cleans the cache and saves it under the success key. |
| `src/save.ts` → `run()` in `src/saveImpl.ts` | as a post step, only when the job failed (`post-if: failure()`), and acts only for the restore step | saves the cache under the failure key, without the `*.lastUpdated` files of failed downloads |

### Restore step

1. Finds the build files that match `key-path` (default `**/pom.xml`) in the workspace.
2. Deepens the shallow checkout with `git fetch --deepen=<depth>`, then lists the commits that changed the build files, newest first. On a detached HEAD (a pull request checks out a merge commit), it also lists the commits of the parent.
3. The newest commit whose message contains `[cache clear]` cuts off the history: only newer commits and the `[cache clear]` commit itself are used for keys.
4. Each commit gives two keys, `<cache-key-prefix>-<commit hash>-success` and `<cache-key-prefix>-<commit hash>-failure`. When no commit changed the build files, a SHA-256 hash of the build files takes the place of the commit hash. The keys are tried 10 at a time (`MaxCacheKeys`), because the cache service accepts at most 10 keys in one call.
5. Sets the `cache-restore` output and decides what to save later:

| Cache hit | Output | Saves on success | Saves on failure | Cleans the cache |
| --- | --- | --- | --- | --- |
| success key of the newest commit | `full` | no | no | no |
| failure key of the newest commit | `partial` | yes | no | yes |
| a key of an older commit | `partial` | yes | yes | yes |
| none | `none` | yes | yes | no |

To prepare the cleanup, the restore step downloads the [maven-pom-recorder](https://github.com/skjolber/maven-pom-recorder) agent from Maven Central to `~/.m2/repository/agent-1.0.1.jar` and adds it to `MAVEN_OPTS` in `~/.mavenrc`. During the build, the agent writes the POMs that Maven uses to `~/.m2/maven-pom-recorder-poms-*.txt`. When the save step finds these files, it deletes the directories of the cached POMs that are not listed in them. `mvn.cmd` does not read `~/.mavenrc`, so on Windows the cache is saved without being cleaned.

### Handover between the steps

The steps run in separate processes. They hand over through files in `~/.m2`, which are outside the cached `~/.m2/repository`, and through the state of the action:

- `~/.m2/cache-restore-key-success` holds the success key. When the file exists, the save step saves the cache.
- The `FAILUREHASH` state holds the failure key. When it is set, the post step saves the cache after a failed build.
- `~/.m2/cache-restore-wrapper-key` holds the key of the wrapper cache, `<cache-key-prefix>-wrapper-<SHA-256 of .mvn/wrapper/maven-wrapper.properties>`. It is written when the restore step does not find a wrapper cache, and the wrapper is then saved by the save step or the post step.

## Tests

- The tests run Jest on ESM (`--experimental-vm-modules`, ts-jest with `useESM`). `jest.mock` does not work with ESM. Mock modules with `jest.unstable_mockModule` first, then import the module under test with a top-level `await import(...)`, as the existing tests do:

  ```ts
  mockHomeDirectory();
  const cache = mockCache();
  const { run } = await import("../src/restoreImpl");
  ```

- `@actions/cache` is always mocked, by `__tests__/support/cacheMock.ts`. `__tests__/support/setup.ts` disables network access with nock, so a test that downloads the agent must intercept the download with nock (`AgentHost`, `AgentPath`).
- `createTestEnvironment()` gives each test a temporary home directory, workspace, git configuration and `GITHUB_OUTPUT` and `GITHUB_STATE` files. Call `env.restore()` in `afterEach`. Tests must never touch the real `~/.m2` or `~/.mavenrc`.
- Tests of the git history use real repositories, built with `createRepository()` and `commit()`, and cloned with `shallowClone()`, a depth 1 clone like `actions/checkout` makes.
- Set inputs with `setDefaultInputs()` (the defaults in `action.yml`) and `setInput()`. Read outputs and state with `readCommandFile(env.outputFile)` and `readCommandFile(env.stateFile)`.
- `.github/workflows/e2e.yml` runs the action from the committed `dist/` (`uses: ./`) against the real cache service on Linux, macOS and Windows, with the Maven project in `__tests__/e2e/`. It removes a dependency by deleting the block from `<!-- removed by the e2e workflow -->` to `<!-- /removed -->` in `__tests__/e2e/pom.xml`, so keep those markers.

## Layout

| Path | Contents |
| --- | --- |
| `action.yml` | inputs, outputs and entry points |
| `src/constants.ts` | names of inputs, outputs and state, paths, the key limit |
| `src/restoreImpl.ts` | the restore and save steps |
| `src/saveImpl.ts` | the post step of a failed build |
| `src/utils/actionUtils.ts` | inputs, outputs, paths |
| `src/utils/maven.ts` | the cleanup agent and the cleanup, the wrapper cache, finding and hashing the build files |
| `src/utils/requestUtils.ts` | retries of HTTP requests |
| `__tests__/` | unit tests, with helpers in `__tests__/support/` |
| `dist/` | the bundled action (generated, committed) |
| `.licenses/` | license records of the dependencies (generated by `licensed cache`, committed) |
