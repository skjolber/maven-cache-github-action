import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";

import { mockCache, resetCacheMock } from "./support/cacheMock";
import {
    createTestEnvironment,
    mockHomeDirectory,
    setDefaultInputs,
    setInput,
    setState,
    TestEnvironment,
    writeFile
} from "./support/environment";

mockHomeDirectory();
const cache = mockCache();
const { run } = await import("../src/saveImpl");

let env: TestEnvironment;

beforeEach(async () => {
    env = await createTestEnvironment();
    resetCacheMock(cache);
    setDefaultInputs();
    process.chdir(env.workspace);
});

afterEach(() => {
    env.restore();
});

describe("post step of a failed build", () => {
    test("saves the cache without the failed resolution attempts", async () => {
        setState("STEP", "restore");
        setState("FAILUREHASH", "k-failure");
        const directory = path.join(env.repository, "org", "example", "1.0");
        writeFile(path.join(directory, "example-1.0.pom"), "<project/>");
        writeFile(path.join(directory, "example-1.0.jar.lastUpdated"), "");

        await run();

        expect(cache.saveCache).toHaveBeenCalledTimes(1);
        expect(cache.saveCache).toHaveBeenCalledWith(
            ["~/.m2/repository"],
            "k-failure",
            { uploadChunkSize: undefined },
            false
        );
        expect(fs.readdirSync(directory)).toEqual(["example-1.0.pom"]);
    });

    test("saves the cache with the inputs of the step", async () => {
        setState("STEP", "restore");
        setState("FAILUREHASH", "k-failure");
        setInput("enableCrossOsArchive", "true");
        setInput("upload-chunk-size", "1048576");

        await run();

        expect(cache.saveCache).toHaveBeenCalledWith(
            ["~/.m2/repository"],
            "k-failure",
            { uploadChunkSize: 1048576 },
            true
        );
    });

    test("does not save when the restored cache is to be kept", async () => {
        setState("STEP", "restore");

        await run();

        expect(cache.saveCache).not.toHaveBeenCalled();
    });

    test("does nothing for the save step", async () => {
        setState("STEP", "save");
        setState("FAILUREHASH", "k-failure");

        await run();

        expect(cache.saveCache).not.toHaveBeenCalled();
    });

    test("tolerates that another job saved the same key first", async () => {
        setState("STEP", "restore");
        setState("FAILUREHASH", "k-failure");
        cache.saveCache.mockRejectedValue(
            new cache.ReserveCacheError("already exists")
        );

        await expect(run()).resolves.toBeUndefined();
    });

    test("saves the Maven wrapper after a cache miss", async () => {
        setState("STEP", "restore");
        writeFile(path.join(env.m2, "cache-restore-wrapper-key"), "k-wrapper");
        fs.mkdirSync(path.join(env.m2, "wrapper"));

        await run();

        expect(cache.saveCache).toHaveBeenCalledWith(
            ["~/.m2/wrapper"],
            "k-wrapper",
            { uploadChunkSize: undefined },
            false
        );
    });
});
