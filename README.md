<img src="https://raw.githubusercontent.com/yushilab/YApiGo/main/assets/icon.png" alt="YApiGo" width="72" height="72">

# YApiGo

**English** · [简体中文](https://github.com/yushilab/YApiGo/blob/main/README.zh-CN.md)

Preview Java Spring endpoints and sync them to YApi from VS Code. Review the diff before writing a single endpoint, a controller, or a folder. No build changes, extra annotations, or running Spring server required.

[Install on VS Code](https://marketplace.visualstudio.com/items?itemName=yushilab.yapigo) · [Download VSIX](https://github.com/yushilab/YApiGo/releases/latest) · [Report an issue](https://github.com/yushilab/YApiGo/issues)

YApiGo follows the VS Code display language for context menus, commands, settings and prompts. It supports Simplified Chinese, Traditional Chinese and English, with English as the fallback. Run **Configure Display Language** in the Command Palette and restart VS Code to switch. Java comments and API documentation keep their original text.

## Preview your first endpoint

1. In VS Code 1.92 or later, press `Ctrl+P` (`Cmd+P` on macOS) and run `ext install yushilab.yapigo`.
2. Open a trusted project folder. In the Command Palette, run **YApiGo: Check JDK**. The parser needs a compatible JDK 17 or later. For Java 21 projects, use JDK 21 or later.
3. Place the cursor inside a Spring method, right-click and choose **YApi: Preview Endpoint**. No server connection or token is needed.

Try the [sample controller](https://github.com/yushilab/YApiGo/blob/main/examples/UserController.java). With the cursor in `create`, the preview shows the following request and response structure.

```java
@PostMapping("/create")
public Reply<User> create(@RequestBody NewUser input) {
    return new Reply<>(new User(1L, input.name()));
}
```

| Preview | Result |
| --- | --- |
| Route | `POST /users/create` |
| Request | `name` · required string |
| Response | `data.id` · integer, `data.name` · string |

**Preview Controller** also shows `GET /users/{id}`. Preview and sync read unsaved Java edits. Changes to the preview JSON do not affect sync.

## Connect a YApi project

Run **YApi: Connect**. For a project at `https://yapi.example.com/project/123/interface/api`, use these values.

| Prompt | Value |
| --- | --- |
| Server URL | `https://yapi.example.com` · include any deployment subpath |
| Project ID | `123` |
| Path prefix | Leave blank unless a prefix is missing from both Spring mappings and the YApi base path |
| Project token | Copy from the project's token settings |

Run **Test Connection** to check project and category access. A successful read does not verify write permission. Start with a test project.

## Review and sync

1. Choose **YApi: Sync Endpoint** in a method, **YApi: Sync Controller** on a Java file, or **YApi: Batch Sync** on a folder or selected files.
2. Choose a mode. For new routes, select a category or choose **New Category**. Existing routes keep their category.
3. Use Space to select endpoints and Enter to review. Conflicts and parser warnings require explicit selection. **View Diff** shows the current remote JSON on the left and the proposed document on the right.
4. Choose **Continue Review** in the notification, then confirm with **Sync** or **Sync Anyway**. If the notification is muted, open the VS Code Notification Center. Dismissing the review notification cancels the review.

You can start another command while the sync result notification is still open. If notifications are muted, run **Sync Report** or **Retry Failed** from the Command Palette. Starting another sync or resetting the connection disables actions on older results.

| Mode | What changes |
| --- | --- |
| **Smart Merge** | Creates new routes and updates changed structures. Preserves existing titles, descriptions on compatible fields, examples, mocks and extra custom headers. |
| **Create Only** | Skips every existing route. |
| **Update Only** | Merges changes to existing routes only. |
| **Manual** | Asks you to approve or skip each selected endpoint. |
| **Overwrite** | Replaces the generated title, parameters and schemas. Keeps the endpoint description, tags and category. |

Routes match by project, method and path. Missing local methods never delete remote endpoints. Check renamed fields, removed properties and type changes carefully. YApiGo rechecks each update before writing, but concurrent edits are still possible. Canceling stops subsequent requests without rolling back earlier writes.

## Command reference

Open the Command Palette with `Ctrl+Shift+P` (`Cmd+Shift+P` on macOS) and type `YApi` to find all commands. In the Java editor, press `Ctrl+Alt+Y` (`Cmd+Option+Y` on macOS), release, then press **P** to preview or **U** to sync the current endpoint.

| Task | Commands |
| --- | --- |
| Java runtime | **Check JDK**, **Select JDK** |
| Connection | **Connect**, **Test Connection**, **Disconnect** |
| Folder routing | **Link Module**, **Unlink Module** |
| Preview | **Preview Endpoint**, **Preview Controller** |
| Publish | **Sync Endpoint**, **Sync Controller**, **Batch Sync** |
| Review and recovery | **Sync Report**, **Retry Failed**, **Snapshots**, **Show Logs** |

- **Link Module** binds a folder to a project. The closest parent binding wins. Otherwise the workspace connection applies.
- **Retry Failed** compares the previous failed payloads with fresh remote data. Start a new sync if the Java code changed.
- **Snapshots** lets you view, compare and clear the last 30 pre-update copies. Restore manually after review. Snapshot failure blocks the affected update.

## Java and Maven

**Still using Java 8 or 11?** Keep your build environment. YApiGo checks `JAVA_HOME`, `JDK_HOME`, Java user settings, PATH, the Red Hat Java extension's bundled runtime and common installation folders. It prefers Java 21+ and can use 17–20. Detection verifies `jdk.compiler`, `jdk.zipfs` and a real parser invocation. If none qualifies, install a full JDK alongside your existing Java.

**Select JDK** lets you pick a detected installation, browse for a folder or executable, or choose **Use Auto-Detection**. A valid manual choice takes precedence. **Show Logs** lists paths, versions and skipped candidates. In WSL, SSH or containers, configure Java on the extension host.

**Check JDK** and **Select JDK** show a brief status bar message even when notifications are muted. You can run the next command as soon as the check or selection finishes. If no compatible JDK is found, a dialog offers **Select JDK** and **Show Logs**.

| User setting | Default |
| --- | --- |
| `yapigo.javaPath` | Automatic. Accepts an absolute JDK folder or executable path. |
| `yapigo.mavenRepository` | Reads `localRepository` from `~/.m2/settings.xml`, then falls back to `~/.m2/repository`. |

Open the Maven root for multi-module projects. YApiGo checks module sources, local source JARs and compiled classes. It does not run Maven, download dependencies, initialize SDK classes or run annotation processors.

## Limits and privacy

- Review inherited routes, runtime wrappers, custom serializers and estimated MyBatis-Plus or Spring Data page fields. Missing signatures and comments cannot be recovered from bytecode. Composed annotations, dynamic routes and full Maven profile resolution are unsupported.
- A scan covers up to 500 Java files and 200 pages of 100 remote entries per project. Sync requires project, category, endpoint list and detail access, plus write permission.
- Local preview does not contact YApi. Connection details and snapshots use VS Code SecretStorage. **Disconnect** clears workspace connections and module links. Clear snapshots separately. Use HTTPS and limit access to server logs because YApi read requests can include the token in the query string.

[Build](https://github.com/yushilab/YApiGo/blob/main/BUILD.md) · [Contribute](https://github.com/yushilab/YApiGo/blob/main/CONTRIBUTING.md) · [Security](https://github.com/yushilab/YApiGo/blob/main/SECURITY.md) · [MIT](https://github.com/yushilab/YApiGo/blob/main/LICENSE)
