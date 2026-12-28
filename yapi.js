async function call(profile, api, body) {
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
      token: profile.token,
    });
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw Error(api + " 连接失败，请检查地址、网络、证书或重定向。");
  }
  if (!res.ok) throw Error(api + " HTTP " + res.status);
  let result;
  try {
    result = await res.json();
  } catch {
    throw Error("未收到 YApi JSON，请确认服务根地址和登录权限。");
  }
  if (!result || Number(result.errcode) !== 0)
    throw Error(
      api +
        " " +
        String(result?.errmsg || "响应格式异常")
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
      await call(p, "interface/save", {
        ...d,
        project_id: p.id,
        catid: cat,
        dataSync: "good",
        switch_notice: false,
      });
      done++;
      progress(d, done);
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
module.exports = { categories, upload };
