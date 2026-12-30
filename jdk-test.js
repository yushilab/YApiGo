const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = process.env.INSTALLED || __dirname;
const {
  manager,
  versionOf,
  detect,
  probe,
  discover,
  executable,
  choose,
  userSettings,
} = require(path.join(root, "jdk"));
const { generate } = require(path.join(root, "core"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "YApiGo Java 测试 "));
const link = (home, file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(
    fs.realpathSync(home),
    file,
    process.platform === "win32" ? "junction" : "dir",
  );
};
async function main() {
  const initial = process.env.JAVA_HOME;
  const v8 = versionOf('openjdk version "1.8.0_482"');
  assert.equal(v8.major, 8);
  assert.equal(versionOf('java version "17.0.1"').major, 17);
  assert.equal(versionOf("    java.version = 21-ea").major, 21);
  assert.throws(() => versionOf("unknown"), /Unknown/);
  assert.equal(executable("relative/jdk"), undefined);
  const output = fs.readFileSync(path.join(root, "bin", "Reader.class"));
  assert.equal(output.readUInt16BE(6), 61);
  const auto = await detect({ env: process.env, roots: [] });
  const current = auto.selected;
  assert(current?.major >= 17, JSON.stringify(auto));
  const java = fs.realpathSync(current.file);
  // Windows Java shims need not reside inside a JDK. setup-java sets JAVA_HOME.
  const home =
    initial && fs.existsSync(executable(initial))
      ? initial
      : path.dirname(path.dirname(java));
  const alias = path.join(dir, "Java", "jdk-" + current.major);
  link(home, alias);
  assert.equal(
    executable('"' + alias + '"'),
    executable(path.join(alias, "bin")),
  );
  const none = await detect({ env: {}, roots: [] });
  assert.equal(none.selected, undefined);
  const sibling = await detect({
    env: { JAVA_HOME: path.join(dir, "Java", "jdk-1.8") },
    roots: [],
  });
  assert.equal(
    sibling.selected?.source,
    "Sibling of JAVA_HOME",
    JSON.stringify(sibling),
  );
  assert.match(sibling.results[0].error, /missing/);
  const invalid = await discover({
    explicit: path.join(dir, "missing"),
    env: { PATH: "." },
    roots: [],
  });
  assert.equal(invalid.length, 1);
  assert.match(invalid[0].error, /Path/);
  const ws = await discover({
    workspace: [dir],
    roots: [path.dirname(alias)],
    env: { PATH: path.join(alias, "bin") },
  });
  assert.equal(ws.length, 0);
  const redhat = path.join(dir, "extension");
  link(home, path.join(redhat, "jre", "25-linux-x86_64"));
  const bundled = await detect({ env: {}, roots: [], bundled: redhat });
  assert.equal(bundled.selected.source, "Red Hat Java");
  const listed = await discover({
    explicit: alias,
    env: { JAVA_HOME: home, PATH: path.join(home, "bin") },
    homes: [home],
    bundled: redhat,
    roots: [],
  });
  assert.equal(listed.length, 1);
  const v17 = { major: 17 },
    v21 = { major: 21 };
  assert.equal(choose([v17, v21]), v21);
  assert.equal(choose([{ major: 25, error: "missing compiler" }, v17]), v17);
  const pinned = { major: 17, source: "yapigo.javaPath" };
  assert.equal(choose([v21, pinned]), pinned);
  const settings = userSettings({
    workspace: {
      getConfiguration: () => ({
        get: () => "",
        inspect: (key) => ({
          workspaceValue: "ignore",
          globalValue:
            key === "configuration.runtimes" ? [{ path: alias }] : undefined,
        }),
      }),
    },
  });
  assert.deepEqual(settings.homes, [alias]);
  let saved,
    choice = "folder";
  const config = {
    get: () => saved,
    update: async (k, value, target) => {
      assert.equal(k, "javaPath");
      assert.equal(target, 1);
      saved = value;
    },
  };
  const api = {
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Notification: 1 },
    workspace: { getConfiguration: () => config, workspaceFolders: [] },
    window: {
      withProgress: (opts, task) => task(),
      showQuickPick: (items) => items.find((x) => x.action === choice),
      showOpenDialog: () => [{ fsPath: alias }],
      setStatusBarMessage() {},
      showInformationMessage() {},
      showWarningMessage() {},
    },
  };
  const ui = manager(api, { appendLine() {} });
  await ui.pick(none);
  assert.equal(saved, fs.realpathSync.native(executable(alias)));
  assert.equal(await ui.resolve(), saved);
  choice = "reset";
  await ui.pick(none);
  assert.equal(saved, undefined);
  // A missing runtime requires a visible decision, even with notifications muted.
  api.window.withProgress = () => none;
  let asked = false;
  api.window.showErrorMessage = (message, options, ...actions) => {
    assert.match(message, /Java not found/);
    assert.equal(options.modal, true);
    assert.ok(actions.includes("Select JDK"));
    asked = true;
    return "Select JDK";
  };
  choice = "cancel";
  assert.equal(await ui.resolve(true), undefined);
  assert.ok(asked);
  assert.equal(saved, undefined);
  assert.equal(process.env.JAVA_HOME, initial);
  console.log(
    "PASS Java " +
      current.version +
      ": bytecode 17, version parsing, sibling & bundled discovery, workspace exclusion, picker and reset",
  );
  if (process.env.YAPIGO_TEST_JDK8) {
    const env = {
      JAVA_HOME: process.env.YAPIGO_TEST_JDK8,
      PATH: path.join(process.env.YAPIGO_TEST_JDK8, "bin"),
    };
    const old = await detect({ env, roots: [] });
    assert(!old.selected);
    assert.equal(old.results[0].major, 8);
    assert.match(old.results[0].error, /Too old/);
    const mixed = await detect({
      env,
      roots: [],
      bundled: process.env.YAPIGO_TEST_REDHAT || redhat,
    });
    assert.equal(mixed.selected.source, "Red Hat Java");
    const response = await generate(
      'class X { @GetMapping("/ok") String ok(){return null;} }',
      async () => [],
      mixed.selected.file,
    );
    assert.equal(response.docs[0].path, "/ok");
    console.log(
      "PASS real JDK 8 fallback to bundled Java " +
        mixed.selected.version +
        " and controller preview",
    );
  }
  if (process.env.YAPIGO_TEST_MINI) {
    const result = await probe({
      file: executable(process.env.YAPIGO_TEST_MINI),
    });
    assert.match(result.error, /jdk.compiler/);
    console.log("PASS compiler-less runtime rejected");
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() =>
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  );
