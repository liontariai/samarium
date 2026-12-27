import { afterEach, expect, it, jest } from "bun:test";
import { RootOperation, OPTIONS } from "@/openapi/flavors/default/wrapper";
import books from "./examples/books.generated";
import dates from "./examples/dates.generated";
import auth from "./examples/auth.generated";
import events from "./examples/events.generated";
import { Generator } from "@/openapi/builder/generator";
import { GeneratorSelectionTypeFlavorDefault } from "@/openapi/flavors/default/generator-flavor";
import encoding from "./examples/encoding.generated";

const originalFetcher = RootOperation[OPTIONS].fetcher;
afterEach(() => {
    RootOperation[OPTIONS].fetcher = originalFetcher;
});

it("isolates shortcut calls and lazy overrides on a reused selector", async () => {
    const fetcher = jest.fn(async (_url: string) => Response.json([{ title: "Test" }]));
    books.init({ fetcher: fetcher as any });
    const list = books.listBooks({ limit: 1 });
    const first = list(({ title }) => ({ label: title }));
    const lazy = list(({ title }) => ({ title })).$lazy;
    expect(fetcher).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([first, lazy({ limit: 2 })]);
    expect(a[0].label).toBe("Test");
    expect(b[0].title).toBe("Test");
    expect(fetcher.mock.calls.map((call) => String(call[0])).sort()).toEqual([
        "[ENDPOINT]/books?limit=1",
        "[ENDPOINT]/books?limit=2",
    ]);
    expect(await books).toBe(books);
});

it("defers scalar access and propagates transport errors", async () => {
    const fetcher = jest.fn().mockRejectedValue(new Error("offline"));
    dates.init({ fetcher: fetcher as any });
    const date = dates.getDate;
    expect(fetcher).not.toHaveBeenCalled();
    await expect(Promise.resolve(date)).rejects.toThrow("offline");
});

it("matches callback auth, request encoding and selected results", async () => {
    const fetcher = jest.fn(async (_url: string, _init: RequestInit) => Response.json({ title: "Test" }));
    auth.init({ fetcher: fetcher as any });
    const args = { id: "test", locale: "en-US" };
    const { asset } = await auth((s) => ({ asset: s.getAsset(args)((a) => ({ title: a.title })) })).auth("token");
    const direct = await auth
        .getAsset(args)((a) => ({ title: a.title }))
        .auth("token");
    expect(direct.title).toBe(asset.title);
    expect(fetcher.mock.calls[1]).toEqual(fetcher.mock.calls[0]);
    expect(fetcher.mock.calls[1][1].headers).toMatchObject({ Authorization: "token" });
});

it("decodes nested scalar lists and streams selected events", async () => {
    const fetcher = jest
        .fn()
        .mockResolvedValueOnce(Response.json([["2030-01-01T00:00:00Z"]]))
        .mockResolvedValueOnce(new Response('data: {"id":"1"}\n\n'));
    dates.init({ fetcher: fetcher as any });
    expect((await dates.getNestedDates)[0][0]).toBeInstanceOf(Date);
    const stream = await events.onEvent((e) => ({ id: e.id }));
    const ids = [];
    for await (const event of stream) ids.push(event.id);
    expect(ids).toEqual(["1"]);
});

it("keeps reserved names callback-only in embedded SDKs", async () => {
    const paths = Object.fromEntries(
        ["then", "init", "bind", "health"].map((operationId) => [
            "/" + operationId,
            {
                get: {
                    operationId,
                    responses: {
                        200: {
                            description: "ok",
                            content: { "application/json": { schema: { type: "string" as const } } },
                        },
                    },
                },
            },
        ]),
    );
    const code = await new Generator(GeneratorSelectionTypeFlavorDefault).generate({
        schema: { openapi: "3.0.3", info: { title: "Test", version: "1" }, paths },
        options: {},
    });
    const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
    const { default: sdk } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
    expect(await sdk).toBe(sdk);
    expect(sdk.bind).toBe(Function.prototype.bind);
    sdk.init({ fetcher: async () => Response.json("ok") });
    expect(await sdk.health).toBe("ok");
    const result = await sdk((s: any) => ({ a: s.init, b: s.then, c: s.bind }));
    expect([result.a, result.b, result.c]).toEqual(["ok", "ok", "ok"]);
});

it("encodes scalar operation arguments and returns a primitive", async () => {
    const fetcher = jest.fn(async (_url: string) => Response.json("ok"));
    encoding.init({ fetcher: fetcher as any });
    expect(await encoding.getSimple({ id: "abc" })).toBe("ok");
    expect(fetcher.mock.calls[0][0]).toBe("[ENDPOINT]/p-simple/abc");
});

it("supports implicit selection and aliases without an argument stage", async () => {
    const fetcher = async () => Response.json({ date: "2030-01-01T00:00:00Z" });
    dates.init({ fetcher: fetcher as any });
    expect((await dates.getEvent()).date).toBeInstanceOf(Date);
    const event = await dates.getEvent((e) => ({ when: e.date }));
    expect(event.when).toBeInstanceOf(Date);
});
