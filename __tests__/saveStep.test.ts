import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";

import { mockCache, resetCacheMock } from "./support/cacheMock";
import {
    createTestEnvironment,
    mockHomeDirectory,
    setDefaultInputs,
    setInput,
    TestEnvironment,
    writeFile
} from "./support/environment";

mockHomeDirectory();
const cache = mockCache();
const { run } = await import("../src/restoreImpl");

let env: TestEnvironment;

beforeEach(async () => {
    env = await createTestEnvironment();
    resetCacheMock(cache);
    setDefaultInputs();
    setInput("step", "save");
    process.chdir(env.workspace);
});

afterEach(() => {
    process.exitCode = undefined;
    env.restore();
});

function createArtifact(name: string): string {
    const directory = path.join(env.repository, "org", name, "1.0");
    writeFile(path.join(directory, `${name}-1.0.jar`), "");
    writeFile(path.join(directory, `${name}-1.0.pom`), "<project/>");
    return directory;
}

describe("save step", () => {
    test("cleans and saves the cache under the key from the restore step", async () => {
        writeFile(path.join(env.m2, "cache-restore-key-success"), "k-success");
        const used = createArtifact("used");
        const unused = createArtifact("unused");
        writeFile(
            path.join(env.m2, "maven-pom-recorder-poms-1.txt"),
            path.join(used, "used-1.0.pom")
        );
        setInput("enableCrossOsArchive", "true");
        setInput("upload-chunk-size", "1048576");

        await run();

        expect(cache.saveCache).toHaveBeenCalledTimes(1);
        expect(cache.saveCache).toHaveBeenCalledWith(
            ["~/.m2/repository"],
            "k-success",
            { uploadChunkSize: 1048576 },
            true
        );
        expect(fs.existsSync(used)).toBe(true);
        expect(fs.existsSync(unused)).toBe(false);
    });

    test("does not save a cache which is up to date", async () => {
        await run();

        expect(cache.saveCache).not.toHaveBeenCalled();
    });

    test("tolerates that another job saved the same key first", async () => {
        writeFile(path.join(env.m2, "cache-restore-key-success"), "k-success");
        cache.saveCache.mockRejectedValue(
            new cache.ReserveCacheError("already exists")
        );

        await run();

        expect(process.exitCode).toBeUndefined();
    });

    test("saves the Maven wrapper after a cache miss", async () => {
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
