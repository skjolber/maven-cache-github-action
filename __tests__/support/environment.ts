import { jest } from "@jest/globals";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/**
 * Jest gives each test file a copy of process.env, so setting HOME does not move os.homedir(); point it to the copy.
 * Must be called before the module under test is imported.
 */
export function mockHomeDirectory(): void {
    const homedir = () => process.env["HOME"] ?? os.homedir();
    jest.unstable_mockModule("os", () => ({
        ...os,
        homedir,
        default: { ...os, homedir }
    }));
}

/**
 * A temporary home directory, workspace and runner files, so that tests never touch the real ~/.m2 or ~/.mavenrc.
 */
export interface TestEnvironment {
    root: string;
    home: string;
    m2: string;
    repository: string;
    workspace: string;
    outputFile: string;
    stateFile: string;
    restore(): void;
}

export async function createTestEnvironment(): Promise<TestEnvironment> {
    const savedEnv = { ...process.env };
    const savedCwd = process.cwd();

    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), "maven-cache-test-"))
    );
    const home = path.join(root, "home");
    const workspace = path.join(root, "workspace");
    const runnerTemp = path.join(root, "runner-temp");
    for (const directory of [home, workspace, runnerTemp]) {
        fs.mkdirSync(directory);
    }
    const outputFile = path.join(root, "output");
    const stateFile = path.join(root, "state");
    const gitConfig = path.join(root, "gitconfig");
    for (const file of [outputFile, stateFile, gitConfig]) {
        fs.writeFileSync(file, "");
    }

    // inputs and state of a surrounding workflow, if any, must not leak into the tests
    for (const key of Object.keys(process.env)) {
        if (key.startsWith("INPUT_") || key.startsWith("STATE_")) {
            delete process.env[key];
        }
    }
    delete process.env["ACTIONS_CACHE_SERVICE_V2"];
    delete process.env["ACTIONS_RESULTS_URL"];

    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home;
    // as seen by the module under test
    const { homedir } = await import("os");
    if (homedir() !== home) {
        restoreEnvironment(savedEnv);
        fs.rmSync(root, { recursive: true, force: true });
        throw new Error(
            "Unable to point the home directory to " +
                home +
                ", was mockHomeDirectory() called?"
        );
    }

    process.env["GITHUB_OUTPUT"] = outputFile;
    process.env["GITHUB_STATE"] = stateFile;
    process.env["RUNNER_TEMP"] = runnerTemp;
    process.env["GITHUB_REF"] = "refs/heads/main";
    process.env["GITHUB_EVENT_NAME"] = "push";
    process.env["GITHUB_SERVER_URL"] = "https://github.com";
    process.env["ACTIONS_CACHE_URL"] = "http://cache.localhost/";
    process.env["GIT_CONFIG_NOSYSTEM"] = "1";
    process.env["GIT_CONFIG_GLOBAL"] = gitConfig;
    process.env["GIT_AUTHOR_NAME"] = "Test";
    process.env["GIT_AUTHOR_EMAIL"] = "test@example.com";
    process.env["GIT_COMMITTER_NAME"] = "Test";
    process.env["GIT_COMMITTER_EMAIL"] = "test@example.com";

    return {
        root,
        home,
        m2: path.join(home, ".m2"),
        repository: path.join(home, ".m2", "repository"),
        workspace,
        outputFile,
        stateFile,
        restore() {
            process.chdir(savedCwd);
            restoreEnvironment(savedEnv);
            fs.rmSync(root, { recursive: true, force: true });
        }
    };
}

function restoreEnvironment(savedEnv: NodeJS.ProcessEnv): void {
    // mutate rather than replace process.env, it is what child processes and os.homedir() see
    for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) {
            delete process.env[key];
        }
    }
    for (const [key, value] of Object.entries(savedEnv)) {
        process.env[key] = value;
    }
}

export function setInput(name: string, value: string): void {
    process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] = value;
}

/**
 * Sets the defaults of action.yml, like the runner does
 */
export function setDefaultInputs(): void {
    const action = fs.readFileSync(
        path.join(import.meta.dirname, "..", "..", "action.yml"),
        "utf8"
    );
    const pattern =
        /^ {2}([\w-]+):\r?\n(?: {4}.*\r?\n)*? {4}default: '([^']*)'/gm;
    for (const match of action.matchAll(pattern)) {
        setInput(match[1], match[2]);
    }
}

export function setState(name: string, value: string): void {
    process.env[`STATE_${name}`] = value;
}

/**
 * Reads a GITHUB_OUTPUT or GITHUB_STATE file
 */
export function readCommandFile(file: string): Record<string, string> {
    const result: Record<string, string> = {};
    const pattern = /^(.+?)<<(.+)\r?\n([\s\S]*?)\r?\n\2$/gm;
    for (const match of fs.readFileSync(file, "utf8").matchAll(pattern)) {
        result[match[1]] = match[3];
    }
    return result;
}

export function writeFile(file: string, content: string | Buffer): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}

export function git(cwd: string, ...parameters: string[]): string {
    return execFileSync("git", parameters, {
        cwd,
        // the copy of process.env, not the environment of the process
        env: process.env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"]
    }).trim();
}

export function createRepository(directory: string): void {
    fs.mkdirSync(directory, { recursive: true });
    git(directory, "init", "-q", "-b", "main");
}

/**
 * Commits the given files, returns the commit hash
 */
export function commit(
    repository: string,
    message: string,
    files: Record<string, string> = {}
): string {
    for (const [name, content] of Object.entries(files)) {
        writeFile(path.join(repository, name), content);
        git(repository, "add", name);
    }
    git(repository, "commit", "-q", "--allow-empty", "-m", message);
    return git(repository, "rev-parse", "HEAD");
}

/**
 * Clones like actions/checkout does by default: a single commit
 */
export function shallowClone(origin: string, directory: string): void {
    git(
        path.dirname(directory),
        "clone",
        "-q",
        "--depth",
        "1",
        "file://" + origin,
        directory
    );
}

/** The first bytes of a zip file */
export const ZipContent = Buffer.from([
    0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00
]);

export const AgentHost = "https://repo1.maven.org";
export const AgentPath =
    "/maven2/com/github/skjolber/maven-pom-recorder/agent/1.0.1/agent-1.0.1.jar";
