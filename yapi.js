const { t } = require("./dist/i18n");
async function call(profile, api, body, query = {}) {
  const url = new URL(profile.server + "/api/" + api);
  const options = { redirect: "error", signal: AbortSignal.timeout(18000) };
  if (body)
    Object.assign(options, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, token: profile.token }),
    });
  else
    url.search = new URLSearchParams({
      project_id: profile.id,
      id: profile.id,
      ...query,
      token: profile.token,
    });
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw Error(
      t(
        "{0} connection failed. Check the URL, network, certificate and redirects.",
        api,
      ),
    );
  }
  if (res.status === 401 || res.status === 403)
    throw Error(
      t(
        "Invalid token or insufficient access. Check the project ID and reconnect.",
      ),
    );
  if (!res.ok)
    throw Error(
      api +
        " HTTP " +
        res.status +
        (res.status === 404 ? t(". Check the server URL and base path.") : ""),
    );
  let result;
  try {
    result = await res.json();
  } catch {
    throw Error(
      t("Expected a YApi JSON response. Check the server URL and permissions."),
    );
  }
  if (!result || ![0, "0"].includes(result.errcode))
    throw Error(
      api +
        " " +
        String(result?.errmsg || t("Invalid response"))
          .replaceAll(encodeURIComponent(profile.token), "***")
          .replaceAll(profile.token, "***")
          .slice(0, 200),
    );
  return result.data;
}
async function categories(p) {
  let data = await call(p, "interface/getCatMenu");
  if (!Array.isArray(data)) throw Error(t("Could not load categories."));
  return data.map((c) => ({
    label: c.name,
    description: "#" + c._id,
    id: Number(c._id),
  }));
}
async function upload(p, cat, docs, progress = () => {}, cancel = () => false) {
  let done = 0;
  for (let d of docs) {
    if (cancel()) break;
    try {
      const saved = await call(p, "interface/save", {
        ...d,
        project_id: p.id,
        catid: cat,
        dataSync: "good",
        switch_notice: false,
      });
      done++;
      progress(d, done, saved);
    } catch (e) {
      throw Error(
        t(
          "Successful writes · {0}/{1}. Stopped at {2} {3}. {4} Check YApi before retrying.",
          done,
          docs.length,
          d.method,
          d.path,
          e.message,
        ),
      );
    }
  }
  return done;
}

async function testConnection(profile) {
  const project = await call(profile, "project/get");
  if (Number(project?._id) !== profile.id)
    throw Error(t("Project ID mismatch. Check the project token."));
  const cats = await categories(profile);
  return cats.length;
}

function savedId(profile, doc, data) {
  const items = Array.isArray(data) ? data : [data];
  if (items.length !== 1) return;
  const item = items[0];
  if (
    !item ||
    (item.project_id != null && Number(item.project_id) !== profile.id) ||
    (item.method && item.method !== doc.method) ||
    (item.path && item.path !== doc.path)
  )
    return;
  const id = Number(item._id ?? item.id);
  if (Number.isSafeInteger(id) && id > 0) return id;
}
async function interfaceId(profile, cat, doc, saved) {
  const id = savedId(profile, doc, saved);
  if (id) return id;
  // Some YApi versions return [] after an insert. Read back only on demand.
  for (let page = 1; page <= 10; page++) {
    const result = await call(profile, "interface/list_cat", null, {
      catid: cat,
      page,
      limit: 100,
    });
    if (!Array.isArray(result?.list)) return;
    const found = result.list.filter(
      (x) => x?.method === doc.method && x.path === doc.path,
    );
    if (found.length) return savedId(profile, doc, found);
    if (!(Number(result.total) > page)) break;
  }
}
module.exports = { call, categories, upload, testConnection, interfaceId };
