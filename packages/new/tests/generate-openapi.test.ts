import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const spec = {
    openapi: "3.0.0",
    info: { title: "History", version: "1" },
    servers: [{ url: "https://example.test" }],
    components: {
        securitySchemes: {
            key: { type: "apiKey", in: "header", name: "x-spec-key" },
        },
    },
    paths: {
        "/history": {
            get: {
                operationId: "history",
                security: [{ key: [] }],
                parameters: [
                    {
                        name: "date",
                        in: "query",
                        required: true,
                        schema: { type: "string", format: "date" },
                    },
                    {
                        name: "since",
                        in: "query",
                        schema: { type: "string", format: "date-time" },
                    },
                ],
                responses: {
                    "200": {
                        description: "OK",
                        content: {
                            "application/json": { schema: { type: "string" } },
                        },
                    },
                },
            },
        },
    },
};

async function run(cmd: string[]) {
    const proc = Bun.spawn(cmd, {
        cwd: join(import.meta.dir, ".."),
        stdout: "pipe",
        stderr: "pipe",
    });
    const [status, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
    ]);
    expect(status, stdout + stderr).toBe(0);
}

for (const override of [undefined, "x-client-api-key"]) {
    test(`generate-openapi sends dates and uses ${override ?? "the security scheme"} for auth`, async () => {
        const dir = mkdtempSync(join(tmpdir(), "samarium-openapi-"));
        try {
            const output = join(dir, "sdk.ts");
            await run([
                process.execPath,
                "src/index.ts",
                "generate-openapi",
                ...(override ? ["--auth-header-name", override] : []),
                "data:application/json," +
                    encodeURIComponent(JSON.stringify(spec)),
                output,
            ]);
            if (!override) {
                await run([
                    process.execPath,
                    require.resolve("typescript/bin/tsc"),
                    "--strict",
                    "--noEmit",
                    "--target",
                    "es2022",
                    "--module",
                    "esnext",
                    "--moduleResolution",
                    "bundler",
                    "--types",
                    "node",
                    output,
                ]);
            }
            const { default: sdk } = await import(output);
            const calls: Request[] = [];
            sdk.init({
                authToken: "test-token",
                fetcher: async (url: string, init: RequestInit) => {
                    calls.push(new Request(url, init));
                    return Response.json("ok");
                },
            });
            const date = new Date("2026-12-01T12:34:56Z");
            await sdk((op: any) => ({
                result: op.history({ date, since: date }),
            }));
            expect(calls).toHaveLength(1);
            const { headers, url } = calls[0];
            expect(headers.get(override ?? "x-spec-key")).toBe("test-token");
            expect(headers.has("Authorization")).toBe(false);
            if (override) expect(headers.has("x-spec-key")).toBe(false);
            const query = new URL(url).searchParams;
            expect(query.get("date")).toBe("2026-12-01");
            expect(query.get("since")).toBe(date.toISOString());
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 20000);
}
