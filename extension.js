const { configureLocalization, t } = require("./dist/i18n");
const v = require("vscode"),
  path = require("path"),
  { generate } = require("./core"),
  { manager } = require("./jdk"),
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
    : t("Enter a positive integer.");
const moduleKey = key + ":modules";
async function configure(ctx, folder) {
  if (!ws.workspaceFolders) throw Error(t("Open a project folder first."));
  const modules = JSON.parse((await ctx.secrets.get(moduleKey)) || "[]");
  let old = folder
    ? modules.find((x) => x.folder === folder)?.profile || {}
    : JSON.parse((await ctx.secrets.get(key)) || "{}");
  let server = await input({
    title: t("YApiGo · Server URL (1/4)"),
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
      return t(
        "Enter an HTTP(S) base URL without a project path, credentials or query.",
      );
    },
  });
  if (!server) return;
  server = new URL(server).toString().replace(/\/+$/, "");
  if (
    server.startsWith("http:") &&
    (await w.showWarningMessage(
      t(
        "HTTP sends the token and documentation in plain text. Continue on this network?",
      ),
      { modal: true },
      t("Continue"),
    )) !== t("Continue")
  )
    return;
  let id = await input({
    title: t("YApiGo · Project ID (2/4)"),
    prompt: t("For /project/123/interface/api, enter 123."),
    value: String(old.id || ""),
    validateInput: positive,
  });
  if (!id) return;
  let prefix = await input({
    title: t("YApiGo · Path prefix (3/4, optional)"),
    prompt: t(
      "Add only the part missing from both the controller and the YApi base path.",
    ),
    value: old.prefix || "",
    validateInput: (s) =>
      s && !/^\/[\w./-]*$/.test(s)
        ? t(
            "Start with / and use letters, numbers, dots, slashes, underscores or hyphens.",
          )
        : undefined,
  });
  if (prefix === undefined) return;
  let token = await input({
    title: t("YApiGo · Project token (4/4)"),
    prompt: t("{0} · Project #{1} · YApi project settings → Token", server, id),
    password: true,
    validateInput: (value) => (!value.trim() ? t("Enter a token.") : undefined),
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
  w.showInformationMessage(t("YApi connection saved for this workspace."));
  return p;
}
async function run(ctx, cmd, uri, log, review, selection, jdk) {
  if (cmd === "selectJava") return jdk.pick();
  if (cmd === "checkJava") return jdk.resolve(true);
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
              openLabel: t("Select Module Folder"),
            })
          )?.[0];
    if (!folder) return;
    if (
      !ws.getWorkspaceFolder(folder) ||
      !((await ws.fs.stat(folder)).type & v.FileType.Directory)
    )
      throw Error(t("Select a workspace folder."));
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
      { title: t("Select a module to unlink") },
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
        title: t("YApiGo · Testing connection"),
      },
      () => testConnection(profile),
    );
    log.appendLine(t("Project and category access verified"));
    return void w.showInformationMessage(
      t(
        "Project #{0} connected. Categories found · {1}. Write access was not tested.",
        profile.id,
        n,
      ),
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
      t(
        "Connection and module links cleared. Use Snapshots to clear saved copies.",
      ),
    );
  }
  const java = await jdk.resolve();
  if (!java) return;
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
            openLabel: t("Select Java Files or Folders"),
          });
    if (!inputs) return;
    const unique = new Map();
    for (const u of inputs) {
      if (!ws.getWorkspaceFolder(u))
        throw Error(t("Select files or folders in this workspace."));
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
        throw Error(
          t("Select a smaller folder. The limit is 500 Java files per scan."),
        );
    }
    uris = [...unique.values()];
  } else uris = [uri instanceof v.Uri ? uri : editor?.document?.uri];
  if (!uris.length || !uris[0])
    throw Error(t("Open a Java controller in the workspace."));
  const groups = [],
    errors = [];
  const complete = await w.withProgress(
    {
      location: v.ProgressLocation.Notification,
      title: t("YApiGo · Parsing Java"),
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
            throw Error(t("Open a Java controller in the workspace."));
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
          if (one && !line)
            throw Error(t("Place the cursor inside an endpoint method."));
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
            t(
              "Parsed endpoints · {0} · Warnings · {1}",
              docs.length,
              warnings.length,
            ),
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
          errors.push({
            file: u.toString(),
            status: "Error",
            error: e.message,
          });
        }
      }
      return true;
    },
  );
  if (!complete) return;
  if (!groups.length && !errors.length)
    throw Error(t("No controllers or Spring routes found."));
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
  configureLocalization(v.l10n);
  const log = w.createOutputChannel("YApiGo");
  ctx.subscriptions.push(log);
  const review = createReview(ctx);
  const jdk = manager(v, log);
  let busy = false;
  for (let { command } of ctx.extension.packageJSON.contributes.commands)
    ctx.subscriptions.push(
      v.commands.registerCommand(command, async (uri, selection) => {
        if (command === "yapigo.logs") return log.show();
        if (busy)
          return void w.showWarningMessage(
            t("Wait for the current YApi operation to finish."),
          );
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
            jdk,
          );
        } catch (e) {
          log.appendLine(
            t(
              "{0} failed. Check the notification or run diagnostics.",
              command,
            ),
          );
          w.showErrorMessage("YApiGo · " + e.message);
        } finally {
          busy = false;
        }
      }),
    );
};
