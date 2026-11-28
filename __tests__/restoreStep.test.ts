import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { execFileSync } from "child_process";
import * as fs from "fs";
import nock from "nock";
import * as path from "path";

import { mockCache, requestedKeys, resetCacheMock } from "./support/cacheMock";
import {
    AgentHost,
    AgentPath,
    commit,
    createRepository,
    createTestEnvironment,
    git,
    mockHomeDirectory,
    readCommandFile,
    setDefaultInputs,
    setInput,
    shallowClone,
    TestEnvironment,
    writeFile,
    ZipContent
} from "./support/environment";

mockHomeDirectory();
const cache = mockCache();
const { run } = await import("../src/restoreImpl");

let env: TestEnvironment;
let origin: string;

beforeEach(async () => {
    env = await createTestEnvironment();
    resetCacheMock(cache);
    origin = path.join(env.root, "origin");
    createRepository(origin);
    setDefaultInputs();
    setInput("step", "restore");
});

afterEach(() => {
    nock.cleanAll();
    process.exitCode = undefined;
    env.restore();
});

/** Checks out the origin like actions/checkout does, then runs the restore step */
async function restore(): Promise<void> {
    shallowClone(origin, env.workspace);
    process.chdir(env.workspace);
    await run();
}

function key(hash: string, result: "success" | "failure"): string {
    return `maven-cache-github-action-${hash}-${result}`;
}

function keys(...hashes: string[]): string[] {
    return hashes.flatMap(hash => [key(hash, "success"), key(hash, "failure")]);
}

function pom(version: number): Record<string, string> {
    return { "pom.xml": `<project><version>${version}</version></project>` };
}

const outputs = () => readCommandFile(env.outputFile);
const state = () => readCommandFile(env.stateFile);

function successKey(): string | undefined {
    const file = path.join(env.m2, "cache-restore-key-success");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
}

function cleanupPrepared(): boolean {
    return fs.existsSync(path.join(env.home, ".mavenrc"));
}

describe("cache keys", () => {
    test("are one pair per commit which changed a build file, newest first", async () => {
        const c1 = commit(origin, "Initial", pom(1));
        commit(origin, "Docs", { "README.md": "a" });
        const c3 = commit(origin, "Upgrade", pom(2));
        commit(origin, "Docs", { "README.md": "b" });

        await restore();

        expect(cache.restoreCache).toHaveBeenCalledTimes(1);
        expect(cache.restoreCache).toHaveBeenCalledWith(
            ["~/.m2/repository"],
            key(c3, "success"),
            [key(c3, "failure"), ...keys(c1)],
            { lookupOnly: false },
            false
        );
    });

    test("follow the key path and prefix inputs", async () => {
        commit(origin, "Initial", pom(1));
        const c2 = commit(origin, "Module", {
            "module/pom.xml": "<project/>"
        });
        commit(origin, "Upgrade", pom(2));
        setInput("key-path", "module/pom.xml");
        setInput("cache-key-prefix", "custom");

        await restore();

        expect(requestedKeys(cache)).toEqual([
            `custom-${c2}-success`,
            `custom-${c2}-failure`
        ]);
    });

    test("are looked up at most ten at a time", async () => {
        const hashes = [1, 2, 3, 4, 5, 6].map(version =>
            commit(origin, "Version " + version, pom(version))
        );

        await restore();

        expect(cache.restoreCache).toHaveBeenCalledTimes(2);
        expect(cache.restoreCache.mock.calls[0][2]).toHaveLength(9);
        expect(requestedKeys(cache)).toEqual(keys(...hashes.reverse()));
    });

    test("start over from a commit which clears the cache", async () => {
        commit(origin, "Initial", pom(1));
        commit(origin, "Upgrade", pom(2));
        const c3 = commit(origin, "Housekeeping [cache clear]");
        const c4 = commit(origin, "Upgrade", pom(3));

        await restore();

        expect(requestedKeys(cache)).toEqual(keys(c4, c3));
    });

    test("start over from a commit which clears the cache in the message body", async () => {
        commit(origin, "Initial", pom(1));
        commit(origin, "Upgrade", pom(2));
        const c3 = commit(
            origin,
            "Housekeeping\n\nRemove old artifacts [cache clear]"
        );
        const c4 = commit(origin, "Upgrade", pom(3));

        await restore();

        expect(requestedKeys(cache)).toEqual(keys(c4, c3));
    });

    test("for a detached commit start over from a commit which clears the cache, before the build file was added", async () => {
        commit(origin, "Initial", { "README.md": "a" });
        const c2 = commit(origin, "Housekeeping [cache clear]");
        const c3 = commit(origin, "Add build", pom(1));
        commit(origin, "Docs", { "README.md": "b" });
        shallowClone(origin, env.workspace);
        git(env.workspace, "checkout", "-q", "--detach");
        process.chdir(env.workspace);

        await run();

        expect(requestedKeys(cache)).toEqual(keys(c3, c2));
    });

    test("are found in a long history, as checked out with fetch-depth: 0", async () => {
        // more commits than a function call takes arguments
        const commits = 150_000;
        const stream = [
            "commit refs/heads/main",
            "mark :1",
            "committer Test <test@example.com> 1700000000 +0000",
            "data 7",
            "Initial",
            "M 100644 inline pom.xml",
            "data 10",
            "<project/>"
        ];
        for (let i = 2; i <= commits; i++) {
            const message = "Commit " + i;
            stream.push(
                "commit refs/heads/main",
                `mark :${i}`,
                `committer Test <test@example.com> ${1700000000 + i} +0000`,
                `data ${message.length}`,
                message,
                `from :${i - 1}`
            );
        }
        execFileSync("git", ["fast-import", "--quiet"], {
            cwd: origin,
            env: process.env,
            input: stream.join("\n") + "\n"
        });
        git(origin, "reset", "-q", "--hard", "main");
        const c1 = git(origin, "rev-list", "--max-parents=0", "HEAD");
        git(env.root, "clone", "-q", origin, env.workspace);
        process.chdir(env.workspace);

        await run();

        expect(process.exitCode).toBeUndefined();
        expect(requestedKeys(cache)).toEqual(keys(c1));
    }, 120_000);

    test("fall back to a hash of the build files without git history", async () => {
        commit(origin, "Initial", { "README.md": "a" });
        shallowClone(origin, env.workspace);
        writeFile(path.join(env.workspace, "pom.xml"), "<project/>");
        process.chdir(env.workspace);

        await run();

        const [success, failure] = requestedKeys(cache);
        expect(success).toMatch(
            /^maven-cache-github-action-[0-9a-f]{64}-success$/
        );
        expect(failure).toBe(success.replace(/-success$/, "-failure"));
    });

    test("without git history start over from a commit which clears the cache", async () => {
        commit(origin, "Initial", { "README.md": "a" });
        const c2 = commit(origin, "Housekeeping [cache clear]");
        commit(origin, "Docs", { "README.md": "b" });
        shallowClone(origin, env.workspace);
        writeFile(path.join(env.workspace, "pom.xml"), "<project/>");
        process.chdir(env.workspace);

        await run();

        expect(requestedKeys(cache)).toEqual(keys(c2));
    });

    test("for the merge commit of a pull request follow both parents, without duplicates", async () => {
        const c1 = commit(origin, "Initial", pom(1));
        git(origin, "checkout", "-q", "-b", "feature");
        const f1 = commit(origin, "Upgrade", pom(2));
        git(origin, "checkout", "-q", "main");
        commit(origin, "Docs", { "README.md": "a" });
        git(origin, "checkout", "-q", "-b", "merge");
        git(origin, "merge", "-q", "--no-ff", "-m", "Merge", "feature");
        git(origin, "update-ref", "refs/pull/1/merge", "HEAD");
        git(origin, "checkout", "-q", "main");

        git(env.root, "clone", "-q", "file://" + origin, env.workspace);
        git(env.workspace, "fetch", "-q", "origin", "refs/pull/1/merge");
        git(env.workspace, "checkout", "-q", "--detach", "FETCH_HEAD");
        process.chdir(env.workspace);

        await run();

        expect(requestedKeys(cache)).toEqual(keys(f1, c1));
    });
});

describe("outcome", () => {
    let c1: string;
    let c2: string;

    beforeEach(() => {
        c1 = commit(origin, "Initial", pom(1));
        c2 = commit(origin, "Upgrade", pom(2));
    });

    test("without a cache, saves a new cache whether the build succeeds or fails", async () => {
        await restore();

        expect(outputs()).toEqual({ "cache-restore": "none" });
        expect(successKey()).toBe(key(c2, "success"));
        expect(state()).toEqual({
            STEP: "restore",
            FAILUREHASH: key(c2, "failure")
        });
        expect(cleanupPrepared()).toBe(false);
    });

    test("with an up to date cache, saves nothing", async () => {
        cache.restoreCache.mockResolvedValue(key(c2, "success"));

        await restore();

        expect(outputs()).toEqual({ "cache-restore": "full" });
        expect(successKey()).toBeUndefined();
        expect(state()).toEqual({ STEP: "restore" });
        expect(cleanupPrepared()).toBe(false);
    });

    test("with the cache of a failed build, cleans and saves the cache only if the build succeeds", async () => {
        cache.restoreCache.mockResolvedValue(key(c2, "failure"));
        const agent = nock(AgentHost).get(AgentPath).reply(200, ZipContent);

        await restore();

        expect(outputs()).toEqual({ "cache-restore": "partial" });
        expect(successKey()).toBe(key(c2, "success"));
        expect(state()).toEqual({ STEP: "restore" });
        expect(agent.isDone()).toBe(true);
        expect(cleanupPrepared()).toBe(true);
    });

    test("with an outdated cache, cleans and saves the cache whether the build succeeds or fails", async () => {
        cache.restoreCache.mockResolvedValue(key(c1, "success"));
        nock(AgentHost).get(AgentPath).reply(200, ZipContent);

        await restore();

        expect(outputs()).toEqual({ "cache-restore": "partial" });
        expect(successKey()).toBe(key(c2, "success"));
        expect(state()).toEqual({
            STEP: "restore",
            FAILUREHASH: key(c2, "failure")
        });
        expect(cleanupPrepared()).toBe(true);
    });

    test("passes on the cross OS archive input", async () => {
        setInput("enableCrossOsArchive", "true");

        await restore();

        expect(cache.restoreCache.mock.calls[0][4]).toBe(true);
    });

    test("a cache error is a warning, the build continues without a cache", async () => {
        cache.restoreCache.mockRejectedValue(new Error("timeout"));

        await restore();

        expect(outputs()).toEqual({ "cache-restore": "none" });
        expect(process.exitCode).toBeUndefined();
    });

    test("an invalid key fails the step", async () => {
        cache.restoreCache.mockRejectedValue(
            new cache.ValidationError("invalid key")
        );

        await restore();

        expect(process.exitCode).toBe(1);
    });
});

describe("preconditions", () => {
    test("without build files, there is no cache", async () => {
        commit(origin, "Initial", { "README.md": "a" });

        await restore();

        expect(cache.restoreCache).not.toHaveBeenCalled();
    });

    test("without a cache service, there is no cache", async () => {
        commit(origin, "Initial", pom(1));
        cache.isFeatureAvailable.mockReturnValue(false);

        await restore();

        expect(cache.restoreCache).not.toHaveBeenCalled();
        expect(outputs()).toEqual({ "cache-restore": "none" });
    });

    test("an event which is not tied to a ref has no cache", async () => {
        commit(origin, "Initial", pom(1));
        delete process.env["GITHUB_REF"];

        await restore();

        expect(cache.restoreCache).not.toHaveBeenCalled();
    });

    test("an unknown step fails", async () => {
        setInput("step", "other");

        await run();

        expect(process.exitCode).toBe(1);
        expect(cache.restoreCache).not.toHaveBeenCalled();
    });
});

describe("Maven wrapper", () => {
    beforeEach(() => {
        commit(origin, "Initial", {
            ...pom(1),
            ".mvn/wrapper/maven-wrapper.properties":
                "distributionUrl=https://example.com/maven.zip"
        });
    });

    test("is restored when the project has one", async () => {
        await restore();

        expect(cache.restoreCache).toHaveBeenCalledTimes(2);
        const [paths, primaryKey, restoreKeys] =
            cache.restoreCache.mock.calls[1];
        expect(paths).toEqual(["~/.m2/wrapper"]);
        expect(primaryKey).toMatch(
            /^maven-cache-github-action-wrapper-[0-9a-f]{64}$/
        );
        expect(restoreKeys).toEqual([]);
    });

    test("is not restored when disabled", async () => {
        setInput("wrapper", "false");

        await restore();

        expect(cache.restoreCache).toHaveBeenCalledTimes(1);
    });
});
