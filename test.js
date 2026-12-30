const assert = require("node:assert/strict"),
  http = require("http"),
  path = require("path"),
  fs = require("fs");
const dir = process.env.INSTALLED || __dirname;
const { generate } = require(path.join(dir, "core")),
  { categories, upload } = require(path.join(dir, "yapi"));
let src =
  'package demo;\nimport com.baomidou.mybatisplus.extension.plugins.pagination.Page;\n@RestController @RequestMapping("/user")\nclass UserController {\n/** 查询用户\n * @param id 编号\n */\n@GetMapping("/{id}")\npublic ResponseEntity<Result<User>> detail(@PathVariable Long id,@RequestParam(required=false) String key){return null;}\n/** 创建用户 */\n@PostMapping(path="/create")\npublic Result<Page<User>> create(@Valid @RequestBody Form f){return null;}\n}';
const samples = {
  Result: "package demo; class Result<T>{ int code; T data; }",
  User: "package demo; @Data class User extends Base { /** 用户姓名 */ String name; @JsonIgnore String password; List<Role> roles; }",
  Base: "package demo; class Base {Long id;}",
  Role: "package demo; enum Role { ADMIN, USER }",
  Form: "package demo; record Form(@NotBlank String name, List<User> users) {}",
};
let find = async (name) => (samples[name] ? [samples[name]] : []);
async function checkNotifications(api, handlers, logs) {
  const w = api.window;
  const previous = { ...w };
  const notices = [],
    statuses = [],
    writes = [];
  const muted = new Promise(() => {});
  const show = (message) => {
    notices.push(message);
    return muted;
  };
  w.showInformationMessage = w.showWarningMessage = show;
  w.setStatusBarMessage = (message) => statuses.push(message);
  const config = api.workspace.getConfiguration;
  api.workspace.getConfiguration = (section) => ({
    ...config(section),
    update: (key, value) => writes.push([section, key, value]),
  });
  const timer = setTimeout(() => {
    throw Error(
      "A command stalled with notifications muted: " + notices.at(-1),
    );
  }, 60000);
  try {
    const check = handlers["yapigo.checkJava"]();
    // Start in the same turn, while the real parser check is still running.
    await handlers["yapigo.selectJava"]();
    assert.match(notices[0], /Wait for the current/);
    assert.equal(writes.length, 0);
    const file = await check;
    assert.ok(path.isAbsolute(file));
    assert.match(notices.at(-1), /verified/);
    w.showQuickPick = (items) => items.find((item) => item.jdk?.file === file);
    await handlers["yapigo.selectJava"]();
    assert.match(notices.at(-1), /Selected JDK/);
    w.showQuickPick = (items) => items.find((item) => item.action === "reset");
    await handlers["yapigo.selectJava"]();
    assert.match(notices.at(-1), /Auto-detection/);
    assert.deepEqual(writes, [
      ["yapigo", "javaPath", file],
      ["yapigo", "javaPath", undefined],
    ]);
    assert.ok(statuses.some((s) => /JDK .*verified/.test(s)));
    assert.ok(logs.some((s) => s.includes("verified") && s.includes(file)));
    await handlers["yapigo.report"]();
    assert.match(notices.at(-1), /No sync report/);
    await handlers["yapigo.retry"]();
    assert.match(notices.at(-1), /No failed writes/);
    console.log(
      "PASS: muted notifications release commands, active checks stay exclusive",
    );
  } finally {
    clearTimeout(timer);
    api.workspace.getConfiguration = config;
    Object.assign(w, previous);
  }
}
async function main() {
  let { docs, warnings } = await generate(src, find);
  assert.equal(docs.length, 2);
  let [get, post] = docs;
  assert.equal(get.path, "/user/{id}");
  assert.equal(get.title, "查询用户");
  assert.equal(get.req_params[0].desc, "编号");
  assert.equal(get.req_query[0].required, "0");
  let user = JSON.parse(get.res_body).properties.data.properties;
  assert.equal(user.name.description, "用户姓名");
  assert(!user.password);
  assert.equal(user.id.type, "integer");
  assert.deepEqual(user.roles.items.enum, ["ADMIN", "USER"]);
  assert.equal(post.method, "POST");
  assert.equal(post.path, "/user/create");
  assert.deepEqual(JSON.parse(post.req_body_other).required, ["name"]);
  assert.equal(
    JSON.parse(post.res_body).properties.data.properties.records.items
      .properties.name.type,
    "string",
  );
  assert.equal(warnings.length, 1);
  for (let line of [10, 11, 12])
    assert.deepEqual((await generate(src, find, "java", line)).docs, [post]);
  await assert.rejects(generate(src, find, "java", 3), /cursor/);
  await assert.rejects(
    generate(src.replace('"/create"', "OTHER.URL"), find),
    /path constant/,
  );
  let sample =
    'class X { @RequestMapping(path={"/a","/b"}, method={RequestMethod.GET,RequestMethod.POST}) String test(@RequestHeader("abc") String token){return null;} }';
  let many = await generate(sample, find, "java", null, "/api");
  assert.equal(many.docs.length, 4);
  assert.equal(many.docs[0].path, "/api/a");
  assert.equal(many.docs[0].req_headers[0].name, "abc");
  let missing = await generate(
    'class C{@GetMapping("/list") SDK f(){return null;}}',
    find,
  );
  assert.match(missing.warnings.join(" "), /SDK/);
  let saved = new Map(),
    calls = 0;
  let s = http.createServer(async (req, res) => {
    let u = new URL(req.url, "http://localhost");
    let data = [],
      errcode = 0;
    if (req.method === "GET") {
      if (u.pathname === "/api/project/get") {
        res.end(JSON.stringify({ errcode: 0, data: { _id: 1 } }));
        return;
      }
      if (u.pathname === "/api/interface/list") {
        res.end(
          JSON.stringify({
            errcode: 0,
            data: { count: 0, total: 0, list: [] },
          }),
        );
        return;
      }
      assert.equal(u.pathname, "/api/interface/getCatMenu");
      assert.equal(u.searchParams.get("token"), "mock");
      data = [{ _id: 6, name: "用户" }];
    } else {
      assert.ok(
        ["/api/interface/save", "/api/interface/add"].includes(u.pathname),
      );
      let body = "";
      for await (let b of req) body += b;
      let d = JSON.parse(body);
      assert.equal(d.project_id, 1);
      assert.equal(d.catid, 6);
      calls++;
      if (d.token !== "mock") errcode = 400;
      else {
        saved.set(d.method + d.path, d);
        data = [{ _id: 42 }];
      }
    }
    res.end(JSON.stringify({ errcode, data, errmsg: "denied" }));
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  try {
    let p = {
      server: "http://127.0.0.1:" + s.address().port,
      token: "mock",
      id: 1,
    };
    assert.equal((await categories(p))[0].id, 6);
    assert.equal(await upload(p, 6, [get]), 1);
    assert.equal(await upload(p, 6, [{ ...get, title: "Update" }, post]), 2);
    assert.equal(saved.size, 2);
    assert.equal(saved.get("GET/user/{id}").title, "Update");
    await assert.rejects(upload({ ...p, token: "bad" }, 6, docs), /denied/);
    assert.equal(calls, 4);
    const logs = [],
      opened = [];
    const handlers = {},
      Uri = class {},
      file = {
        uri: new Uri(),
        languageId: "java",
        fileName: "UserController.java",
        getText: () => src,
      };
    let previews = [],
      confirm = true;
    const api = {
      Uri: Object.assign(Uri, { parse: (s) => s }),
      ConfigurationTarget: { Global: 1 },
      env: { openExternal: (s) => opened.push(s) },
      ViewColumn: { Beside: 2 },
      ProgressLocation: { Notification: 15 },
      workspace: {
        registerTextDocumentContentProvider() {},
        onDidCloseTextDocument() {},
        workspaceFolders: [{ uri: "root" }],
        getWorkspaceFolder: () => true,
        getConfiguration: () => ({ get: () => "" }),
        findFiles: async (pattern) => {
          let n = pattern.split("/").pop().split(".")[0];
          return samples[n] ? [n] : [];
        },
        fs: { readFile: (n) => Buffer.from(samples[n]) },
        textDocuments: [],
        openTextDocument: async (x) => (x === file.uri ? file : x),
      },
      commands: {
        registerCommand: (k, f) => {
          handlers[k] = f;
        },
      },
      window: {
        createOutputChannel: () => ({
          appendLine: (s) => logs.push(s),
          show: () => {},
        }),
        activeTextEditor: {
          document: file,
          selection: { active: { line: 11 } },
        },
        withProgress: (opts, fn) => fn({ report() {} }, {}),
        showInformationMessage: (msg, ...choices) =>
          choices.includes("Open Endpoint") ? "Open Endpoint" : undefined,
        showWarningMessage: (message, opts, accept) =>
          confirm ? accept : undefined,
        showQuickPick: (xs, opts) => (opts?.canPickMany ? xs : xs[0]),
        showTextDocument: (d) => previews.push(JSON.parse(d.content)),
        showErrorMessage: (msg) => {
          throw Error(msg);
        },
      },
    };
    const Module = require("module"),
      load = Module._load;
    Module._load = function (name, ...args) {
      return name === "vscode" ? api : load.call(this, name, ...args);
    };
    try {
      require(path.join(dir, "extension")).activate({
        subscriptions: [],
        extension: {
          packageJSON: JSON.parse(
            fs.readFileSync(path.join(dir, "package.json")),
          ),
        },
        workspaceState: { get() {}, update() {} },
        secrets: {
          get: async (key) =>
            key.endsWith(":modules") ? undefined : JSON.stringify(p),
        },
      });
    } finally {
      Module._load = load;
    }
    assert.equal(Object.keys(handlers).length, 16);
    await checkNotifications(api, handlers, logs);
    await handlers["yapigo.testConnection"]();
    await handlers["yapigo.logs"]();
    await handlers["yapigo.previewMethod"]();
    assert.equal(previews[0].interfaces[0].path, "/user/create");
    assert.equal(calls, 4);
    await handlers["yapigo.method"]();
    assert.equal(calls, 5);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(opened, [p.server + "/project/1/interface/api/42"]);
    await handlers["yapigo.controller"](file.uri);
    assert.equal(calls, 7);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(opened.length, 2);
    assert.ok(logs.some((s) => s.includes("JDK")));
    assert.ok(
      logs.every(
        (s) =>
          !s.includes(p.token) &&
          !s.includes(p.server) &&
          !s.includes("/user/"),
      ),
    );
    confirm = false;
    await handlers["yapigo.controller"]();
    assert.equal(calls, 7);
    console.log(
      "PASS: commands, preview, single method, explorer Controller, cancel before upload",
    );
    assert.equal(
      await upload(
        p,
        6,
        docs,
        () => {},
        () => true,
      ),
      0,
    );
    console.log(
      "PASS: JDK parser, cursor, Controller, generics, Page, DTO, routes, mock YApi create/update/error/cancel",
    );
  } finally {
    s.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
