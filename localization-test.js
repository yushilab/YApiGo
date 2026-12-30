const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const root = process.env.INSTALLED || __dirname;
const { generate } = require(path.join(root, "core"));
const manifest = require(path.join(root, "package.json"));
const english = require(path.join(root, "package.nls.json"));
const { commands, menus, configuration } = manifest.contributes;
const references = [
  manifest.description,
  ...commands.map((c) => c.title),
  ...Object.values(configuration.properties).map((p) => p.description),
];
assert.deepEqual(
  references.sort(),
  Object.keys(english)
    .map((k) => "%" + k + "%")
    .sort(),
);

// Include status values and diagnostics passed to the translator dynamically.
const keys = new Set([
  "New",
  "Update",
  "Unchanged",
  "Conflict",
  "Error",
  "Removed",
  "Changed",
  "Created",
  "Updated",
  "Failed",
  "Skipped",
  "Canceled",
  "Java user settings",
  "Sibling of JAVA_HOME",
  "Installation folder",
  "Manual selection",
  "Skipped unreadable Maven POMs.",
  "Skipped damaged source JARs.",
  "Maven dependency limit reached. Some dependencies were skipped.",
]);
for (const file of [
  "extension.js",
  "review.js",
  "core.js",
  "spring.ts",
  "sync.js",
  "jdk.js",
  "yapi.js",
]) {
  const source = fs.readFileSync(path.join(__dirname, file), "utf8");
  for (const m of source.matchAll(/\b(?:t|translate)\(\s*("(?:[^"\\]|\\.)*")/g))
    keys.add(JSON.parse(m[1]));
}
const placeholders = (text) => (text.match(/\{\d+\}/g) || []).sort();
const handlers = {};
const api = {
  commands: { registerCommand: (name, fn) => (handlers[name] = fn) },
  workspace: {
    workspaceFolders: [{ uri: "file:///demo" }],
    registerTextDocumentContentProvider() {},
    onDidCloseTextDocument() {},
    getConfiguration: () => ({ get: () => "" }),
  },
  ProgressLocation: { Notification: 1 },
  window: { createOutputChannel: () => ({ appendLine() {} }) },
};
const original = Module._load;
let extension;
try {
  Module._load = function (name, ...args) {
    return name === "vscode" ? api : original.call(this, name, ...args);
  };
  extension = require(path.join(root, "extension"));
} finally {
  Module._load = original;
}

async function check(locale, preview, next, verified) {
  const labels = locale
    ? require(path.join(root, "package.nls." + locale + ".json"))
    : english;
  const bundle =
    locale &&
    require(path.join(root, manifest.l10n, "bundle.l10n." + locale + ".json"));
  assert.equal(labels["yapigo.previewMethod.title"], "YApiGo: " + preview);
  for (const { command } of Object.values(menus).flat()) {
    const entry = commands.find((c) => c.command === command);
    assert.ok(entry, command);
    const title = labels[entry.title.slice(1, -1)];
    assert.match(title, /^YApiGo: (?!YApiGo: )\S/u, command);
    // The Command Palette prepends the category to the full title.
    assert.equal(entry.category, undefined, command);
  }
  assert.deepEqual(Object.keys(labels).sort(), Object.keys(english).sort());
  if (locale) {
    for (const text of Object.values(labels))
      assert.match(text, /\p{Script=Han}/u);
    for (const key of keys) {
      assert.ok(bundle[key], locale + " missing " + key);
      assert.match(bundle[key], /\p{Script=Han}/u, key);
      assert.deepEqual(placeholders(bundle[key]), placeholders(key), key);
    }
  }
  const translate = (key, ...args) =>
    (bundle?.[key] ?? key).replace(/\{(\d+)\}/g, (_, i) => args[i]);
  api.l10n = locale ? { t: translate } : undefined;
  const secrets = new Map();
  extension.activate({
    extension: { packageJSON: manifest },
    subscriptions: [],
    secrets: {
      get: (key) => secrets.get(key),
      store: (key, value) => secrets.set(key, value),
    },
  });
  const inputs = ["http://example.invalid", "42", "", "test-secret"];
  const notices = [];
  const selected = {
    file: "demo/bin/java",
    source: "JAVA_HOME",
    version: "21",
  };
  let opened = false;
  Object.assign(api.window, {
    showInputBox(opts) {
      if (inputs.length === 4)
        assert.equal(opts.title, translate("YApiGo · Server URL (1/4)"));
      if (inputs.length === 3)
        assert.equal(
          opts.validateInput("0"),
          translate("Enter a positive integer."),
        );
      if (inputs.length === 1) assert.ok(opts.password);
      return inputs.shift();
    },
    showWarningMessage(msg, opts, action) {
      assert.equal(action, next);
      return next;
    },
    showInformationMessage: (msg) => notices.push(msg),
    setStatusBarMessage() {},
    withProgress: () => ({ selected, results: [selected] }),
    showQuickPick(items, opts) {
      assert.equal(opts.title, translate("YApiGo · Select JDK"));
      assert.equal(
        items.find((item) => item.action === "reset").label,
        translate("Use Auto-Detection"),
      );
      opened = true;
    },
    showErrorMessage(msg) {
      throw Error(msg);
    },
  });
  const profile = await handlers["yapigo.configure"]();
  assert.equal(profile.id, 42);
  assert.equal(
    notices[0],
    translate("YApi connection saved for this workspace."),
  );
  assert.equal(await handlers["yapigo.checkJava"](), selected.file);
  await handlers["yapigo.selectJava"]();
  assert.ok(opened);
  assert.ok(notices[1].includes(verified));
  assert.ok(!notices.join().includes(profile.token));
  const { docs, warnings } = await generate(
    '@RestController class Demo { @GetMapping("/demo") String list(){return null;} }',
    async () => [],
  );
  assert.deepEqual(warnings, [
    translate("{0} has no description. Using the method name.", "list"),
  ]);
  console.log(
    "PASS localization",
    locale || "en",
    "commands, wizard, JDK actions and preview",
  );
  return docs;
}
async function run() {
  const simplified = await check(
    "zh-cn",
    "预览当前接口",
    "继续",
    "JDK 21 验证通过",
  );
  const traditional = await check(
    "zh-tw",
    "預覽目前的介面",
    "繼續",
    "JDK 21 驗證通過",
  );
  const fallback = await check(
    undefined,
    "Preview Endpoint",
    "Continue",
    "JDK 21 verified",
  );
  assert.deepEqual(simplified, fallback);
  assert.deepEqual(traditional, fallback);
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
