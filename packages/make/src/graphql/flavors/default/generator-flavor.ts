import { GeneratorSelectionTypeFlavor } from "../../builder/base";
import type { Collector } from "../../builder/collector";
import { type CodegenOptions, type TypeMeta, type FieldMeta } from "../../builder/meta";
import { DirectiveLocation } from "graphql";

// @ts-ignore
import wrapperCode from "./wrapper.ts" with { type: "text" };

const TS_TYPE_INTRINSICS = new Set([
    "string",
    "number",
    "boolean",
    "true",
    "false",
    "any",
    "unknown",
    "never",
    "void",
    "object",
    "undefined",
    "null",
    "symbol",
    "bigint",
    "Record",
    "Array",
    "Date",
    "Promise",
    "Map",
    "Set",
    "Readonly",
    "Partial",
    "Required",
    "Pick",
    "Omit",
]);

function normalizeTypeIdent(name: string): string {
    return name.replaceAll("[", "").replaceAll("]", "").replaceAll("!", "");
}

/**
 * Named types referenced by a custom-scalar TS type that are not themselves
 * generated (e.g. `@typedef {JToken}`). Do **not** put `JToken: any` on
 * `ScalarTypeMapWithCustom` — declaration merging would keep `any`
 * (`any & AnotherType` is `any`). Emit a type alias that is `any` only when
 * the user has not augmented the interface.
 */
function unresolvedTypeNamesInCustomScalars(
    customScalars: TypeMeta[],
    knownTypeNames: Iterable<string> = [],
): string[] {
    const declared = new Set(customScalars.map((cs) => normalizeTypeIdent(cs.name)));
    for (const name of knownTypeNames) {
        declared.add(normalizeTypeIdent(name));
    }
    const unresolved = new Set<string>();
    const ident = /\b([A-Za-z_$][\w$]*)\b/g;
    for (const cs of customScalars) {
        const tsType = cs.scalarTSType ?? "";
        for (const match of tsType.matchAll(ident)) {
            const name = match[1];
            if (TS_TYPE_INTRINSICS.has(name) || declared.has(name)) continue;
            unresolved.add(name);
        }
    }
    return [...unresolved];
}

/**
 * Default selection type flavor implementation.
 * A selection type flavor is a class that generates the code for a selection type.
 * A selection type is a way to select the fields of a GraphQL type via typescript code.
 * For example, for the following GraphQL type:
 * ```graphql
 * type User {
 *    id: ID
 *    name: String
 * }
 * ```
 * The selection type would be:
 * ```typescript
 * export type UserSelectionFields = {
 *    id?: string;
 *    name?: string;
 * };
 * ```
 * The selection type flavor is responsible for generating the code for the selection type.
 * The selection type flavor is also responsible for generating the code for the selection function.
 * The selection function is a function that takes a function that takes a selection type and returns a value.
 * For the above example, the selection function would be:
 * The selection function would be:
 * ```typescript
 * export function makeUserSelectionInput(this: any) {
 *     return {
 *         id: new SelectionWrapper("id", "ID", {}, this),
 *         name: new SelectionWrapper("name", "String", {}, this),
 *     } as const;
 * }
 * export function UserSelection<T extends object, F extends UserSelectionFields>(
 *     this: any,
 *     s: (selection: F) => T
 * ) {
 *     let parent: SelectionFnParent = this ?? {
 *         collector: new OperationSelectionCollector(),
 *     };
 *     function innerFn(this: any) {
 *         const selection: F = makeUserSelectionInput.bind(this)() as any;
 *         const r = s(selection);
 *         const result = new SelectionWrapper(
 *             parent?.fieldName,
 *             "User",
 *             r,
 *             this,
 *             parent?.collector,
 *             parent?.args,
 *             parent?.argsMeta
 *         ) as unknown as T;
 *         Object.keys(r).forEach((key) => (result as T)[key as keyof T]);
 *         return result;
 *     }
 *     return innerFn.bind(
 *         new OperationSelectionCollector("UserSelection", parent?.collector)
 *     )();
 * }
 * ```
 * The selection function is used to select the fields of a GraphQL type.
 * For the above example, the selection function would be used as follows:
 * The selection function would be used as follows:
 * ```typescript
 * const user = UserSelection(({
 *     id, name
 * }) => ({
 *     id,
 *     name
 * }));
 * ```
 * The result of the selection function is a value that contains the selected fields.
 * For the above example, the result would be:
 * ```typescript
 * {
 * id: string;
 * name: string;
 * }
 * ```
 */
export class GeneratorSelectionTypeFlavorDefault extends GeneratorSelectionTypeFlavor {
    public static ScalarTypeMap: Map<string, string> = new Map([
        ["String", "string"],
        ["Int", "number"],
        ["Float", "number"],
        ["Boolean", "boolean"],
        ["ID", "string"],
        ["Date", "Date"],
        ["DateTime", "Date"],
        ["DateTimeISO", "Date"],
        ["Time", "Date"],
        ["JSON", "Record<string, any>"],
    ]);
    public ScalarTypeMap: () => Map<string, string> = () =>
        new Map([
            ...[...GeneratorSelectionTypeFlavorDefault.ScalarTypeMap.entries()],
            // ...[...this.collector.customScalars.values()].map(
            //     (cs) => [cs.name, cs.scalarTSType!] as const,
            // ),
        ]);

    public static readonly FieldValueWrapperType = wrapperCode;

    /**
     * Import preamble used when `generate({ runtime: "external" })` is set.
     * Tests share one wrapper module instance so traps and symbol identity work.
     */
    public static ExternalRuntimePreamble(wrapperModule: string): string {
        return `
// @samarium-runtime external — runtime is not inlined; imported for testability
import {
    _,
    OPTIONS,
    PLUGINS,
    RootOperation,
    OperationSelectionCollector,
    type OperationSelectionCollectorRef,
    type AuthSource,
    type AuthResolver,
    type AuthResult,
    proxify,
    SelectionWrapperImpl,
    SelectionWrapper,
    SLW_UID,
    SLW_FIELD_NAME,
    SLW_FIELD_TYPENAME,
    SLW_FIELD_ARR_DEPTH,
    SLW_IS_ROOT_TYPE,
    SLW_IS_ON_TYPE_FRAGMENT,
    SLW_IS_FRAGMENT,
    SLW_VALUE,
    SLW_ARGS,
    SLW_ARGS_META,
    SLW_DIRECTIVE,
    SLW_DIRECTIVE_ARGS,
    SLW_DIRECTIVE_ARGS_META,
    SLW_PARENT_SLW,
    SLW_LAZY_FLAG,
    SLW_ALIAS_PREFIX,
    OP,
    ROOT_OP_COLLECTOR,
    SLW_PARENT_COLLECTOR,
    SLW_COLLECTOR,
    SLW_OP_PATH,
    SLW_REGISTER_PATH,
    SLW_RENDER_WITH_ARGS,
    SLW_OP_RESULT_DATA_OVERRIDE,
    SLW_RECREATE_VALUE_CALLBACK,
    SLW_SETTER_DATA_OVERRIDE,
    SLW_NEEDS_CLONE,
    SLW_CLONE,
    SLW_IS_ASYNC_ITERABLE,
} from "${wrapperModule}";
`;
    }

    public static EnumTypesMapped = (collector: Collector) => {
        return `export interface EnumTypesMapped {
            ${Array.from(collector.enumsTypes.keys())
                .map((k) => k.name.replaceAll("[", "").replaceAll("]", "").replaceAll("!", ""))
                .filter((k, i, arr) => arr.indexOf(k) === i)
                .map((k) => `"${k}": ${k},`)
                .join("\n")}
        };`;
    };

    public static readonly HelperTypes = (customScalars: TypeMeta[], knownTypeNames: Iterable<string> = []) => {
        const stripped = customScalars.map((cs) => ({
            ...cs,
            name: normalizeTypeIdent(cs.name),
            scalarTSType: cs.scalarTSType?.replaceAll("!", ""),
        }));
        const interfaceBody = stripped
            .map((cs) => `"${cs.name}": ${cs.scalarTSType};`)
            .filter((cs, i, arr) => arr.findIndex((c) => c === cs) === i)
            .join("\n");
        const unresolved = unresolvedTypeNamesInCustomScalars(stripped, knownTypeNames);
        const unresolvedAliases = unresolved.length
            ? `    type CustomScalarOrAny<K extends string> = K extends keyof ScalarTypeMapWithCustom
        ? ScalarTypeMapWithCustom[K]
        : any;
${unresolved.map((name) => `    export type ${name} = CustomScalarOrAny<"${name}">;`).join("\n")}`
            : "";
        return `
    export interface ScalarTypeMapWithCustom {
        ${interfaceBody}
    }
${unresolvedAliases}
    export interface ScalarTypeMapDefault {
        ${Array.from(GeneratorSelectionTypeFlavorDefault.ScalarTypeMap)
            .map(([k, v]) => `"${k}": ${v};`)
            .join("\n")}
    };

    type SelectionFnParent = {
        collector: OperationSelectionCollector | OperationSelectionCollectorRef;
        fieldName?: string;
        args?: Record<string, any>;
        argsMeta?: Record<string, string>;

        isRootType?: "Query" | "Mutation" | "Subscription";
        onTypeFragment?: string;
        isFragment?: string;

        tnp?: string;
    } | undefined;

    type CleanupNever<A> = Omit<A, keyof A> & {
        [K in keyof A as A[K] extends never ? never : K]: A[K];
    };
    type Prettify<T> = (
        T extends Array<infer U>
        ? U[] : {
            [K in keyof T]: T[K];
        }
    ) & {};

    type SLWsFromSelection<
        S,
        R = {
            [K in keyof S]: S[K] extends SelectionWrapperImpl<
                infer FN,
                infer TNP,
                infer TAD
            >
                ? S[K]
                : never;
        },
    > = Prettify<CleanupNever<R>>;
    type ReturnTypeFromFragment<T> = T extends (
        this: any,
        ...args: any[]
    ) => infer R
        ? R
        : never;
    type ArgumentsTypeFromFragment<T> = T extends (
        this: any,
        ...args: infer A
    ) => any
        ? A
        : never;

    type ReplaceReturnType<T, R, E = unknown> = T extends (
        ...a: any
    ) => (...a: any) => any
        ? (
            ...a: Parameters<T>
        ) => ReturnType<ReturnType<T>> extends Promise<any>
            ? Promise<R> & E
            : R & E
        : T extends (...a: any) => any
        ? (
                ...a: Parameters<T>
            ) => ReturnType<T> extends Promise<any> ? Promise<R> & E : R & E
        : never;
    type SLW_TPN_ToType<
        TNP extends string,
        TNP_TYPE = TNP extends \`\${infer _TNP}!\` ? _TNP : TNP,
        IS_NULLABLE = TNP extends \`\${infer _TNP}!\` ? false : true,
        RESULT = TNP_TYPE extends keyof ScalarTypeMapWithCustom
            ? ScalarTypeMapWithCustom[TNP_TYPE]
            : TNP_TYPE extends keyof ScalarTypeMapDefault
            ? ScalarTypeMapDefault[TNP_TYPE]
            : TNP_TYPE extends keyof EnumTypesMapped
                ? EnumTypesMapped[TNP_TYPE]
                : never,
> = IS_NULLABLE extends true ? RESULT | null : RESULT;
    type Prev = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, ...0[]];
    type ToTArrayWithDepth<T, D extends number> = D extends 0
        ? T
        : ToTArrayWithDepth<T[], Prev[D]>;
    type ConvertToPromise<T, skip = 1> = skip extends 0 ? T : Promise<T>;
    type ConvertToAsyncIter<T, skip = 1> = skip extends 0 ? T : AsyncIterable<T>;
    type ReplacePlaceHoldersWithTNested<
        inferedResult,
        EE,
        REP extends string | number | symbol,
    > = {
        [k in keyof EE]: k extends REP
            ? EE[k] extends (...args: any) => infer R
                ? ReplaceReturnType<
                    EE[k],
                    inferedResult,
                    {
                        [kk in Exclude<REP, k>]: kk extends keyof R
                            ? ReplaceReturnType<R[kk], inferedResult>
                            : never;
                    }
                >
                : inferedResult
            : EE[k];
    };

    type SLFNReturned<
        T extends object,
        F extends object,
        E extends { [key: string | number | symbol]: any },
        TAD extends number,
        AS_PROMISE,
        AS_ASYNC_ITER,
        REP extends string | number | symbol,
        SLWFN_NO_SELECTION = () => Prettify<
            ConvertToPromise<
                ConvertToAsyncIter<
                    ToTArrayWithDepth<
                        Prettify<"$all" extends keyof F ? (F["$all"] extends (...args: any) => any ? ReturnType<F["$all"]> : never) : never>,
                        TAD
                    >,
                    AS_ASYNC_ITER
                >,
                AS_PROMISE
            > &
                ReplacePlaceHoldersWithTNested<
                    ConvertToAsyncIter<
                        ToTArrayWithDepth<
                            Prettify<"$all" extends keyof F ? (F["$all"] extends (...args: any) => any ? ReturnType<F["$all"]> : never) : never>,
                            TAD
                        >,
                        AS_ASYNC_ITER
                    >,
                    E,
                    REP
                >
        >,
        SLWFN_WITH_SELECTION = <
            TT = T,
            FF = F,
            EE = E,
            inferedResult = {
                [K in keyof TT]: TT[K] extends SelectionWrapperImpl<infer FN, infer TTNP, infer TTAD, infer VT, infer AT>
                    ? ToTArrayWithDepth<SLW_TPN_ToType<TTNP>, TTAD>
                    : TT[K];
            },
        >(
            this: any,
            s: (selection: FF) => TT,
        ) => Prettify<
            ConvertToPromise<ConvertToAsyncIter<ToTArrayWithDepth<inferedResult, TAD>, AS_ASYNC_ITER>, AS_PROMISE>
        > &
        ReplacePlaceHoldersWithTNested<ConvertToAsyncIter<ToTArrayWithDepth<inferedResult, TAD>, AS_ASYNC_ITER>, EE, REP>
    > = keyof F extends "$on"
        ? SLWFN_WITH_SELECTION
        : // Overload 1: No 's' provided -> return full transformed F
        SLWFN_NO_SELECTION &
            // Overload 2: With 's' provided -> infer result from selection
            SLWFN_WITH_SELECTION;

    export type SLFN<
        T extends object,
        F extends object,
        N extends string,
        TNP extends string,
        TAD extends number,
        E extends { [key: string | number | symbol]: any } = {},
        REP extends string | number | symbol = never,
        AS_PROMISE = 0,
        AS_ASYNC_ITER = 0,
    > = (
        makeSLFNInput: () => F,
        SLFN_name: N,
        SLFN_typeNamePure: TNP,
        SLFN_typeArrDepth: TAD,
    ) => SLFNReturned<T, F, E, TAD, AS_PROMISE, AS_ASYNC_ITER, REP>;
    `;
    };
    public static readonly HelperFunctions = `
    const selectScalars = (selection: Record<string, any>) =>
        Object.fromEntries(
            Object.entries(selection).filter(
                ([k, v]) => v instanceof SelectionWrapperImpl,
            ),
        );
    
    type AllNonFuncFieldsFromType<
        TRaw,
        T = TRaw extends Array<infer A> ? A : TRaw,
    > = Pick<
        T,
        { [k in keyof T]: T[k] extends (args: any) => any ? never : k }[keyof T]
    >;

    type SetNestedFieldNever<
        T,
        Path extends string,
    > = Path extends \`$\{infer Key\}.$\{infer Rest\}\`
        ? Key extends keyof T
            ? {
                [K in keyof T]: K extends Key
                    ? SetNestedFieldNever<T[K], Rest>
                    : T[K];
            }
            : T
        : { [K in keyof T]: K extends Path ? never : T[K] };

    type primitives =
        | string
        | number
        | boolean
        | Record<string | number | symbol, unknown>;
    type isScalar<T> =
        T extends Exclude<
            ScalarTypeMapDefault[keyof ScalarTypeMapDefault],
            primitives
        >
            ? true
            : T extends Exclude<
                    ScalarTypeMapWithCustom[keyof ScalarTypeMapWithCustom],
                    primitives
                >
            ? true
            : false;

    // Utility type to get all possible dot-notation paths
    type Paths<T, Visited = never, Depth extends Prev[number] = 9> =
        isScalar<T> extends true
            ? never
            : Depth extends never
            ? never
            : T extends object
                ? T extends Visited
                    ? never // Stop recursion if type is cyclic
                    : {
                        [K in keyof T]: T[K] extends Array<infer U>
                            ? K extends string | number
                                ?
                                        | \`$\{K\}\`
                                        | \`$\{K\}.$\{Paths<U, Visited | T, Prev[Depth]>\}\`
                                : never
                            : K extends string | number
                                ? T[K] extends object
                                    ?
                                        | \`$\{K\}\`
                                        | \`$\{K\}.$\{Paths<T[K], Visited | T, Prev[Depth]>\}\`
                                    : \`$\{K\}\`
                                : never;
                    }[keyof T]
                : never;

    // Utility type to get only cyclic paths
    type CyclicPaths<
        T,
        Visited = never,
        Depth extends Prev[number] = 9,
        Prefix extends string = "",
    > =
        isScalar<T> extends true
            ? never
            : Depth extends never
            ? never
            : T extends object
                ? {
                    [K in keyof T]: T[K] extends Array<infer U>
                        ? K extends string | number
                            ? U extends Visited
                                ? \`$\{Prefix\}$\{K\}\` // Cyclic path found for array element
                                : CyclicPaths<
                                        U,
                                        Visited | T,
                                        Prev[Depth],
                                        \`$\{Prefix\}$\{K\}.\`
                                    >
                            : never
                        : K extends string | number
                            ? T[K] extends Visited
                                ? \`$\{Prefix\}$\{K\}\` // Cyclic path found
                                : T[K] extends object
                                ? CyclicPaths<
                                        T[K],
                                        Visited | T,
                                        Prev[Depth],
                                        \`$\{Prefix\}$\{K\}.\`
                                    >
                                : never
                            : never;
                }[keyof T]
                : never;

    // Utility type to exclude multiple paths
    type OmitMultiplePaths<T, Paths extends string> = Paths extends any
        ? SetNestedFieldNever<T, Paths>
        : T;
    type UnionToIntersection<U> = (U extends any ? (x: U) => void : never) extends (
        x: infer I,
    ) => void
        ? I
        : never;
    type MergeUnion<T> = UnionToIntersection<T>;
    type TurnToArray<T, yes extends boolean> = yes extends true ? T[] : T;
    type OmitNever<
        TRaw,
        TisArray extends boolean = TRaw extends Array<any> ? true : false,
        T = TRaw extends Array<infer A> ? A : TRaw
    > = isScalar<T> extends true
        ? TurnToArray<T, TisArray>
        : T extends object
        ? TurnToArray<
                {
                    [K in keyof T as T[K] extends never ? never : T[K] extends never[] ? never : K]: isScalar<T[K]> extends true
                        ? T[K]
                        : T[K] extends object
                        ? OmitNever<T[K]>
                        : T[K];
                },
                TisArray
        >
        : TurnToArray<T, TisArray>;

    const selectCyclicFieldsOptsStr = "select cyclic levels: ";
    type selectCyclicFieldsOptsStrType = typeof selectCyclicFieldsOptsStr;
    type cyclicOpts<
        S,
        CP = CyclicPaths<S>,
        kOpts = "exclude" | \`$\{selectCyclicFieldsOptsStrType\}$\{1 | 2 | 3 | 4 | 5\}\`,
    > = CP extends never
        ? never
        : {
            [k in CP & string]: kOpts;
        };

    type Next = [1, 2, 3, 4, 5, 6, 7, 8, 9, ...0[]];
    type StringToNumber<S extends string> = S extends \`$\{infer N extends number\}\`
        ? N
        : never;

    type getNumberNestedLevels<str extends string> =
        str extends \`$\{selectCyclicFieldsOptsStrType\}$\{infer n\}\`
            ? StringToNumber<n>
            : never;

    type selectAllOpts<S> =
        | {
                exclude?: Paths<S>[];
        }
        | {
                exclude?: Paths<S>[];
                cyclic: cyclicOpts<S>;
        };
    type RepeatString<
        S extends string,
        N extends number,
        Splitter extends string = "",
        Acc extends string = "",
        Count extends number = N,
    > = Count extends 0
        ? Acc
        : RepeatString<
            S,
            N,
            Splitter,
            \`$\{Acc\}$\{Acc extends "" ? "" : Splitter\}$\{S\}\`,
            Prev[Count]
        >;

    type GetSuffix<
        Str extends string,
        Prefix extends string,
    > = Str extends \`$\{Prefix\}$\{infer Suffix\}\` ? Suffix : never;

    type selectAllFunc<T, TNP extends string> = <const P = Paths<T>, const CP_WITH_TNP = cyclicOpts<T, \`$\{TNP\}.$\{CyclicPaths<T>\}\`>>(
        opts: CyclicPaths<T> extends never
            ? {
                    exclude?: \`$\{TNP\}.$\{P & string\}\`[];
            }
            : {
                    exclude?: \`$\{TNP\}.$\{P & string\}\`[];
                    cyclic: CP_WITH_TNP;
            }
    ) => OmitNever<
        MergeUnion<
            OmitMultiplePaths<
                T,
                | (Exclude<Paths<T>, P> extends never ? "" : P & string)
                | (
                        CP_WITH_TNP extends never
                        ? ""
                        : {
                                [k in keyof CP_WITH_TNP]: "exclude" extends CP_WITH_TNP[k]
                                    ? GetSuffix<k & string, \`$\{TNP\}.\`>
                                    : RepeatString<
                                            GetSuffix<k & string, \`$\{TNP\}.\`>,
                                            Next[getNumberNestedLevels<CP_WITH_TNP[k] & string>],
                                            "."
                                    >;
                            }[keyof CP_WITH_TNP]
                    )
            >
        >
    >;

    const selectAll = <
        S,
        TNP extends string,
        SUB extends ReturnType<SLFN<{}, object, string, string, number>>,
        V extends
            | (SelectionWrapperImpl<any, any, any> | SUB)
            | ((args: any) => SelectionWrapperImpl<any, any, any> | SUB),
    >(
        selection: Record<string, V>,
        typeNamePure: TNP,
        opts: selectAllOpts<S> & { parent?: string },
        collector?: { parents: string[]; path?: string, typeOnType?: string[] },
    ) => {
        // let's not make the type too complicated, it's basically a
        // nested map of string to either SLW or again
        // a map of string to SLW
        const s: Record<string, any> = {};
        const entries = Object.entries(selection);
        for (const [k, v] of entries) {
            const tk = collector?.path
                ? \`$\{collector.path\}.$\{k\}\`
                : \`$\{typeNamePure\}.$\{k\}\`;
            
            let typeOnType = (collector?.typeOnType ?? []).at(-1);
            typeOnType = typeOnType?.includes(".")
                ? typeOnType.split(".").at(-1)
                : typeOnType;
            const tnpNoArray = typeNamePure.replaceAll("[]", "");
            const tot = typeOnType ? \`$\{typeOnType\}.$\{tnpNoArray\}\` : opts?.parent ? \`$\{opts?.parent\}.$\{tnpNoArray\}\` : tnpNoArray;

            let excludePaths = opts?.exclude ?? ([] as string[]);
            const excludeAllCyclic = "cyclic" in opts && opts.cyclic === "exclude";

            if (
                "cyclic" in opts &&
                typeof opts.cyclic === "object" &&
                Object.keys(opts.cyclic).length > 0
            ) {
                const exclude = Object.entries(
                    opts.cyclic as Record<string, string>,
                )
                    .filter(([k, v]) => v === "exclude")
                    .map((e) => e[0]);
                const cyclicLevels = Object.entries(
                    opts.cyclic as Record<string, string>,
                )
                    .filter(([k, v]) => v !== "exclude")
                    .filter(([k, v]) =>
                        v.match(new RegExp(\`$\{selectCyclicFieldsOptsStr\}(.*)\`)),
                    )
                    .map((e) => {
                        const levels = parseInt(
                            e[1]
                                .match(new RegExp(\`$\{selectCyclicFieldsOptsStr\}(.*)\`))!
                                .at(1)![0],
                        ) + 1;
                        const pathFragment = e[0].split(".").slice(1).join(".");
                        return \`$\{e[0].split(".")[0]}.$\{Array.from({ length: levels }).fill(pathFragment).join(".")\}\`;
                    });
                excludePaths.push(...exclude, ...cyclicLevels);
            }
            if (excludePaths.includes(tk as any)) continue;

            if (typeof v === "function") {
                if (collector?.typeOnType && collector?.typeOnType.includes(tot)) {
                    if (!excludeAllCyclic) {
                        throw new Error(
                            \`Circular dependency: $\{collector?.typeOnType.join(" -> ")\}\`,
                        );
                    }
                    continue;
                }

                if (v.name.startsWith("bound ")) {
                    const col = {
                        parents: [...(collector?.parents ?? []), tk],
                        typeOnType: [...(collector?.typeOnType ?? []), tot],
                        path: tk,
                    };
                    s[k] = v(
                        (sub_s: {
                            $on?: { [k: string]: (utype_sub: (utype_sub_s: { $all: (_opts?: {}, collector?: {}) => any }) => any) => any };
                            $all?: (_opts?: {}, collector?: {}) => any;
                        }) => {
                            if (sub_s.$all) {
                                return sub_s.$all(opts, col);
                            }
                            if (sub_s.$on) {
                                return Object.values(sub_s.$on).reduce(
                                    (sel, tselfn) => ({
                                        ...sel,
                                        ...tselfn(utype_sub_s => {
                                            return utype_sub_s.$all(opts, col);
                                        }),
                                    }),
                                    {}
                                );
                            }
                        }
                    );
                } else if (!k.startsWith("$")) {
                    console.warn(
                        \`Cannot use $all on fields with args: $\{k\}: $\{v.toString()\}\`,
                    );
                }
            } else {
                s[k] = v;
            }
        }
        return s;
    };

    const makeSLFN = <
        T extends object,
        F extends object,
        N extends string,
        TNP extends string,
        TAD extends number,
    >(
        makeSLFNInput: () => F,
        SLFN_name: N,
        SLFN_typeNamePure: TNP,
        SLFN_typeArrDepth: TAD,
    ) => {
        function _SLFN<TT extends T, FF extends F>(
            this: any,
            _s?: (selection: FF) => TT,
        ) {
            let parent: SelectionFnParent = this ?? {
                collector: new OperationSelectionCollector(),
            };
            function innerFn(this: any) {
                const s =
                    _s ??
                    ((selection: FF) =>
                        (selection as any)["$all"]({ cyclic: "exclude", parent: parent?.tnp }) as TT);

                const selection: FF = makeSLFNInput.bind(this)() as any;
                const r = s(selection);
                const _result = new SelectionWrapper(
                    parent?.fieldName,
                    SLFN_typeNamePure,
                    SLFN_typeArrDepth,
                    r,
                    this,
                    parent?.collector,
                    parent?.args,
                    parent?.argsMeta,
                    function (this: OperationSelectionCollector) {
                        return s(makeSLFNInput.bind(this)() as FF);
                    },
                );
                _result[SLW_IS_ROOT_TYPE] = parent?.isRootType;
                _result[SLW_IS_ON_TYPE_FRAGMENT] = parent?.onTypeFragment;
                _result[SLW_IS_FRAGMENT] = parent?.isFragment;

                Object.keys(r).forEach((key) => (_result as T)[key as keyof T]);
                const result = _result as unknown as T;

                if (parent?.onTypeFragment) {
                    return Object.defineProperty(
                        {
                            [parent.onTypeFragment]: result,
                        },
                        SLW_IS_ON_TYPE_FRAGMENT,
                        {
                            enumerable: false,
                            value: result,
                        },
                    ) as unknown as typeof result;
                }
                if (parent?.isFragment) {
                    return Object.defineProperty(
                        {
                            [parent.isFragment]: result,
                        },
                        SLW_IS_FRAGMENT,
                        {
                            enumerable: false,
                            value: result,
                        },
                    ) as unknown as typeof result;
                }

                return result;
            }
            return innerFn.bind(
                new OperationSelectionCollector(SLFN_name, parent?.collector),
            )();
        }
        return _SLFN as ReturnType<SLFN<T, F, N, TNP, TAD>>;
    };
    `;

    constructor(
        typeName: string,
        protected readonly collector: Collector,
        protected readonly options: CodegenOptions,
        protected readonly authConfig?: {
            headerName: string;
        },
    ) {
        super(typeName, collector, options, authConfig);
    }

    public makeEnumType(): string {
        const enumTypeName = this.originalTypeNameToTypescriptTypeNameWithoutModifiers(this.originalFullTypeName);
        if (this.collector.hasEnumType(this.typeMeta)) {
            return enumTypeName;
        }

        if (this.typeMeta.enumValues.length === 0) {
            console.warn(
                `Schema contains empty enum: ${this.typeMeta.name}. \n This is not allowed in GraphQL, but it happens. Please check your schema. Code is still generated and will work, but the type is being set to undefined.`,
            );
        }

        const enumMembersTypedefRemapped =
            this.typeMeta.description
                ?.split("\n")
                .filter((l) => l.startsWith("@property"))
                .reduce(
                    (acc, line) => {
                        const matches = line.match(/@property \{"(.*?)"\} (.*?)$/);
                        const value = matches?.[1];
                        const keyName = matches?.[2];

                        if (value && keyName) {
                            acc[value] = keyName;
                        }
                        return acc;
                    },
                    {} as Record<string, string>,
                ) ?? {};

        const enumType = `
            export type ${enumTypeName} = ${this.typeMeta.enumValues.length === 0
                ? "undefined" // handle empty enums (even though they shouldn't exist, they sometimes do)
                : this.typeMeta.enumValues.map((e) => `"${e.name}"`).join(" | ")
            };
            export enum ${enumTypeName}Enum {
                ${this.typeMeta.enumValues
                .map((e) => {
                    const remappedKey = enumMembersTypedefRemapped[e.name];
                    return `${e.description ? `/** ${e.description} */\n` : ""
                        }${remappedKey ?? e.name} = "${e.name}",`;
                })
                .join("\n")}
            };
        `;
        this.collector.addEnumType(this.typeMeta, enumType);

        return enumTypeName;
    }

    /**
     * Generate the code for the selection type wrapper for a field.
     * @returns
     * ```typescript
     * id?: string;
     * ```
     * For a field called id. And for a list field called name:
     * ```typescript
     * name?: string[];
     * ```
     * @see GeneratorSelectionTypeFlavorDefault for more information.
     * @see GeneratorSelectionTypeFlavor for more information.
     */
    protected makeSelectionTypeInputValueForFieldWrapperType(fieldName: string, fieldMeta: TypeMeta): string {
        let type = "";

        if (fieldMeta.isEnum) {
            type = fieldMeta.ofType!.name.replaceAll("!", "").replaceAll("[", "").replaceAll("]", "");
        } else {
            type =
                this.ScalarTypeMap().get(fieldMeta.name.replaceAll("!", "").replaceAll("[", "").replaceAll("]", "")) ??
                (fieldMeta.scalarTSType
                    ? `ScalarTypeMapWithCustom["${fieldMeta.name
                        .replaceAll("!", "")
                        .replaceAll("[", "")
                        .replaceAll("]", "")}"]`
                    : "any");
        }

        if (fieldMeta.isList) {
            return `${Array.from({ length: fieldMeta.isList })
                .map((_) => "Array<")
                .join("")}${type}${Array.from({ length: fieldMeta.isList })
                    .map((_) => ">")
                    .join("")}`;
        }
        return type;
    }

    protected makeSelectionTypeInputValueForField(
        field: FieldMeta,
        parents: string[] = [],
        parentIsInput: boolean = false,
    ): string {
        const collectArgTypes = () => {
            const hasAtLeastOneNonNullArg = field.args.some((arg) => arg.type.isNonNull);

            const argsTypeName = this.makeArgsTypeName(field, parents);

            if (!this.collector.hasArgumentType(argsTypeName)) {
                const argsTypeBody = field.args
                    .map((arg) => {
                        const isScalar = arg.type.isScalar;
                        const isEnum = arg.type.isEnum;
                        const isInput = arg.type.isInput;
                        const argKey = `${arg.name}${arg.type.isNonNull ? "" : "?"}`;

                        let argType = "any";
                        if (isScalar) {
                            argType = arg.type.scalarTSType
                                ? `ScalarTypeMapWithCustom["${arg.type.name
                                    .replaceAll("!", "")
                                    .replaceAll("[", "")
                                    .replaceAll("]", "")}"]`
                                : (this.ScalarTypeMap().get(
                                    arg.type.name.replaceAll("!", "").replaceAll("[", "").replaceAll("]", ""),
                                ) ?? "any") +
                                (arg.type.isList ? Array.from({ length: arg.type.isList }).fill("[]").join("") : "");
                        } else if (isInput || isEnum) {
                            argType = this.originalTypeNameToTypescriptTypeName(arg.type.name);
                        }

                        return `${arg.description ? `/** ${arg.description ?? `${argKey}`} */` : ""}
                        ${argKey}: ${argType};`;
                    })
                    .join(" ");
                const argsType = `{ ${argsTypeBody} }`;
                this.collector.addArgumentType(argsTypeName, `export type ${argsTypeName} = ${argsType};`);
            }

            return {
                argsTypeName,
                hasAtLeastOneNonNullArg,
            };
        };

        const description = field.description ? `/* ${field.description} */\n` : "";
        if (field.type.isScalar || field.type.isEnum) {
            let selectionType = this.makeSelectionTypeInputValueForFieldWrapperType(field.name, field.type);

            this.collector.addSelectionType(field.type, selectionType);

            if (field.hasArgs) {
                const { argsTypeName, hasAtLeastOneNonNullArg } = collectArgTypes();

                return `${description}${field.name}: (args${hasAtLeastOneNonNullArg ? "" : "?"
                    }: ${argsTypeName}) => ${selectionType};`;
            }

            return `${description}${field.name}${field.type.isNonNull ? "" : "?"}: ${selectionType};`;
        } else if (field.type.ofType) {
            const selectionTypeGenerator = new GeneratorSelectionTypeFlavorDefault(
                field.type.ofType.name,
                this.collector,
                this.options,
            );
            selectionTypeGenerator.makeSelectionFunction();

            const selectionTypeNameForTypescript = selectionTypeGenerator.originalTypeNameToTypescriptTypeName(
                selectionTypeGenerator.originalFullTypeName,
            );

            if (field.hasArgs) {
                const { argsTypeName, hasAtLeastOneNonNullArg } = collectArgTypes();

                return `${description}${field.name}: (args${hasAtLeastOneNonNullArg ? "" : "?"
                    }: ${argsTypeName} ) => ${selectionTypeNameForTypescript};`;
            }

            if (parentIsInput) {
                return `${description}${field.name}${field.type.isNonNull ? "" : "?"
                    }: ${this.originalTypeNameToTypescriptTypeName(field.type.ofType.name)};`;
            }

            return `${description}${field.name}${field.type.isNonNull ? "" : "?"}: ${selectionTypeNameForTypescript};`;
        } else {
            console.error(field.type);
            throw new Error(`Unknown type for field ${field.name}: ${field.type.name}`);
        }
    }

    public makeSelectionType(): string {
        if (this.typeMeta.isDirective) {
            return "";
        }

        if (this.typeMeta.isScalar || this.typeMeta.isEnum) {
            return this.makeSelectionTypeInputValueForFieldWrapperType(this.typeName, this.typeMeta);
        }
        const selectionTypeName = this.originalTypeNameToTypescriptTypeNameWithoutModifiers(this.originalFullTypeName);
        // : this.typeName;

        if (this.collector.hasSelectionType(this.typeMeta)) {
            return selectionTypeName;
        }

        let selectionType = "";

        if (this.typeMeta.isUnion) {
            const types = this.typeMeta.possibleTypes
                .map((t) => this.originalTypeNameToTypescriptFriendlyName(t.name))
                .join(" | ");

            selectionType = `
                export type ${selectionTypeName} = ${types};
            `;
        } else {
            selectionType = `
            export type ${selectionTypeName} = {
                ${(this.typeMeta.isInput ? this.typeMeta.inputFields : this.typeMeta.fields)
                    .map((field) =>
                        this.makeSelectionTypeInputValueForField(
                            field,
                            this.typeMeta.isInput ? [] : [this.typeName],
                            this.typeMeta.isInput,
                        ),
                    )
                    .join("\n")}
            };
        `;
        }
        this.collector.addSelectionType(this.typeMeta, selectionType);

        return selectionTypeName;
    }

    protected makeSelectionFunctionInputObjectValueForFieldWrapper(field: FieldMeta, parents: string[]): string {
        const argsTypeName = this.makeArgsTypeName(field, parents);

        return `${field.hasArgs ? `(args: ${argsTypeName}) => ` : ""}new SelectionWrapper(
            "${field.name}",
            "${field.type.name.replaceAll("[", "").replaceAll("]", "").replaceAll("!", "")}${field.type.isNonNull ? "!" : ""}",
            ${field.type.isList ?? 0},
            {},
            that,
            undefined,
            ${field.hasArgs ? `args, ${argsTypeName}Meta` : ""})`;
    }

    private makeArgsTypeName(field: FieldMeta, parents: string[]): string {
        return `${parents.map((p) => p.replaceAll("NotNull", "").replaceAll("Array", "")).join()}${field.name.slice(0, 1).toUpperCase()}${field.name.slice(1)}Args`;
    }

    protected makeSelectionFunctionInputObjectValueForField(field: FieldMeta, parents: string[]): string {
        const collectArgMeta = () => {
            const argsTypeName = this.makeArgsTypeName(field, parents);

            if (!this.collector.hasArgumentMeta(argsTypeName)) {
                const argsMetaBody = field.args
                    .map((arg) => {
                        return `${arg.name}: "${arg.type.name}",`;
                    })
                    .join(" ");
                const argsMeta = `{ ${argsMetaBody} }`;
                this.collector.addArgumentMeta(
                    argsTypeName,
                    `export const ${argsTypeName}Meta = ${argsMeta} as const;`,
                );
            }

            return {
                argsTypeName,
            };
        };

        const fieldType = field.type;
        if (fieldType.isScalar || fieldType.isEnum) {
            let selectionFunction = this.makeSelectionFunctionInputObjectValueForFieldWrapper(field, parents);

            if (field.hasArgs) {
                collectArgMeta();
            }
            this.collector.addSelectionFunction(fieldType, selectionFunction);

            return `get ${field.name}() { return ${selectionFunction} }`;
        } else if (fieldType.ofType) {
            const selectionFunction = new GeneratorSelectionTypeFlavorDefault(
                fieldType.ofType.name,
                this.collector,
                this.options,
            ).makeSelectionFunction();

            if (field.hasArgs) {
                const { argsTypeName } = collectArgMeta();

                return `${field.name}: (args: ${argsTypeName}) => ${selectionFunction}.bind({ collector: that, fieldName: "${field.name}", args, argsMeta: ${argsTypeName}Meta, tnp }) as any`;
            }
            return `${field.name}: ${selectionFunction}.bind({ collector: that, fieldName: "${field.name}", tnp }) as any`;
        } else {
            console.error(fieldType);
            throw new Error(`Unknown type for field ${field.name}: ${fieldType.name}`);
        }
    }

    public makeDirective() {
        if (!this.typeMeta.isDirective) {
            return "";
        }

        const directiveFunctionName = `_directive_${this.typeMeta.isDirective.name}`;

        if (this.collector.hasDirectiveFunction(this.typeMeta.isDirective)) {
            return directiveFunctionName;
        }

        const argsTypeName = `${this.typeName.replaceAll("NotNull", "").replaceAll("Array", "")}Args`;
        if (!this.collector.hasArgumentType(argsTypeName)) {
            const argsTypeBody = this.typeMeta.isDirective.args
                .map((arg) => {
                    const isScalar = arg.type.isScalar;
                    const isEnum = arg.type.isEnum;
                    const isInput = arg.type.isInput;
                    const argKey = `${arg.name}${arg.type.isNonNull ? "" : "?"}`;

                    let argType = "any";
                    if (isScalar) {
                        argType = arg.type.scalarTSType
                            ? `ScalarTypeMapWithCustom["${arg.type.name
                                .replaceAll("!", "")
                                .replaceAll("[", "")
                                .replaceAll("]", "")}"]`
                            : (this.ScalarTypeMap().get(
                                arg.type.name.replaceAll("!", "").replaceAll("[", "").replaceAll("]", ""),
                            ) ?? "any") +
                            (arg.type.isList ? Array.from({ length: arg.type.isList }).fill("[]").join("") : "");
                    } else if (isInput || isEnum) {
                        argType = this.originalTypeNameToTypescriptTypeName(arg.type.name);
                    }

                    return `
                /** ${arg.description ?? `${argKey}`} */
                ${argKey}: ${argType};`;
                })
                .join(" ");

            this.collector.addArgumentType(argsTypeName, `export type ${argsTypeName} = { ${argsTypeBody} };`);
        }
        if (!this.collector.hasArgumentMeta(argsTypeName)) {
            const argsMetaBody = this.typeMeta.isDirective.args
                .map((arg) => {
                    return `${arg.name}: "${arg.type.name}",`;
                })
                .join(" ");
            const argsMeta = `{ ${argsMetaBody} }`;
            this.collector.addArgumentMeta(argsTypeName, `export const ${argsTypeName}Meta = ${argsMeta} as const;`);
        }

        const directiveFunction = `
            export const ${directiveFunctionName} = (
                args: ${argsTypeName}
            ) => <F>(
                f: F
            ) => {
                (f as any)[SLW_DIRECTIVE] = "${this.typeMeta.isDirective.name}";
                (f as any)[SLW_DIRECTIVE_ARGS] = args;
                (f as any)[SLW_DIRECTIVE_ARGS_META] = ${argsTypeName}Meta;
                return f;
            }
        `;
        this.collector.addDirectiveFunction(this.typeMeta.isDirective, directiveFunction);

        return directiveFunctionName;
    }

    public makeSelectionFunction(): string {
        if (this.typeMeta.isScalar || this.typeMeta.isEnum) {
            return `new SelectionWrapper(
                "${this.typeName}",
                "${this.typeMeta.name.replaceAll("[", "").replaceAll("]", "").replaceAll("!", "")}${this.typeMeta.isNonNull ? "!" : ""}",
                ${this.typeMeta.isList ?? 0},
                {},
                this
            )`;
        }

        const selectionFunctionName = `${this.typeName}Selection`;
        if (this.collector.hasSelectionFunction(this.typeMeta)) {
            return selectionFunctionName;
        } else {
            this.collector.addSelectionFunction(this.typeMeta, selectionFunctionName);
        }

        const typeHasScalars = this.typeMeta.fields.some((f) => f.type.isScalar || f.type.isEnum);

        const isRootType =
            this.typeMeta.name === this.collector.QueryTypeName ||
            this.typeMeta.name === this.collector.MutationTypeName ||
            this.typeMeta.name === this.collector.SubscriptionTypeName;

        const isSubscriptionType = this.typeMeta.name === this.collector.SubscriptionTypeName;

        const tsTypeName = this.originalTypeNameToTypescriptTypeName(this.originalFullTypeName);

        let helperFunctions = "";
        if (this.typeMeta.isUnion) {
            helperFunctions = `
            $on: {
                ${this.typeMeta.possibleTypes
                    .map(
                        (t) => `${t.name}: ${this.originalTypeNameToTypescriptFriendlyName(t.name)}Selection.bind({
                        collector: that,
                        fieldName: "",
                        onTypeFragment: "${t.name}",
                    }),`,
                    )
                    .join("\n")}
                }
            `;
        } else {
            helperFunctions = `
            $fragment: <F extends (this: any, ...args: any[]) => any>(f: F) =>
                f.bind({
                    collector: that,
                    fieldName: "",
                    isFragment: f.name,
                }) as ((...args: ArgumentsTypeFromFragment<F>) => ReturnTypeFromFragment<F>),
            ${typeHasScalars
                    ? `
            $scalars: () =>
                selectScalars(
                        make${selectionFunctionName}Input.bind(that)(),
                    ) as SLWsFromSelection<
                        ReturnType<typeof make${selectionFunctionName}Input>
                    >,
            `
                    : ""
                }
            $all: (opts?: any, collector = undefined) =>
                selectAll(
                    make${selectionFunctionName}Input.bind(that)() as any,
                    "${tsTypeName}",
                    opts as any,
                    collector
                ) as any
            `;
        }
        const makeSelectionFunctionInputReturnTypeParts = new Map<string, [argsPart: string, retPart: string]>();

        const selectionFunction = `
            export function make${selectionFunctionName}Input(this: any) ${this.typeMeta.isUnion ? "" : `: ReturnTypeFrom${selectionFunctionName}`} {
                const that = this;
                const tnp = "${this.originalTypeNameToTypescriptTypeNameWithoutModifiers(this.originalFullTypeName)}";
                return {
                    ${this.typeMeta.fields
                .map(
                    (field) =>
                        [
                            field,
                            this.makeSelectionFunctionInputObjectValueForField(
                                field,
                                this.typeMeta.isInput ? [] : [this.typeName],
                            ),
                        ] as const,
                )
                .map(([field, fieldSlfn]) => {
                    const lazyModiferType = `
                            $lazy: (
                                ${field.hasArgs ? `args: ${this.makeArgsTypeName(field, [this.typeName])}` : ""}
                            ) => Promise<"T">`;
                    makeSelectionFunctionInputReturnTypeParts.set(field.name, [
                        `${field.hasArgs
                            ? `(
                                        args: ${this.makeArgsTypeName(field, [this.typeName])}
                                    ) =>`
                            : ""
                        }`,
                        `${field.type.isScalar || field.type.isEnum
                            ? `SelectionWrapperImpl<"${field.name}", "${field.type.name.replaceAll("[", "").replaceAll("]", "").replaceAll("!", "")}${field.type.isNonNull ? "!" : ""}", ${field.type.isList}, {}, ${field.hasArgs
                                ? this.makeArgsTypeName(field, [this.typeName])
                                : "undefined"
                            }>`
                            : `ReturnType<
                                            SLFN<
                                                {},
                                                ReturnType<typeof make${super.originalTypeNameToTypescriptFriendlyName(
                                field.type.name,
                            )}SelectionInput>,
                                                "${super.originalTypeNameToTypescriptFriendlyName(field.type.name)}Selection",
                                                "${super.originalTypeNameToTypescriptTypeNameWithoutModifiers(
                                field.type.name,
                            )}",
                                                ${field.type.isList ?? 0}
                                                ${isRootType
                                ? `,
                                                { 
                                                    ${lazyModiferType} ${this.authConfig
                                    ? `& {
                                                        auth: (auth: AuthSource) => Promise<"T">;
                                                    }`
                                    : ""
                                };
                                                    ${this.authConfig ? `auth: (auth: AuthSource) => Promise<"T"> & {${lazyModiferType}}` : ""}
                                                },
                                                "$lazy" ${this.authConfig ? `| "auth"` : ""},
                                                AS_PROMISE
                                                ${isSubscriptionType ? ", 1" : ""}
                                                `
                                : ""
                            }
                                            >
                                        >`
                        }`,
                    ]);
                    return `${fieldSlfn},`;
                })
                .join("\n")}

                    ${helperFunctions}
                } as const;
            };
            export const ${selectionFunctionName} = makeSLFN(
                ${`make${selectionFunctionName}Input`},
                "${selectionFunctionName}",
                "${this.originalFullTypeName.replaceAll("[", "").replaceAll("]", "").replaceAll("!", "")}",
                ${this.typeMeta.isList ?? 0}
            );
        `;
        const selectionFunctionReturnType = this.typeMeta.isUnion
            ? ""
            : `
        type ReturnTypeFrom${selectionFunctionName}RetTypes<AS_PROMISE = 0> = {
        ${Array.from(makeSelectionFunctionInputReturnTypeParts)
                .map(([k, [argsPart, retPart]]) => `${k}: ${retPart}`)
                .join("\n")}
        }
        type ReturnTypeFrom${selectionFunctionName} = {
            ${Array.from(makeSelectionFunctionInputReturnTypeParts)
                .map(
                    ([k, [argsPart, retPart]]) =>
                        `${k}: ${argsPart} ReturnTypeFrom${selectionFunctionName}RetTypes["${k}"]`,
                )
                .join("\n")}
        } & {
            $fragment: <F extends (this: any, ...args: any[]) => any>(
                f: F,
            ) => (
                ...args: ArgumentsTypeFromFragment<F>
            ) => ReturnTypeFromFragment<F>;
            ${typeHasScalars
                ? `
            $scalars: () => SLWsFromSelection<ReturnType<typeof ${`make${selectionFunctionName}Input`}>>;
            `
                : ""
            }
            $all: selectAllFunc<AllNonFuncFieldsFromType<${tsTypeName}>, "${tsTypeName}">${/*this.typeMeta.isList ? Array.from({ length: this.typeMeta.isList }).fill("[]").join("") : ""*/ ""};
        };`;
        this.collector.addSelectionFunction(
            this.typeMeta,
            `${selectionFunctionReturnType}
            ${selectionFunction}
        `,
        );

        return selectionFunctionName;
    }

    public static makeRootOperationFunction(
        collector: Collector,
        authConfig?: {
            headerName: string;
        },
    ): string {
        // get the root operation types
        const QueryTypeName = collector.QueryTypeName;
        const MutationTypeName = collector.MutationTypeName;
        const SubscriptionTypeName = collector.SubscriptionTypeName;
        const availOperations = [QueryTypeName, MutationTypeName, SubscriptionTypeName].filter(Boolean) as string[];

        const directives = [...collector.types.values()]
            .filter((t) =>
                t.isDirective?.locations.some((l) =>
                    [
                        DirectiveLocation.FIELD,
                        DirectiveLocation.FRAGMENT_SPREAD,
                        DirectiveLocation.INLINE_FRAGMENT,
                    ].includes(l),
                ),
            )
            .map((t) => {
                return `"${t.isDirective!.name}": ${new GeneratorSelectionTypeFlavorDefault(
                    t.name,
                    collector,
                    {},
                ).makeDirective()}`;
            });

        const rootOperationFunction = `
            ${directives?.length
                ? `export const $directives = {
                        ${directives.join(",\n")}
                    } as const;`
                : ""
            }
            export function _makeRootOperationInput(this: any) {
                return {
                    ${availOperations
                .filter((op) => collector.types.has(op))
                .map((op) => {
                    return `${op}: ${op}Selection.bind({
                                collector: this,
                                isRootType: "${op}",
                    }),`;
                })
                .join("\n")}

                    ${directives?.length
                ? `
                        $directives,`
                : ""
            }
                } as const;
            };

            function __client__ <
                T extends object,
                F extends ReturnType<typeof _makeRootOperationInput>>(
                this: any, 
                s: (selection: F) => T
            ) {
                const root = new OperationSelectionCollector(undefined, undefined, new RootOperation());
                const rootRef = { ref: root };
                const selection: F = _makeRootOperationInput.bind(rootRef)() as any;
                const r = s(selection);
                const _result = new SelectionWrapper(undefined, undefined, undefined, r, root, undefined) as unknown as T;
                Object.keys(r).forEach((key) => (_result as T)[key as keyof T]);
                
                type excludeLazy<T> = { [key in Exclude<keyof T, "$lazy">]: T[key] };

                // remove the $lazy property from the result
                const result = _result as {
                    [k in keyof T]: T[k] extends { $lazy: any }
                        ? // if T[k] is an array and has a $lazy property, return the type of the array elements
                        T[k] extends (infer U)[] & { $lazy: any }
                            ? U[]
                            : // if T[k] is an object and has a $lazy property, return the type of the object
                            excludeLazy<T[k]>
                        : // if T[k] is a function and has a $lazy property, return the type of the function
                        T[k] extends (args: infer A) => Promise<infer R>
                        ? (args: A) => Promise<R>
                        : T[k];
                };

                type _TR = typeof result;
                type __HasPromisesAndOrNonPromisesK = {
                    [k in keyof _TR]: _TR[k] extends (args: any) => Promise<any>
                        ? "promise"
                        : "non-promise";
                };
                type __HasPromisesAndOrNonPromises =
                    __HasPromisesAndOrNonPromisesK[keyof __HasPromisesAndOrNonPromisesK];
                type finalReturnTypeBasedOnIfHasLazyPromises =
                    __HasPromisesAndOrNonPromises extends "non-promise"
                        ? Promise<_TR>
                        : __HasPromisesAndOrNonPromises extends "promise"
                        ? _TR
                        : Promise<_TR>;

                let constPromise: Promise<any> | undefined;
                let constPromiseStatus: "pending" | "fulfilled" | "rejected" = "pending";
                let constPromiseReason: string | undefined;
                let constPromiseValue: any | undefined;
                const resultProxy = new Proxy(
                    {},
                    {
                        get(_t, _prop) {
                            const rAtProp = result[_prop as keyof T];
                            if (typeof rAtProp === "function") {
                                return rAtProp;
                            }
                            const promise = constPromise ?? (constPromise = new Promise((resolve, reject) => {
                                root.execute()
                                    .catch((reason) => {
                                        constPromiseStatus = "rejected";
                                        constPromiseReason = reason;
                                        return reject(reason);
                                    })
                                    .then((_data) => {
                                        constPromiseStatus = "fulfilled";
                                        if (_data === undefined || _data === null) {
                                            constPromiseValue = _data;
                                            return resolve(_data);
                                        }
                                            constPromiseValue = rAtProp;
                                            return resolve(rAtProp);
                                        });
                                }));
                            if (String(_prop) === "then") {
                                return promise.then.bind(promise);
                            }
                            if (String(_prop) === "status") {
                                return constPromiseStatus;
                            }
                            if (String(_prop) === "reason") {
                                return constPromiseReason;
                            }
                            if (String(_prop) === "value") {
                                return constPromiseValue;
                            }
                            return promise;
                        },
                    },
                ) as any;

                return ${authConfig
                ? `new Proxy(
                    {},
                    {
                        get(_t, _prop) {
                            if (String(_prop) === "auth") {
                                return (auth: AuthSource) => {
                                    root.op!.setAuth(auth);
                                    return resultProxy;
                                };
                            }
                            return resultProxy[_prop];
                        },
                    },
                ) as finalReturnTypeBasedOnIfHasLazyPromises & {
                    auth: (
                        auth: AuthSource,
                    ) => finalReturnTypeBasedOnIfHasLazyPromises;
                }`
                : `resultProxy as finalReturnTypeBasedOnIfHasLazyPromises`
            };
            };

            const __init__ = (options: {
                ${authConfig
                ? `/** Per-call auth resolver. Receives the argument passed to \`.auth(source)\` (or \`undefined\` when omitted). */
                auth?: AuthResolver;
                /** Static token for CLI/scripts/tests. Do not re-set this per SSR request. */
                authToken?: string;`
                : ""}
                headers?: { [key: string]: string };
                fetcher?: (
                    input: string | URL | globalThis.Request,
                    init?: RequestInit,
                ) => Promise<Response>;
                sseFetchTransform?: (
                    input: string | URL | globalThis.Request,
                    init?: RequestInit,
                ) => Promise<[string | URL | globalThis.Request, RequestInit | undefined]>;
                scalars?: {
                    [key in keyof ScalarTypeMapDefault]?: (
                        v: string,
                    ) => ScalarTypeMapDefault[key];
                } & {
                    [key in keyof ScalarTypeMapWithCustom]?: (
                        v: string,
                    ) => ScalarTypeMapWithCustom[key];
                };
            }) => {
                ${authConfig
                ? `
                if (options.authToken !== undefined) {
                    RootOperation[OPTIONS]._auth_token = options.authToken;
                }
                if (typeof options.auth === "function") {
                    RootOperation[OPTIONS]._auth_fn = options.auth;
                } else if (typeof options.auth === "string") {
                    // Deprecated: use authToken for static tokens
                    console.warn(
                        "[samarium] init({ auth: string }) is deprecated; use init({ authToken: string }) for static tokens.",
                    );
                    RootOperation[OPTIONS]._auth_token = options.auth;
                }
                `
                : ""
            }

                if (options.headers) {
                    RootOperation[OPTIONS].headers = {
                        ...RootOperation[OPTIONS].headers,
                        ...options.headers,
                    };
                }
                if (options.fetcher) {
                    RootOperation[OPTIONS].fetcher = options.fetcher;
                }
                if (options.sseFetchTransform) {
                    RootOperation[OPTIONS].sseFetchTransform = options.sseFetchTransform;
                }
                if (options.scalars) {
                    RootOperation[OPTIONS].scalars = {
                        ...RootOperation[OPTIONS].scalars,
                        ...options.scalars,
                    };
                }
            };
            Object.defineProperty(__client__, "init", {
                enumerable: false,
                value: __init__,
            });

            const _makeOperationShortcut = <O extends ${availOperations.map((op) => `"${op}"`).join(" | ")}>(
                operation: O,
                field: Exclude<
                    ${availOperations.length === 1
                ? `keyof ReturnTypeFrom${availOperations[0]}Selection,`
                : `typeof operation extends "${availOperations[0]}"
                        ? keyof ReturnTypeFrom${availOperations[0]}Selection
                        : ${availOperations.length > 2
                    ? `
                            typeof operation extends "${availOperations[1]}"
                            ? keyof ReturnTypeFrom${availOperations[1]}Selection
                            : keyof ReturnTypeFrom${availOperations[2]}Selection,`
                    : `keyof ReturnTypeFrom${availOperations[1]}Selection,`
                }`
            }
                    "$fragment" | "$scalars" | "$all"
                >,
            ) => {
                const root = new OperationSelectionCollector(
                    undefined,
                    undefined,
                    new RootOperation(),
                );
                const rootRef = { ref: root };

                let fieldFn: ${availOperations
                .map(
                    (opType) => `
                    ReturnTypeFrom${opType}Selection[Exclude<
                        keyof ReturnTypeFrom${opType}Selection,
                        "$fragment" | "$scalars" | "$all"
                    >]`,
                )
                .join(" | ")};
                
                    ${availOperations.length > 1 ? `if (operation === "${availOperations[0]}") {` : ""}
                    fieldFn =
                        make${availOperations[0]}SelectionInput.bind(rootRef)()[
                            field as Exclude<
                                keyof ReturnTypeFrom${availOperations[0]}Selection,
                                "$fragment" | "$scalars" | "$all"
                            >
                        ];
                ${availOperations.length > 1
                ? `} else ${availOperations.length > 2 ? `if (operation === "${availOperations[1]}")` : ""}`
                : ""
            }${availOperations.length > 1
                ? `{
                    fieldFn =
                        make${availOperations[1]}SelectionInput.bind(rootRef)()[
                            field as Exclude<
                                keyof ReturnTypeFrom${availOperations[1]}Selection,
                                "$fragment" | "$scalars" | "$all"
                            >
                        ];
                }`
                : ""
            }
                ${availOperations.length > 2
                ? `else {
                    fieldFn =
                        make${availOperations[2]}SelectionInput.bind(rootRef)()[
                            field as Exclude<
                                keyof ReturnTypeFrom${availOperations[2]}Selection,
                                "$fragment" | "$scalars" | "$all"
                            >
                        ];
                }`
                : ""
            }

                if (typeof fieldFn === "function") {
                    const makeSubSelectionFn =
                        (opFnArgs?: Exclude<Parameters<Extract<typeof fieldFn, (args: any) => any>>[0], (args: any) => any>) =>
                        (opFnSelectionCb?: (selection: unknown) => unknown) => {
                            let fieldSLFN:
                                | ((s: typeof opFnSelectionCb) => SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>)
                                | SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>;
                            if (opFnArgs === undefined) {
                                fieldSLFN = fieldFn as Extract<typeof fieldFn, () => SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>>;
                            } else {
                                fieldSLFN = (
                                    fieldFn as unknown as (
                                        args: typeof opFnArgs,
                                    ) =>
                                        | ((s: typeof opFnSelectionCb) => SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>)
                                        | SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>
                                )(opFnArgs);
                            }

                            let fieldSlw: SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>;
                            if (typeof fieldSLFN === "function") {
                                fieldSlw = (fieldSLFN as (s: typeof opFnSelectionCb) => SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>)(
                                    opFnSelectionCb,
                                );
                            } else {
                                fieldSlw = fieldSLFN;
                            }

                            const opSlw = new SelectionWrapper(
                                undefined,
                                undefined,
                                undefined,
                                { [field]: fieldSlw },
                                new OperationSelectionCollector(operation + "Selection", root),
                                root,
                            );
                            fieldSlw[ROOT_OP_COLLECTOR] = rootRef;
                            fieldSlw[SLW_PARENT_SLW] = opSlw;
                            opSlw[SLW_IS_ROOT_TYPE] = operation;
                            opSlw[SLW_PARENT_COLLECTOR] = opSlw[SLW_COLLECTOR];
                            // access the keys of the proxy object, to register operations
                            Object.keys({ [field]: 0 }).forEach(key => (opSlw as any)[key as any]);
                            const rootSlw = new SelectionWrapper(
                                undefined,
                                undefined,
                                undefined,
                                opSlw,
                                root,
                            );
                            opSlw[ROOT_OP_COLLECTOR] = rootRef;
                            // access the keys of the proxy object, to register operations
                            Object.keys({ [field]: 0 }).forEach(key => (rootSlw as any)[key as any]);
                                
                            let constPromise: Promise<any> | undefined;
                            let constPromiseStatus: "pending" | "fulfilled" | "rejected" = "pending";
                            let constPromiseReason: string | undefined;
                            let constPromiseValue: any | undefined;
                            const resultProxy = new Proxy(
                                {},
                                {
                                    get(_t, _prop) {
                                        if (String(_prop) === "$lazy") {
                                            return (fieldSlw as any)["$lazy"].bind({
                                                parentSlw: opSlw,
                                                key: field,
                                            });
                                        } else {
                                            const result = constPromise ?? (constPromise = new Promise((resolve, reject) => {
                                                root.execute()
                                                    .catch((reason) => {
                                                        constPromiseStatus = "rejected";
                                                        constPromiseReason = reason;
                                                        return reject(reason);
                                                    })
                                                    .then((_data) => {
                                                        constPromiseStatus = "fulfilled";
                                                        if (_data === undefined || _data === null) {
                                                            constPromiseValue = _data;
                                                            return resolve(_data);
                                                        }

                                                        const d = _data[field];

                                                        if (SLW_IS_ASYNC_ITERABLE in d) {
                                                            constPromiseValue = fieldSlw as any;
                                                            return resolve(fieldSlw as any);
                                                        }

                                                        const slw = (rootSlw as any)[field] as any;
                                                        if (typeof d === "object" && d && field in d) {
                                                            const retval = d[field];
                                                            if (retval === undefined || retval === null) {
                                                                constPromiseValue = retval;
                                                                return resolve(retval);
                                                            }
                                                            const ret = typeof retval !== "object" ? slw : proxify(retval, slw);
                                                            constPromiseValue = ret;
                                                            return resolve(ret);
                                                        }
                                                        constPromiseValue = slw;
                                                        return resolve(slw);
                                                    });
                                            }));
                                            if (String(_prop) === "then") {
                                                return result.then.bind(result);
                                            }
                                            if (String(_prop) === "status") {
                                                return constPromiseStatus;
                                            }
                                            if (String(_prop) === "reason") {
                                                return constPromiseReason;
                                            }
                                            if (String(_prop) === "value") {
                                                return constPromiseValue;
                                            }
                                            return result;
                                        }
                                    },
                                },
                            ) as any;

                            return ${authConfig
                ? `new Proxy(
                                {},
                                {
                                    get(_t, _prop) {
                                        if (String(_prop) === "auth") {
                                            return (auth: AuthSource) => {
                                                root.op!.setAuth(auth);
                                                return resultProxy;
                                            };
                                        }
                                        return resultProxy[_prop];
                                    },
                                },
                            )`
                : `resultProxy`
            };
                        };

                    // if the fieldFn is the SLFN subselection function without an (args) => .. wrapper
                    if ((fieldFn as Function & { name?: string }).name?.startsWith("bound ")) {
                        return makeSubSelectionFn();
                    }
                    return (opFnArgs: Exclude<Parameters<Extract<typeof fieldFn, (args: any) => any>>[0], (args: any) => any>) => {
                        const inner = (
                            fieldFn as unknown as (
                                args: typeof opFnArgs,
                            ) =>
                                | ((s: unknown) => SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>)
                                | SelectionWrapperImpl<typeof field, string, number, any, typeof opFnArgs>
                        )(opFnArgs);

                        if (typeof inner === "function") {
                            return makeSubSelectionFn(opFnArgs);
                        }

                        return makeSubSelectionFn(opFnArgs)();
                    };
                } else {
                    const fieldSlw = fieldFn as SelectionWrapperImpl<any, any, any>;
                    const opSlw = new SelectionWrapper(
                        undefined,
                        undefined,
                        undefined,
                        { [field]: fieldSlw },
                        new OperationSelectionCollector(operation + "Selection", root),
                        root,
                    );
                    fieldSlw[ROOT_OP_COLLECTOR] = rootRef;
                    opSlw[SLW_IS_ROOT_TYPE] = operation;
                    opSlw[SLW_PARENT_COLLECTOR] = opSlw[SLW_COLLECTOR];
                    opSlw[SLW_PARENT_SLW] = opSlw;
                    // access the keys of the proxy object, to register operations
                    Object.keys({ [field]: 0 }).forEach(key => (opSlw as any)[key as any]);
                    const rootSlw = new SelectionWrapper(
                        undefined,
                        undefined,
                        undefined,
                        opSlw,
                        root,
                    );
                    opSlw[ROOT_OP_COLLECTOR] = rootRef;
                    // access the keys of the proxy object, to register operations
                    Object.keys({ [field]: 0 }).forEach(key => (rootSlw as any)[key as any]);

                    let constPromise: Promise<any> | undefined;
                    let constPromiseStatus: "pending" | "fulfilled" | "rejected" = "pending";
                    let constPromiseReason: string | undefined;
                    let constPromiseValue: any | undefined;
                    const resultProxy = new Proxy(
                        {},
                        {
                            get(_t, _prop) {
                                if (String(_prop) === "$lazy") {
                                    return (fieldSlw as any)["$lazy"].bind({
                                        parentSlw: opSlw,
                                        key: field,
                                    });
                                } else {
                                    const result = constPromise ?? (constPromise = new Promise((resolve, reject) => {
                                        root.execute()
                                            .catch((reason) => {
                                                constPromiseStatus = "rejected";
                                                constPromiseReason = reason;
                                                return reject(reason);
                                            })
                                            .then((_data) => {
                                                constPromiseStatus = "fulfilled";
                                                if (_data === undefined || _data === null) {
                                                    constPromiseValue = _data;
                                                    return resolve(_data);
                                                }

                                                const d = _data[field];

                                                if (SLW_IS_ASYNC_ITERABLE in d) {
                                                    constPromiseValue = fieldSlw as any;
                                                    return resolve(fieldSlw as any);
                                                }

                                                const slw = (rootSlw as any)[field] as any;
                                                if (typeof d === "object" && d && field in d) {
                                                    const retval = d[field];
                                                    if (retval === undefined || retval === null) {
                                                        constPromiseValue = retval;
                                                        return resolve(retval);
                                                    }
                                                    const ret = typeof retval !== "object" ? slw : proxify(retval, slw);
                                                    constPromiseValue = ret;
                                                    return resolve(ret);
                                                }
                                                constPromiseValue = slw;
                                                return resolve(slw);
                                            });
                                    }));
                                    if (String(_prop) === "then") {
                                        return result.then.bind(result);
                                    }
                                    if (String(_prop) === "status") {
                                        return constPromiseStatus;
                                    }
                                    if (String(_prop) === "reason") {
                                        return constPromiseReason;
                                    }
                                    if (String(_prop) === "value") {
                                        return constPromiseValue;
                                    }
                                    return result;
                                }
                            },
                        },
                    ) as any;

                    return ${authConfig
                ? `new Proxy(
                        {},
                        {
                            get(_t, _prop) {
                                if (String(_prop) === "auth") {
                                    return (auth: AuthSource) => {
                                        root.op!.setAuth(auth);
                                        return resultProxy;
                                    };
                                }
                                return resultProxy[_prop];
                            },
                        },
                    )`
                : `resultProxy`
            };
                }
            };

            ${availOperations
                .map(
                    (operation) => `
                Object.defineProperty(__client__, "${operation.toLowerCase()}", {
                    enumerable: false,
                    get() {
                        return new Proxy(
                            {},
                            {
                                get(
                                    target,
                                    op: Exclude<
                                        keyof ReturnTypeFrom${operation}Selection,
                                        "$fragment" | "$scalars" | "$all"
                                    >,
                                ) {
                                    return _makeOperationShortcut("${operation}", op);
                                },
                            },
                        );
                    },
                });
            `,
                )
                .join("\n")}

            export default __client__ as typeof __client__ & {
                init: typeof __init__;
            } & {
                ${availOperations
                .map((op) => ({
                    op,
                    wrapForAsyncIter: (str: string) =>
                        op === SubscriptionTypeName ? `AsyncIterable<${str}>` : `Promise<${str}>`,
                }))
                .map(
                    ({ op, wrapForAsyncIter }) =>
                        `${op?.toLowerCase()}: {
                                [field in Exclude<
                                    keyof ReturnType<typeof make${op}SelectionInput>,
                                    "$fragment" | "$scalars" | "$all"
                                >]: ReturnType<
                                    typeof make${op}SelectionInput
                                >[field] extends SelectionWrapperImpl<
                                    infer FN,
                                    infer TTNP,
                                    infer TTAD,
                                    infer VT,
                                    infer AT
                                >
                                    ? ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<TTNP>, TTAD>")} & {
                                        $lazy: () => Promise<
                                            ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<TTNP>, TTAD>")}
                                        > ${authConfig
                            ? `& {
                                                    auth: (
                                                        auth: AuthSource,
                                                    ) => Promise<
                                                        ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<TTNP>, TTAD>")}
                                                    >
                                                }
                                            `
                            : ""
                        };
                                        ${authConfig
                            ? `auth: (token: AuthSource) => Promise<"T"> & {
                                            $lazy: () => Promise<
                                                ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<TTNP>, TTAD>")}
                                            >;
                                        };`
                            : ""
                        }
                                    }
                                    : ReturnType<typeof make${op}SelectionInput>[field]extends (
                                            args: infer A,
                                        ) => (selection: any) => any
                                    ? (args: A) => ReturnTypeFrom${op}SelectionRetTypes<1>[field]
                                    : ReturnType<typeof make${op}SelectionInput>[field] extends (
                                        args: infer _A,
                                    ) => SelectionWrapperImpl<
                                        infer _FN,
                                        infer _TTNP,
                                        infer _TTAD,
                                        infer _VT,
                                        infer _AT
                                    >
                                    ? (args: _A) => ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<_TTNP>,_TTAD>")} & {
                                        $lazy: (args: _A) => Promise<
                                            ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<_TTNP>, _TTAD>")}
                                        > ${authConfig
                            ? `& {
                                                    auth: (
                                                        auth: AuthSource,
                                                    ) => Promise<
                                                        ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<_TTNP>, _TTAD>")}
                                                    >;
                                                }
                                            `
                            : ""
                        };
                                        ${authConfig
                            ? `auth: (token: AuthSource) => Promise<"T"> & {
                                            $lazy: () => Promise<
                                                ${wrapForAsyncIter("ToTArrayWithDepth<SLW_TPN_ToType<_TTNP>, _TTAD>")}
                                            >;
                                        };`
                            : ""
                        }
                                    }
                                    : ReturnTypeFrom${op}SelectionRetTypes<1>[field];
                            };`,
                )
                .join("\n")}
            }
        `;

        return rootOperationFunction;
    }
}
