import { describe, expect, jest, test } from "@jest/globals";

import {
    isRetryableStatusCode,
    isServerErrorStatusCode,
    isSuccessStatusCode,
    retry
} from "../src/utils/requestUtils";

interface Response {
    statusCode?: number;
}

function retryWithoutDelay(method: () => Promise<Response>) {
    return retry("test", method, response => response.statusCode, 2, 0);
}

describe("status codes", () => {
    test.each([
        [undefined, false, true, false],
        [200, true, false, false],
        [404, false, false, false],
        [500, false, true, false],
        [502, false, true, true],
        [503, false, true, true],
        [504, false, true, true]
    ])(
        "%p: success %p, server error %p, retryable %p",
        (statusCode, success, serverError, retryable) => {
            expect(isSuccessStatusCode(statusCode)).toBe(success);
            expect(isServerErrorStatusCode(statusCode)).toBe(serverError);
            expect(isRetryableStatusCode(statusCode)).toBe(retryable);
        }
    );
});

describe("retry", () => {
    test("returns a response which is not a server error", async () => {
        const method = jest.fn(async () => ({ statusCode: 404 }));

        await expect(retryWithoutDelay(method)).resolves.toEqual({
            statusCode: 404
        });
        expect(method).toHaveBeenCalledTimes(1);
    });

    test("retries a server error which is temporary", async () => {
        const method = jest
            .fn<() => Promise<Response>>()
            .mockResolvedValueOnce({ statusCode: 503 })
            .mockResolvedValueOnce({ statusCode: 200 });

        await expect(retryWithoutDelay(method)).resolves.toEqual({
            statusCode: 200
        });
        expect(method).toHaveBeenCalledTimes(2);
    });

    test("does not retry other server errors", async () => {
        const method = jest.fn(async () => ({ statusCode: 500 }));

        await expect(retryWithoutDelay(method)).rejects.toThrow(
            "test failed: Cache service responded with 500"
        );
        expect(method).toHaveBeenCalledTimes(1);
    });

    test("gives up after the maximum number of attempts", async () => {
        const method = jest.fn(async (): Promise<Response> => {
            throw new Error("connection reset");
        });

        await expect(retryWithoutDelay(method)).rejects.toThrow(
            "test failed: connection reset"
        );
        expect(method).toHaveBeenCalledTimes(2);
    });
});
