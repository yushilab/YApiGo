const v = require("vscode"),
  path = require("path"),
  { generate, checkJava } = require("./core"),
  { testConnection } = require("./yapi"),
  { profileFor } = require("./sync"),
  { createReview } = require("./review");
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
const moduleKey = key + ":modules";
async function configure(ctx, folder) {
  if (!ws.workspaceFolders) throw Error("请先打开项目文件夹。");
  const modules = JSON.parse((await ctx.secrets.get(moduleKey)) || "[]");
  let old = folder
    ? modules.find((x) => x.folder === folder)?.profile || {}
    : JSON.parse((await ctx.secrets.get(key)) || "{}");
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
  if (folder)
    await ctx.secrets.store(
      moduleKey,
      JSON.stringify([
        ...modules.filter((x) => x.folder !== folder),
        { folder, profile: p },
      ]),
    );
  else await ctx.secrets.store(key, JSON.stringify(p));
  w.showInformationMessage("已保存当前工作区的 YApi 配置。上传时会读取分类。");
  return p;
}
async function run(ctx, cmd, uri, log, review, selection) {
  if (cmd === "report") return review.report();
  if (cmd === "retry") return review.retryFailed();
  const profiles = JSON.parse((await ctx.secrets.get(moduleKey)) || "[]");
  let fallback = JSON.parse((await ctx.secrets.get(key)) || "null");
  if (cmd === "snapshots")
    return review.history([fallback, ...profiles.map((x) => x.profile)]);
  if (cmd === "module") {
    const folder =
      uri instanceof v.Uri
        ? uri
        : (
            await w.showOpenDialog({
              canSelectFolders: true,
              canSelectFiles: false,
              canSelectMany: false,
              openLabel: "选择模块目录",
            })
          )?.[0];
    if (!folder) return;
    if (
      !ws.getWorkspaceFolder(folder) ||
      !((await ws.fs.stat(folder)).type & v.FileType.Directory)
    )
      throw Error("请选择工作区内的目录");
    review.reset();
    return configure(ctx, folder.toString());
  }
  if (cmd === "removeModule") {
    const x = await w.showQuickPick(
      profiles.map((m) => ({
        label: m.folder,
        description: m.profile.server + " #" + m.profile.id,
        folder: m.folder,
      })),
      { title: "选择要解除绑定的模块" },
    );
    if (!x) return;
    await ctx.secrets.store(
      moduleKey,
      JSON.stringify(profiles.filter((m) => m.folder !== x.folder)),
    );
    review.reset();
    return;
  }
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
    const available = [fallback, ...profiles.map((x) => x.profile)].filter(
      Boolean,
    );
    const profile =
      available.length > 1
        ? (
            await w.showQuickPick(
              available.map((profile) => ({
                label: profile.server + " #" + profile.id,
                profile,
              })),
            )
          )?.profile
        : available[0] || (await configure(ctx));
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

  if (cmd === "configure") {
    review.reset();
    return configure(ctx);
  }
  if (cmd === "clear") {
    await ctx.secrets.delete(key);
    await ctx.secrets.delete(moduleKey);
    review.reset();
    return void w.showInformationMessage(
      "已清除工作区默认连接和所有模块绑定。快照可在「管理本地快照」中清空。",
    );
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
  const editor = w.activeTextEditor,
    batch = cmd === "batch",
    preview = cmd.startsWith("preview");
  let uris = [];
  if (batch) {
    const inputs = selection?.length
      ? selection
      : uri instanceof v.Uri
        ? [uri]
        : await w.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: true,
            canSelectMany: true,
            openLabel: "选择 Java 文件或目录",
          });
    if (!inputs) return;
    const unique = new Map();
    for (const u of inputs) {
      if (!ws.getWorkspaceFolder(u)) throw Error("请选择工作区内的文件或目录");
      const files =
        (await ws.fs.stat(u)).type & v.FileType.Directory
          ? await ws.findFiles(
              new v.RelativePattern(u, "**/*.java"),
              "**/{target,build,.git,node_modules,.gradle}/**",
              501,
            )
          : [u];
      for (const f of files)
        if (f.path.endsWith(".java")) unique.set(f.toString(), f);
      if (unique.size > 500)
        throw Error("一次最多扫描 500 个 Java 文件，请缩小目录范围");
    }
    uris = [...unique.values()];
  } else uris = [uri instanceof v.Uri ? uri : editor?.document?.uri];
  if (!uris.length || !uris[0])
    throw Error("请打开工作区中的 Java Controller。");
  const groups = [],
    errors = [];
  const complete = await w.withProgress(
    {
      location: v.ProgressLocation.Notification,
      title: "YApiGo · 正在解析",
      cancellable: true,
    },
    async (progress, token) => {
      for (const u of uris) {
        if (token.isCancellationRequested) return false;
        try {
          const file =
            editor?.document?.uri === u
              ? editor.document
              : await ws.openTextDocument(u);
          if (file.languageId !== "java" || !ws.getWorkspaceFolder(file.uri))
            throw Error("请打开工作区中的 Java Controller。");
          const src = file.getText();
          if (
            batch &&
            !/@(?:[\w.]+\.)?(?:RestController|Controller|(?:Request|Get|Post|Patch|Delete|Put)Mapping)\b/.test(
              src,
            )
          )
            continue;
          let profile = profileFor(u.toString(), profiles, fallback);
          if (!preview && !profile) {
            fallback = profile = await configure(ctx);
            if (!profile) return false;
          }
          const one = cmd === "method" || cmd === "previewMethod";
          const line =
            one && file === editor?.document
              ? editor.selection.active.line + 1
              : null;
          if (one && !line) throw Error("请将光标放到接口方法内。");
          progress.report({ message: path.basename(file.fileName) });
          const { docs, warnings, category } = await generate(
            src,
            find,
            java,
            line,
            profile?.prefix || "",
            {
              root: ["file", "vscode-remote"].includes(file.uri?.scheme)
                ? ws.getWorkspaceFolder(file.uri)?.uri?.fsPath
                : undefined,
              file: file.fileName,
              repository: cfg.get("mavenRepository") || "",
              open: (name) =>
                ws.textDocuments.find((d) => d.fileName === name)?.getText(),
            },
          );
          log.appendLine(
            "解析完成 · 接口 " + docs.length + " · 警告 " + warnings.length,
          );
          groups.push({
            profile,
            docs,
            warnings,
            file: u.toString(),
            name:
              category ||
              path
                .basename(file.fileName, ".java")
                .replace(/Controller$/, "") ||
              "Controller",
          });
        } catch (e) {
          if (!batch) throw e;
          errors.push({ file: u.toString(), status: "异常", error: e.message });
        }
      }
      return true;
    },
  );
  if (!complete) return;
  if (!groups.length && !errors.length)
    throw Error("未发现 Controller 或 Spring 映射");
  if (!preview) return review.sync(groups, errors);
  const { docs, warnings } = groups[0];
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
              res_body: d.res_body_is_json_schema
                ? JSON.parse(d.res_body)
                : d.res_body,
            })),
          },
          null,
          2,
        ),
      }),
      { viewColumn: v.ViewColumn.Beside, preview: true },
    );
  if (preview) return show();
}
exports.activate = (ctx) => {
  const log = w.createOutputChannel("YApiGo");
  ctx.subscriptions.push(log);
  const review = createReview(ctx);
  let busy = false;
  for (let { command } of ctx.extension.packageJSON.contributes.commands)
    ctx.subscriptions.push(
      v.commands.registerCommand(command, async (uri, selection) => {
        if (command === "yapigo.logs") return log.show();
        if (busy) return w.showWarningMessage("请等待当前 YApi 操作结束。");
        busy = true;
        try {
          log.appendLine(new Date().toISOString() + " " + command);
          return await run(
            ctx,
            command.split(".")[1],
            uri,
            log,
            review,
            selection,
          );
        } catch (e) {
          log.appendLine(command + " 失败 · 请查看通知或使用检测命令");
          w.showErrorMessage("YApiGo · " + e.message);
        } finally {
          busy = false;
        }
      }),
    );
};
