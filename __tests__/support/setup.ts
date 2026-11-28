import { afterAll } from "@jest/globals";
import nock from "nock";

nock.disableNetConnect();

// test files can run one after the other in the same process,
// where each has its own nock: let the next one intercept the requests
afterAll(() => {
    nock.restore();
});

// @actions/core writes workflow commands such as ::error:: to stdout;
// when the tests run in a workflow, the runner must not execute them
const write = process.stdout.write.bind(process.stdout) as (
    ...parameters: unknown[]
) => boolean;
process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (String(chunk).startsWith("::")) {
        return true;
    }
    return write(chunk, ...rest);
}) as typeof process.stdout.write;
