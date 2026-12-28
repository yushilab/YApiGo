const { resolver, route, isRequired, mediaKind } = require("./dist/spring");
const { spawn } = require("child_process"),
  path = require("path"),
  readline = require("readline");
function reader(java, options) {
  const proc = spawn(
    java,
    [
      "-Xmx256m",
      "-Dfile.encoding=UTF-8",
      "-cp",
      path.join(__dirname, "bin"),
      "Reader",
      ...(options?.root
        ? [options.file, options.root, options.repository || ""]
        : []),
    ],
    { cwd: __dirname, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  );
  let pending = [],
    failure;
  const fail = () => {
    failure = Error(
      "Java parser stopped. Run YApiGo: Check JDK. JDK 17+ is required.",
    );
    pending.splice(0).forEach((p) => p.reject(failure));
  };
  proc.on("error", fail);
  proc.on("exit", fail);
  proc.stdin.on("error", fail);
  readline.createInterface({ input: proc.stdout }).on("line", (line) => {
    let p = pending.shift();
    if (!p) return;
    try {
      let obj = JSON.parse(line);
      if (obj.error) throw Error(obj.error);
      p.resolve(obj);
    } catch (e) {
      p.reject(e);
    }
  });
  return {
    close: () => proc.kill(),
    parse: (src, lookup = false) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        pending.push({ resolve, reject });
        proc.stdin.write(
          (lookup
            ? "!" + src
            : Buffer.from(src.replace(/^\uFEFF/, "")).toString("base64")) +
            "\n",
        );
      }),
  };
}
const arr = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
function type(s, ctx) {
  const parts =
    s
      .replace(/@[\w.]+(?:\([^)]*\))?\s*/g, "")
      .replace(/\?\s+(?:extends|super)\s+/g, "")
      .match(/[\p{L}\p{N}_.$]+|\?|[<>,]|\[\]/gu) || [];
  let i = 0;
  function read() {
    let n = parts[i++] || "Object",
      t = ctx.bind?.get(n) || { n, args: [], ctx };
    if (parts[i] === "<") {
      i++;
      while (i < parts.length && parts[i] !== ">") {
        t.args.push(read());
        if (parts[i] === ",") i++;
      }
      i++;
    }
    while (parts[i] === "[]") {
      i++;
      t = { n: "List", args: [t], ctx };
    }
    return t;
  }
  return read();
}
function summary(doc) {
  return doc
    .split(/(?:^|\n)\s*@/)[0]
    .replace(/<[^>]+>/g, "")
    .trim()
    .split("\n")[0]
    .trim();
}
function description(f) {
  return (
    f.a.Schema?.description ||
    f.a.ApiModelProperty?.value ||
    summary(f.doc) ||
    f.comment ||
    ""
  );
}
const required = (a) =>
  !!(
    a.NotNull ||
    a.NotBlank ||
    a.NotEmpty ||
    a.Schema?.required === true ||
    a.Schema?.requiredMode?.ref?.endsWith(".REQUIRED")
  );
const mapping = (a) =>
  Object.keys(a).find((k) =>
    /^(Get|Post|Put|Patch|Delete|Request)Mapping$/.test(k),
  );
async function generate(
  src,
  find,
  java = "java",
  selection = null,
  prefix = "",
  options = {},
) {
  let r = reader(java, options),
    cache = new Map(),
    warnings = new Set(),
    docs = [];
  function warn(x) {
    warnings.add(x);
  }
  async function parse(s) {
    let unit = await r.parse(s);
    let lines = s.split(/\r?\n/);
    for (let c of unit.classes) {
      c.unit = unit;
      for (let f of c.fields) {
        let l = lines[f.line - 1] || "";
        f.comment =
          l.match(/;\s*\/\/\s*(.*)$/)?.[1] ||
          lines[f.line - 2]?.match(/^\s*\/\/\s*(.*)$/)?.[1];
      }
    }
    return unit;
  }
  const external = new Map();
  async function dependency(name, top) {
    if (!external.has(name))
      external.set(
        name,
        (async () => {
          try {
            let { unit, warnings } = await r.parse(name + "\t" + top, true);
            warnings.forEach(warn);
            if (unit.source !== undefined) {
              let source =
                (unit.file && options.open?.(unit.file)) ?? unit.source;
              try {
                unit = await parse(source);
              } catch (e) {
                if (unit.file) throw e;
                warn(
                  name + " source JAR could not be parsed. Trying bytecode.",
                );
                unit = (await r.parse(name + "\t" + top + "\tbinary", true))
                  .unit;
              }
            }
            for (const c of unit.classes) {
              c.unit = unit;
              if ([unit.pkg, c.name].filter(Boolean).join(".") === name)
                return c;
            }
          } catch (e) {
            warn(name + " dependency lookup failed · " + e.message);
          }
          return null;
        })(),
      );
    return external.get(name);
  }
  async function locate(t) {
    let u = t.ctx.unit,
      n = t.n,
      first = n.split(".")[0];
    let local = u.classes.find(
      (c) => c.name === n || c.name === t.ctx.name + "." + n,
    );
    if (local) return local;
    let exact = u.imports.find((x) => x.endsWith("." + first));
    let target = exact ? exact + n.slice(first.length) : n;
    let bits = target.split("."),
      index = bits.findIndex((s) => /^[A-Z_$]/.test(s));
    if (index < 0) index = bits.length - 1;
    let base = bits[index],
      cls = bits.slice(index).join(".");
    if (options.root) {
      const packages = index
        ? [bits.slice(0, index).join(".")]
        : [
            u.pkg,
            ...u.imports
              .filter((x) => x.endsWith(".*"))
              .map((x) => x.slice(0, -2)),
          ];
      const hits = [];
      for (const pkg of new Set(packages)) {
        const prefix = pkg ? pkg + "." : "";
        const hit = await dependency(prefix + cls, prefix + base);
        if (hit) {
          if (index || pkg === u.pkg) return hit;
          hits.push(hit);
        }
      }
      if (hits.length > 1) {
        warn("Ambiguous type " + n);
        return null;
      }
      if (hits.length) return hits[0];
    }
    if (!cache.has(base))
      cache.set(
        base,
        (async () => {
          let list = [];
          for (let s of await find(base)) {
            try {
              list.push(...(await parse(s)).classes);
            } catch (e) {
              warn(base + " could not be parsed · " + e.message);
            }
          }
          return list;
        })(),
      );
    let candidates = (await cache.get(base)).filter((c) => c.name === cls);
    if (index > 0)
      candidates = candidates.filter(
        (c) => c.unit.pkg === bits.slice(0, index).join("."),
      );
    else {
      let same = candidates.filter((c) => c.unit.pkg === u.pkg);
      if (same.length) candidates = same;
      else {
        let imp = candidates.filter((c) =>
          u.imports.includes(c.unit.pkg + ".*"),
        );
        if (imp.length) candidates = imp;
      }
    }
    if (
      !index &&
      candidates.length === 1 &&
      candidates[0].unit.pkg !== u.pkg &&
      !u.imports.includes(candidates[0].unit.pkg + ".*")
    )
      return null;
    if (candidates.length > 1) warn("Ambiguous type " + n);
    return candidates.length === 1 ? candidates[0] : null;
  }
  function bind(c, t) {
    return {
      ...c,
      bind: new Map(
        c.vars.map((x, i) => [
          x,
          t.args[i] || { n: "Object", ctx: c, args: [] },
        ]),
      ),
    };
  }
  function identity(t) {
    return (
      t.ctx.unit.pkg + ":" + t.n + "<" + t.args.map(identity).join(",") + ">"
    );
  }
  let count = 0;
  async function schema(t, stack = []) {
    if (!t) return {};
    let n = t.n.split(".").pop(),
      [v, w] = t.args;
    if (++count > 3500)
      throw Error("Schema too large. Check for cycles or split the endpoint.");
    if (stack.length >= 12) {
      warn("Depth limit reached at " + n);
      return { type: "object" };
    }
    if (
      /^(String|CharSequence|char|Character|UUID|URI|URL|LocalDate|LocalTime|LocalDateTime|OffsetDateTime|ZonedDateTime|Instant|Date|Timestamp|Time|Duration|YearMonth|MultipartFile)$/.test(
        n,
      )
    )
      return { type: "string" };
    if (
      /^(int|long|short|byte|Integer|Long|Short|Byte|BigInteger|AtomicInteger|AtomicLong)$/.test(
        n,
      )
    )
      return { type: "integer" };
    if (/^(Number|double|float|Double|Float|BigDecimal)$/.test(n))
      return { type: "number" };
    if (/^(Boolean|boolean)$/.test(n)) return { type: "boolean" };
    if (/^(void|Void)$/.test(n)) return { type: "null" };
    if (/^(Object|\?)$/.test(n)) return {};
    let next = [...stack, n];
    if (
      /^(List|Set|ArrayList|LinkedList|Collection|Iterable|HashSet|SortedSet|Queue|Flux)$/.test(
        n,
      )
    )
      return { type: "array", items: await schema(v, next) };
    if (
      /^(Map|HashMap|SortedMap|TreeMap|LinkedHashMap|ConcurrentHashMap)$/.test(
        n,
      )
    )
      return { type: "object", additionalProperties: await schema(w, next) };
    if (
      /^(Optional|HttpEntity|ResponseEntity|CompletableFuture|Mono|Callable|DeferredResult|Future)$/.test(
        n,
      )
    )
      return schema(v, next);
    const imported = t.ctx.unit.imports.find((x) => x.endsWith("." + n));
    const names = t.n.includes(".")
      ? [t.n]
      : imported
        ? [imported]
        : t.ctx.unit.imports.map((x) => x.replace(/\*$/, n));
    if (
      n === "Page" &&
      names.includes("org.springframework.data.domain.Page")
    ) {
      warn("Page uses estimated Spring Data fields. Check the response.");
      return {
        type: "object",
        properties: {
          content: { type: "array", items: await schema(v, next) },
          number: { type: "integer" },
          size: { type: "integer" },
          totalPages: { type: "integer" },
          totalElements: { type: "integer" },
          first: { type: "boolean" },
          last: { type: "boolean" },
        },
      };
    }
    if (
      /^(Page|IPage)$/.test(n) &&
      names.some((x) =>
        [
          "com.baomidou.mybatisplus.core.metadata.IPage",
          "com.baomidou.mybatisplus.extension.plugins.pagination.Page",
        ].includes(x),
      )
    ) {
      warn(n + " uses estimated MyBatis-Plus fields. Check the response.");
      return {
        type: "object",
        properties: {
          records: { type: "array", items: await schema(v, next) },
          total: { type: "integer" },
          size: { type: "integer" },
          current: { type: "integer" },
          pages: { type: "integer" },
        },
      };
    }
    let c = await locate(t);
    if (!c) {
      warn(
        "No source or local dependency found for " + t.n + ". Fields omitted.",
      );
      return { type: "object", description: "Unresolved " + n };
    }
    const id =
      c.unit.pkg + "." + c.name + "<" + t.args.map(identity).join(",") + ">";
    next = [...stack, id];
    if (stack.includes(id)) {
      warn("Circular reference truncated at " + n);
      return { type: "object" };
    }
    if (c.kind === "ENUM")
      return {
        type: "string",
        enum: c.fields
          .filter((f) => f.flags.includes("static") && f.type === n)
          .map((f) => f.name),
      };
    let ctx = bind(c, t);
    let parent = c.base ? await schema(type(c.base, ctx), next) : {};
    let properties = Object.assign(Object.create(null), parent.properties),
      req = new Set(parent.required || []);
    for (let f of c.fields) {
      if (
        /static|transient/.test(f.flags) ||
        (f.a.JsonIgnore && f.a.JsonIgnore.value !== false) ||
        f.a.Schema?.hidden
      )
        continue;
      let key = f.a.JsonProperty?.value || f.name;
      if (typeof key !== "string") key = f.name;
      let val = await schema(type(f.type, ctx), next),
        desc = description(f);
      if (typeof desc === "string" && desc) val.description = desc;
      if (required(f.a)) req.add(key);
      properties[key] = val;
    }
    return {
      type: "object",
      properties,
      ...(req.size ? { required: [...req] } : {}),
    };
  }
  const resolve = resolver(locate);
  async function values(raw, c, label) {
    return Promise.all(
      arr(raw).map(async (expr) => {
        try {
          return await resolve(expr, c);
        } catch (e) {
          throw Error(
            "Cannot resolve " +
              label +
              " " +
              (expr?.ref || "") +
              " (" +
              e.message +
              "). Sync stopped.",
          );
        }
      }),
    );
  }
  const paths = (a, c) => values(a.path ?? a.value ?? "", c, "path constant");
  async function media(raw, c, label) {
    if (raw === undefined) return [];
    const result = await values(raw, c, label);
    if (
      result.some(
        (t) => !t.includes("/") || t.startsWith("!") || /[\r\n]/.test(t),
      )
    )
      throw Error("Unsupported " + label + " media type");
    return result;
  }
  // An inherited endpoint retains the declaring type's imports and generic
  // bindings. Class-level routes belong to the concrete controller.
  async function endpoints(owner) {
    const result = [],
      visited = new Set();
    async function collect(c, depth, routeOwner) {
      const id = c.unit.pkg + "." + c.name;
      if (depth > 12 || visited.has(id)) return;
      visited.add(id);
      routeOwner = routeOwner || (c.a.RequestMapping ? c : null);
      for (const m of c.methods) {
        if (!mapping(m.a)) continue;
        let method = m;
        if (depth) {
          const overrides = owner.methods.filter(
            (x) =>
              x.name === m.name &&
              x.args.length === m.args.length &&
              x.args.every((arg, i) => {
                const left = type(arg.type, owner),
                  right = type(m.args[i].type, c);
                return left.n.split(".").pop() === right.n.split(".").pop();
              }),
          );
          if (overrides.length === 1) {
            const local = overrides[0];
            if (mapping(local.a)) continue;
            method = {
              ...m,
              start: local.start,
              end: local.end,
              doc: local.doc || m.doc,
            };
          } else if (selection !== null) continue;
        }
        result.push({ c, m: method, routeOwner: routeOwner || owner });
      }
      if (
        depth === 0 &&
        !owner.a.RestController &&
        !owner.a.Controller &&
        !owner.a.RequestMapping
      )
        return;
      for (const parent of [c.base, ...c.interfaces].filter(Boolean)) {
        const t = type(parent, c),
          base = await locate(t);
        if (base) await collect(bind(base, t), depth + 1, routeOwner);
        else
          warn(
            "Cannot resolve parent type " +
              parent +
              ". Check inherited routes.",
          );
      }
    }
    await collect(owner, 0, null);
    return result;
  }
  try {
    let u = await parse(src);
    const controllers = u.classes.filter(
      (c) => c.a.RestController || c.a.Controller,
    );
    const groups = await Promise.all(
      (controllers.length ? controllers : u.classes).map(endpoints),
    );
    let owners = groups.filter((g) => g.length);
    if (selection === null && owners.length > 1)
      throw Error(
        "Multiple controllers in one file. Select a single endpoint.",
      );
    let matched = 0;
    for (let { c, m, routeOwner } of owners.flat()) {
      let key = mapping(m.a);
      if (!key) continue;
      let start = m.start;
      let pre = src
        .split(/\r?\n/)
        .slice(0, start - 1)
        .join("\n")
        .match(/\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*$/);
      if (pre) start -= pre[0].split("\n").length;
      if (selection !== null && (selection < start || selection > m.end))
        continue;
      if (++matched > 1 && selection !== null)
        throw Error(
          "Multiple methods on this line. Move the cursor inside one method.",
        );
      let cls = routeOwner.a.RequestMapping || {},
        ma = m.a[key],
        verbs =
          key === "RequestMapping"
            ? arr(ma.method ?? cls.method).map((x) =>
                (x.ref || x).split(".").pop(),
              )
            : [key.slice(0, -7).toUpperCase()];
      if (!verbs.length)
        throw Error(
          m.name + " needs an explicit HTTP method in @RequestMapping.",
        );
      count = 0;
      if (!m.doc && !m.a.Operation && !m.a.ApiOperation)
        warn(m.name + " has no description. Using the method name.");
      if (ma.params || ma.headers || cls.params || cls.headers)
        warn(
          m.name + " has extra route conditions. Check the request parameters.",
        );
      let title =
        m.a.Operation?.summary ||
        m.a.ApiOperation?.value ||
        summary(m.doc) ||
        m.name;
      if (typeof title !== "string") title = m.name;
      const consumes = await media(
        ma.consumes ?? cls.consumes,
        ma.consumes ? c : routeOwner,
        "consumes",
      );
      const produces = await media(
        ma.produces ?? cls.produces,
        ma.produces ? c : routeOwner,
        "produces",
      );
      const parts = m.args.some(
        (f) => f.a.RequestPart || f.type.includes("MultipartFile"),
      );
      const content =
        consumes[0] ||
        (parts
          ? "multipart/form-data"
          : m.args.some((f) => f.a.RequestBody)
            ? "application/json"
            : "");
      if (consumes.length > 1)
        warn(m.name + " declares multiple media types. Using " + content);
      const form = mediaKind(content) === "form";
      if (parts && !form)
        throw Error(
          m.name + " has upload parameters incompatible with consumes.",
        );
      const cookies = [];
      let d = {
        title,
        req_query: [],
        req_headers: [],
        req_params: [],
        req_body_form: [],
        req_body_type: form ? "form" : "raw",
        req_body_other: "",
        req_body_is_json_schema: false,
        res_body_type: "json",
        res_body_is_json_schema: true,
        res_body: JSON.stringify(await schema(type(m.type, c))),
      };
      if (produces.length) {
        d.req_headers.push({
          name: "Accept",
          value: produces.join(", "),
          required: "0",
        });
        if (mediaKind(produces[0]) !== "json") {
          d.res_body_type = "raw";
          d.res_body_is_json_schema = false;
          d.res_body = "";
          warn(
            m.name +
              " returns non-JSON data. Recording only " +
              produces.join(", "),
          );
        }
      }
      if (content)
        d.req_headers.push({
          name: "Content-Type",
          value: content,
          required: "1",
        });
      function addField(p) {
        if (form) d.req_body_form.push({ ...p, type: "text" });
        else d.req_query.push(p);
      }
      for (let f of m.args) {
        let a = f.a;
        if (
          /^(?:[\w.]+\.)?(?:HttpServletRequest|HttpServletResponse|BindingResult|Principal|HttpSession|Model|ModelMap|Authentication|Errors|Locale)$/.test(
            f.type,
          ) ||
          a.AuthenticationPrincipal ||
          a.RequestAttribute ||
          a.SessionAttribute
        )
          continue;
        let an =
            a.RequestParam ||
            a.PathVariable ||
            a.RequestHeader ||
            a.CookieValue ||
            a.RequestPart ||
            {},
          name = an.name || an.value || f.name;
        if (typeof name !== "string") name = await resolve(name, c);

        if (
          an.defaultValue !== undefined &&
          typeof an.defaultValue !== "string"
        ) {
          // Preserve optionality without resolving possibly sensitive SDK constants.
          warn(
            m.name + " · " + name + " has a dynamic default. Example omitted.",
          );
        }
        if (an.required && typeof an.required === "object") {
          const flag = await resolve(an.required, c);
          if (!["true", "false"].includes(flag))
            throw Error("Cannot resolve the required flag for " + name);
          an.required = flag === "true";
        }
        let desc =
          m.doc
            .match(new RegExp("@param\\s+" + f.name + "\\s+([^\\n]*)"))?.[1]
            ?.trim() ||
          a.Parameter?.description ||
          "";
        let p = {
          name,
          desc: typeof desc === "string" ? desc : "",
          required: isRequired(an, f.type, required(a)),
        };
        if (
          an.defaultValue !== undefined &&
          typeof an.defaultValue === "string"
        )
          p.example = an.defaultValue;
        if (a.CookieValue) {
          cookies.push(p);
        } else if (a.RequestBody) {
          if (form)
            throw Error(
              m.name +
                " cannot map @RequestBody to form fields. Use explicit form binding.",
            );
          if (mediaKind(content) === "json") {
            d.req_body_type = "json";
            d.req_body_is_json_schema = true;
            d.req_body_other = JSON.stringify(await schema(type(f.type, c)));
          } else
            warn(
              m.name +
                " uses a non-JSON body of type " +
                content +
                ". Keeping raw data.",
            );
        } else if (a.PathVariable) d.req_params.push({ name, desc: p.desc });
        else if (a.RequestHeader) {
          let existing = d.req_headers.find(
            (h) => h.name.toLowerCase() === name.toLowerCase(),
          );
          if (existing) Object.assign(existing, p);
          else d.req_headers.push(p);
        } else if (a.RequestPart || f.type.includes("MultipartFile")) {
          const file = f.type.includes("MultipartFile");
          if (!file) {
            const part = await schema(type(f.type, c));
            if (part.properties || part.items) {
              const fields = Object.keys(part.properties || {}).join(", ");
              p.desc = [
                p.desc,
                "JSON " + f.type + (fields ? " (" + fields + ")" : ""),
              ]
                .filter(Boolean)
                .join(" · ");
              warn(
                m.name +
                  " · " +
                  name +
                  " is a structured part. YApi displays it as text.",
              );
            }
          }
          d.req_body_form.push({ ...p, type: file ? "file" : "text" });
        } else if (a.RequestParam) addField(p);
        else {
          let s = await schema(type(f.type, c));
          if (s.properties) {
            for (let [name, v] of Object.entries(s.properties))
              addField({
                name,
                desc: v.description || "",
                required: s.required?.includes(name) ? "1" : "0",
              });
          } else addField({ ...p, required: required(a) ? "1" : "0" });
        }
      }
      if (cookies.length) {
        const h = d.req_headers.find((h) => h.name.toLowerCase() === "cookie");
        const header = h || { name: "Cookie", required: "0" };
        if (cookies.some((p) => p.required === "1")) header.required = "1";
        header.desc = [
          header.desc,
          ...cookies.map(
            (p) =>
              p.name +
              (p.required === "1" ? " (required)" : " (optional)") +
              (p.desc ? " " + p.desc : ""),
          ),
        ]
          .filter(Boolean)
          .join("; ");
        header.example = cookies
          .map((p) => p.name + "={" + p.name + "}")
          .join("; ");
        if (!h) d.req_headers.push(header);
      }
      const bases = await paths(cls, routeOwner),
        tails = await paths(ma, c);
      for (let base of bases)
        for (let tail of tails)
          for (let method of verbs) {
            const path = route(prefix, base, tail);
            const names = [...path.matchAll(/\{([-\w]+)\}/g)].map((x) => x[1]);
            const req_params = [...new Set(names)].map(
              (name) =>
                d.req_params.find((p) => p.name === name) || {
                  name,
                  desc: "",
                },
            );
            if (docs.some((x) => x.method === method && x.path === path))
              throw Error(
                "Duplicate route " +
                  method +
                  " " +
                  path +
                  ". Select a single method.",
              );
            docs.push({ ...d, req_params, method, path });
          }
    }
    if (!docs.length)
      throw Error(
        selection !== null
          ? "Place the cursor on the endpoint annotation, signature or method body."
          : "No Spring endpoints found.",
      );
    return {
      docs,
      warnings: [...warnings],
      category: controllers.length === 1 ? summary(controllers[0].doc) : "",
    };
  } finally {
    r.close();
  }
}
async function checkJava(java) {
  const r = reader(java);
  let timer;
  try {
    await Promise.race([
      r.parse("record YApiGoCheck(int id) {}"),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("JDK check timed out. Check yapigo.javaPath.")),
          12000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    r.close();
  }
}
module.exports = { generate, checkJava };
