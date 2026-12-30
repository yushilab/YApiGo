import { t } from "./i18n";

// Input is syntax from javac, never executable project code.
type Expr = string | boolean | number | { ref: string } | { concat: Expr[] };
interface Owner {
  name: string;
  constants: Record<string, Expr>;
  unit: {
    pkg: string;
    staticImports: string[];
    imports: string[];
    classes: Owner[];
  };
}
type Locate = (t: { ctx: Owner; n: string }) => Promise<Owner | null>;
const media: Record<string, string> = {
  APPLICATION_JSON_VALUE: "application/json",
  APPLICATION_XML_VALUE: "application/xml",
  TEXT_XML_VALUE: "text/xml",
  TEXT_PLAIN_VALUE: "text/plain",
  TEXT_HTML_VALUE: "text/html",
  APPLICATION_FORM_URLENCODED_VALUE: "application/x-www-form-urlencoded",
  MULTIPART_FORM_DATA_VALUE: "multipart/form-data",
  APPLICATION_OCTET_STREAM_VALUE: "application/octet-stream",
  APPLICATION_PDF_VALUE: "application/pdf",
  APPLICATION_PROBLEM_JSON_VALUE: "application/problem+json",
  TEXT_EVENT_STREAM_VALUE: "text/event-stream",
  ALL_VALUE: "*/*",
};
export function resolver(locate: Locate) {
  return async function resolve(expr: Expr, ctx: Owner): Promise<string> {
    let budget = 256;
    async function visit(x: Expr, c: Owner, depth: number): Promise<string> {
      if (--budget < 0 || depth > 32)
        throw Error(t("Constant nesting limit or circular reference"));
      if (typeof x !== "object") return String(x);
      if ("concat" in x) {
        let out = "";
        for (const part of x.concat) out += await visit(part, c, depth + 1);
        return out;
      }
      const ref = x.ref;
      if (!/^[\p{L}_$][\p{L}\p{N}_$]*(\.[\p{L}_$][\p{L}\p{N}_$]*)*$/u.test(ref))
        throw Error(t("Dynamic expression"));
      let parts = ref.split("."),
        field = parts.pop()!,
        owner = parts.join(".");
      const has = (o: Owner) => Object.hasOwn(o.constants, field);
      if (!owner && has(c)) return visit(c.constants[field], c, depth + 1);
      const imports = c.unit.staticImports;
      const explicit = imports.filter((i) => i.endsWith("." + field));
      const names = owner
        ? [owner]
        : (explicit.length
            ? explicit
            : imports.filter((i) => i.endsWith(".*"))
          ).map((i) => i.slice(0, i.lastIndexOf(".")));
      const matches: Array<() => Promise<string>> = [];
      for (const name of new Set(names)) {
        if (
          (name === "org.springframework.http.MediaType" ||
            (name === "MediaType" &&
              c.unit.imports.some(
                (i) =>
                  i === "org.springframework.http.MediaType" ||
                  i === "org.springframework.http.*",
              ))) &&
          Object.hasOwn(media, field)
        ) {
          matches.push(async () => media[field]);
          continue;
        }
        const target =
          c.unit.classes.find(
            (o) => o.name === name || c.unit.pkg + "." + o.name === name,
          ) ?? (await locate({ ctx: c, n: name }));
        if (target && has(target))
          matches.push(() => visit(target.constants[field], target, depth + 1));
      }
      if (matches.length !== 1)
        throw Error(
          matches.length ? t("Ambiguous constant") : t("Unknown constant"),
        );
      return matches[0]();
    }
    return visit(expr, ctx, 0);
  };
}

// Collapse Spring regex constraints while preserving template names, including
// nested quantifiers such as /orders/{id:[0-9]{1,8}}.
export function route(prefix: string, base: string, tail: string) {
  const raw = [prefix, base, tail].join("/");
  if (raw.includes("\${") || raw.includes("#{"))
    throw Error(t("Cannot resolve dynamic path {0}", raw));
  let text = "",
    i = 0;
  while (i < raw.length) {
    const ch = raw[i++];
    if (ch !== "{") {
      if (/[?*#$}\s\\]/.test(ch))
        throw Error(t("Unsupported dynamic path {0}", raw));
      text += ch;
      continue;
    }
    const start = i;
    let depth = 1,
      bracket = false;
    while (i < raw.length && depth) {
      const x = raw[i++];
      if (x === "\\") {
        i++;
        continue;
      }
      if (x === "[") bracket = true;
      if (x === "]") bracket = false;
      if (!bracket && x === "{") depth++;
      if (!bracket && x === "}") depth--;
    }
    const name = raw.slice(start, i - 1).split(":")[0];
    if (depth || !/^[-\w]+$/.test(name))
      throw Error(t("Unsupported complex path {0}", raw));
    text += "{" + name + "}";
  }
  return ("/" + text).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

type Binding = { required?: boolean; defaultValue?: string };
export function isRequired(
  binding: Binding,
  type: string,
  validation: boolean,
) {
  if (
    binding.defaultValue !== undefined ||
    /^(java\.util\.)?Optional(?:<|Int|Long|Double|$)/.test(type)
  )
    return "0";
  return validation || binding.required !== false ? "1" : "0";
}

export function mediaKind(value: string) {
  const mime = value.split(";")[0].trim().toLowerCase();
  if (
    mime === "application/x-www-form-urlencoded" ||
    mime.startsWith("multipart/")
  )
    return "form";
  if (
    mime === "application/json" ||
    mime.endsWith("+json") ||
    !mime ||
    mime === "*/*"
  )
    return "json";
  return "raw";
}
