const assert = require("node:assert/strict"),
  path = require("node:path"),
  http = require("node:http"),
  Module = require("node:module");
const root = process.env.INSTALLED || __dirname;
const zh = process.argv.includes("--zh-cn");
const bundle = zh && require(path.join(root, "l10n/bundle.l10n.zh-cn.json"));
function message(key, ...args) {
  return (bundle[key] ?? key).replace(/\{(\d+)\}/g, (_, i) => args[i]);
}
const { plan, prepare, inventory, execute, profileFor, view } = require(
  path.join(root, "sync"),
);
function doc(url = "/users") {
  return {
    path: url,
    method: "GET",
    title: "查询",
    req_params: [],
    req_query: [{ name: "q", required: "1", desc: "关键词" }],
    req_body_form: [],
    req_headers: [],
    req_body_type: "raw",
    req_body_other: "",
    req_body_is_json_schema: false,
    res_body_type: "json",
    res_body_is_json_schema: true,
    res_body: JSON.stringify({
      type: "object",
      properties: {
        list: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string", description: "姓名" } },
          },
        },
      },
    }),
  };
}
const old = {
  ...doc(),
  _id: 11,
  up_time: 12,
  project_id: 1,
  catid: 10,
  title: "人工标题",
  tag: ["业务"],
  markdown: "说明",
  desc: "<b>描述</b>",
  req_query: [
    { name: "q", desc: "手工", example: "ABC", required: "1", _id: 13 },
  ],
  req_headers: [{ name: "Authorization", value: "demo" }],
};
let schema = JSON.parse(old.res_body);
const field = schema.properties.list.items.properties.name;
Object.assign(field, {
  description: "保留",
  mock: { mock: "@name" },
  example: "甲",
});
old.res_body = JSON.stringify(schema, null, 2);
const changed = doc();
const modified = JSON.parse(changed.res_body);
modified.properties.count = { type: "integer" };
changed.res_body = JSON.stringify(modified);
function testPlan() {
  const saved = structuredClone(old);
  const keep = plan(doc(), old);
  assert.equal(keep.status, "Unchanged");
  assert(!keep.allowed);
  assert.equal(keep.next.title, old.title);
  assert.deepEqual(
    JSON.parse(keep.next.res_body).properties.list.items.properties.name,
    field,
  );
  assert.deepEqual(keep.next.req_query, [
    { name: "q", desc: "手工", example: "ABC", required: "1" },
  ]);
  assert.deepEqual(keep.next.req_headers, old.req_headers);
  assert.deepEqual(keep.next.tag, old.tag);
  assert.equal(keep.next.markdown, old.markdown);
  const update = plan(changed, old);
  assert.equal(update.status, "Update");
  assert.equal(update.diff[0].path, "res_body.properties.count");
  assert(update.picked);
  assert.equal(plan(changed, old, "manual").picked, false);
  assert.equal(plan(changed, old, "force").next.title, "查询");
  assert.equal(plan(changed, old, "create").allowed, false);
  assert.equal(plan(doc(), undefined, "update").allowed, false);
  assert.equal(plan(doc(), undefined, "create").picked, true);
  const risk = doc();
  risk.req_query = [];
  risk.res_body = JSON.stringify({
    type: "object",
    properties: { list: { type: "string" } },
    required: ["list"],
  });
  const risky = plan(risk, old);
  assert.equal(risky.status, "Conflict");
  assert(!risky.picked);
  assert(risky.diff.some((x) => x.kind === "Removed"));
  assert(risky.diff.some((x) => x.path.endsWith(".type")));
  assert(risky.diff.some((x) => x.path.endsWith(".required")));
  assert.throws(() => view({ ...old, res_body: "invalid" }), /Schema/);
  assert.deepEqual(old, saved);
  const profiles = [
    { folder: "file:///a", profile: 1 },
    { folder: "file:///a/b", profile: 2 },
  ];
  assert.equal(profileFor("file:///a/b/c", profiles, 3), 2);
  assert.equal(profileFor("file:///ab", profiles, 3), 3);
  console.log(
    "PASS smart merge, five modes, structural risks, longest module prefix",
  );
}
async function main() {
  testPlan();
  let current = structuredClone(old),
    writes = [],
    bad = false,
    deny = false,
    duplicate = false,
    failOne = false;
  const server = http.createServer(async (req, res) => {
    let url = new URL(req.url, "http://localhost"),
      payload = "",
      data,
      errcode = 0;
    for await (const chunk of req) payload += chunk;
    const body = payload
      ? JSON.parse(payload)
      : Object.fromEntries(url.searchParams);
    const id = Number(body.project_id);
    if (body.token !== "token" + id) errcode = 403;
    const api = url.pathname.split("/").pop();
    if (req.method === "POST") writes.push({ api, body });
    switch (api) {
      case "getCatMenu":
        data = [{ name: "用户管理", _id: 10 }];
        break;
      case "get":
        data = url.pathname.includes("project/") ? { _id: id } : current;
        break;
      case "list":
        data = {
          count: bad ? 3 : 2,
          total: 2,
          list:
            Number(body.page) === 1
              ? [
                  {
                    _id: 12,
                    path: duplicate ? "/users" : "/other",
                    method: "GET",
                  },
                ]
              : [current],
        };
        if (id !== 1) data = { count: 0, total: 0, list: [] };
        break;
      case "add_cat":
        data = { _id: 20 };
        break;
      case "add":
        if (deny || (failOne && id === 2)) errcode = 403;
        else data = { _id: 30 };
        break;
      case "up":
        data = { nModified: 1 };
        break;
      default:
        errcode = 404;
    }
    res.end(JSON.stringify({ errcode, data, errmsg: "denied " + body.token }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const p = {
      server: "http://127.0.0.1:" + server.address().port,
      id: 1,
      token: "token1",
    };
    const q = { ...p, id: 2, token: "token2" };
    const index = await inventory(p);
    bad = true;
    await assert.rejects(inventory(p), /count/);
    bad = false;
    duplicate = true;
    await assert.rejects(prepare(p, await inventory(p), changed), /Duplicate/);
    duplicate = false;
    const change = {
      ...(await prepare(p, index, changed)),
      profile: p,
      cat: { id: 10 },
    };
    const create = {
      ...plan(doc("/create")),
      profile: p,
      cat: { label: "新分类" },
    };
    const perform = (rows, snapshot = async () => {}, cancel = () => false) =>
      execute(rows, snapshot, () => {}, cancel);
    assert.equal(writes.length, 0);
    current.title = "其他人修改";
    await perform([change]);
    assert.match(change.error, /changed/);
    assert.equal(writes.length, 0);
    current = structuredClone(old);
    await perform([change], async () => {
      throw Error("snapshot failed");
    });
    assert.match(change.error, /snapshot/);
    assert.equal(writes.length, 0);
    await perform([create], undefined, () => true);
    assert.equal(writes.length, 0);
    const snapshots = [];
    await perform([change, create], async (row) => snapshots.push(row.old));
    assert.deepEqual(snapshots, [old]);
    assert.deepEqual(
      writes.map((x) => x.api),
      ["up", "add_cat", "add"],
    );
    assert.equal(writes[0].body.id, 11);
    assert.equal(writes[0].body.title, old.title);
    assert.equal(writes[2].body.catid, 20);
    deny = true;
    await perform([create, change]);
    assert.equal(change.result, "Updated");
    assert.equal(create.result, "Failed");
    assert(!create.error.includes("token1"));
    deny = false;
    console.log(
      "PASS paginated reads, duplicate and race protection, snapshot failure, cancellation, category creation, partial failure",
    );
    writes = [];
    const commands = {},
      state = new Map(),
      secrets = new Map(),
      docs = new Map(),
      views = [],
      results = [],
      actions = [],
      reviewPrompts = [],
      diffs = [];
    class Uri {
      constructor(value) {
        this.path = value;
      }
      toString() {
        return this.path;
      }
      static parse(value) {
        return new Uri(value);
      }
    }
    const folder = new Uri("file:///root"),
      a = new Uri("file:///root/a/C.java"),
      b = new Uri("file:///root/b/D.java");
    for (const file of [a, b]) {
      docs.set(file, {
        uri: file,
        fileName: file.path,
        languageId: "java",
        getText: () =>
          `/** 用户管理 */ @RestController class C { /** 查询 */ @GetMapping("/users") String list(){return null;} }`,
      });
    }
    const baseKey = "yapigo:" + JSON.stringify([folder.toString()]);
    secrets.set(baseKey, JSON.stringify(p));
    secrets.set(
      baseKey + ":modules",
      JSON.stringify([{ folder: "file:///root/b", profile: q }]),
    );
    let provider,
      inspect = true,
      history = false;
    const api = {
      l10n: zh ? { t: message } : undefined,
      Uri,
      RelativePattern: class {},
      FileType: { Directory: 2 },
      ProgressLocation: { Notification: 1 },
      commands: {
        registerCommand(k, h) {
          commands[k] = h;
        },
        executeCommand(k, left, right) {
          if (k.startsWith("yapigo.")) {
            const task = commands[k]();
            actions.push({ command: k, task });
            return task;
          }
          assert.equal(k, "vscode.diff");
          diffs.push(
            [left, right].map((u) =>
              JSON.parse(provider.provideTextDocumentContent(u)),
            ),
          );
        },
      },
      workspace: {
        workspaceFolders: [{ uri: folder }],
        getWorkspaceFolder: () => ({ uri: folder }),
        getConfiguration: () => ({ get: () => "" }),
        textDocuments: [],
        registerTextDocumentContentProvider(k, impl) {
          provider = impl;
        },
        onDidCloseTextDocument() {},
        fs: { stat: async (u) => ({ type: u === folder ? 2 : 1 }) },
        findFiles: async () => [a, b],
        openTextDocument: async (u) =>
          docs.get(u) || { content: provider.provideTextDocumentContent(u) },
      },
      window: {
        createOutputChannel: () => ({ appendLine() {} }),
        setStatusBarMessage: (message, until) =>
          reviewPrompts.push({ message, until }),
        withProgress: (options, fn) => fn({ report() {} }, {}),
        showQuickPick: (items, opts) =>
          opts?.canPickMany
            ? items
            : history && items[0] === message("View Snapshot")
              ? message("View Snapshot")
              : items[0],
        showWarningMessage: (msg, opts, accept) => {
          if (inspect) {
            inspect = false;
            return zh ? "查看差异" : "View Diff";
          }
          return accept;
        },
        showInformationMessage(msg, ...buttons) {
          if (buttons.includes(message("Continue Review")))
            return Promise.resolve(message("Continue Review"));
          if (buttons.includes(message("View Report"))) {
            const result = Promise.withResolvers();
            results.push({ ...result, buttons });
            return result.promise;
          }
        },
        showTextDocument: (d) => views.push(JSON.parse(d.content)),
        showErrorMessage: (msg) => {
          throw Error(msg);
        },
      },
    };
    const original = Module._load;
    try {
      Module._load = function (name, ...rest) {
        return name === "vscode" ? api : original.call(this, name, ...rest);
      };
      require(path.join(root, "extension")).activate({
        subscriptions: [],
        extension: { packageJSON: require(path.join(root, "package.json")) },
        workspaceState: {
          get: (k, f) => state.get(k) ?? f,
          update: (k, x) => state.set(k, x),
        },
        secrets: {
          get: (k) => secrets.get(k),
          store: (k, x) => secrets.set(k, x),
          delete: (k) => secrets.delete(k),
        },
      });
    } finally {
      Module._load = original;
    }
    async function clickResult(index, button) {
      const result = results[index];
      assert.ok(result.buttons.includes(button));
      result.resolve(button);
      await new Promise((resolve) => setImmediate(resolve));
    }
    failOne = true;
    await commands["yapigo.batch"](folder, [folder, b]);
    assert.deepEqual(
      writes.map((x) => x.api),
      ["up", "add"],
    );
    assert.equal(writes[1].body.project_id, 2);
    assert.equal(diffs.length, 1);
    assert.match(reviewPrompts[0].message, zh ? /通知中心/ : /Notifications/);
    assert.equal(await reviewPrompts[0].until, message("Continue Review"));
    assert.equal(diffs[0][0].title, "人工标题");
    await commands["yapigo.report"]();
    assert.deepEqual(
      views[0].map((r) => r.result),
      zh ? ["已更新", "失败"] : ["Updated", "Failed"],
    );
    assert(!JSON.stringify(views).includes("token2"));
    failOne = false;
    await clickResult(0, zh ? "重试失败项" : "Retry Failed");
    assert.equal(actions[0].command, "yapigo.retry");
    await actions[0].task;
    assert.deepEqual(
      writes.map((x) => x.api),
      ["up", "add", "add"],
    );
    history = true;
    await commands["yapigo.snapshots"]();
    assert.equal(views[1].title, old.title);
    api.window.showQuickPick = (items, opts) =>
      opts?.canPickMany
        ? items
        : items.find((x) => x.id === "manual") || items[0];
    api.window.showWarningMessage = (msg, opts, accept) =>
      accept === message("Sync This") ? message("Skip This") : accept;
    await commands["yapigo.batch"](folder, [a, b]);
    assert.equal(writes.length, 3);
    await clickResult(1, message("View Report"));
    assert.equal(actions.length, 1, "An old notification targeted a new sync");
    assert.equal(views.length, 2);
    console.log(
      "PASS: pending sync notifications, delayed retry and stale report",
    );
    api.window.showQuickPick = (items) => items.find((i) => i.clear);
    api.window.showWarningMessage = (msg, opts, accept) => accept;
    await commands["yapigo.snapshots"]();
    assert.equal(
      [...secrets.keys()].filter((k) => k.startsWith("yapigo.snapshot."))
        .length,
      0,
    );
    console.log(
      "PASS manual skip without writes and clearing snapshot secrets",
    );
    console.log(
      "PASS directory + multi-selection, per-module auth, diff UI, report, retry only failures and snapshot viewer",
      zh ? "(zh-cn)" : "(en)",
    );
  } finally {
    server.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
