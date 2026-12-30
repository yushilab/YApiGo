const { t } = require("./dist/i18n");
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
const modes = () =>
  [
    [
      "smart",
      t("Smart Merge"),
      t("Keep titles, descriptions, examples, mocks and custom headers"),
    ],
    ["create", t("Create Only"), t("Skip existing routes")],
    ["update", t("Update Only"), t("Skip new and unchanged routes")],
    ["manual", t("Manual"), t("Confirm each endpoint before merging")],
    [
      "force",
      t("Overwrite"),
      t(
        "Replace titles, parameters and schemas. Keep endpoint descriptions and tags.",
      ),
    ],
  ].map(([id, label, description]) => ({ id, label, description }));
const label = (p) => p.server + " · #" + p.id;
const historyKey = "yapigo.history";
const synced = (row) => row.result === "Updated" || row.result === "Created";
const memKey = (p, file) => "yapigo.cat." + JSON.stringify([target(p), file]);
const byName = (x) =>
  String(x || "")
    .trim()
    .slice(0, 80);
function createReview(ctx) {
  const buffers = new Map();
  let last = [],
    failures = [],
    revision = 0;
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
      [...list, { label: t("Clear All Snapshots"), clear: true }],
      { title: t("YApiGo · Snapshots (last 30)") },
    );
    if (!pick) return;
    if (pick.clear) {
      if (
        (await w.showWarningMessage(
          t("Clear all snapshots for this workspace?"),
          { modal: true },
          t("Clear"),
        )) !== t("Clear")
      )
        return;
      for (const entry of entries) await ctx.secrets.delete(entry.key);
      return ctx.workspaceState.update(historyKey, []);
    }
    const p = profiles.find((x) => x && target(x) === pick.project);
    const action = await w.showQuickPick([
      t("View Snapshot"),
      ...(p ? [t("Compare with Remote")] : []),
      ...(list.some(
        (x) =>
          x !== pick &&
          x.project === pick.project &&
          x.old._id === pick.old._id,
      )
        ? [t("Compare with Snapshot")]
        : []),
    ]);
    if (action === t("View Snapshot")) return show("snapshot", pick.old);
    if (action === t("Compare with Remote"))
      return compare(
        view(pick.old),
        view(await detail(p, pick.old, pick.old._id)),
        t("Snapshot ↔ Remote"),
      );
    if (action === t("Compare with Snapshot")) {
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
      [...choices, { label: t("New Category…"), create: true }],
      {
        title: label(p) + " · " + group.name,
        placeHolder: match
          ? t(
              "Suggested · {0}. Select another category to change it.",
              match.label,
            )
          : t(
              "Choose a category for new endpoints. Existing endpoints keep their category.",
            ),
      },
    );
    if (!item) return;
    if (!item.create) return item;
    const name = byName(
      await w.showInputBox({
        title: t("Category name · Created after confirmation"),
        value: group.name,
        validateInput: (s) =>
          !s.trim() || s.length > 80 || /[<>\r\n]/.test(s)
            ? t("Enter 1–80 characters without angle brackets or line breaks.")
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
    const summary = ["New", "Update", "Unchanged", "Conflict", "Error"]
      .map((s) => t(s) + " " + rows.filter((x) => x.status === s).length)
      .join(" · ");
    if (!possible.length) {
      void w.showInformationMessage(t("{0} · Nothing to sync", summary));
      await report(rows);
      return;
    }
    let selected = possible.filter((x) => x.picked && !x.warnings.length);
    while (true) {
      const picks = await w.showQuickPick(
        possible.map((row) => ({
          label:
            "[" + t(row.status) + "] " + route(row.doc) + "  " + row.doc.title,
          description:
            label(row.profile) +
            " · " +
            row.cat.label +
            (row.cat.id ? "" : t(" (new)")),
          detail:
            [
              ...row.warnings.map((s) => "⚠ " + s),
              ...row.diff.map((d) => t(d.kind) + " " + d.path),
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
          placeHolder: t(
            "Space to select, Enter to review. Select conflicts and warnings explicitly.",
          ),
        },
      );
      if (!picks?.length) return;
      selected = picks.map((x) => x.row);
      const dangerous =
        mode.id === "force" ||
        selected.some((x) => x.status === "Conflict" || x.warnings.length);
      const accept = dangerous ? t("Sync Anyway") : t("Sync");
      const detail = selected
        .map((r) =>
          [
            label(r.profile) +
              " · " +
              r.cat.label +
              (r.cat.id ? " #" + r.cat.id : t(" (will be created)")),
            t(r.status) + " " + route(r.doc),
            ...r.warnings.map((s) => "⚠ " + s),
            ...r.diff.map((d) => t(d.kind) + " " + d.path),
          ].join("\n"),
        )
        .join("\n\n");
      const choice = await w.showWarningMessage(
        t("{0} · Sync selected endpoints ({1})?", mode.label, selected.length) +
          (dangerous
            ? t(" Check conflicts, overwrites and warnings first.")
            : ""),
        {
          modal: true,
          detail:
            detail.slice(0, 2500) +
            (detail.length > 2500 ? t("… Open the diff for details.") : ""),
        },
        accept,
        t("View Diff"),
        t("Edit Selection"),
      );
      if (choice === accept) {
        if (mode.id !== "manual") return selected;
        const approved = [];
        for (const row of selected) {
          const decision = await w.showWarningMessage(
            t(row.status) + " · " + route(row.doc),
            {
              modal: true,
              detail: [
                label(row.profile) + " · " + row.cat.label,
                ...row.warnings,
                ...row.diff.map((d) => t(d.kind) + " " + d.path),
              ]
                .join("\n")
                .slice(0, 2000),
            },
            t("Sync This"),
            t("Skip This"),
          );
          if (!decision) return;
          if (decision === t("Sync This")) approved.push(row);
        }
        return approved.length ? approved : undefined;
      }
      if (choice === t("View Diff")) {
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
            t("Remote ↔ Proposed · {0}", route(row.doc)),
          );
          const decision = w.showInformationMessage(
            t("Review the diff, then continue. Dismiss to cancel."),
            t("Continue Review"),
          );
          w.setStatusBarMessage(
            t("YApiGo · Open Notifications to continue or cancel the review"),
            decision,
          );
          if ((await decision) !== t("Continue Review")) return;
        }
      } else if (choice !== t("Edit Selection")) return;
    }
  }
  function report(rows = last) {
    if (!rows.length)
      return void w.showInformationMessage(
        t("No sync report in this session."),
      );
    const data = rows.map((r) => ({
      file: r.file,
      project: r.profile ? label(r.profile) : undefined,
      route: r.doc ? route(r.doc) : undefined,
      category: r.cat?.label,
      status: t(r.status),
      result: t(r.result || "Skipped"),
      error: r.error,
      warnings: r.warnings,
      changes: r.diff?.map(({ kind, path }) => t(kind) + " " + path),
    }));
    last = rows;
    return show("sync-report", data);
  }
  async function sync(groups, errors = [], retry = false) {
    const mode = await w.showQuickPick(modes(), {
      title: retry
        ? t("YApiGo · Compare last attempt with remote")
        : t("YApiGo · Sync mode"),
      placeHolder: t(
        "Smart Merge is the default. Nothing is written until you confirm.",
      ),
    });
    if (!mode) return;
    revision++;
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
        title: t("YApiGo · Comparing with remote"),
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
                throw Error(
                  t("Duplicate local route. Review each endpoint separately."),
                );
              progress.report({ message: route(doc) });
              if (!indices.has(key)) indices.set(key, inventory(p));
              const index = await indices.get(key);
              Object.assign(row, await prepare(p, index, doc, mode.id));
              if (row.old)
                row.cat = index.cats.find(
                  (c) => c.id === Number(row.old.catid),
                ) || {
                  id: Number(row.old.catid),
                  label: t("Existing category"),
                };
            } catch (e) {
              row.status = "Error";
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
        title: t("YApiGo · Syncing"),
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
      .filter((r) => r.result === "Failed")
      .map((r) => ({ ...r.group, docs: [r.doc] }));
    const ok = selected.filter(synced);
    for (const r of ok)
      if (!r.old)
        try {
          await ctx.workspaceState.update(memKey(r.profile, r.file), r.cat.id);
        } catch {
          w.showWarningMessage(
            t("Sync complete. Could not save the category preference."),
          );
        }
    // An optional button can be clicked long after a later sync or disconnect.
    // Keep only counts and a revision in the pending notification, never profiles.
    void showResult(revision, ok.length, selected.length, rows.length).catch(
      (error) => w.showErrorMessage("YApiGo · " + error.message),
    );
  }
  async function showResult(id, succeeded, selected, total) {
    const action = await w.showInformationMessage(
      t(
        "Synced {0} · Failed {1} · Canceled {2} · Skipped {3}",
        succeeded,
        failures.length,
        selected - succeeded - failures.length,
        total - selected,
      ),
      ...(succeeded ? [t("Open Endpoint"), t("Open Project")] : []),
      t("View Report"),
      ...(failures.length ? [t("Retry Failed")] : []),
    );
    if (!action || id !== revision) return;
    // Re-enter through the command guard, including the normal retry review.
    if (action === t("View Report"))
      return v.commands.executeCommand("yapigo.report");
    if (action === t("Retry Failed"))
      return v.commands.executeCommand("yapigo.retry");
    if (action === t("Open Endpoint") || action === t("Open Project")) {
      const ok = last.filter(synced);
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
      if (!row || id !== revision) return;
      const endpointId =
        action === t("Open Endpoint") &&
        (await interfaceId(row.profile, row.cat.id, row.doc, row.saved).catch(
          () => undefined,
        ));
      if (id !== revision) return;
      return v.env.openExternal(
        v.Uri.parse(
          row.profile.server +
            "/project/" +
            row.profile.id +
            "/interface/api" +
            (endpointId ? "/" + endpointId : ""),
        ),
      );
    }
  }
  function retryFailed() {
    if (!failures.length)
      return void w.showInformationMessage(
        t("No failed writes in this session."),
      );
    return sync(failures, [], true);
  }
  return {
    sync,
    history,
    report,
    retryFailed,
    reset() {
      revision++;
      last = [];
      failures = [];
    },
  };
}
module.exports = { createReview };
