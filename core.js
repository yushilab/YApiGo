const { resolver, route, isRequired, mediaKind } = require("./dist/spring");
const { spawn } = require("child_process"),
  path = require("path"),
  readline = require("readline");
function reader(java) {
  const proc = spawn(
    java,
    [
      "-Xmx256m",
      "-Dfile.encoding=UTF-8",
      "-cp",
      path.join(__dirname, "bin"),
      "Reader",
    ],
    { cwd: __dirname, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  );
  let pending = [],
    failure;
  const fail = () => {
    failure = Error(
      "无法运行 Java 解析器。请确认 JDK 21+（含 jdk.compiler），或配置 yapigo.javaPath。",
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
    parse: (src) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        pending.push({ resolve, reject });
        proc.stdin.write(
          Buffer.from(src.replace(/^\uFEFF/, "")).toString("base64") + "\n",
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
      .match(/[\w.$]+|\?|[<>,]|\[\]/g) || [];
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
) {
  let r = reader(java),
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
    if (!cache.has(base))
      cache.set(
        base,
        (async () => {
          let list = [];
          for (let s of await find(base)) {
            try {
              list.push(...(await parse(s)).classes);
            } catch (e) {
              warn(base + " 解析失败 " + e.message);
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
    if (candidates.length > 1) warn("同名类型无法区分 " + n);
    return candidates.length === 1 ? candidates[0] : null;
  }
  let count = 0;
  async function schema(t, stack = []) {
    if (!t) return {};
    let n = t.n.split(".").pop(),
      [v, w] = t.args;
    if (++count > 3500) throw Error("结构过大，请检查循环引用或拆分接口");
    if (stack.length >= 12) {
      warn("已截断深层类型 " + n);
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
    let c = await locate(t);
    if (
      !c &&
      /^(Page|IPage)$/.test(n) &&
      [t.n, ...t.ctx.unit.imports].some((x) =>
        x.includes("com.baomidou.mybatisplus"),
      )
    ) {
      warn(n + " 使用 MyBatis-Plus 常见分页字段，请核对实际响应");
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
    if (!c) {
      warn("缺少源码 " + t.n + "，未解析其字段");
      return { type: "object", description: "未解析 " + n };
    }
    if (stack.includes(n) && !t.args.length) {
      warn("已截断循环引用 " + n);
      return { type: "object" };
    }
    if (c.kind === "ENUM")
      return {
        type: "string",
        enum: c.fields
          .filter((f) => f.flags.includes("static") && f.type === n)
          .map((f) => f.name),
      };
    let ctx = { ...c, bind: new Map(c.vars.map((x, i) => [x, t.args[i]])) };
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
            "无法解析" +
              label +
              " " +
              (expr?.ref || "") +
              "（" +
              e.message +
              "），已停止上传",
          );
        }
      }),
    );
  }
  const paths = (a, c) => values(a.path ?? a.value ?? "", c, "路径常量");
  async function media(raw, c, label) {
    if (raw === undefined) return [];
    const result = await values(raw, c, label);
    if (
      result.some(
        (t) => !t.includes("/") || t.startsWith("!") || /[\r\n]/.test(t),
      )
    )
      throw Error("无法识别 " + label + " 媒体类型");
    return result;
  }
  try {
    let u = await parse(src);
    let owners = u.classes.filter((c) => c.methods.some((m) => mapping(m.a)));
    if (selection === null && owners.length > 1)
      throw Error("同文件存在多个 Controller，请分别使用单接口上传。");
    let matched = 0;
    for (let c of u.classes)
      for (let m of c.methods) {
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
          throw Error("同一行存在多个方法，无法确定当前接口。");
        let cls = c.a.RequestMapping || {},
          ma = m.a[key],
          verbs =
            key === "RequestMapping"
              ? arr(ma.method ?? cls.method).map((x) =>
                  (x.ref || x).split(".").pop(),
                )
              : [key.slice(0, -7).toUpperCase()];
        if (!verbs.length)
          throw Error(
            m.name + " 的 @RequestMapping 未指定 HTTP 方法，无法安全推断",
          );
        count = 0;
        if (!m.doc && !m.a.Operation && !m.a.ApiOperation)
          warn(m.name + " 未提供接口说明，使用方法名");
        if (ma.params || ma.headers || cls.params || cls.headers)
          warn(m.name + " 存在额外路由条件，请核对请求参数");
        let title =
          m.a.Operation?.summary ||
          m.a.ApiOperation?.value ||
          summary(m.doc) ||
          m.name;
        if (typeof title !== "string") title = m.name;
        const consumes = await media(
          ma.consumes ?? cls.consumes,
          c,
          "consumes",
        );
        const produces = await media(
          ma.produces ?? cls.produces,
          c,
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
          warn(m.name + " 声明了多种 consumes，按第一种生成 " + content);
        const form = mediaKind(content) === "form";
        if (parts && !form)
          throw Error(m.name + " 的上传参数与 consumes 不一致");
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
              m.name + " 的非 JSON 响应仅记录媒体类型 " + produces.join(", "),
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
            warn(m.name + " 的 " + name + " 使用非常量默认值，略过示例");
          }
          if (an.required && typeof an.required === "object") {
            const flag = await resolve(an.required, c);
            if (!["true", "false"].includes(flag))
              throw Error("无法解析参数必填标记 " + name);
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
                  " 无法将 @RequestBody 自动拆为表单，请使用明确的表单绑定",
              );
            if (mediaKind(content) === "json") {
              d.req_body_type = "json";
              d.req_body_is_json_schema = true;
              d.req_body_other = JSON.stringify(await schema(type(f.type, c)));
            } else
              warn(m.name + " 使用非 JSON 请求体 " + content + "，保留为 raw");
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
                  m.name + " 的 " + name + " 为结构化分段，YApi 表单按文本展示",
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
          const h = d.req_headers.find(
            (h) => h.name.toLowerCase() === "cookie",
          );
          const header = h || { name: "Cookie", required: "0" };
          if (cookies.some((p) => p.required === "1")) header.required = "1";
          header.desc = [
            header.desc,
            ...cookies.map(
              (p) =>
                p.name +
                (p.required === "1" ? "（必填）" : "（可选）") +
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
        const bases = await paths(cls, c),
          tails = await paths(ma, c);
        for (let base of bases)
          for (let tail of tails)
            for (let method of verbs) {
              const path = route(prefix, base, tail);
              const names = [...path.matchAll(/\{([-\w]+)\}/g)].map(
                (x) => x[1],
              );
              const req_params = [...new Set(names)].map(
                (name) =>
                  d.req_params.find((p) => p.name === name) || {
                    name,
                    desc: "",
                  },
              );
              if (docs.some((x) => x.method === method && x.path === path))
                throw Error(
                  "重复路由 " + method + " " + path + "，请单独选择方法",
                );
              docs.push({ ...d, req_params, method, path });
            }
      }
    if (!docs.length)
      throw Error(
        selection !== null
          ? "请将光标放在接口方法的注解、签名或方法体内。"
          : "没有找到直接声明 Spring 映射的接口。",
      );
    return { docs, warnings: [...warnings] };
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
          () => reject(Error("JDK 检测超时，请检查 yapigo.javaPath")),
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
