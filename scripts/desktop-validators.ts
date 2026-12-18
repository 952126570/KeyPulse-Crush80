import { createRequire } from "node:module";

type Schema = Record<string, any>;

// The generated VIA schemas inline the same nested menu alternatives many
// times. Only visit schema positions, never user data in enum/const/default.
// Returning the untouched schema is safe if a future reader uses scoped IDs.
export function shareRules(schema: Schema) {
  const raw = JSON.stringify(schema);
  if (
    /"\$(?:id|anchor|dynamicAnchor|dynamicRef)":/.test(raw) ||
    Object.keys(schema.definitions ?? {}).some((k) =>
      k.startsWith("kpShared"),
    ) ||
    [...raw.matchAll(/"\$ref":"([^"]*)"/g)].some(
      ([, ref]) => !ref.startsWith("#/definitions/"),
    )
  )
    return schema;
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  const definitions: Schema = { ...schema.definitions };
  function visit(node: Schema, collect: boolean): Schema {
    const result = { ...node };
    function child(value: any): any {
      if (!value || typeof value !== "object") return value;
      if (Array.isArray(value)) return value.map(child);
      const key = JSON.stringify(value);
      if (collect) counts.set(key, (counts.get(key) ?? 0) + 1);
      else if (key.length >= 180 && (counts.get(key) ?? 0) > 1) {
        let name = names.get(key);
        if (!name) {
          name = "kpShared" + names.size;
          names.set(key, name);
          definitions[name] = visit(value, false);
        }
        return { $ref: "#/definitions/" + name };
      }
      return visit(value, collect);
    }
    for (const k of ["properties", "patternProperties"]) {
      if (node[k])
        result[k] = Object.fromEntries(
          Object.entries(node[k]).map(([name, value]) => [name, child(value)]),
        );
    }
    for (const k of [
      "items",
      "anyOf",
      "oneOf",
      "allOf",
      "not",
      "contains",
      "additionalProperties",
      "additionalItems",
      "if",
      "then",
      "else",
    ]) {
      if (Object.hasOwn(node, k)) result[k] = child(node[k]);
    }
    return result;
  }
  visit(schema, true);
  const result = visit(schema, false);
  if (names.size) result.definitions = definitions;
  return result;
}

// VIA's generated validators compile JSON Schema with new Function on import.
// Recompile in Node so the desktop CSP needs no eval.
export function desktopValidators() {
  return {
    name: "keypulse-standalone-validators",
    enforce: "pre" as const,
    load(id: string) {
      if (
        !/\/@the-via\/reader\/dist\/validated-types\/[\w-]+\.validator\.js$/.test(
          id,
        )
      )
        return;
      const fromReader = createRequire(id);
      const original = fromReader(id);
      const name = Object.keys(original).find((key) =>
        /^is(Keyboard|VIA)DefinitionV[23]$/.test(key),
      );
      if (!name || !original[name]?.schema)
        throw Error("Unsupported VIA validator " + id);
      const { Ajv } = fromReader("ajv");
      const ajv = new Ajv({
        allErrors: true,
        inlineRefs: false,
        strict: false,
        code: { source: true },
      });
      fromReader("ajv-formats")(ajv, { mode: "fast" });
      ajv.addMetaSchema(fromReader("ajv/lib/refs/json-schema-draft-06.json"));
      const validate = ajv.compile(shareRules(original[name].schema));
      const source = fromReader("ajv/dist/standalone").default(ajv, validate);
      return source + "\nmodule.exports." + name + " = module.exports;\n";
    },
  };
}
