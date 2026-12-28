const v = require("vscode"),
  { randomUUID } = require("node:crypto");
const {
  view,
  route,
  target,
  inventory,
  prepare,
  execute,
  detail,
} = require("./sync");
const { interfaceId } = require("./yapi");
const w = v.window,
  ws = v.workspace;
const modes = [
  ["smart", "智能合并", "保留人工标题、说明、示例、Mock 与自定义请求头"],
  ["create", "仅新增", "跳过已有路由"],
  ["update", "仅更新变化", "跳过新增和无变化接口"],
  ["manual", "手动确认", "逐条勾选，使用智能合并"],
  [
    "force",
    "强制覆盖",
    "用本地生成的标题、参数和结构覆盖远程对应内容，保留接口描述和标签",
  ],
].map(([id, label, description]) => ({ id, label, description }));
const label = (p) => p.server + " · #" + p.id;
const historyKey = "yapigo.history";
const memKey = (p, file) => "yapigo.cat." + JSON.stringify([target(p), file]);
const byName = (x) =>
  String(x || "")
    .trim()
    .slice(0, 80);
function createReview(ctx) {
  const buffers = new Map();
  let last = [],
    failures = [];
  ctx.subscriptions.push(
    ws.registerTextDocumentContentProvider("yapigo", {
      provideTextDocumentContent(uri) {
        return buffers.get(uri.toString()) || "";
      },
    }),
    ws.onDidCloseTextDocument((doc) => buffers.delete(doc.uri.toString())),
  );
  function buffer(name, data) {
    const uri = v.Uri.parse("yapigo:/" + randomUUID() + "/" + name + ".json");
    buffers.set(uri.toString(), JSON.stringify(data, null, 2));
    return uri;
  }
  const show = async (name, data) =>
    w.showTextDocument(await ws.openTextDocument(buffer(name, data)), {
      preview: true,
    });
  const compare = (before, after, name) =>
    v.commands.executeCommand(
      "vscode.diff",
      buffer("before", before),
      buffer("after", after),
      name,
      { preview: true },
    );
  async function snapshot(row) {
    const key = "yapigo.snapshot." + randomUUID();
    const history = ctx.workspaceState.get(historyKey, []);
    const { profile, old } = row;
    const copy = { ...old };
    delete copy.token;
    const entry = { key, time: new Date().toISOString() };
    await ctx.secrets.store(
      key,
      JSON.stringify({ project: target(profile), old: copy }),
    );
    try {
      await ctx.workspaceState.update(
        historyKey,
        [entry, ...history].slice(0, 30),
      );
    } catch (e) {
      await ctx.secrets.delete(key);
      throw e;
    }
    for (const stale of history.slice(29)) await ctx.secrets.delete(stale.key);
  }
  async function history(profiles) {
    const entries = ctx.workspaceState.get(historyKey, []);
    const list = [];
    for (const entry of entries) {
      const raw = await ctx.secrets.get(entry.key);
      if (!raw) continue;
      const { project, old } = JSON.parse(raw);
      list.push({
        label: route(old),
        description: entry.time,
        detail: label({
          server: JSON.parse(project)[0],
          id: JSON.parse(project)[1],
        }),
        project,
        old,
      });
    }
    const pick = await w.showQuickPick(
      [...list, { label: "清空所有本地快照", clear: true }],
      { title: "YApiGo · 更新前快照（最近 30 份）" },
    );
    if (!pick) return;
    if (pick.clear) {
      if (
        (await w.showWarningMessage(
          "清空当前工作区所有 YApiGo 快照？",
          { modal: true },
          "清空",
        )) !== "清空"
      )
        return;
      for (const entry of entries) await ctx.secrets.delete(entry.key);
      return ctx.workspaceState.update(historyKey, []);
    }
    const p = profiles.find((x) => x && target(x) === pick.project);
    const action = await w.showQuickPick([
      "查看快照",
      ...(p ? ["对比当前远程文档"] : []),
      ...(list.some(
        (x) =>
          x !== pick &&
          x.project === pick.project &&
          x.old._id === pick.old._id,
      )
        ? ["对比历史快照"]
        : []),
    ]);
    if (action === "查看快照") return show("snapshot", pick.old);
    if (action === "对比当前远程文档")
      return compare(
        view(pick.old),
        view(await detail(p, pick.old, pick.old._id)),
        "历史快照 ↔ 当前远程",
      );
    if (action === "对比历史快照") {
      const other = await w.showQuickPick(
        list.filter(
          (x) =>
            x !== pick &&
            x.project === pick.project &&
            x.old._id === pick.old._id,
        ),
      );
      if (other)
        return compare(
          view(pick.old),
          view(other.old),
          pick.description + " ↔ " + other.description,
        );
    }
  }
  async function category(p, cats, group) {
    const memory = ctx.workspaceState.get(memKey(p, group.file));
    const match =
      cats.find((x) => x.id === memory) ||
      cats.find((x) => x.label === group.name);
    let choices = [...cats].sort(
      (a, b) => Number(b === match) - Number(a === match),
    );
    const item = await w.showQuickPick(
      [...choices, { label: "创建新分类…", create: true }],
      {
        title: label(p) + " · " + group.name,
        placeHolder: match
          ? "已优先匹配 " + match.label + "，可手动更换"
          : "选择新增接口分类，已有接口保留原分类",
      },
    );
    if (!item) return;
    if (!item.create) return item;
    const name = byName(
      await w.showInputBox({
        title: "新分类名称 · 确认同步后创建",
        value: group.name,
        validateInput: (s) =>
          !s.trim() || s.length > 80 || /[<>\r\n]/.test(s)
            ? "请输入 1 到 80 个普通字符"
            : undefined,
      }),
    );
    if (!name) return;
    let cat = cats.find((c) => c.label === name);
    if (!cat) {
      cat = { label: name };
      cats.push(cat);
    }
    return cat;
  }
  async function review(rows, mode) {
    const possible = rows.filter((x) => x.allowed);
    const summary = ["新增", "更新", "无变化", "冲突", "异常"]
      .map((s) => s + " " + rows.filter((x) => x.status === s).length)
      .join(" · ");
    if (!possible.length) {
      await w.showInformationMessage(summary + " · 无可同步接口");
      await report(rows);
      return;
    }
    let selected = possible.filter((x) => x.picked && !x.warnings.length);
    while (true) {
      const picks = await w.showQuickPick(
        possible.map((row) => ({
          label:
            "[" + row.status + "] " + route(row.doc) + "  " + row.doc.title,
          description:
            label(row.profile) +
            " · " +
            row.cat.label +
            (row.cat.id ? "" : "（新建）"),
          detail:
            [
              ...row.warnings.map((s) => "⚠ " + s),
              ...row.diff.map((d) => d.kind + " " + d.path),
            ]
              .join(" · ")
              .slice(0, 500) || row.file,
          picked: selected.includes(row),
          row,
        })),
        {
          canPickMany: true,
          matchOnDescription: true,
          matchOnDetail: true,
          title: mode.label + " · " + summary,
          placeHolder: "空格勾选，回车核对差异。冲突和解析警告需主动勾选",
        },
      );
      if (!picks?.length) return;
      selected = picks.map((x) => x.row);
      const dangerous =
        mode.id === "force" ||
        selected.some((x) => x.status === "冲突" || x.warnings.length);
      const accept = dangerous ? "确认风险并上传" : "确认上传";
      const detail = selected
        .map((r) =>
          [
            label(r.profile) +
              " · " +
              r.cat.label +
              (r.cat.id ? " #" + r.cat.id : "（将新建）"),
            r.status + " " + route(r.doc),
            ...r.warnings.map((s) => "⚠ " + s),
            ...r.diff.map((d) => d.kind + " " + d.path),
          ].join("\n"),
        )
        .join("\n\n");
      const choice = await w.showWarningMessage(
        mode.label +
          " · 确认同步 " +
          selected.length +
          " 个接口？" +
          (dangerous ? " 请核对冲突、覆盖和解析警告。" : ""),
        {
          modal: true,
          detail:
            detail.slice(0, 2500) +
            (detail.length > 2500 ? "… 请查看完整差异" : ""),
        },
        accept,
        "查看差异",
        "重新勾选",
      );
      if (choice === accept) {
        if (mode.id !== "manual") return selected;
        const approved = [];
        for (const row of selected) {
          const decision = await w.showWarningMessage(
            row.status + " · " + route(row.doc),
            {
              modal: true,
              detail: [
                label(row.profile) + " · " + row.cat.label,
                ...row.warnings,
                ...row.diff.map((d) => d.kind + " " + d.path),
              ]
                .join("\n")
                .slice(0, 2000),
            },
            "同步此项",
            "跳过此项",
          );
          if (!decision) return;
          if (decision === "同步此项") approved.push(row);
        }
        return approved.length ? approved : undefined;
      }
      if (choice === "查看差异") {
        const row =
          selected.length === 1
            ? selected[0]
            : (
                await w.showQuickPick(
                  selected.map((row) => ({
                    label: route(row.doc),
                    description: label(row.profile),
                    row,
                  })),
                )
              )?.row;
        if (row) {
          await compare(
            row.before,
            row.after,
            "远程 ↔ 待写入 · " + route(row.doc),
          );
          const next = await w.showInformationMessage(
            "可检查差异后再继续，关闭此提示取消同步。",
            "继续核对",
          );
          if (!next) return;
        }
      } else if (choice !== "重新勾选") return;
    }
  }
  function report(rows = last) {
    if (!rows.length) return w.showInformationMessage("当前会话暂无同步报告");
    const data = rows.map((r) => ({
      file: r.file,
      project: r.profile ? label(r.profile) : undefined,
      route: r.doc ? route(r.doc) : undefined,
      category: r.cat?.label,
      status: r.status,
      result: r.result || "跳过",
      error: r.error,
      warnings: r.warnings,
      changes: r.diff?.map(({ kind, path }) => kind + " " + path),
    }));
    last = rows;
    return show("sync-report", data);
  }
  async function sync(groups, errors = [], retry = false) {
    const mode = await w.showQuickPick(modes, {
      title: retry
        ? "YApiGo · 使用上次本地内容重新比对远程"
        : "YApiGo · 同步策略",
      placeHolder: "默认智能合并，确认前不会写入 YApi",
    });
    if (!mode) return;
    if (!retry) failures = [];
    const rows = [...errors],
      indices = new Map(),
      duplicates = new Map();
    for (const g of groups)
      for (const doc of g.docs) {
        const key = target(g.profile) + route(doc);
        duplicates.set(key, (duplicates.get(key) || 0) + 1);
      }
    const ready = await w.withProgress(
      {
        location: v.ProgressLocation.Notification,
        title: "YApiGo · 对比远程",
        cancellable: true,
      },
      async (progress, token) => {
        for (const group of groups) {
          const p = group.profile,
            key = target(p);
          if (token.isCancellationRequested) return false;

          for (const doc of group.docs) {
            if (token.isCancellationRequested) return false;
            const row = {
              profile: p,
              doc,
              file: group.file,
              warnings: group.warnings,
              group,
            };
            rows.push(row);
            try {
              if (duplicates.get(key + route(doc)) > 1)
                throw Error("本地重复路由，请单独核对");
              progress.report({ message: route(doc) });
              if (!indices.has(key)) indices.set(key, inventory(p));
              const index = await indices.get(key);
              Object.assign(row, await prepare(p, index, doc, mode.id));
              if (row.old)
                row.cat = index.cats.find(
                  (c) => c.id === Number(row.old.catid),
                ) || { id: Number(row.old.catid), label: "原分类" };
            } catch (e) {
              row.status = "异常";
              row.error = e.message;
            }
          }
        }
        return true;
      },
    );
    if (!ready) return;
    for (const group of groups) {
      const additions = rows.filter(
        (x) => x.group === group && x.allowed && !x.old,
      );
      if (!additions.length) continue;
      const cat = await category(
        group.profile,
        (await indices.get(target(group.profile))).cats,
        group,
      );
      if (!cat) return;
      for (const r of additions) r.cat = cat;
    }
    last = rows;
    const selected = await review(rows, mode);
    if (!selected) return;
    await w.withProgress(
      {
        location: v.ProgressLocation.Notification,
        title: "YApiGo · 同步中",
        cancellable: true,
      },
      (progress, token) =>
        execute(
          selected,
          snapshot,
          (r) =>
            progress.report({
              increment: 100 / selected.length,
              message: route(r.doc),
            }),
          () => token.isCancellationRequested,
        ),
    );
    failures = selected
      .filter((r) => r.result === "失败")
      .map((r) => ({ ...r.group, docs: [r.doc] }));
    const ok = selected.filter((r) => r.result?.endsWith("成功"));
    for (const r of ok)
      if (!r.old)
        try {
          await ctx.workspaceState.update(memKey(r.profile, r.file), r.cat.id);
        } catch {
          w.showWarningMessage("同步已完成，但无法记住分类。");
        }
    const action = await w.showInformationMessage(
      "已同步 " +
        ok.length +
        "，失败 " +
        failures.length +
        "，取消 " +
        (selected.length - ok.length - failures.length) +
        "，跳过 " +
        (rows.length - selected.length),
      ...(ok.length ? ["打开接口", "打开项目"] : []),
      "查看报告",
      ...(failures.length ? ["重试失败项"] : []),
    );
    if (action === "查看报告") return report();
    if (action === "重试失败项") return retryFailed();
    if (action === "打开接口" || action === "打开项目") {
      const row =
        ok.length === 1
          ? ok[0]
          : (
              await w.showQuickPick(
                ok.map((row) => ({
                  label: route(row.doc),
                  description: label(row.profile),
                  row,
                })),
              )
            )?.row;
      if (!row) return;
      const id =
        action === "打开接口" &&
        (await interfaceId(row.profile, row.cat.id, row.doc, row.saved).catch(
          () => undefined,
        ));
      return v.env.openExternal(
        v.Uri.parse(
          row.profile.server +
            "/project/" +
            row.profile.id +
            "/interface/api" +
            (id ? "/" + id : ""),
        ),
      );
    }
  }
  function retryFailed() {
    if (!failures.length)
      return w.showInformationMessage("当前会话没有失败的写入");
    return sync(failures, [], true);
  }
  return {
    sync,
    history,
    report,
    retryFailed,
    reset() {
      last = [];
      failures = [];
    },
  };
}
module.exports = { createReview };
