import { afterEach, describe, expect, it, jest } from "bun:test";
import path from "node:path";
import ts from "typescript";
import type { OpenAPI3 } from "openapi-typescript";
import { Generator } from "@/openapi/builder/generator";
import { GeneratorSelectionTypeFlavorDefault } from "@/openapi/flavors/default/generator-flavor";
import { OPTIONS, RootOperation } from "@/openapi/flavors/default/wrapper";
import media from "./examples/media.generated";
import mediaSchema from "./schemas/media.json";

const MAKE_ROOT = path.resolve(import.meta.dir, "../..");

function collectStrictTypeErrors(fileAbs: string): string[] {
    const options: ts.CompilerOptions = {
        lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ESNext,
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        allowSyntheticDefaultImports: true,
        verbatimModuleSyntax: true,
        baseUrl: MAKE_ROOT,
        paths: {
            "@/*": [path.join(MAKE_ROOT, "src/*")],
        },
        types: ["bun-types"],
    };
    const host = ts.createCompilerHost(options);
    const program = ts.createProgram([fileAbs], options, host);
    const abs = path.resolve(fileAbs);
    return ts
        .getPreEmitDiagnostics(program)
        .filter((d) => d.category === ts.DiagnosticCategory.Error)
        .filter((d) => !d.file || path.resolve(d.file.fileName) === abs)
        .map((d) => {
            const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
            if (!d.file || d.start === undefined) return `TS${d.code}: ${msg}`;
            const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
            return `${path.relative(MAKE_ROOT, d.file.fileName)}:${line + 1}:${character + 1} TS${d.code}: ${msg}`;
        });
}

const originalFetcher = RootOperation[OPTIONS].fetcher;
afterEach(() => {
    RootOperation[OPTIONS].fetcher = originalFetcher;
});

describe("OpenAPI binary, text, and 204 media types", () => {
    it("passes strict compile-time type checks for binary requests and non-JSON responses", () => {
        expect(collectStrictTypeErrors(path.join(import.meta.dir, "media-types.check.ts"))).toEqual([]);
    });

    it("sends multipart File/Blob fields and File[] arrays without manual Content-Type", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        media.init({
            fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(url), init });
                return Response.json({ ok: true });
            }) as any,
        });

        const file = new File([new Uint8Array([1, 2, 3])], "note.txt", { type: "text/plain" });
        const extra = [
            new Blob([new Uint8Array([4, 5])], { type: "application/octet-stream" }),
            new File([new Uint8Array([6, 7])], "two.bin", { type: "application/octet-stream" }),
        ];

        const res = await media.postAttachment({ todoId: "todo-1", file, files: extra })(({ ok }) => ({ ok }));
        expect(res).toEqual({ ok: true });
        expect(calls).toHaveLength(1);
        expect((calls[0].init?.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
        const form = calls[0].init?.body as FormData;
        expect(form).toBeInstanceOf(FormData);
        expect(form.get("todoId")).toBe("todo-1");
        expect(form.get("file")).toBeInstanceOf(File);
        expect((form.get("file") as File).name).toBe("note.txt");
        expect(form.getAll("files")).toHaveLength(2);
    });

    it("sends raw application/octet-stream $body payloads and selects JSON response fields", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        media.init({
            fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(url), init });
                return Response.json({ id: "up-1", size: 3 });
            }) as any,
        });

        const file = new File([new Uint8Array([10, 20, 30])], "raw.bin");
        const uploaded = await media.postUpload({ $body: file })(({ id }) => ({ id }));
        expect(uploaded.id).toBe("up-1");
        expect((calls[0].init?.headers as Record<string, string>)["Content-Type"]).toBe("application/octet-stream");
        expect(calls[0].init?.body).toBe(file);

        const bytes = new Uint8Array([1, 2, 3, 4]);
        const uploadedBytes = await media.postUpload({ $body: bytes })(({ size }) => ({ size }));
        expect(uploadedBytes.size).toBe(3);
        expect(Array.from(calls[1].init?.body as Uint8Array)).toEqual([1, 2, 3, 4]);
    });

    it("sends raw text/plain and text/csv $body payloads", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        media.init({
            fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(url), init });
                return Response.json({ imported: 2 });
            }) as any,
        });

        const r1 = await media.postImportText({ $body: "hello\nworld" })(({ imported }) => ({ imported }));
        const r2 = await media.postImportCsv({ $body: "a,b\n1,2" })(({ imported }) => ({ imported }));
        expect(r1.imported).toBe(2);
        expect(r2.imported).toBe(2);
        expect((calls[0].init?.headers as Record<string, string>)["Content-Type"]).toBe("text/plain");
        expect(calls[0].init?.body).toBe("hello\nworld");
        expect((calls[1].init?.headers as Record<string, string>)["Content-Type"]).toBe("text/csv");
        expect(calls[1].init?.body).toBe("a,b\n1,2");
    });

    it("returns raw text for text/csv responses without field selection", async () => {
        media.init({
            fetcher: (async () =>
                new Response("id,title\n1,Write tests\n", {
                    status: 200,
                    headers: { "Content-Type": "text/csv; charset=utf-8" },
                })) as any,
        });

        const viaShortcut = await media.getExportCsv;
        expect(viaShortcut).toBe("id,title\n1,Write tests\n");

        const viaCallback = await media((s) => ({ csv: s.getExportCsv }));
        expect(viaCallback.csv).toBe("id,title\n1,Write tests\n");
    });

    it("returns uncoerced ArrayBuffer for binary downloads via shortcut, callback, and $lazy", async () => {
        const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
        media.init({
            fetcher: (async (url: string | URL | Request) => {
                const u = String(url);
                const contentType = u.endsWith(".pdf") ? "application/pdf" : "application/octet-stream";
                return new Response(payload, {
                    status: 200,
                    headers: { "Content-Type": contentType },
                });
            }) as any,
        });

        const viaShortcut = await media.getAttachment({ id: "a1" });
        expect(viaShortcut).toBeInstanceOf(ArrayBuffer);
        expect(viaShortcut.byteLength).toBe(payload.byteLength);
        expect(Array.from(new Uint8Array(viaShortcut))).toEqual(Array.from(payload));

        const viaPdf = await media.getPdfReport;
        expect(viaPdf).toBeInstanceOf(ArrayBuffer);
        expect(Array.from(new Uint8Array(viaPdf))).toEqual(Array.from(payload));

        const viaCallback = await media((s) => ({
            bytes: s.getAttachment({ id: "a1" }),
            pdf: s.getPdfReport,
        }));
        expect(viaCallback.bytes).toBeInstanceOf(ArrayBuffer);
        expect(Array.from(new Uint8Array(viaCallback.bytes))).toEqual(Array.from(payload));
        expect(viaCallback.pdf).toBeInstanceOf(ArrayBuffer);
        expect(Array.from(new Uint8Array(viaCallback.pdf))).toEqual(Array.from(payload));

        const lazyCb = await media((s) => ({
            dl: s.getAttachment({ id: "a1" }).$lazy,
        }));
        const viaLazy = await lazyCb.dl({ id: "a2" });
        expect(viaLazy).toBeInstanceOf(ArrayBuffer);
        expect(Array.from(new Uint8Array(viaLazy))).toEqual(Array.from(payload));
    });

    it("returns undefined for 204 No Content without calling res.json()", async () => {
        const jsonSpy = jest.fn(() => {
            throw new Error("json() must not be called on 204 responses");
        });
        media.init({
            fetcher: (async (url: string | URL | Request) => {
                if (String(url).includes("/cache/clear")) {
                    return new Response(null, { status: 204 });
                }
                return {
                    ok: true,
                    status: 204,
                    headers: new Headers(),
                    json: jsonSpy,
                } as unknown as Response;
            }) as any,
        });

        expect(await media.deleteAttachment({ id: "a1" })).toBeUndefined();
        expect(await media.postClearCache).toBeUndefined();
        const cb = await media((s) => ({
            del: s.deleteAttachment({ id: "a1" }),
            clear: s.postClearCache,
        }));
        expect(cb.del).toBeUndefined();
        expect(cb.clear).toBeUndefined();
        expect(jsonSpy).not.toHaveBeenCalled();
    });

    it("keeps JSON object field selection and flattened JSON object args intact", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        media.init({
            fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(url), init });
                return Response.json({ id: "t1", title: "Write tests" });
            }) as any,
        });

        const created = await media.postTodo({ title: "Write tests" })(({ id }) => ({ id }));
        expect(created.id).toBe("t1");
        expect(calls[0].init?.body).toBe(JSON.stringify({ title: "Write tests" }));

        const fetched = await media.getTodo({ id: "t1" })(({ title }) => ({ label: title }));
        expect(fetched.label).toBe("Write tests");
    });

    it("works end-to-end with embedded runtime (binary upload, binary download, text, and 204)", async () => {
        const code = await new Generator(GeneratorSelectionTypeFlavorDefault).generate({
            schema: mediaSchema as unknown as OpenAPI3,
            options: {},
        });
        const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
        const { default: sdk } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

        const bytes = new Uint8Array([11, 22, 33]);
        sdk.init({
            fetcher: async (url: string | URL | Request, init?: RequestInit) => {
                const u = String(url);
                if (u.endsWith("/upload")) {
                    expect(init?.body).toBeInstanceOf(Uint8Array);
                    return Response.json({ id: "e1", size: 3 });
                }
                if (u.endsWith("/todos/export.csv")) {
                    return new Response("a,b\n1,2", { headers: { "Content-Type": "text/csv" } });
                }
                if (u.includes("/todos/attachment/")) {
                    if (init?.method === "delete") {
                        return new Response(null, { status: 204 });
                    }
                    return new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } });
                }
                return Response.json({});
            },
        });

        const uploaded = await sdk.postUpload({ $body: bytes })(({ id }: any) => ({ id }));
        expect(uploaded.id).toBe("e1");

        const csv = await sdk.getExportCsv;
        expect(csv).toBe("a,b\n1,2");

        const downloaded = await sdk.getAttachment({ id: "a1" });
        expect(downloaded).toBeInstanceOf(ArrayBuffer);
        expect(Array.from(new Uint8Array(downloaded))).toEqual([11, 22, 33]);

        const deleted = await sdk.deleteAttachment({ id: "a1" });
        expect(deleted).toBeUndefined();
    });
});
