const { t } = require("./dist/i18n");
// Discover on the extension host. Never invoke a shell or read executable
// paths from project files or workspace-level Java settings.
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const execFile = require("node:util").promisify(
  require("node:child_process").execFile,
);
const { checkJava } = require("./core");
const exe = process.platform === "win32" ? "java.exe" : "java";
const statusDurationMs = 6000;
const clean = (s) =>
  typeof s === "string" ? s.trim().replace(/^"(.*)"$/, "$1") : "";
function executable(input) {
  const value = clean(input);
  if (!path.isAbsolute(value)) return;
  const base = path.basename(value).toLowerCase();
  if (base === exe) return path.normalize(value);
  return path.join(value, base === "bin" ? "" : "bin", exe);
}
function userSettings(v) {
  const config = v.workspace.getConfiguration("java");
  const get = (key) => config.inspect?.(key)?.globalValue;
  const runtimes = get("configuration.runtimes");
  const homes = [get("jdt.ls.java.home"), get("home")];
  if (Array.isArray(runtimes)) homes.push(...runtimes.map((x) => x?.path));
  const redhat = v.extensions?.getExtension("redhat.java");
  return {
    explicit: v.workspace.getConfiguration("yapigo").get("javaPath"),
    homes: homes.filter(Boolean),
    bundled: redhat?.extensionPath,
  };
}
function systemRoots(env, home, platform = process.platform) {
  const roots = [
    path.join(home, ".jdks"),
    path.join(home, ".sdkman", "candidates", "java"),
    path.join(home, ".asdf", "installs", "java"),
  ];
  if (platform === "win32") {
    for (const base of [
      env.ProgramFiles,
      env.ProgramW6432,
      env["ProgramFiles(x86)"],
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"),
    ].filter(Boolean)) {
      for (const dir of [
        "Java",
        "Eclipse Adoptium",
        "AdoptOpenJDK",
        "Microsoft",
        "Amazon Corretto",
        "Zulu",
        "BellSoft",
        "Semeru",
      ])
        roots.push(path.join(base, dir));
    }
    roots.push(
      path.join(home, "AppData", "Java"),
      path.join(home, "scoop", "apps", "openjdk"),
    );
  } else if (platform === "darwin") {
    roots.push(
      "/Library/Java/JavaVirtualMachines",
      path.join(home, "Library/Java/JavaVirtualMachines"),
      "/opt/homebrew/opt",
      "/usr/local/opt",
    );
  } else
    roots.push("/usr/lib/jvm", "/usr/java", "/usr/local/java", "/opt/java");
  return roots;
}
async function discover({
  explicit,
  homes = [],
  bundled,
  env = process.env,
  roots = systemRoots(env, os.homedir()),
  workspace = [],
} = {}) {
  const found = [],
    seen = new Set();
  const key = (x) => (process.platform === "win32" ? x.toLowerCase() : x);
  const insideWorkspace = (file) =>
    workspace.some((root) => {
      const relative = path.relative(root, file);
      return (
        !relative ||
        (!path.isAbsolute(relative) &&
          relative !== ".." &&
          !relative.startsWith(".." + path.sep))
      );
    });
  async function add(input, source, automatic = false) {
    const file = executable(input);
    if (automatic && process.platform === "darwin" && file === "/usr/bin/java")
      return;
    if (!file) {
      if (clean(input) && !automatic)
        found.push({
          file: clean(input),
          source,
          error: t("Enter an absolute path."),
        });
      return;
    }
    let real;
    try {
      real = await fs.realpath(file);
      if (automatic && (insideWorkspace(file) || insideWorkspace(real))) return;
      if (!(await fs.stat(real)).isFile()) throw Error();
    } catch {
      if (!automatic)
        found.push({ file, source, error: t("Path missing or inaccessible") });
      return;
    }
    if (seen.has(key(real))) return;
    seen.add(key(real));
    found.push({ file, source });
  }
  await add(explicit, "yapigo.javaPath");
  await add(env.JAVA_HOME, "JAVA_HOME");
  await add(env.JDK_HOME, "JDK_HOME");
  for (const home of homes) await add(home, "Java user settings");
  for (const dir of (env.PATH || env.Path || "").split(path.delimiter)) {
    if (path.isAbsolute(clean(dir)))
      await add(path.join(clean(dir), exe), "PATH", true);
  }
  async function scan(dir, source, nested = false) {
    if (!dir || !path.isAbsolute(dir)) return;
    const items = await fs
      .readdir(dir, { withFileTypes: true })
      .catch(() => []);
    for (const item of items
      .filter((x) => x.isDirectory() || x.isSymbolicLink())
      .sort((a, b) =>
        b.name.localeCompare(a.name, undefined, { numeric: true }),
      )
      .slice(0, 80)) {
      let home = path.join(dir, item.name);
      if (process.platform === "darwin") {
        if (item.name.startsWith("openjdk"))
          home = path.join(home, "libexec", "openjdk.jdk");
        await add(path.join(home, "Contents", "Home"), source, true);
      }
      // Avoid executing unrelated bin/java files alongside a configured home.
      if (
        nested &&
        (!/jdk|java|corretto|temurin|zulu|graal|liberica|^\d/i.test(
          item.name,
        ) ||
          !(await fs.stat(path.join(home, "release")).then(
            (x) => x.isFile(),
            () => false,
          )))
      )
        continue;
      await add(home, source, true);
    }
  }
  if (bundled) {
    const jre = path.join(bundled, "jre");
    await add(jre, "Red Hat Java", true);
    await scan(jre, "Red Hat Java");
  }
  const base = clean(env.JAVA_HOME);
  if (
    path.isAbsolute(base) &&
    /^(java|jdks?|\.jdks|jvm|corretto|amazon corretto|eclipse adoptium)$/i.test(
      path.basename(path.dirname(base)),
    )
  )
    await scan(path.dirname(base), "Sibling of JAVA_HOME", true);
  for (const dir of new Set(roots))
    await scan(dir, "Installation folder", true);
  return found;
}
function versionOf(text) {
  const version =
    text.match(/^\s*java\.version\s*=\s*(\S+)/m)?.[1] ||
    text.match(/(?:openjdk|java) version "([^"]+)"/i)?.[1];
  const major = Number(version?.match(/^(?:1\.)?(\d+)/)?.[1]);
  if (!major) throw Error(t("Unknown Java version"));
  return { version, major };
}
async function output(file, args) {
  try {
    const { stdout, stderr } = await execFile(file, args, {
      cwd: __dirname,
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 256 * 1024,
    });
    return stdout + "\n" + stderr;
  } catch (e) {
    throw Error(
      e.killed
        ? t("Java startup timed out")
        : e.code === "EACCES"
          ? t("Permission denied")
          : e.code === "ENOENT"
            ? t("Java executable not found")
            : t(
                "Java startup failed. Check your installation and JVM options.",
              ),
    );
  }
}
async function probe(item) {
  const result = { ...item };
  if (item.error) return result;
  try {
    // Resolve junctions before launching java.exe. Some JVM launchers
    // look for their DLLs relative to the alias instead of the JDK.
    result.file = await fs.realpath(item.file);
    Object.assign(
      result,
      versionOf(
        await output(result.file, ["-XshowSettings:properties", "-version"]),
      ),
    );
    if (result.major < 17) throw Error(t("Too old. JDK 17+ required."));
    const modules = await output(result.file, ["--list-modules"]);
    if (!/^jdk\.compiler(?:@|\s|$)/m.test(modules))
      throw Error(t("Missing jdk.compiler. Use a full JDK."));
    if (!/^jdk\.zipfs(?:@|\s|$)/m.test(modules))
      throw Error(t("Missing jdk.zipfs. Cannot read JARs."));
    await checkJava(result.file);
  } catch (e) {
    result.error = e.message;
  }
  return result;
}
function choose(results) {
  const good = results.filter((r) => !r.error);
  return (
    good.find((r) => r.source === "yapigo.javaPath") ||
    good.find((r) => r.major >= 21) ||
    good.sort((a, b) => b.major - a.major)[0]
  );
}
async function detect(options, all = false) {
  const items = await discover(options),
    results = [];
  for (const item of items) {
    const result = await probe(item);
    results.push(result);
    if (
      !all &&
      !result.error &&
      (result.major >= 21 || result.source === "yapigo.javaPath")
    )
      break;
  }
  return { results, selected: choose(results) };
}
const describe = (r) =>
  t(r.source) +
  " · " +
  (r.version ? "Java " + r.version + " · " : "") +
  (r.error || t("Ready")) +
  " · " +
  r.file;
function manager(v, log) {
  const w = v.window,
    ws = v.workspace;
  function notify(summary, detail = "") {
    const message = "YApiGo · " + summary;
    log.appendLine(message + detail);
    w.setStatusBarMessage(message, statusDurationMs);
    // VS Code can leave a muted notification pending in the notification center.
    void w.showInformationMessage(message + detail);
  }
  let cache;
  const options = () => ({
    ...userSettings(v),
    workspace: (ws.workspaceFolders || [])
      .map((x) => x.uri.fsPath)
      .filter(Boolean),
  });
  async function inspect(all) {
    const opts = options(),
      signature = JSON.stringify(opts);
    if (
      !all &&
      cache?.signature === signature &&
      Date.now() - cache.time < 300000 &&
      (await fs.access(cache.selected.file).then(
        () => true,
        () => false,
      ))
    )
      return cache;
    const result = await w.withProgress(
      {
        location: v.ProgressLocation.Notification,
        title: t("YApiGo · Checking Java and the parser"),
      },
      () => detect(opts, all),
    );
    for (const r of result.results) log.appendLine("JDK · " + describe(r));
    cache = result.selected
      ? { ...result, signature, time: Date.now() }
      : undefined;
    return result;
  }
  async function pick(scan) {
    const { results, selected } = scan || (await inspect(true));
    const entries = results
      .filter((x) => !x.error)
      .map((x) => ({
        label: (x === selected ? "$(check) " : "") + "JDK " + x.version,
        description: t(x.source),
        detail: x.file,
        jdk: x,
      }));
    const choice = await w.showQuickPick(
      [
        ...entries,
        { label: t("Browse JDK Folder…"), action: "folder" },
        { label: t("Browse Java Executable…"), action: "file" },
        { label: t("Use Auto-Detection"), action: "reset" },
        { label: t("Show Logs"), action: "logs" },
      ],
      {
        title: t("YApiGo · Select JDK"),
        placeHolder: t("Only changes YApiGo settings. JDK 21+ recommended."),
      },
    );
    if (!choice) return;
    if (choice.action === "logs") {
      log.show();
      return;
    }
    let jdk = choice.jdk;
    if (["file", "folder"].includes(choice.action)) {
      const uri = (
        await w.showOpenDialog({
          canSelectFolders: choice.action === "folder",
          canSelectFiles: choice.action === "file",
          canSelectMany: false,
          openLabel: t("Select JDK"),
        })
      )?.[0];
      if (!uri) return;
      if (
        choice.action === "file" &&
        path.basename(uri.fsPath).toLowerCase() !== exe
      )
        throw Error(t("Select {0}", exe));
      let home = uri.fsPath;
      if (process.platform === "darwin" && home.endsWith(".jdk"))
        home = path.join(home, "Contents", "Home");
      const file = executable(home);
      if (!file)
        throw Error(t("Choose an absolute JDK path on the extension host."));
      jdk = await probe({ source: "Manual selection", file });
      if (jdk.error) throw Error(describe(jdk));
    }
    await ws
      .getConfiguration("yapigo")
      .update("javaPath", jdk?.file, v.ConfigurationTarget.Global);
    cache = undefined;
    if (jdk) notify(t("Selected JDK {0}", jdk.version), " · " + jdk.file);
    else notify(t("Auto-detection enabled."));
    return jdk;
  }
  async function resolve(check = false) {
    const scan = await inspect(check);
    let jdk = scan.selected;
    if (!jdk) {
      const reason =
        scan.results
          .slice(0, 3)
          .map((x) => t(x.source) + " " + (x.version || "") + " " + x.error)
          .join(" · ") || t("Java not found");
      const answer = await w.showErrorMessage(
        t(
          "YApiGo · {0} Use JDK 17+ (21+ recommended). You can keep your old Java installation.",
          reason,
        ),
        { modal: true },
        t("Select JDK"),
        t("Show Logs"),
      );
      if (answer === t("Show Logs")) log.show();
      if (answer === t("Select JDK")) jdk = await pick(scan);
    } else {
      const failed = scan.results.find(
        (r) => r.source === "yapigo.javaPath" && r.error,
      );
      if (failed && !scan.reported) {
        scan.reported = true;
        if (cache) cache.reported = true;
        w.showWarningMessage(
          t(
            "YApiGo · Configured Java {0} {1} Using {2}",
            failed.version || "",
            failed.error,
            jdk.file,
          ),
        );
      }
      if (check) {
        const skipped = scan.results.find(
          (x) => x.error && ["JAVA_HOME", "PATH"].includes(x.source),
        );
        notify(
          t("JDK {0} verified", jdk.version),
          " · " +
            t(jdk.source) +
            " · " +
            jdk.file +
            (skipped
              ? t(
                  ". Skipped {0} {1} {2}",
                  skipped.source,
                  skipped.version || "",
                  skipped.error,
                )
              : ""),
        );
      }
    }
    return jdk?.file;
  }
  return { resolve, pick };
}
module.exports = {
  manager,
  discover,
  probe,
  detect,
  versionOf,
  choose,
  executable,
  userSettings,
  systemRoots,
};
