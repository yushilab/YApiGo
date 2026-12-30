const { t } = require("./dist/i18n");
// Pure planning and transport. Never write while computing or displaying a plan.
const { call, categories } = require("./yapi");
const { isDeepStrictEqual: equal } = require("node:util");
const route = (d) => d.method.toUpperCase() + " " + d.path;
const target = (p) => JSON.stringify([p.server, p.id]);
const arrays = ["req_headers", "req_query", "req_params", "req_body_form"];
const bodies = ["req_body_other", "res_body"];
const metadata = [
  "desc",
  "markdown",
  "tag",
  "status",
  "custom_field_value",
  "api_opened",
];
const flags = ["req_body_is_json_schema", "res_body_is_json_schema"];
const truth = (x) => [true, "true", "1", 1].includes(x);
const valid = (x) => Number.isSafeInteger(Number(x)) && Number(x) > 0;
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const sorted = (x) =>
  Array.isArray(x)
    ? x.map(sorted)
    : object(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, sorted(x[k])]),
        )
      : x;
function view(doc) {
  if (!doc) return {};
  const out = { method: doc.method, path: doc.path, title: doc.title };
  for (const k of metadata) if (doc[k] != null) out[k] = doc[k];
  for (const k of arrays) {
    const map = Object.create(null);
    for (const item of doc[k] || []) {
      if (!item?.name) throw Error(t("Remote parameter has no name."));
      const name = k === "req_headers" ? item.name.toLowerCase() : item.name;
      if (Object.hasOwn(map, name))
        throw Error(t("Duplicate parameter {0}", name));
      const row = (map[name] = {});
      for (const f of ["type", "desc", "example", "value"])
        if (item[f] != null && item[f] !== "") row[f] = item[f];
      if (k !== "req_params") row.required = truth(item.required);
    }
    out[k] = map;
  }
  out.req_body_type = doc.req_body_type || "raw";
  out.res_body_type = doc.res_body_type || "json";
  for (let i = 0; i < 2; i++) {
    let body = doc[bodies[i]] ?? "";
    out[flags[i]] = truth(doc[flags[i]]);
    if (body && out[flags[i]] && typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        throw Error(t("Cannot parse remote JSON Schema."));
      }
    }
    out[bodies[i]] = body;
  }
  return sorted(out);
}
function mergeSchema(old, next) {
  if (!object(old) || !object(next) || old.type !== next.type) return next;
  const result = { ...old, ...next };
  for (const k of [
    "required",
    "properties",
    "items",
    "additionalProperties",
    "enum",
  ]) {
    if (!(k in next)) delete result[k];
  }
  for (const k of [
    "title",
    "description",
    "example",
    "examples",
    "default",
    "mock",
  ])
    if (old[k] != null && old[k] !== "") result[k] = old[k];
  if (next.properties)
    result.properties = Object.fromEntries(
      Object.entries(next.properties).map(([key, val]) => [
        key,
        mergeSchema(old.properties?.[key], val),
      ]),
    );
  for (const k of ["items", "additionalProperties"])
    if (next[k]) result[k] = mergeSchema(old[k], next[k]);
  return result;
}
function combine(doc, old, force) {
  const next = structuredClone(doc);
  if (!old) return next;
  for (const k of metadata) if (old[k] != null) next[k] = old[k];
  if (force) return next;
  if (old.title) next.title = old.title;
  for (const key of arrays) {
    const name = (x) => (key === "req_headers" ? x.name.toLowerCase() : x.name);
    const prior = new Map((old[key] || []).map((x) => [name(x), x]));
    for (const field of next[key]) {
      const existing = prior.get(name(field));
      if (!existing) continue;
      for (const k of ["desc", "example", "value"])
        if (existing[k] && (!field[k] || k !== "value")) field[k] = existing[k];
      prior.delete(name(field));
    }
    // Keep hand-added auth and tenant headers, but allow media type changes.
    if (key === "req_headers")
      for (const [n, header] of prior)
        if (!["content-type", "accept"].includes(n)) {
          const { _id, ...rest } = header;
          next[key].push(rest);
        }
  }
  for (let i = 0; i < 2; i++) {
    const k = bodies[i];
    if (next[k] && next[flags[i]] && old[k] && truth(old[flags[i]]))
      next[k] = JSON.stringify(
        mergeSchema(
          typeof old[k] === "string" ? JSON.parse(old[k]) : old[k],
          JSON.parse(next[k]),
        ),
      );
  }
  return next;
}
function changes(a, b, path = "", out = []) {
  if (equal(a, b)) return out;
  if (object(a) && object(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
      changes(a[key], b[key], path ? path + "." + key : key, out);
  } else {
    const kind =
      a === undefined ? "New" : b === undefined ? "Removed" : "Changed";
    const risk =
      kind === "Removed" ||
      (/(type|enum|required|is_json_schema)$/.test(path) &&
        kind === "Changed") ||
      (kind === "New" && b?.required === true) ||
      (kind === "Changed" &&
        (path === "res_body" || path === "req_body_other")) ||
      path.endsWith(".required") ||
      b === "";
    out.push({ kind, path, before: a, after: b, risk });
  }
  return out;
}
function plan(doc, old, mode = "smart") {
  const before = view(old);
  const next = combine(doc, old, mode === "force");
  const after = view(next);
  const diff = old ? changes(before, after) : [];
  const status = !old
    ? "New"
    : !diff.length
      ? "Unchanged"
      : diff.some((x) => x.risk)
        ? "Conflict"
        : "Update";
  const allowed =
    status !== "Unchanged" &&
    !(mode === "create" && old) &&
    !(mode === "update" && !old);
  return {
    doc,
    old,
    next,
    before,
    after,
    diff,
    status,
    allowed,
    picked:
      allowed && status !== "Conflict" && mode !== "manual" && mode !== "force",
  };
}
async function inventory(p) {
  const project = await call(p, "project/get");
  if (Number(project?._id) !== p.id) throw Error(t("Project ID mismatch."));
  const cats = await categories(p);
  const routes = new Map(),
    seen = new Set();
  let count;
  for (let page = 1; page <= 200; page++) {
    const data = await call(p, "interface/list", null, { page, limit: 100 });
    if (
      !Array.isArray(data?.list) ||
      !Number.isInteger(Number(data.total)) ||
      data.total == null ||
      data.total < 0 ||
      data.total > 200
    )
      throw Error(t("Invalid remote pagination or more than 200 pages."));
    if (data.count != null) count = Number(data.count);
    for (const item of data.list) {
      if (
        !valid(item?._id) ||
        !item.method ||
        !item.path ||
        seen.has(Number(item._id)) ||
        (item.project_id != null && Number(item.project_id) !== p.id)
      )
        throw Error(t("Incomplete endpoint list or wrong project."));
      seen.add(Number(item._id));
      let key = route(item);
      routes.set(key, routes.has(key) ? null : item);
    }
    if (page >= data.total) break;
    if (!data.list.length) throw Error(t("Incomplete remote pagination."));
  }
  if (count !== undefined && count !== seen.size)
    throw Error(t("Endpoint count changed. Sync again."));
  return { cats, routes };
}
async function detail(p, doc, id) {
  const remote = await call(p, "interface/get", null, { id });
  if (
    !valid(id) ||
    Number(remote?._id) !== Number(id) ||
    Number(remote.project_id) !== p.id ||
    !valid(remote.catid) ||
    route(remote) !== route(doc)
  )
    throw Error(t("Remote endpoint mismatch."));
  return remote;
}
async function prepare(p, inventory, doc, mode) {
  const item = inventory.routes.get(route(doc));
  if (item === null) throw Error(t("Duplicate remote route."));
  return plan(doc, item ? await detail(p, doc, item._id) : undefined, mode);
}
async function write(row, snapshot) {
  const { profile: p, doc, next, old, cat } = row;
  if (!row.allowed) throw Error(t("Endpoint excluded from sync."));
  if (old) {
    const current = await detail(p, doc, old._id);
    if (
      !equal(view(current), row.before) ||
      Number(current.catid) !== Number(old.catid) ||
      current.up_time !== old.up_time
    )
      throw Error(t("Remote document changed. Review the diff again."));
    await snapshot(row);
  } else if (!cat.id) {
    const matches = (await categories(p)).filter((c) => c.label === cat.label);
    if (matches.length > 1) throw Error(t("Duplicate category name."));
    const id =
      matches[0]?.id ??
      (
        await call(p, "interface/add_cat", {
          project_id: p.id,
          name: cat.label,
          desc: "",
        })
      )?._id;
    if (!valid(id)) throw Error(t("Missing ID for the new category."));
    cat.id = Number(id);
  }
  if (!valid(cat.id)) throw Error(t("Invalid category."));
  const payload = { ...next, catid: cat.id, project_id: p.id };
  if (old) Object.assign(payload, { id: old._id, switch_notice: false });
  const saved = await call(p, old ? "interface/up" : "interface/add", payload);
  return old ? { _id: old._id } : saved;
}
async function execute(rows, snapshot, progress, cancel) {
  for (const row of rows) {
    if (cancel()) {
      row.result = "Canceled";
      continue;
    }
    try {
      row.saved = await write(row, snapshot);
      row.result = row.old ? "Updated" : "Created";
      delete row.error;
    } catch (e) {
      row.error = e.message;
      row.result = "Failed";
    }
    progress(row);
  }
}
function profileFor(uri, profiles, fallback) {
  const match = profiles
    .filter(
      (x) =>
        uri === x.folder || uri.startsWith(x.folder.replace(/\/$/, "") + "/"),
    )
    .sort((a, b) => b.folder.length - a.folder.length)[0];
  return match?.profile || fallback;
}
module.exports = {
  view,
  plan,
  inventory,
  prepare,
  execute,
  profileFor,
  route,
  target,
  detail,
};
