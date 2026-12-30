/*
 * This file contains functions for gathering metadata about OpenAPI types, fields, and arguments.
 * This metadata is used to generate the query builder.
 */
import type {
    OpenAPI3,
    ParameterObject,
    PathItemObject,
    RequestBodyObject,
    ReferenceObject,
    SchemaObject,
    ResponseObject,
    HeaderObject,
    MediaTypeObject,
    ObjectSubtype,
    ArraySubtype,
    OperationObject,
} from "openapi-typescript";
import { Collector } from "./collector";
import {
    isBinaryMediaType,
    isTextMediaType,
    isTupleSchema,
    mapJsonSchemaTypeToSamariumScalar,
    normalizeOpenAPISchema,
    parseTypescriptTypeFromDescription,
    parseTypescriptTypeFromSchema,
    pickContentSchema,
    resolveRef,
    type OpenAPISchemaNode,
} from "./normalize";

import {
    type FieldMeta,
    type ParameterMeta,
    type SchemaMeta,
    type TypeMeta,
    type OperationMeta,
    type CodegenOptions,
    type OperationMethod,
    type SdkRuntimeMode,
    type ExternalRuntimeConfig,
    type OpenAPIParameterStyle,
    type SecuritySchemeMeta,
    type SecurityRequirementMeta,
    type OAuthFlowMeta,
    type ServerMeta,
    type ServerVariableMeta,
} from "../types/meta";

const OPENAPI_PARAMETER_STYLES: ReadonlySet<string> = new Set<OpenAPIParameterStyle>([
    "matrix",
    "label",
    "form",
    "simple",
    "spaceDelimited",
    "pipeDelimited",
    "deepObject",
]);

function asOpenAPIParameterStyle(style: string | undefined): OpenAPIParameterStyle | undefined {
    if (style && OPENAPI_PARAMETER_STYLES.has(style)) return style as OpenAPIParameterStyle;
    return undefined;
}

export {
    type FieldMeta,
    type SchemaMeta,
    type TypeMeta,
    type ParameterMeta,
    type OperationMeta,
    type CodegenOptions,
    type OperationMethod,
    type SdkRuntimeMode,
    type ExternalRuntimeConfig,
    type SecuritySchemeMeta,
    type SecurityRequirementMeta,
    type ServerMeta,
    type ServerVariableMeta,
};

const camelCaps = (arr: string[], separator: string = "$") => {
    let result = "";
    for (let str of arr.filter(Boolean)) {
        result += str.charAt(0).toUpperCase() + str.slice(1) + separator;
    }
    return result
        .slice(0, result.length - separator.length)
        .replaceAll("/", "_")
        .replaceAll("-", "_")
        .replaceAll(".", "_");
};

/**
 * Gather metadata about the schema.
 * @param schema GraphQL schema
 * @param options Codegen options
 * @returns
 */
const PATH_ITEM_METHODS: OperationMethod[] = [
    "get",
    "post",
    "put",
    "delete",
    "patch",
    "options",
    "head",
    "trace",
];

/** Resolve a path item `$ref` (or return the object as-is). */
const resolvePathItem = (schema: OpenAPI3, value: PathItemObject | ReferenceObject): PathItemObject | undefined => {
    if (!("$ref" in value)) return value;
    const resolved = resolveRef(schema, value);
    if (!resolved || typeof resolved !== "object" || "$ref" in (resolved as object)) {
        console.warn(`Unresolved path item $ref: ${(value as ReferenceObject).$ref}`);
        return undefined;
    }
    return resolved as PathItemObject;
};

/** Resolve an operation-object `$ref` if present. */
const resolveOperation = (
    schema: OpenAPI3,
    methodValue: OperationObject | ReferenceObject,
): OperationObject | undefined => {
    if (!("$ref" in methodValue)) return methodValue;
    const resolved = resolveRef(schema, methodValue);
    if (!resolved || typeof resolved !== "object" || "$ref" in (resolved as object)) {
        console.warn(`Unresolved operation $ref: ${(methodValue as ReferenceObject).$ref}`);
        return undefined;
    }
    return resolved as OperationObject;
};

function gatherOAuthFlow(flow: Record<string, unknown> | undefined): OAuthFlowMeta | undefined {
    if (!flow || typeof flow !== "object") return undefined;
    const scopesRaw = flow.scopes;
    const scopes: Record<string, string> = {};
    if (scopesRaw && typeof scopesRaw === "object") {
        for (const [k, v] of Object.entries(scopesRaw as Record<string, unknown>)) {
            scopes[k] = typeof v === "string" ? v : "";
        }
    }
    return {
        authorizationUrl: typeof flow.authorizationUrl === "string" ? flow.authorizationUrl : undefined,
        tokenUrl: typeof flow.tokenUrl === "string" ? flow.tokenUrl : undefined,
        refreshUrl: typeof flow.refreshUrl === "string" ? flow.refreshUrl : undefined,
        scopes,
    };
}

export function gatherSecurityRequirement(
    req: unknown,
): SecurityRequirementMeta | undefined {
    if (!req || typeof req !== "object" || Array.isArray(req)) return undefined;
    const out: SecurityRequirementMeta = {};
    for (const [schemeName, scopes] of Object.entries(req as Record<string, unknown>)) {
        out[schemeName] = Array.isArray(scopes)
            ? scopes.filter((s): s is string => typeof s === "string")
            : [];
    }
    return out;
}

export function gatherSecurityRequirements(
    security: unknown,
): SecurityRequirementMeta[] | undefined {
    if (security === undefined) return undefined;
    if (!Array.isArray(security)) return undefined;
    return security
        .map(gatherSecurityRequirement)
        .filter((r): r is SecurityRequirementMeta => r !== undefined);
}

export function gatherSecuritySchemeMeta(
    schema: OpenAPI3,
    name: string,
    raw: unknown,
): SecuritySchemeMeta | undefined {
    const value = resolveRef(schema, raw);
    if (!value || typeof value !== "object" || "$ref" in value) return undefined;
    const scheme = value as Record<string, unknown>;
    const type = scheme.type;
    const description = typeof scheme.description === "string" ? scheme.description : undefined;

    if (type === "apiKey") {
        const apiKeyIn = scheme.in;
        if (apiKeyIn !== "header" && apiKeyIn !== "query" && apiKeyIn !== "cookie") return undefined;
        if (typeof scheme.name !== "string") return undefined;
        return {
            name,
            type: "apiKey",
            description,
            apiKeyName: scheme.name,
            apiKeyIn,
        };
    }
    if (type === "http") {
        if (typeof scheme.scheme !== "string") return undefined;
        return {
            name,
            type: "http",
            description,
            scheme: scheme.scheme,
            bearerFormat: typeof scheme.bearerFormat === "string" ? scheme.bearerFormat : undefined,
        };
    }
    if (type === "oauth2") {
        const flowsRaw = (scheme.flows ?? {}) as Record<string, unknown>;
        return {
            name,
            type: "oauth2",
            description,
            flows: {
                implicit: gatherOAuthFlow(flowsRaw.implicit as Record<string, unknown> | undefined),
                password: gatherOAuthFlow(flowsRaw.password as Record<string, unknown> | undefined),
                clientCredentials: gatherOAuthFlow(
                    flowsRaw.clientCredentials as Record<string, unknown> | undefined,
                ),
                authorizationCode: gatherOAuthFlow(
                    flowsRaw.authorizationCode as Record<string, unknown> | undefined,
                ),
            },
        };
    }
    if (type === "openIdConnect") {
        if (typeof scheme.openIdConnectUrl !== "string") return undefined;
        return {
            name,
            type: "openIdConnect",
            description,
            openIdConnectUrl: scheme.openIdConnectUrl,
        };
    }
    if (type === "mutualTLS") {
        return { name, type: "mutualTLS", description };
    }
    return undefined;
}

export function gatherSecuritySchemes(
    schema: OpenAPI3,
): Record<string, SecuritySchemeMeta> {
    const out: Record<string, SecuritySchemeMeta> = {};
    const raw = schema.components?.securitySchemes ?? {};
    for (const [name, value] of Object.entries(raw)) {
        const meta = gatherSecuritySchemeMeta(schema, name, value);
        if (meta) out[name] = meta;
    }
    return out;
}

export function gatherServerVariableMeta(raw: unknown): ServerVariableMeta | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.default !== "string") return undefined;
    const meta: ServerVariableMeta = { default: obj.default };
    if (Array.isArray(obj.enum)) {
        const values = obj.enum.filter((v): v is string => typeof v === "string");
        if (values.length > 0) meta.enum = values;
    }
    return meta;
}

export function gatherServerMeta(raw: unknown): ServerMeta | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.url !== "string") return undefined;
    const meta: ServerMeta = { url: obj.url };
    if (obj.variables && typeof obj.variables === "object" && !Array.isArray(obj.variables)) {
        const variables: Record<string, ServerVariableMeta> = {};
        for (const [name, value] of Object.entries(obj.variables as Record<string, unknown>)) {
            const variable = gatherServerVariableMeta(value);
            if (variable) variables[name] = variable;
        }
        if (Object.keys(variables).length > 0) meta.variables = variables;
    }
    return meta;
}

export function gatherServers(raw: unknown): ServerMeta[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const servers = raw
        .map(gatherServerMeta)
        .filter((s): s is ServerMeta => s !== undefined);
    return servers.length > 0 ? servers : undefined;
}

export const gatherMeta = (schema: OpenAPI3, options: CodegenOptions, collector: Collector): SchemaMeta => {
    const meta: SchemaMeta = {
        types: [],
        operations: [],
        customScalars: [],
        securitySchemes: gatherSecuritySchemes(schema),
        security: gatherSecurityRequirements(schema.security),
        servers: gatherServers(schema.servers),
    };

    for (const [key, value] of Object.entries(schema?.components?.schemas ?? {})) {
        meta.types.push(
            gatherMetaForType(schema, key, value, "schemas", { isNonNull: false, componentSchema: true }, collector),
        );
    }

    for (const [key, value] of Object.entries(schema?.paths ?? {})) {
        const pathItem = resolvePathItem(schema, value as PathItemObject | ReferenceObject);
        if (!pathItem) {
            continue;
        }

        const pathLevelParams = pathItem.parameters ?? [];
        const pathServers = gatherServers(pathItem.servers);

        for (const method of PATH_ITEM_METHODS) {
            const methodValue = pathItem[method];
            if (!methodValue) {
                continue;
            }
            const operation = resolveOperation(schema, methodValue as OperationObject | ReferenceObject);
            if (!operation) {
                continue;
            }

            const operationMeta = gatherMetaForPathOperation(
                schema,
                key,
                method,
                operation,
                options,
                collector,
                pathLevelParams,
                pathServers,
            );
            if (!operationMeta) {
                continue;
            }
            meta.operations.push(operationMeta);
        }
    }

    return meta;
};

const createACustomScalarType = (
    name: string,
    description: string | undefined,
    scalarTSType: string,
    collector: Collector,
): TypeMeta => {
    const fromTypedef = parseTypescriptTypeFromDescription(description);
    const meta: TypeMeta = {
        name,
        description,
        isScalar: true,
        scalarTSType: fromTypedef ?? scalarTSType,
        isEnum: false,
        isObject: false,
        isUnion: false,
        isList: 0,
        isNonNull: false,
        fields: [],
        possibleTypes: [],
        inputFields: [],
        isInput: false,
        enumValues: [],
    };
    meta.ofType = meta;

    collector.addType(meta);
    collector.addCustomScalar(meta);

    return meta;
};

const SAMARIUM_SCALAR_TO_TS: Record<string, string> = {
    String: "string",
    Int: "number",
    Float: "number",
    Boolean: "boolean",
    ID: "string",
    Date: "Date",
    DateTime: "Date",
    DateTimeISO: "Date",
    Time: "Date",
    JSON: "Record<string, any>",
    Binary: "ArrayBuffer",
    Void: "void",
};

const createBuiltInScalarType = (name: string, collector: Collector): TypeMeta => {
    if (collector.hasType(name)) return collector.getType(name);
    const meta: TypeMeta = {
        name,
        description: undefined,
        isScalar: true,
        isEnum: false,
        isObject: false,
        isUnion: false,
        isList: 0,
        isNonNull: false,
        fields: [],
        possibleTypes: [],
        inputFields: [],
        isInput: false,
        enumValues: [],
    };
    meta.ofType = meta;
    collector.addType(meta);
    return meta;
};

const pickRequestContentEntry = (
    content: Record<string, MediaTypeObject | ReferenceObject> | undefined,
    preferredContentType?: string,
): [string, MediaTypeObject | ReferenceObject] | undefined => {
    if (!content) return undefined;
    if (preferredContentType && content[preferredContentType]) {
        return [preferredContentType, content[preferredContentType]];
    }
    for (const candidate of [
        "application/json",
        "application/x-www-form-urlencoded",
        "multipart/form-data",
        "application/octet-stream",
        "text/plain",
    ]) {
        if (content[candidate]) return [candidate, content[candidate]];
    }
    return Object.entries(content).find(([, value]) => value);
};

const inferMediaSchemaFallback = (
    media: MediaTypeObject | ReferenceObject,
    contentType: string | undefined,
): MediaTypeObject | ReferenceObject | SchemaObject => {
    if ("$ref" in media) return media;
    const rawSchema = media.schema;
    const isEmptySchema =
        !rawSchema ||
        (typeof rawSchema === "object" && !("$ref" in rawSchema) && Object.keys(rawSchema).length === 0);
    if (isEmptySchema) {
        if (isBinaryMediaType(contentType)) {
            return { type: "string", format: "binary" } as SchemaObject;
        }
        if (isTextMediaType(contentType)) {
            return { type: "string" } as SchemaObject;
        }
    }
    return media;
};

const applyNullable = (meta: TypeMeta, isNullable: boolean): TypeMeta => {
    if (!isNullable || meta.isNullable) return meta;
    return { ...meta, isNullable: true };
};

const typeMetaToTypescript = (meta: TypeMeta): string => {
    if (meta.scalarTSType) {
        let ts = meta.scalarTSType;
        if (meta.isList) {
            ts = `${"Array<".repeat(meta.isList)}${ts}${">".repeat(meta.isList)}`;
        }
        return ts;
    }
    const pure = meta.name.replaceAll("!", "").replaceAll("[", "").replaceAll("]", "");
    let ts =
        SAMARIUM_SCALAR_TO_TS[pure] ??
        (meta.isEnum
            ? meta.enumValues.map((e) => enumValueToTsLiteral(e.value !== undefined ? e.value : e.name)).join(" | ") ||
            pure
            : pure);
    if (meta.isList) {
        ts = `${"Array<".repeat(meta.isList)}${ts}${">".repeat(meta.isList)}`;
    }
    if (meta.isNonNull && meta.isNullable) {
        ts = `${ts} | null`;
    }
    return ts;
};

export const enumValueToTsLiteral = (value: unknown): string => {
    if (typeof value === "string") return JSON.stringify(value);
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return JSON.stringify(String(value));
};

const makeIdentifyingTypeName = (meta: TypeMeta, override?: { isInput?: boolean; isNonNull?: boolean }): string => {
    const isInput = override?.isInput ?? meta.isInput;
    const isNonNull = override?.isNonNull ?? meta.isNonNull;
    const identifyingTypeName = `${meta.name.slice(0, isInput && isNonNull ? -1 : undefined)}${isInput ? `${isNonNull ? "Input!" : "Input"}` : ""}`;
    return identifyingTypeName.replaceAll("-", "_").replaceAll(".", "_");
};

/** Inline OpenAPI schemas are not unique by parameter/property name. */
const typeNameTaken = (collector: Collector, typeName: string): boolean => {
    const pure = typeName.replace(/!$/, "");
    return (
        collector.hasType(typeName) ||
        collector.hasType(pure) ||
        collector.hasType(`${pure}!`) ||
        !!collector.getSchemaInProgress(pure) ||
        !!collector.getSchemaInProgress(typeName)
    );
};

const uniquifyGatherName = (name: string, collector: Collector): string => {
    if (!name || !typeNameTaken(collector, name)) return name;
    const base = name.replace(/!$/, "");
    let i = 2;
    while (typeNameTaken(collector, `${base}_${i}`)) i++;
    return `${base}_${i}`;
};

const turnObjectIntoInput = (meta: TypeMeta, collector: Collector): TypeMeta => {
    if (meta.isInput || meta.isScalar) {
        return meta;
    }
    const identifyingTypeName = makeIdentifyingTypeName(meta, {
        isInput: true,
    });
    const asInput: TypeMeta = {
        ...meta,
        name: identifyingTypeName,
        isInput: true,
        isObject: false,
        inputFields: meta.fields.map((field) => ({
            ...field,
            location: "$",
            type: turnObjectIntoInput(field.type, collector),
        })),
        fields: [],
        possibleTypes: meta.possibleTypes.map((t) => turnObjectIntoInput(t, collector)),
    };
    // it's way cooler to have the Input type reference the type it came from
    // but for now, the generator needs this to be self-referenced,
    // it would be better to 'fix' the generator so we can have the Input type reference the type it came from
    // but that's for the future
    asInput.ofType = asInput;

    collector.addType(asInput);

    return asInput;
};

export const gatherMetaForType = (
    schema: OpenAPI3,
    name: string,
    _type:
        | ReferenceObject
        | SchemaObject
        | ParameterObject
        | ResponseObject
        | RequestBodyObject
        | HeaderObject
        | MediaTypeObject
        | TypeMeta,
    typeType: "schemas" | "parameters" | "responses" | "requestBodies" | "headers",
    options: {
        isNonNull: boolean;
        operationResponseType?: boolean;
        /** Shared `components.schemas` names must be reused, including for cycles. */
        componentSchema?: boolean;
        contentType?: string;
    },
    collector: Collector,
): TypeMeta => {
    if ("ofType" in _type) {
        return _type;
    }

    if ("$ref" in _type) {
        const refpath = _type.$ref.split("/");
        refpath.shift(); // remove '#'

        const components = refpath.shift() as "components";
        const componentType = refpath.shift() as "schemas" | "parameters" | "responses" | "requestBodies" | "headers";
        const refname = refpath.shift() as string;

        const ref = schema[components]?.[componentType]?.[refname];

        if (ref) {
            // Schema components use a stable name so cyclic `$ref`s reuse the same
            // TypeMeta instead of composing names until the stack overflows.
            if (componentType === "schemas") {
                const existing = collector.findCollectedSchema(refname);
                if (existing) {
                    return existing;
                }
                return gatherMetaForType(
                    schema,
                    refname,
                    ref,
                    componentType,
                    {
                        isNonNull: false,
                        operationResponseType: options.operationResponseType,
                        componentSchema: true,
                    },
                    collector,
                );
            }

            return gatherMetaForType(
                schema,
                // if it is an operation response type, don't include the operationName in the name
                camelCaps([options.operationResponseType ? "" : name, refname]),
                ref,
                componentType,
                { isNonNull: options.isNonNull },
                collector,
            );
        }

        throw new Error(`Reference ${_type.$ref} not found`);
    }

    // OAS 3.1 query/header/cookie params may use `content` instead of `schema`.
    // Unwrap here so they classify as the inner schema (not as Input types).
    // Request bodies keep the isInput + content path below.
    const isParameterLike =
        ("in" in _type && typeof (_type as ParameterObject).in === "string") ||
        typeType === "parameters" ||
        typeType === "headers";
    if (
        isParameterLike &&
        "content" in _type &&
        !("schema" in _type) &&
        (_type as ParameterObject | HeaderObject).content
    ) {
        const mediaSchema = pickContentSchema((_type as ParameterObject | HeaderObject).content);
        if (mediaSchema) {
            return gatherMetaForType(
                schema,
                name,
                mediaSchema,
                "schemas",
                {
                    isNonNull: options.isNonNull,
                    operationResponseType: options.operationResponseType,
                },
                collector,
            );
        }
    }

    if ("schema" in _type) {
        const t = _type as MediaTypeObject;
        return gatherMetaForType(
            schema,
            name,
            t.schema!,
            "schemas",
            {
                isNonNull: options.isNonNull,
                operationResponseType: options.operationResponseType,
            },
            collector,
        );
    }

    const { schema: normalized, isNullable: schemaNullable } = normalizeOpenAPISchema(schema, _type);
    if (normalized && typeof normalized === "object" && "$ref" in normalized) {
        return applyNullable(
            gatherMetaForType(
                schema,
                name,
                normalized as ReferenceObject,
                typeType,
                {
                    isNonNull: options.isNonNull,
                    operationResponseType: options.operationResponseType,
                },
                collector,
            ),
            schemaNullable,
        );
    }

    const type = normalized as OpenAPISchemaNode;

    // Component schemas keep their stable names. Inline schemas (query objects,
    // nested properties, …) uniquify on collision so two `filter` params with
    // different shapes do not share one generated type.
    if (
        name &&
        !options.componentSchema &&
        !collector.getSchemaInProgress(name) &&
        typeNameTaken(collector, name)
    ) {
        name = uniquifyGatherName(name, collector);
    }

    const isObjectType =
        type.type === "object" ||
        (!!(type as { properties?: unknown }).properties && type.type !== "array" && !type.oneOf && !type.anyOf);

    let meta: TypeMeta = {
        name: options.operationResponseType ? name : options.isNonNull ? `${name}!` : name,

        description: type.description,

        isObject: isObjectType,
        fields: [],

        isUnion: !!type.oneOf || !!type.anyOf,
        possibleTypes: [],

        isList: 0,
        isNonNull: options.isNonNull,
        isScalar: false,
        scalarTSType: undefined,

        isEnum: !!type.enum,

        enumValues: [],

        isInput: typeType === "parameters" || typeType === "headers" || typeType === "requestBodies",
        inputFields: [],

        ofType: undefined,
    };
    meta.isScalar = !meta.isObject && !meta.isUnion && !meta.isEnum && !meta.isInput;

    const identifyingTypeName = makeIdentifyingTypeName(meta);
    // Handle already processed types
    if (collector.hasType(identifyingTypeName)) {
        return applyNullable(collector.getType(identifyingTypeName), schemaNullable);
    } else {
        meta.name = identifyingTypeName;
        meta.ofType = meta;
        collector.addType(meta);
        // Also index by the gather name so `$ref` → component lookups cut cycles
        // before/while fields are walked (identifyingTypeName may add `!` / Input).
        if (typeType === "schemas" && name) {
            collector.beginSchema(name, meta);
        }
    }

    meta.ofType = meta;

    // Handle enum types
    if (meta.isEnum) {
        const t = type as SchemaObject;
        // OpenAPI enums are lists and may repeat a value (ThingsBoard sortProperty
        // lists "email" twice). TypeScript enums reject duplicate members, so keep
        // the first occurrence of each typed literal.
        const seenEnumValues = new Set<string>();
        for (const enumValue of [...(t.enum ?? [])]) {
            const literal = enumValueToTsLiteral(enumValue);
            if (seenEnumValues.has(literal)) continue;
            seenEnumValues.add(literal);
            meta.enumValues.push({
                name: String(enumValue as any),
                description: type.description,
                type: gatherMetaForType(schema, name, type as SchemaObject, typeType, { isNonNull: options.isNonNull }, collector),
                value: enumValue as string | number | boolean | null,
            });
        }
    }

    // Handle input types
    if (meta.isInput) {
        // Gather meta for each input field
        const _t = type as ParameterObject | RequestBodyObject | HeaderObject;

        // handle RequestBodyObject
        if ("content" in _t) {
            const t = _t as RequestBodyObject;
            const entry = pickRequestContentEntry(
                t.content as Record<string, MediaTypeObject | ReferenceObject> | undefined,
                options.contentType,
            );
            if (entry) {
                const [contentType, rawValue] = entry;
                const value = inferMediaSchemaFallback(rawValue, contentType);
                collector.removeType(identifyingTypeName);

                const bodyType = turnObjectIntoInput(
                    gatherMetaForType(
                        schema,
                        name,
                        value,
                        typeType,
                        {
                            isNonNull: t.required ?? false,
                        },
                        collector,
                    ),
                    collector,
                );
                if (bodyType.fields.length === 1 && !!bodyType.fields[0].type.scalarTSType) {
                    collector.removeType(identifyingTypeName);
                    meta = bodyType.fields[0].type;
                    collector.addType(meta);
                    return applyNullable(meta, schemaNullable);
                } else {
                    collector.removeType(identifyingTypeName);
                    meta = bodyType;
                    collector.addType(meta);
                    return applyNullable(meta, schemaNullable);
                }
            }
        }

        // handle ParameterObject
        if ("schema" in _t && "in" in _t) {
            const t = _t as ParameterObject;
            if (t.schema) {
                meta.inputFields.push(
                    gatherMetaForParameter(
                        schema,
                        t.name,
                        t.schema,
                        typeType as "parameters" | "requestBodies" | "headers",
                        t.in,
                        { isNonNull: t.required ?? false },
                        collector,
                    ),
                );
            } else {
                meta.inputFields.push(
                    gatherMetaForParameter(
                        schema,
                        t.name,
                        gatherMetaForType(
                            schema,
                            camelCaps([name, "Input", t.name]),
                            t.content!["application/json"],
                            typeType,
                            {
                                isNonNull: t.required ?? false,
                            },
                            collector,
                        ),
                        typeType as "parameters" | "requestBodies" | "headers",
                        t.in,
                        { isNonNull: t.required ?? false },
                        collector,
                    ),
                );
            }
        }

        // handle HeaderObject
        if ("schema" in _t && !("in" in _t)) {
            const t = _t as HeaderObject;
            if (t.schema) {
                meta.inputFields.push(
                    gatherMetaForParameter(
                        schema,
                        camelCaps([name, "Header"]),
                        t.schema,
                        typeType as "parameters" | "requestBodies" | "headers",
                        "header",
                        { isNonNull: t.required ?? false },
                        collector,
                    ),
                );
            } else {
                meta.inputFields.push(
                    gatherMetaForParameter(
                        schema,
                        camelCaps([name, "Header"]),
                        gatherMetaForType(
                            schema,
                            camelCaps([name, "Input", "Header"]),
                            t.content!["application/json"],
                            typeType,
                            {
                                isNonNull: t.required ?? false,
                            },
                            collector,
                        ),
                        typeType as "parameters" | "requestBodies" | "headers",
                        "header",
                        { isNonNull: t.required ?? false },
                        collector,
                    ),
                );
            }
        }
    }

    // Handle object types
    if (meta.isObject) {
        const t = type as ObjectSubtype;
        const propCount = Object.keys(t.properties ?? {}).length;
        if (
            propCount === 0 &&
            (t.additionalProperties === true || JSON.stringify(t.additionalProperties) === JSON.stringify({}))
        ) {
            collector.removeType(identifyingTypeName);
            meta.isObject = false;
            meta.isScalar = true;
            meta.name = options.isNonNull ? "JSON!" : "JSON";
            meta.name = makeIdentifyingTypeName(meta);
            collector.addType(meta);
            if (typeType === "schemas" && name) {
                collector.endSchema(name);
            }
            return applyNullable(meta, schemaNullable);
        }

        // Gather meta for each field
        const fields = t.properties;
        for (const [key, value] of Object.entries(fields ?? {})) {
            const isRefObject = ("$ref" in value) as unknown as ReferenceObject;

            collector.removeType(camelCaps([name, key]));

            const valueTypeMeta = gatherMetaForType(
                schema,
                camelCaps([name, key]),
                value,
                typeType,
                { isNonNull: t.required?.includes(key) ?? false },
                collector,
            );
            // we could either always use the above typeMeta with a camelCaps([name, key]) name
            // for the type of the property and therefore do the gatherMetaForField logic here,
            // thus deleting the gaterMetaForField method, or we only do this to check if it is a scalar
            // and otherwise, for example in case of an enum the type will have name of the property key
            // this makes the names shorter.

            const fieldMeta = gatherMetaForField(
                schema,
                key,
                valueTypeMeta,
                { isNonNull: t.required?.includes(key) ?? false },
                collector,
            );
            meta.fields.push(fieldMeta);
        }

        let additionalFieldsType: TypeMeta | undefined;
        const additionalFields = t.additionalProperties;
        if (additionalFields === true || JSON.stringify(additionalFields) === JSON.stringify({})) {
            additionalFieldsType = createACustomScalarType(
                camelCaps([name, "AdditionalProperties"]),
                "Additional properties",
                "Record<string, any>",
                collector,
            );

            meta.fields.push({
                name: camelCaps([name, "Any"]),
                description: "Additional properties",
                type: additionalFieldsType,
            });
        } else if (typeof additionalFields === "object") {
            if ("type" in additionalFields && additionalFields.type === "string") {
                additionalFieldsType = createACustomScalarType(
                    camelCaps([name, "AdditionalProperties"]),
                    "Additional properties",
                    "Record<string, string>",
                    collector,
                );

                meta.fields.push({
                    name: camelCaps([name, "AdditionalProperties"]),
                    description: "Additional properties",
                    type: additionalFieldsType,
                });
            } else {
                const isRefObject = ("$ref" in additionalFields) as unknown as ReferenceObject;

                const valueTypeMeta = gatherMetaForType(
                    schema,
                    isRefObject ? "" : camelCaps([name, "AdditionalProperties"]),
                    additionalFields,
                    typeType,
                    { isNonNull: false },
                    collector,
                );

                let typescriptConformTypeOfRefWithoutArray = valueTypeMeta.name
                    .replaceAll("!", "")
                    .replaceAll("[", "")
                    .replaceAll("]", "");

                typescriptConformTypeOfRefWithoutArray =
                    {
                        Int: "number",
                        Float: "number",
                        String: "string",
                        Boolean: "boolean",
                    }[typescriptConformTypeOfRefWithoutArray] ?? typescriptConformTypeOfRefWithoutArray;

                let typescriptConformTypeOfRef =
                    typescriptConformTypeOfRefWithoutArray +
                    (valueTypeMeta.isList
                        ? Array.from({ length: valueTypeMeta.isList })
                            .map((_) => "[]")
                            .join("")
                        : "");

                if (valueTypeMeta.isScalar && valueTypeMeta.scalarTSType) {
                    additionalFieldsType = valueTypeMeta;
                    meta.fields.push({
                        name: camelCaps([name, typescriptConformTypeOfRefWithoutArray]),
                        description: "Additional properties",
                        type: additionalFieldsType,
                    });
                } else {
                    additionalFieldsType = createACustomScalarType(
                        camelCaps([name, typescriptConformTypeOfRefWithoutArray]),
                        "Additional properties",
                        `Record<string, ${typescriptConformTypeOfRef}>`,
                        collector,
                    );
                    meta.fields.push({
                        name: camelCaps([name, typescriptConformTypeOfRefWithoutArray]),
                        description: "Additional properties",
                        type: additionalFieldsType,
                    });
                }
            }
        }

        if (additionalFieldsType && meta.fields.length === 1) {
            collector.removeType(identifyingTypeName);
            collector.addType(additionalFieldsType);
            // Clear the in-progress stub so later `$ref` lookups re-gather
            // (and receive the collapsed scalar) instead of the stale object meta.
            if (typeType === "schemas" && name) {
                collector.endSchema(name);
            }
            return applyNullable(additionalFieldsType, schemaNullable);
        }
    }

    // Handle union types
    if (meta.isUnion) {
        // Gather meta for each possible type
        let i = 0;
        for (const possibleType of [
            ...((type as SchemaObject).oneOf ?? []),
            ...((type as SchemaObject).anyOf ?? []),
            ...((type as SchemaObject).allOf ?? []),
        ]) {
            i++;
            collector.removeType(identifyingTypeName);
            const isRefObject = ("$ref" in possibleType) as unknown as ReferenceObject;

            meta.possibleTypes.push(
                gatherMetaForType(
                    schema,
                    // if it is a ref object, we need to use the name of the ref object
                    isRefObject ? "" : `${name}Subtype${i}`,
                    possibleType as ReferenceObject | SchemaObject,
                    typeType,
                    { isNonNull: options.isNonNull },
                    collector,
                ),
            );
        }

        if (meta.possibleTypes.length === 1) {
            const onlyType = meta.possibleTypes[0];
            meta = {
                ...onlyType,
                isList: meta.isList,
                ofType: onlyType,
                name: meta.name,
            };
        }
    }

    if (meta.isScalar) {
        const t = type as OpenAPISchemaNode;
        // the name added up until now can in no way be the final name, because
        // it will either be something not existing and having it in the collector
        // will prevent it from being collected in the next step
        // or it will not reflect the final name anyways because we will add the
        // array brackets to the name
        // however, there are schemas that have direct self-referencing array-types,
        // so we will need to check if $ref in items is the same as the name of the current type
        // and if so, we will not remove the type from the collector

        if (isTupleSchema(t)) {
            collector.removeType(identifyingTypeName);

            const elements = (t.prefixItems ?? []).map((item, i) => {
                const itemSchema = item as OpenAPISchemaNode | ReferenceObject;
                const title =
                    itemSchema && typeof itemSchema === "object" && !("$ref" in itemSchema)
                        ? (itemSchema as OpenAPISchemaNode).title
                        : undefined;
                const elMeta = gatherMetaForType(
                    schema,
                    title ? camelCaps([name, title]) : camelCaps([name, `El${i}`]),
                    item,
                    "schemas",
                    { isNonNull: true },
                    collector,
                );
                const elTs = typeMetaToTypescript(elMeta);
                return title ? `${title}: ${elTs}` : elTs;
            });

            const restItems: unknown = (t as { items?: unknown }).items;
            let tupleTS = `[${elements.join(", ")}]`;
            if (restItems && restItems !== false && typeof restItems === "object") {
                const restMeta = gatherMetaForType(
                    schema,
                    camelCaps([name, "Rest"]),
                    restItems as ReferenceObject | SchemaObject,
                    "schemas",
                    { isNonNull: false },
                    collector,
                );
                tupleTS = `[${elements.join(", ")}, ...${typeMetaToTypescript(restMeta)}[]]`;
            }

            const tupleName = identifyingTypeName.replace(/!$/, "");
            meta = createACustomScalarType(tupleName, t.description, tupleTS, collector);
            meta.isNonNull = options.isNonNull;
            if (options.isNonNull && !meta.name.endsWith("!")) {
                meta = { ...meta, name: `${meta.name}!`, isNonNull: true };
                meta.ofType = meta;
            }
        } else if (t.type === "array") {
            const items = (t as ArraySubtype).items;
            const itemsIsObject = !!items && typeof items === "object";
            const isRefObject = itemsIsObject && "$ref" in items;

            if (
                !isRefObject ||
                (items as ReferenceObject).$ref !== `#/components/${typeType}/${identifyingTypeName}`
            ) {
                collector.removeType(identifyingTypeName);
            }

            if (!itemsIsObject) {
                const unknownArr = createACustomScalarType(
                    identifyingTypeName.replace(/!$/, ""),
                    t.description,
                    "unknown[]",
                    collector,
                );
                meta = unknownArr;
                meta.isNonNull = options.isNonNull;
            } else {
                meta.isList++;
                const arraymeta = gatherMetaForType(
                    schema,
                    isRefObject ? "" : name,
                    items as ReferenceObject | SchemaObject,
                    "schemas",
                    { isNonNull: options.isNonNull },
                    collector,
                );

                const depth = (meta.isList += arraymeta?.isList ?? 0);
                meta = { ...arraymeta, isList: depth, name: `[${arraymeta.name}]` };
                meta.ofType = meta;
            }
        } else {
            const tsOverride = parseTypescriptTypeFromSchema(t);
            const mappedName = mapJsonSchemaTypeToSamariumScalar(t);

            collector.removeType(identifyingTypeName);

            if (tsOverride) {
                const typedefToSamarium: Record<string, string> = {
                    string: "String",
                    number: "Float",
                    boolean: "Boolean",
                    ...Object.fromEntries(Object.keys(SAMARIUM_SCALAR_TO_TS).map((k) => [k, k])),
                };
                const knownScalar = typedefToSamarium[tsOverride];
                if (knownScalar) {
                    meta.name = knownScalar;
                } else {
                    const scalarName = identifyingTypeName.replace(/!$/, "");
                    meta.scalarTSType = tsOverride;
                    meta.name = scalarName;
                    meta.ofType = meta;
                    collector.addCustomScalar(meta);
                }
            } else if (mappedName) {
                meta.name = mappedName;
            } else if (typeof t.type === "string") {
                meta.name = camelCaps([t.type]);
            }
        }

        if (options.isNonNull && !meta.name.endsWith("!")) {
            collector.removeType(identifyingTypeName);

            meta.name = `${meta.name}!`;
        }

        meta.name = makeIdentifyingTypeName(meta);
    }

    collector.addType(meta);
    if (typeType === "schemas" && name) {
        collector.endSchema(name);
    }

    return applyNullable(meta, schemaNullable);
};

export const gatherMetaForParameter = (
    schema: OpenAPI3,
    name: string,
    type:
        | ReferenceObject
        | SchemaObject
        | ParameterObject
        | ResponseObject
        | RequestBodyObject
        | HeaderObject
        | TypeMeta,
    typeType: "parameters" | "headers" | "requestBodies",
    location: "query" | "path" | "header" | "cookie" | "body",
    options: {
        isNonNull: boolean;
        style?: OpenAPIParameterStyle;
        explode?: boolean;
        contentType?: string;
    },
    collector: Collector,
): ParameterMeta => {
    const style =
        options.style ??
        ("style" in type && typeof (type as ParameterObject).style === "string"
            ? asOpenAPIParameterStyle((type as ParameterObject).style)
            : undefined);
    const explode =
        options.explode ??
        ("explode" in type && typeof (type as ParameterObject).explode === "boolean"
            ? (type as ParameterObject).explode
            : undefined);
    let contentType = options.contentType;
    if (!contentType && "content" in type && (type as ParameterObject | RequestBodyObject).content) {
        const content = (type as ParameterObject | RequestBodyObject).content as Record<
            string,
            MediaTypeObject | ReferenceObject
        >;
        contentType = pickRequestContentEntry(content)?.[0];
    }
    let typeMeta = gatherMetaForType(schema, name, type, typeType, { ...options, contentType }, collector);
    // Shared component schemas are gathered once (often optional). Parameter
    // `required` must still control the arg's `?` / non-null marker.
    if (typeMeta.isNonNull !== options.isNonNull) {
        typeMeta = { ...typeMeta, isNonNull: options.isNonNull };
    }
    return {
        name,
        description: type.description,
        location,
        type: typeMeta,
        style,
        explode,
        contentType,
    };
};

export const gatherMetaForField = (
    schema: OpenAPI3,
    name: string,
    type:
        | ReferenceObject
        | SchemaObject
        | ParameterObject
        | ResponseObject
        | RequestBodyObject
        | HeaderObject
        | TypeMeta,
    options: {
        isNonNull: boolean;
    },
    collector: Collector,
): FieldMeta => {
    return {
        name,
        description: type.description,
        type: gatherMetaForType(schema, name, type, "schemas", options, collector),
    };
};

const methodToVerbs = {
    get: "Get",
    post: "Create",
    put: "Update",
    delete: "Delete",
    patch: "Patch",
    options: "Options",
    head: "Head",
    trace: "Trace",
} as const;
/**
 * Gather metadata about a GraphQL field in one of the operations (query, mutation, subscription).
 * @param schema GraphQL schema
 * @param rootField GraphQL field
 * @param operation Operation type
 * @param options Codegen options
 * @returns
 */
const resolveParameterObject = (
    schema: OpenAPI3,
    arg: ReferenceObject | ParameterObject,
): ParameterObject | undefined => {
    if (!("$ref" in arg)) return arg;
    const resolved = resolveRef(schema, arg);
    if (!resolved || typeof resolved !== "object" || !("in" in (resolved as object))) {
        console.warn(`Unresolved parameter $ref: ${arg.$ref}`);
        return undefined;
    }
    return resolved as ParameterObject;
};

const resolveRequestBodyObject = (
    schema: OpenAPI3,
    body: ReferenceObject | RequestBodyObject,
): RequestBodyObject | undefined => {
    if (!("$ref" in body)) return body;
    const resolved = resolveRef(schema, body);
    if (!resolved || typeof resolved !== "object") {
        console.warn(`Unresolved requestBody $ref: ${body.$ref}`);
        return undefined;
    }
    return resolved as RequestBodyObject;
};

const resolveResponseObject = (
    schema: OpenAPI3,
    response: ReferenceObject | ResponseObject,
): ResponseObject | undefined => {
    if (!("$ref" in response)) return response;
    const resolved = resolveRef(schema, response);
    if (!resolved || typeof resolved !== "object") {
        console.warn(`Unresolved response $ref: ${response.$ref}`);
        return undefined;
    }
    return resolved as ResponseObject;
};

/** Prefer exact 2xx, then pattern keys like `2XX`, then `default`. */
const pickSuccessResponse = (
    responses: OperationObject["responses"],
): ReferenceObject | ResponseObject | undefined => {
    if (!responses) return undefined;
    const exact2xx = Object.entries(responses)
        .filter(([code]) => /^\d+$/.test(code) && code.startsWith("2"))
        .sort(([a], [b]) => +a - +b);
    if (exact2xx.length > 0) return exact2xx[0][1];
    const patterned = Object.entries(responses).find(([code]) => /^2XX$/i.test(code));
    if (patterned) return patterned[1];
    return responses.default;
};

export const gatherMetaForPathOperation = (
    schema: OpenAPI3,
    path: string,
    method: "get" | "post" | "put" | "delete" | "patch" | "options" | "head" | "trace",
    operation: OperationObject,
    options: CodegenOptions,
    collector: Collector,
    pathLevelParams: (ReferenceObject | ParameterObject)[] = [],
    pathServers?: ServerMeta[],
): OperationMeta | undefined => {
    if (!operation.responses) {
        console.warn("Operation has no responses!");
        return undefined;
    }

    const successResponseRaw = pickSuccessResponse(operation.responses);
    const successResponse = successResponseRaw
        ? resolveResponseObject(schema, successResponseRaw as ReferenceObject | ResponseObject)
        : undefined;

    if (!successResponse) {
        console.warn("Operation has no success response!", operation);
        return undefined;
    }

    const operationName =
        operation.operationId?.replaceAll(".", "_").replaceAll("/", "_").replaceAll("-", "_") ??
        camelCaps(
            [
                methodToVerbs[method],
                ...path
                    .split("/")
                    .flatMap((p) =>
                        [p.includes("{") ? "By" : "", p.replace(/{([^}]+)}/g, "$1")].filter((s) => s.length > 0),
                    ),
            ],
            "",
        );

    // Prefer text/event-stream when present (OpenAPI SSE), else application/json, else first content type
    let responseContentType: string | undefined;
    let responseMedia: MediaTypeObject | ReferenceObject | undefined;
    let isEventStream = false;
    if ("content" in successResponse && successResponse.content) {
        const content = successResponse.content;
        if (content["text/event-stream"]) {
            responseContentType = "text/event-stream";
            responseMedia = content["text/event-stream"];
            isEventStream = true;
        } else if (content["application/json"]) {
            responseContentType = "application/json";
            responseMedia = content["application/json"];
        } else {
            const first = Object.entries(content).find(([_, value]) => value);
            if (first) {
                responseContentType = first[0];
                responseMedia = first[1];
                isEventStream = first[0] === "text/event-stream";
            }
        }
    }

    const operationServers = gatherServers(operation.servers) ?? pathServers;

    const meta: OperationMeta = {
        name: operationName,
        description: operation.description,
        path,
        method,
        args: [],
        isEventStream,
        responseContentType,
        security: gatherSecurityRequirements(operation.security),
        servers: operationServers,
        type: responseMedia
            ? gatherMetaForType(
                  schema,
                  operationName,
                  inferMediaSchemaFallback(
                      responseMedia as MediaTypeObject | ReferenceObject,
                      responseContentType,
                  ),
                  "responses",
                  { isNonNull: false, operationResponseType: true },
                  collector,
              )
            : createBuiltInScalarType("Void", collector),
    };

    // Path-item parameters are inherited; operation parameters override by (name, in).
    const mergedParams = [...pathLevelParams, ...(operation.parameters ?? [])];
    const seenParamKeys = new Set<string>();
    // Walk in reverse so operation-level wins, then reverse again for stable order.
    const resolvedParams: ParameterObject[] = [];
    for (const arg of [...mergedParams].reverse()) {
        const param = resolveParameterObject(schema, arg);
        if (!param) continue;
        const key = `${param.in}:${param.name}`;
        if (seenParamKeys.has(key)) continue;
        seenParamKeys.add(key);
        resolvedParams.push(param);
    }
    resolvedParams.reverse();

    for (const param of resolvedParams) {
        const location = (
            {
                cookie: "cookie",
                path: "path",
                query: "query",
                header: "header",
            } as const
        )[param.in];
        const defaultStyle: OpenAPIParameterStyle | undefined =
            param.in === "path" || param.in === "header"
                ? "simple"
                : param.in === "query" || param.in === "cookie"
                  ? "form"
                  : undefined;
        const style = asOpenAPIParameterStyle(param.style) ?? defaultStyle;

        meta.args.push(
            gatherMetaForParameter(
                schema,
                param.name,
                param,
                "parameters",
                location,
                {
                    isNonNull: param.required ?? param.in === "path",
                    style,
                    explode: param.explode ?? style === "form",
                },
                collector,
            ),
        );
    }

    if (operation.requestBody) {
        const t = resolveRequestBodyObject(
            schema,
            operation.requestBody as ReferenceObject | RequestBodyObject,
        );
        if (t) {
            const body = gatherMetaForParameter(
                schema,
                `${operationName}RequestBody`,
                t,
                "requestBodies",
                "body",
                {
                    isNonNull: t.required ?? false,
                },
                collector,
            );
            body.name = "$";
            meta.args.push(body);
            meta.requestContentType = body.contentType ?? "application/json";
        }
    }

    return meta;
};
