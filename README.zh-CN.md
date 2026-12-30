<img src="https://raw.githubusercontent.com/yushilab/YApiGo/main/assets/icon.png" alt="YApiGo" width="80" height="80">

# YApiGo

[English](https://github.com/yushilab/YApiGo/blob/main/README.md) · **简体中文**

**在 VS Code 里右键一个 Spring 方法，就能预览并上传 YApi 接口文档。** 只改了一个接口就选当前方法，需要同步一组接口时选整个 Controller。预览在本地完成，无需启动 Spring Boot、改动 `pom.xml` 或补写专用注释。

[安装扩展](https://marketplace.visualstudio.com/items?itemName=yushilab.yapigo) · [下载 VSIX](https://github.com/yushilab/YApiGo/releases/latest) · [反馈问题](https://github.com/yushilab/YApiGo/issues)

## 快速上手

按 `Ctrl+Shift+P`（macOS 使用 `Cmd+Shift+P`）输入 `YApiGo`。YApiGo 的右键菜单、命令、设置说明和操作提示跟随 VS Code 的显示语言，支持简体中文、繁体中文和英文，其他语言默认显示英文。Java 注释、接口文档和服务端返回的消息保留原文。

如需切换，在命令面板运行 **配置显示语言（Configure Display Language）**，选择语言后按提示重启 VS Code。

| 要做什么 | 中文命令 | 英文命令 |
| --- | --- | --- |
| 检查或选择 Java | **检查 JDK**、**选择 JDK** | Check JDK、Select JDK |
| 配置、测试或清除连接 | **连接 YApi**、**测试连接**、**断开连接** | Connect、Test Connection、Disconnect |
| 绑定或解除模块 | **关联模块**、**取消模块关联** | Link Module、Unlink Module |
| 预览单接口或整个 Controller | **预览当前接口**、**预览整个控制器** | Preview Endpoint、Preview Controller |
| 同步单接口、整个 Controller 或批量同步 | **同步当前接口**、**同步整个控制器**、**批量同步** | Sync Endpoint、Sync Controller、Batch Sync |
| 查看报告、重试失败项 | **查看同步报告**、**重试失败项** | Sync Report、Retry Failed |
| 管理快照、查看日志 | **管理快照**、**查看日志** | Snapshots、Show Logs |

## 从一次预览开始

需要 **VS Code 1.92+** 和 **完整 JDK 17+**。Java 21 项目推荐使用 JDK 21 或更高版本。按 `Ctrl+P`（macOS 使用 `⌘P`），粘贴以下命令并回车。

```text
ext install yushilab.yapigo
```

打开可信的 Java 项目根目录，把光标放到方法签名或方法体中，右键选择 **YApiGo: 预览当前接口**。预览不需要 YApi 账号或 Token，也能读取尚未保存的修改。

以仓库中的 [UserController.java](https://github.com/yushilab/YApiGo/blob/main/examples/UserController.java) 为例。类上的路径是 `/users`，方法返回一个包含用户信息的泛型对象。

```java
/** 创建用户 */
@PostMapping("/create")
public Reply<User> create(@RequestBody NewUser input) {
    return new Reply<>(new User(1L, input.name()));
}

record Reply<T>(T data) {}
record User(Long id, String name) {}
record NewUser(@NotBlank String name) {}
```

预览会把类路径和方法路径合并，并展开工作区源码中的字段。下面是该示例实际解析结果的摘要。

| 文档项 | 解析结果 |
| --- | --- |
| 接口 | `POST /users/create` · 创建用户 |
| 请求体 | `name` 为必填字符串 |
| 响应体 | `data.id` 为整数，`data.name` 为字符串 |
| 整类预览 | 还会列出 `GET /users/{id}`，标题为「按编号查询用户」 |

预览打开的是临时 JSON 文档。上传会重新解析 Java 源码，修改预览不会改变上传内容。

## 1.2.1 · 自动识别 JDK

系统默认使用 Java 8 或 11 时，可以保留原来的构建环境。YApiGo 会为文档解析单独寻找可用的 Java，不修改系统环境变量、Maven 或项目文件。

1. 在命令面板运行 **YApiGo: 检查 JDK**。检查通过后，状态栏会短暂显示 JDK 版本。即使通知已静音，也能立即执行下一条命令。**查看日志** 可查看实际使用的路径、来源和其他候选项的跳过原因。
2. 要固定版本，运行 **YApiGo: 选择 JDK**。从列表选择，或浏览安装目录和可执行文件。再次运行并选择 **恢复自动检测** 可恢复自动检测。选择结果只写入 `yapigo.javaPath` 用户设置。
3. 如果找不到可用的 JDK，点击对话框中的 **选择 JDK** 或 **查看日志**。如果只有旧版 Java，请另装完整 JDK 17+ 或使用包含兼容运行时的 Red Hat Java 扩展。插件本身不下载 JDK。远程开发时请在扩展宿主所在的 WSL、容器或 SSH 环境准备 JDK。

有效的手动设置优先。自动查找会检查 `JAVA_HOME`、`JDK_HOME`、Java 扩展用户设置、`PATH`、Red Hat Java 扩展的内置运行时、常见 Java 同级目录和安装位置。优先选用通过检测的 Java 21+，其次是 17–20。指定版本不可用时会提示并尝试其他候选，不改写原设置。检测会校验 `jdk.compiler`、`jdk.zipfs` 并启动解析器。较低版本可能无法解析更高版本的源码语法或 JAR 字节码。

## 连接 YApi

按 `Ctrl+Shift+P`，运行 **YApiGo: 连接 YApi**。假设你在浏览器中打开的地址是 `https://yapi.example.com/project/123/interface/api`，请按下表填写。

| 设置 | 示例或来源 |
| --- | --- |
| 服务根地址 | `https://yapi.example.com`，保留部署子路径，去掉 `/project/...` |
| 项目 ID | `123` |
| 路径前缀 | 通常留空。只补充 Controller 和 YApi 公共路径都未包含的部分 |
| 项目 Token | 在 YApi 项目设置中获取，勿写入代码或提交到 Git |

## 1.2.0 · 智能同步

假设后端给用户列表加了一个字段，测试同事在 YApi 写过 Mock。选择 **智能合并**，勾选接口后点 **查看差异**。左侧是远程文档，右侧是合并后待写入的内容。核对新增字段和保留的 Mock，再点 **继续审核** 返回勾选列表，选择 **同步** 或 **仍然同步** 确认上传。

1. **选范围**。在方法里右键 **YApiGo: 同步当前接口**，或在资源管理器右键 **YApiGo: 同步整个控制器**。多选 Java 文件或右键目录时，使用 **YApiGo: 批量同步**。一次最多扫描 500 个 Java 文件，按常见 Controller 和映射注解筛选，跳过常见构建目录。
2. **选策略**。按服务、项目、HTTP 方法和路径查找接口。每个项目最多读取 200 页，每页 100 条。远程列表不完整、重复路由或无法读取详情时，相关接口停止同步。需要项目、分类、接口列表和详情的读取权限，以及对应的写入权限。
3. **选分类**。已有接口保留原分类。新增接口优先匹配上次成功使用的分类或 Controller 类注释首行，缺少注释时使用文件名去掉 Controller 后缀。可以改选或点 **新建分类…** 创建分类，确认同步后才会写入。
4. **核对并同步**。空格勾选，回车进入确认。无变化的接口会跳过。字段删除、类型变更、必填变化等冲突和解析警告默认不勾选。确认时可查看规范化 JSON 差异。不会因为本地移除方法而删除远程接口。

| 策略 | 行为 |
| --- | --- |
| 智能合并 | 新增或更新。保留远程标题、说明、标签、同类型字段的描述、示例、Mock 及额外的自定义请求头 |
| 仅新增 | 跳过所有已存在的路由 |
| 仅更新 | 跳过未创建和无变化的路由，对变化项智能合并 |
| 逐个确认 | 手动勾选后逐条确认，使用智能合并 |
| 覆盖更新 | 以本地标题、参数、请求和响应结构为准，仍保留接口级描述、标签和原分类，需显式勾选 |

### 多项目、快照和失败重试

查看差异后，可在 VS Code 通知中心点 **继续审核** 继续，或关闭这条通知取消审核。同步完成后，无需关闭结果通知就能继续使用其他命令。通知静音时，可以在命令面板运行 **查看同步报告** 或 **重试失败项**。开始下一轮同步或重置连接后，旧通知中的按钮会失效。

- 右键工作区内的模块目录，运行 **YApiGo: 关联模块**。嵌套目录优先使用最接近文件的绑定，未绑定时使用工作区默认连接。在命令面板运行 **取消模块关联** 可解除绑定。清除连接会删除默认连接和全部绑定。
- **查看同步报告** 会列出当前会话的成功、失败、取消、跳过和解析异常。**重试失败项** 使用上次失败写入的本地内容，重新读取远程并要求确认。代码有变动时请重新发起同步。读取或解析异常需修正后重新扫描。
- 更新前再次校验远程文档并把原文存入 VS Code SecretStorage，保留最近 30 份。保存失败会跳过本次更新。**管理快照** 可查看、比较历史版本、对比当前远程或清空。快照可能含敏感示例，清除连接不会自动删除快照。恢复需人工核对和操作。
- **首次使用建议先试测试项目**。合并按同名字段判断，无法识别重命名或推断说明作者。服务器可能重写请求头。远程复查和写入之间仍存在并发窗口。每条独立提交，取消不撤销已发送的请求或已创建的分类。服务器超时后请先核实结果。

## 1.1.0 · Maven 依赖和 JAR

例如公司 SDK 定义了 `Result<T>`，业务方法返回 `Result<Page<UserDTO>>`。右键预览后，展开响应中的 `data → records → items` 即可核对 MyBatis-Plus 分页里的用户字段。Spring Data Page 对应 `content → items`。外层字段名以实际 SDK 定义为准。

1. 打开包含聚合 POM 的项目根目录。YApiGo 从当前 Controller 所在模块开始，查找模块源码、已缓存的 `-sources.jar` 和二进制 JAR。源码可以保留 JavaDoc，字节码可以提供字段、泛型签名、常量及保留的注解。
2. 默认读取扩展宿主上 `~/.m2/settings.xml` 的 `localRepository`，未指定时使用 `~/.m2/repository`。自定义仓库可在 VS Code **用户设置** 中搜索 `yapigo.mavenRepository`，填入绝对路径，例如 `D:/maven/repository`。使用 WSL 或 SSH 时请填写远端路径。
3. 如果预览提示找不到类型，先检查仓库内是否已有对应版本的 JAR 和传递依赖的 POM。插件不会运行 Maven、下载依赖、执行注解处理器或初始化 SDK 类，也不会改写业务工程。缺失的依赖请通过项目原有构建流程准备。

支持常见父 POM、版本属性、dependencyManagement、导入的 BOM、传递依赖与按坐标排除。解析范围限于本地文件，不完整模拟 Maven 的 profiles、版本区间、自定义插件和依赖冲突仲裁。单次解析最多处理 512 个依赖和 256 个聚合模块。源码 JAR 内单个 Java 文件及 POM 各限 4 MiB。

## 快捷操作

在 Java 编辑器中按下第一组快捷键，松开后再按第二个字母。上传仍需人工确认目标项目和分类。

| 操作 | Windows / Linux | macOS |
| --- | --- | --- |
| 预览当前接口 | `Ctrl+Alt+Y` 再按 `P` | `Cmd+Option+Y` 再按 `P` |
| 同步当前接口 | `Ctrl+Alt+Y` 再按 `U` | `Cmd+Option+Y` 再按 `U` |

命令面板中搜索 **YApiGo** 即可找到以下工具。

- **检查 JDK** 在扩展宿主中启动解析器，并实际解析一段 Java 代码。
- **测试连接** 读取项目和分类，检查项目 ID 是否匹配。不会写入接口，不能证明写入权限。若服务器允许匿名读取，成功也不能单独证明 Token 有效。
- **查看日志** 打开输出面板。日志记录操作、计数、JDK 检测路径及成败，不记录 Token、源码和完整 URL。
- 上传后点击 **打开接口**。批量上传时先选接口。缺少 ID 时按分类、方法和路径查找，最多读取 10 页，每页 100 条。查不到就打开项目。

### 解析规则

路径支持同工作区的 Java 常量、静态导入、字符串拼接及常见正则约束，例如 `/users/{id:[0-9]{1,8}}` 会转换为 `/users/{id}`。不执行 Java 表达式。无法解析的常量、循环引用及动态占位符会阻止上传。

`@CookieValue` 合并为 Cookie 请求头，示例使用占位符。带默认值或 Optional 的参数按非必填处理。显式表单或文件上传方法中的普通参数按表单字段展示。结构化 `@RequestPart` 用文本加字段说明表示，不能完整还原分段 Schema。多种 consumes 按首项生成，produces 转成 Accept 请求头。非 JSON 响应按 raw 标记。YApi 服务端可能重写 Content-Type，混合请求请先检查预览。

## 解析能力与边界

- **路由和参数**　支持直接声明的 Get、Post、Put、Patch、Delete 映射及明确指定 HTTP 方法的 `@RequestMapping`。识别常用路径参数、查询参数、请求头、JSON 请求体和文件参数。普通查询对象只展开一层。
- **类型和注释**　支持常见继承、泛型、集合、枚举、record、嵌套类，以及部分 JavaDoc、Swagger、Jackson 和校验注解。多模块项目请打开包含 DTO 源码的根目录。
- **需要核对**　MyBatis-Plus 的 `Page`、`IPage` 及 Spring Data 的 `Page` 按常见字段估算。字节码缺少泛型签名、参数名或注释时无法恢复原文。全局响应包装、自定义序列化、Lombok 生成的方法和运行时注入的请求头无法从源码可靠推断。
- **继承映射**　整个 Controller 可包含泛型父类和接口声明的映射。单接口模式请把光标放在本类实现方法上。方法重载、泛型擦除或多层覆盖时请核对预览。
- **暂不支持**　组合注解、复杂动态路径、Kotlin 和函数式路由。文件含多个 Controller 或重复路由时，请使用单接口模式。

## 排查与隐私

**找不到 Java？** 请运行 **YApiGo: 选择 JDK**。可将用户设置 `yapigo.javaPath` 指向可执行文件，例如 `C:\Java\jdk-21\bin\java.exe`。远程开发时在运行扩展的远程环境安装 JDK。

**哪些数据会离开工作区？** Java 源码交给扩展宿主上的 JDK 解析。连接信息按工作区存入 VS Code SecretStorage，可运行 **YApiGo: 断开连接** 删除。连接检测、分类读取和接口查找时，YApi 的 GET 请求会在查询参数中携带 Token，可能进入服务日志。建议使用 HTTPS 并限制日志访问。确认上传后，扩展将接口文档、项目和分类 ID、Token 发往配置的 YApi 服务。请勿在接口注释中写入敏感数据。

[构建与发布](https://github.com/yushilab/YApiGo/blob/main/BUILD.md) · [贡献指南](https://github.com/yushilab/YApiGo/blob/main/CONTRIBUTING.md) · [安全报告](https://github.com/yushilab/YApiGo/blob/main/SECURITY.md) · [MIT 许可证](https://github.com/yushilab/YApiGo/blob/main/LICENSE)

YApiGo 是独立的社区项目。
