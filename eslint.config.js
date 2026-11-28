import eslint from "@eslint/js";
import importX from "eslint-plugin-import-x";
import jest from "eslint-plugin-jest";
import prettierRecommended from "eslint-plugin-prettier/recommended";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
    {
        ignores: ["dist/", "lib/", "coverage/", "node_modules/"]
    },
    eslint.configs.recommended,
    tseslint.configs.recommended,
    {
        languageOptions: {
            globals: { ...globals.node }
        },
        plugins: {
            "import-x": importX,
            "simple-import-sort": simpleImportSort
        },
        rules: {
            "import-x/first": "error",
            "import-x/newline-after-import": "error",
            "import-x/no-duplicates": "error",
            "simple-import-sort/imports": "error",
            "sort-imports": "off"
        }
    },
    {
        files: ["__tests__/**/*.ts"],
        ...jest.configs["flat/recommended"]
    },
    prettierRecommended
);
