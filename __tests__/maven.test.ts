import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { isZipFile } from "../src/utils/maven";

describe("isZipFile", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "maven-test-"));

    afterAll(() => {
        fs.rmSync(directory, { recursive: true, force: true });
    });

    test("a file which does not exist is not a zip file", () => {
        expect(isZipFile(path.join(directory, "none.jar"))).toBe(false);
    });

    test("an empty file, as a download which failed leaves it, is not a zip file", () => {
        const file = path.join(directory, "empty.jar");
        fs.writeFileSync(file, "");
        expect(isZipFile(file)).toBe(false);
    });

    test("an error page is not a zip file", () => {
        const file = path.join(directory, "error.jar");
        fs.writeFileSync(
            file,
            "<html><body>429 Too Many Requests</body></html>"
        );
        expect(isZipFile(file)).toBe(false);
    });

    test("a file with the signature of a local file header is a zip file", () => {
        const file = path.join(directory, "agent.jar");
        fs.writeFileSync(
            file,
            Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
        );
        expect(isZipFile(file)).toBe(true);
    });
});
