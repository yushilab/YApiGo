const v = require("vscode"),
  path = require("path"),
  { generate, checkJava } = require("./core"),
  { categories, upload, testConnection, interfaceId } = require("./yapi");
const w = v.window,
  ws = v.workspace;
const key =
  "yapigo:" +
  JSON.stringify(ws.workspaceFolders?.map((f) => f.uri.toString()) || []);
const input = (opts) => w.showInputBox({ ignoreFocusOut: true, ...opts });
const positive = (x) =>
  /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x))
    ? undefined
    : "请输入正整数";
async function configure(ctx) {
  if (!ws.workspaceFolders) throw Error("请先打开项目文件夹。");
  let old = JSON.parse((await ctx.secrets.get(key)) || "{}");
  let server = await input({
    title: "YApiGo · 1/4 服务根地址",
    value: old.server || "",
    placeHolder: "https://yapi.example.com",
    validateInput: (s) => {
      try {
        let u = new URL(s);
        if (
          /^https?:$/.test(u.protocol) &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          !/\/project\/\d+/.test(u.pathname)
        )
          return;
      } catch {}
      return "请填写 HTTP(S) 根地址，不含项目路径、账号和查询参数";
    },
  });
  if (!server) return;
  server = new URL(server).toString().replace(/\/+$/, "");
  if (
    server.startsWith("http:") &&
    (await w.showWarningMessage(
      "HTTP 会明文传输项目 Token 和文档，请确认网络可信。",
      { modal: true },
      "继续",
    )) !== "继续"
  )
    return;
  let id = await input({
    title: "YApiGo · 2/4 项目 ID",
    prompt: "例如 /project/123/interface/api 中填 123",
    value: String(old.id || ""),
    validateInput: positive,
  });
  if (!id) return;
  let prefix = await input({
    title: "YApiGo · 3/4 路径前缀（可留空）",
    prompt: "仅填写未包含在 Controller 和 YApi 公共路径中的部分",
    value: old.prefix || "",
    validateInput: (s) =>
      s && !/^\/[\w./-]*$/.test(s) ? "以 / 开头" : undefined,
  });
  if (prefix === undefined) return;
  let token = await input({
    title: "YApiGo · 4/4 项目 Token",
    prompt: server + "  项目 #" + id + " · YApi 项目设置 → Token 配置",
    password: true,
    validateInput: (t) => (!t.trim() ? "Token 不能为空" : undefined),
  });
  if (!token) return;
  let p = { server, id: Number(id), prefix, token: token.trim() };
  await ctx.secrets.store(key, JSON.stringify(p));
  w.showInformationMessage("已保存当前工作区的 YApi 配置。上传时会读取分类。");
  return p;
}
async function run(ctx, cmd, uri, log) {
  let cfg = ws.getConfiguration("yapigo");
  let java =
    cfg.get("javaPath") ||
    (process.env.JAVA_HOME
      ? path.join(
          process.env.JAVA_HOME,
          "bin",
          process.platform === "win32" ? "java.exe" : "java",
        )
      : "java");

  if (cmd === "checkJava") {
    await checkJava(java);
    log.appendLine("JDK 21+ · Java 解析器启动成功");
    return void w.showInformationMessage("JDK 21+ 检测通过，Java 解析器可用。");
  }
  if (cmd === "testConnection") {
    const profile =
      JSON.parse((await ctx.secrets.get(key)) || "null") ||
      (await configure(ctx));
    if (!profile) return;
    const n = await w.withProgress(
      {
        location: v.ProgressLocation.Notification,
        title: "YApiGo · 正在验证项目和 Token",
      },
      () => testConnection(profile),
    );
    log.appendLine("已验证项目和分类读取权限");
    return void w.showInformationMessage(
      "项目 #" +
        profile.id +
        " 连接成功，可读取 " +
        n +
        " 个分类。未测试写入权限。",
    );
  }

  if (cmd === "configure") return configure(ctx);
  if (cmd === "clear") {
    await ctx.secrets.delete(key);
    return void w.showInformationMessage("已清除当前工作区的 YApi 连接。");
  }
  let editor = w.activeTextEditor;
  let file =
    uri instanceof v.Uri ? await ws.openTextDocument(uri) : editor?.document;
  if (!file || file.languageId !== "java" || !ws.getWorkspaceFolder(file.uri))
    throw Error("请打开工作区中的 Java Controller。");
  let one = cmd === "method" || cmd === "previewMethod";
  let line =
    one && file === editor?.document ? editor.selection.active.line + 1 : null;
  if (one && !line) throw Error("请将光标放到接口方法内。");
  let preview = cmd.startsWith("preview");
  let profile = JSON.parse((await ctx.secrets.get(key)) || "null");
  if (!preview && !profile) {
    profile = await configure(ctx);
    if (!profile) return;
  }
  async function find(name) {
    let paths = await ws.findFiles(
      "**/" + name + ".java",
      "**/{target,build,.git,node_modules,.gradle}/**",
      25,
    );
    return Promise.all(
      paths.map(async (u) => {
        let open = ws.textDocuments.find(
          (o) => o.uri.toString() === u.toString(),
        );
        return open
          ? open.getText()
          : Buffer.from(await ws.fs.readFile(u)).toString("utf8");
      }),
    );
  }
  let { docs, warnings } = await w.withProgress(
    {
      location: v.ProgressLocation.Notification,
      title: "YApiGo · 正在解析 " + path.basename(file.fileName),
    },
    () =>
      generate(file.getText(), find, java, line, profile?.prefix || "", {
        root: ["file", "vscode-remote"].includes(file.uri?.scheme)
          ? ws.getWorkspaceFolder(file.uri)?.uri?.fsPath
          : undefined,
        file: file.fileName,
        repository: cfg.get("mavenRepository") || "",
        open: (name) =>
          ws.textDocuments.find((d) => d.fileName === name)?.getText(),
      }),
  );
  log.appendLine(
    "解析完成 · 接口 " + docs.length + " · 警告 " + warnings.length,
  );
  let show = async () =>
    w.showTextDocument(
      await ws.openTextDocument({
        language: "json",
        content: JSON.stringify(
          {
            warnings,
            interfaces: docs.map((d) => ({
              ...d,
              req_body_other: d.req_body_other
                ? JSON.parse(d.req_body_other)
                : undefined,
              res_body: JSON.parse(d.res_body),
            })),
          },
          null,
          2,
        ),
      }),
      { viewColumn: v.ViewColumn.Beside, preview: true },
    );
  if (preview) return show();
  let cats;
  try {
    cats = await categories(profile);
  } catch (e) {
    if (
      (await w.showWarningMessage(
        e.message + " 可手填分类 ID。",
        "手填 ID",
      )) !== "手填 ID"
    )
      return;
    cats = [];
  }
  let cat = await w.showQuickPick([...cats, { label: "手动输入分类 ID" }], {
    title: profile.server + " · 项目 #" + profile.id,
    placeHolder: "选择 YApi 目标分类",
  });
  if (!cat) return;
  if (!cat.id) {
    let id = await input({ title: "YApi 分类 ID", validateInput: positive });
    if (!id) return;
    cat = { id: Number(id), label: "分类" };
  }
  let detail = [
    profile.server +
      " · 项目 #" +
      profile.id +
      " · " +
      cat.label +
      " #" +
      cat.id,
    ...docs.map((d) => d.method + " " + d.path + "  " + d.title),
    ...warnings.map((x) => "⚠ " + x),
    "同方法、同路径的已有文档可能更新或移动分类。",
  ].join("\n");
  let choice = await w.showWarningMessage(
    "确认上传 " + docs.length + " 个接口？",
    { modal: true, detail },
    "确认上传",
    "先预览",
  );
  if (choice === "先预览") return show();
  if (choice !== "确认上传") return;
  const results = [];
  let done = await w.withProgress(
    {
      location: v.ProgressLocation.Notification,
      title: "YApiGo · 上传中",
      cancellable: true,
    },
    (p, t) =>
      upload(
        profile,
        cat.id,
        docs,
        (d, i, saved) => {
          results.push({ doc: d, saved });
          log.appendLine("YApi 已受理 " + i + "/" + docs.length);
          p.report({
            increment: 100 / docs.length,
            message: i + "/" + docs.length + " " + d.path,
          });
        },
        () => t.isCancellationRequested,
      ),
  );
  const action = await w.showInformationMessage(
    (done < docs.length ? "已停止。" : "") +
      "YApi 返回成功 " +
      done +
      "/" +
      docs.length +
      "，请核对目标文档。",
    ...(done ? ["打开接口"] : []),
    "打开项目",
  );
  let url = profile.server + "/project/" + profile.id + "/interface/api";
  if (action === "打开接口") {
    const chosen =
      done === 1
        ? results[0]
        : await w.showQuickPick(
            results.map((r) => ({
              ...r,
              label: r.doc.method + " " + r.doc.path,
              description: r.doc.title,
            })),
            { placeHolder: "选择已上传的接口" },
          );
    if (!chosen) return;
    const id = await interfaceId(
      profile,
      cat.id,
      chosen.doc,
      chosen.saved,
    ).catch(() => undefined);
    if (id) url += "/" + id;
    else
      w.showWarningMessage("已收到上传响应，未定位到唯一接口，改为打开项目。");
  } else if (action !== "打开项目") return;
  return v.env.openExternal(v.Uri.parse(url));
}
exports.activate = (ctx) => {
  const log = w.createOutputChannel("YApiGo");
  ctx.subscriptions.push(log);
  let busy = false;
  for (let { command } of ctx.extension.packageJSON.contributes.commands)
    ctx.subscriptions.push(
      v.commands.registerCommand(command, async (uri) => {
        if (command === "yapigo.logs") return log.show();
        if (busy) return w.showWarningMessage("请等待当前 YApi 操作结束。");
        busy = true;
        try {
          log.appendLine(new Date().toISOString() + " " + command);
          return await run(ctx, command.split(".")[1], uri, log);
        } catch (e) {
          log.appendLine(command + " 失败 · 请查看通知或使用检测命令");
          w.showErrorMessage("YApiGo · " + e.message);
        } finally {
          busy = false;
        }
      }),
    );
};
