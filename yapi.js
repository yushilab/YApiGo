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
    throw Error(api + " 连接失败，请检查地址、网络、证书或重定向。");
  }
  if (res.status === 401 || res.status === 403)
    throw Error("Token 无效或项目权限不足，检查项目 ID 并重新配置连接。");
  if (!res.ok)
    throw Error(
      api +
        " HTTP " +
        res.status +
        (res.status === 404 ? "，请核对服务根地址和子路径。" : ""),
    );
  let result;
  try {
    result = await res.json();
  } catch {
    throw Error("未收到 YApi JSON，请确认服务根地址和登录权限。");
  }
  if (!result || ![0, "0"].includes(result.errcode))
    throw Error(
      api +
        " " +
        String(result?.errmsg || "响应格式异常")
          .replaceAll(encodeURIComponent(profile.token), "***")
          .replaceAll(profile.token, "***")
          .slice(0, 200),
    );
  return result.data;
}
async function categories(p) {
  let data = await call(p, "interface/getCatMenu");
  if (!Array.isArray(data)) throw Error("获取分类失败");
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
        "已收到成功响应 " +
          done +
          "/" +
          docs.length +
          "，停止于 " +
          d.method +
          " " +
          d.path +
          "。" +
          e.message +
          " 请先到 YApi 核实再重试。",
      );
    }
  }
  return done;
}

async function testConnection(profile) {
  const project = await call(profile, "project/get");
  if (Number(project?._id) !== profile.id)
    throw Error("服务返回的项目 ID 不匹配，请核对 Token 所属项目。");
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
