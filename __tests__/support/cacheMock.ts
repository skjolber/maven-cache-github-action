import type * as Cache from "@actions/cache";
import { jest } from "@jest/globals";

class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ValidationError";
    }
}

class ReserveCacheError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ReserveCacheError";
    }
}

/**
 * Replaces @actions/cache; must be called before the module under test is imported.
 */
export function mockCache() {
    const mock = {
        restoreCache: jest.fn<typeof Cache.restoreCache>(),
        saveCache: jest.fn<typeof Cache.saveCache>(),
        isFeatureAvailable: jest.fn<typeof Cache.isFeatureAvailable>(),
        ValidationError,
        ReserveCacheError
    };
    jest.unstable_mockModule("@actions/cache", () => mock);
    return mock;
}

export type CacheMock = ReturnType<typeof mockCache>;

/**
 * Sets the default behaviour: the cache service is available, there are no cache hits and saving succeeds.
 */
export function resetCacheMock(cache: CacheMock): void {
    cache.restoreCache.mockReset();
    cache.restoreCache.mockResolvedValue(undefined);
    cache.saveCache.mockReset();
    cache.saveCache.mockResolvedValue(1);
    cache.isFeatureAvailable.mockReset();
    cache.isFeatureAvailable.mockReturnValue(true);
}

/** All keys requested from the cache, in order */
export function requestedKeys(cache: CacheMock): string[] {
    return cache.restoreCache.mock.calls.flatMap(call => [
        call[1],
        ...(call[2] ?? [])
    ]);
}
