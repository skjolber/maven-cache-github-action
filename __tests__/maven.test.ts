import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as fs from "fs";
import nock from "nock";
import * as path from "path";

import { mockCache, resetCacheMock } from "./support/cacheMock";
import {
    AgentHost,
    AgentPath,
    createTestEnvironment,
    mockHomeDirectory,
    setInput,
    TestEnvironment,
    writeFile,
    ZipContent
} from "./support/environment";

mockHomeDirectory();
const cache = mockCache();
const maven = await import("../src/utils/maven");

let env: TestEnvironment;

beforeEach(async () => {
    env = await createTestEnvironment();
    resetCacheMock(cache);
});

afterEach(() => {
    nock.cleanAll();
    env.restore();
});

describe("isZipFile", () => {
    test("a file which does not exist is not a zip file", () => {
        expect(maven.isZipFile(path.join(env.root, "none.jar"))).toBe(false);
    });

    test("an empty file, as a download which failed leaves it, is not a zip file", () => {
        const file = path.join(env.root, "empty.jar");
        fs.writeFileSync(file, "");
        expect(maven.isZipFile(file)).toBe(false);
    });

    test("an error page is not a zip file", () => {
        const file = path.join(env.root, "error.jar");
        fs.writeFileSync(
            file,
            "<html><body>429 Too Many Requests</body></html>"
        );
        expect(maven.isZipFile(file)).toBe(false);
    });

    test("a file with the signature of a local file header is a zip file", () => {
        const file = path.join(env.root, "agent.jar");
        fs.writeFileSync(file, ZipContent);
        expect(maven.isZipFile(file)).toBe(true);
    });
});

describe("getFileHash", () => {
    test("depends on the content and order of the files, not their names", async () => {
        const a = path.join(env.root, "a.xml");
        const b = path.join(env.root, "b.xml");
        const c = path.join(env.root, "c.xml");
        fs.writeFileSync(a, "<project>a</project>");
        fs.writeFileSync(b, "<project>b</project>");
        fs.writeFileSync(c, "<project>a</project>");

        const hash = await maven.getFileHash([a, b]);

        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(await maven.getFileHash([c, b])).toBe(hash);
        expect(await maven.getFileHash([b, a])).not.toBe(hash);

        fs.writeFileSync(b, "<project>changed</project>");
        expect(await maven.getFileHash([a, b])).not.toBe(hash);
    });
});

describe("findFiles", () => {
    test("finds files in the workspace, but not directories or files outside of it", async () => {
        process.chdir(env.workspace);
        writeFile(path.join(env.workspace, "pom.xml"), "<project/>");
        writeFile(path.join(env.workspace, "module", "pom.xml"), "<project/>");
        fs.mkdirSync(path.join(env.workspace, "directory", "pom.xml"), {
            recursive: true
        });
        writeFile(path.join(env.home, "pom.xml"), "<project/>");

        const files = await maven.findFiles([
            "**/pom.xml",
            path.join(env.home, "*.xml")
        ]);

        expect(files.sort()).toEqual([
            path.join(env.workspace, "module", "pom.xml"),
            path.join(env.workspace, "pom.xml")
        ]);
    });
});

describe("removeResolutionAttempts", () => {
    test("removes the markers of failed resolution attempts, and nothing else", async () => {
        const directory = path.join(env.repository, "org", "example", "1.0");
        writeFile(path.join(directory, "example-1.0.jar.lastUpdated"), "");
        writeFile(path.join(directory, "example-1.0.pom"), "<project/>");

        await maven.removeResolutionAttempts(["~/.m2/repository"]);

        expect(fs.readdirSync(directory)).toEqual(["example-1.0.pom"]);
    });
});

describe("performCleanup", () => {
    function createArtifact(name: string): string {
        const directory = path.join(env.repository, "org", name, "1.0");
        writeFile(path.join(directory, `${name}-1.0.jar`), "");
        writeFile(path.join(directory, `${name}-1.0.pom`), "<project/>");
        return directory;
    }

    test("deletes the artifacts which the build did not use", async () => {
        const used = createArtifact("used");
        const unused = createArtifact("unused");
        writeFile(
            path.join(env.m2, "maven-pom-recorder-poms-1.txt"),
            path.join(used, "used-1.0.pom") + "\n"
        );

        await maven.performCleanup(["~/.m2/repository"]);

        expect(fs.existsSync(used)).toBe(true);
        expect(fs.existsSync(unused)).toBe(false);
    });

    test("deletes nothing when the build did not record which artifacts it used", async () => {
        const used = createArtifact("used");
        const unused = createArtifact("unused");

        await maven.performCleanup(["~/.m2/repository"]);

        expect(fs.existsSync(used)).toBe(true);
        expect(fs.existsSync(unused)).toBe(true);
    });
});

describe("downloadCacheHttpClient", () => {
    const url = "https://download.example.com/file.jar";

    test("downloads to the given file", async () => {
        nock("https://download.example.com")
            .get("/file.jar")
            .reply(200, ZipContent);
        const file = path.join(env.root, "file.jar");

        await maven.downloadCacheHttpClient(url, file);

        expect(fs.readFileSync(file)).toEqual(ZipContent);
        expect(fs.readdirSync(env.root)).not.toContain("file.jar.download");
    });

    test("leaves no file behind when the server responds with an error", async () => {
        nock("https://download.example.com")
            .get("/file.jar")
            .reply(404, "<html>Not Found</html>");
        const file = path.join(env.root, "file.jar");

        await expect(maven.downloadCacheHttpClient(url, file)).rejects.toThrow(
            "Unexpected HTTP status 404"
        );

        expect(fs.existsSync(file)).toBe(false);
        expect(fs.existsSync(file + ".download")).toBe(false);
    });
});

describe("prepareCleanup", () => {
    const agent = () => path.join(env.repository, "agent-1.0.1.jar");
    const mavenrc = () => path.join(env.home, ".mavenrc");

    test("downloads the agent and adds it to the Maven options", async () => {
        const scope = nock(AgentHost).get(AgentPath).reply(200, ZipContent);

        await maven.prepareCleanup();

        expect(scope.isDone()).toBe(true);
        expect(maven.isZipFile(agent())).toBe(true);
        expect(fs.readFileSync(mavenrc(), "utf8")).toBe(
            `export MAVEN_OPTS="$MAVEN_OPTS -javaagent:${agent()}"\n`
        );
    });

    test("uses an agent which is already present", async () => {
        writeFile(agent(), ZipContent);
        const scope = nock(AgentHost).get(AgentPath).reply(200, ZipContent);

        await maven.prepareCleanup();

        expect(scope.isDone()).toBe(false);
        expect(fs.readFileSync(mavenrc(), "utf8")).toContain(
            `-javaagent:${agent()}`
        );
    });

    test("replaces an agent which a failed download left behind", async () => {
        writeFile(agent(), "");
        const scope = nock(AgentHost).get(AgentPath).reply(200, ZipContent);

        await maven.prepareCleanup();

        expect(scope.isDone()).toBe(true);
        expect(maven.isZipFile(agent())).toBe(true);
        expect(fs.existsSync(mavenrc())).toBe(true);
    });

    test("does not add an agent which is not a jar file", async () => {
        nock(AgentHost).get(AgentPath).reply(200, "<html>Blocked</html>");

        await maven.prepareCleanup();

        expect(fs.existsSync(agent())).toBe(false);
        expect(fs.existsSync(mavenrc())).toBe(false);
    });

    test("leaves the build as is when the agent cannot be downloaded", async () => {
        nock(AgentHost).get(AgentPath).reply(404);

        await maven.prepareCleanup();

        expect(fs.existsSync(agent())).toBe(false);
        expect(fs.existsSync(mavenrc())).toBe(false);
    });
});

describe("Maven wrapper cache", () => {
    const keyFile = () => path.join(env.m2, "cache-restore-wrapper-key");
    const properties = () =>
        path.join(env.workspace, ".mvn", "wrapper", "maven-wrapper.properties");

    beforeEach(() => {
        process.chdir(env.workspace);
    });

    test("is not restored without wrapper properties", async () => {
        expect(await maven.restoreWrapperCache()).toBeUndefined();

        expect(cache.restoreCache).not.toHaveBeenCalled();
    });

    test("is restored with a key from the wrapper properties", async () => {
        writeFile(properties(), "distributionUrl=https://example.com/a.zip");
        const key =
            "maven-cache-github-action-wrapper-" +
            (await maven.getFileHash([properties()]));
        cache.restoreCache.mockResolvedValue(key);

        expect(await maven.restoreWrapperCache()).toBe(key);

        expect(cache.restoreCache).toHaveBeenCalledWith(
            ["~/.m2/wrapper"],
            key,
            [],
            { lookupOnly: false },
            false
        );
        expect(fs.existsSync(keyFile())).toBe(false);
    });

    test("is saved after a cache miss", async () => {
        writeFile(properties(), "distributionUrl=https://example.com/a.zip");
        setInput("cache-key-prefix", "custom");
        setInput("enableCrossOsArchive", "true");
        setInput("upload-chunk-size", "1048576");

        await maven.restoreWrapperCache();
        const key = fs.readFileSync(keyFile(), "utf8");
        expect(key).toMatch(/^custom-wrapper-[0-9a-f]{64}$/);

        fs.mkdirSync(path.join(env.m2, "wrapper"));
        await maven.saveWrapperCache();

        expect(cache.saveCache).toHaveBeenCalledWith(
            ["~/.m2/wrapper"],
            key,
            { uploadChunkSize: 1048576 },
            true
        );
    });

    test("is not saved when it was restored", async () => {
        await maven.saveWrapperCache();

        expect(cache.saveCache).not.toHaveBeenCalled();
    });

    test("is not saved when the build did not download the wrapper", async () => {
        writeFile(keyFile(), "maven-cache-github-action-wrapper-abc");

        await maven.saveWrapperCache();

        expect(cache.saveCache).not.toHaveBeenCalled();
    });

    test("tolerates that another job saved the same key first", async () => {
        writeFile(keyFile(), "maven-cache-github-action-wrapper-abc");
        fs.mkdirSync(path.join(env.m2, "wrapper"));
        cache.saveCache.mockRejectedValue(
            new cache.ReserveCacheError("already exists")
        );

        await expect(maven.saveWrapperCache()).resolves.toBeUndefined();
    });

    test("fails on an invalid key", async () => {
        writeFile(keyFile(), "maven-cache-github-action-wrapper-abc");
        fs.mkdirSync(path.join(env.m2, "wrapper"));
        cache.saveCache.mockRejectedValue(
            new cache.ValidationError("invalid key")
        );

        await expect(maven.saveWrapperCache()).rejects.toThrow("invalid key");
    });
});
