export default {
    clearMocks: true,
    collectCoverageFrom: [
        "src/**/*.ts",
        // entry points, which run the action when imported
        "!src/restore.ts",
        "!src/save.ts"
    ],
    moduleFileExtensions: ["js", "ts"],
    roots: ["<rootDir>/__tests__"],
    setupFilesAfterEnv: ["<rootDir>/__tests__/support/setup.ts"],
    testEnvironment: "node",
    testMatch: ["**/*.test.ts"],
    transform: {
        "^.+\\.ts$": ["ts-jest", { useESM: true }]
    },
    extensionsToTreatAsEsm: [".ts"],
    transformIgnorePatterns: ["node_modules/(?!(@actions)/)"],
    verbose: true
};
