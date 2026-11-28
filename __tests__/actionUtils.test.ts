import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";

import { Restore } from "../src/constants";
import {
    createTestEnvironment,
    mockHomeDirectory,
    readCommandFile,
    setInput,
    TestEnvironment
} from "./support/environment";

mockHomeDirectory();
const utils = await import("../src/utils/actionUtils");

let env: TestEnvironment;

beforeEach(async () => {
    env = await createTestEnvironment();
});

afterEach(() => {
    env.restore();
});

describe("isGhes", () => {
    test.each([
        [undefined, false],
        ["https://github.com", false],
        ["https://octo-corp.ghe.com", false],
        ["https://github.localhost", false],
        ["https://github.example.com", true]
    ])("server %s is GHES: %s", (url, expected) => {
        if (url) {
            process.env["GITHUB_SERVER_URL"] = url;
        } else {
            delete process.env["GITHUB_SERVER_URL"];
        }
        expect(utils.isGhes()).toBe(expected);
    });
});

describe("isCacheFeatureAvailable", () => {
    test("is available when the runner provides a cache service", () => {
        process.env["GITHUB_SERVER_URL"] = "https://octo-corp.ghe.com";
        expect(utils.isCacheFeatureAvailable()).toBe(true);
    });

    test.each(["https://github.com", "https://github.example.com"])(
        "is not available on %s without a cache service",
        url => {
            delete process.env["ACTIONS_CACHE_URL"];
            process.env["GITHUB_SERVER_URL"] = url;
            expect(utils.isCacheFeatureAvailable()).toBe(false);
        }
    );
});

describe("isExactKeyMatch", () => {
    test.each([
        ["key", "key", true],
        ["key", "KEY", true],
        ["key", "other", false],
        ["key", undefined, false]
    ])("%s matches %s: %s", (key, cacheKey, expected) => {
        expect(utils.isExactKeyMatch(key, cacheKey)).toBe(expected);
    });
});

describe("isValidEvent", () => {
    test("requires a ref", () => {
        expect(utils.isValidEvent()).toBe(true);
        delete process.env["GITHUB_REF"];
        expect(utils.isValidEvent()).toBe(false);
    });
});

describe("setCacheRestoreOutput", () => {
    test("writes the output", () => {
        utils.setCacheRestoreOutput(Restore.Partial);
        expect(readCommandFile(env.outputFile)).toEqual({
            "cache-restore": "partial"
        });
    });
});

describe("inputs", () => {
    test.each([
        ["", undefined],
        ["abc", undefined],
        ["-1", undefined],
        ["0", 0],
        ["1048576", 1048576]
    ])("integer input %p is %p", (value, expected) => {
        setInput("upload-chunk-size", value);
        expect(utils.getInputAsInt("upload-chunk-size")).toBe(expected);
    });

    test.each([
        ["", false],
        ["false", false],
        ["true", true],
        ["TRUE", true]
    ])("boolean input %p is %p", (value, expected) => {
        setInput("wrapper", value);
        expect(utils.getInputAsBool("wrapper")).toBe(expected);
    });

    test("key paths default to the Maven build files", () => {
        expect(utils.getKeyPaths()).toEqual(["**/pom.xml"]);
    });

    test("key paths are one per line", () => {
        setInput("key-path", " **/pom.xml \n\n .mvn/extensions.xml\n");
        expect(utils.getKeyPaths()).toEqual([
            "**/pom.xml",
            ".mvn/extensions.xml"
        ]);
    });

    test("cache key prefix has a default", () => {
        expect(utils.getCacheKeyPrefix()).toBe("maven-cache-github-action");
        setInput("cache-key-prefix", " custom ");
        expect(utils.getCacheKeyPrefix()).toBe("custom");
    });
});

describe("paths", () => {
    test("expands the home directory", () => {
        expect(utils.toAbsolutePath("~/.m2/repository")).toBe(
            path.join(env.home, ".m2", "repository")
        );
        expect(utils.toAbsolutePath("/tmp/file")).toBe("/tmp/file");
    });

    test("creates the Maven repository directory", () => {
        const directory = utils.ensureMavenDirectoryExists();

        expect(directory).toBe(env.repository);
        expect(fs.statSync(directory).isDirectory()).toBe(true);
        expect(utils.ensureMavenDirectoryExists()).toBe(directory);
    });
});

describe("searchCommitMessages", () => {
    test("finds the latest commit which clears the cache", () => {
        expect(
            utils.searchCommitMessages([
                "c3 Add feature",
                "c2 Upgrade [cache clear]",
                "c1 Initial [cache clear]"
            ])
        ).toBe(1);
        expect(utils.searchCommitMessages(["c1 Initial"])).toBe(-1);
    });
});
