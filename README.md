<img src="https://raw.githubusercontent.com/yushilab/YApiGo/main/assets/icon.png" alt="YApiGo" width="80" height="80">

# YApiGo

**在 VS Code 里右键一个 Spring 方法，就能预览并上传 YApi 接口文档。** 只改了一个接口就选当前方法，需要同步一组接口时选整个 Controller。预览在本地完成，无需启动 Spring Boot、改动 `pom.xml` 或补写专用注释。

[安装扩展](https://marketplace.visualstudio.com/items?itemName=yushilab.yapigo) · [下载 VSIX](https://github.com/yushilab/YApiGo/releases/latest) · [English](https://github.com/yushilab/YApiGo/blob/main/README.en.md) · [反馈问题](https://github.com/yushilab/YApiGo/issues)

## 从一次预览开始

需要 **VS Code 1.92+** 和 **完整 JDK 21+**。按 `Ctrl+P`（macOS 使用 `⌘P`），粘贴以下命令并回车。

```text
ext install yushilab.yapigo
```

打开可信的 Java 项目根目录，把光标放到方法签名或方法体中，右键选择 **YApiGo · 预览当前接口**。预览不需要 YApi 账号或 Token，也能读取尚未保存的修改。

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

## 连接 YApi

按 `Ctrl+Shift+P`，运行 **YApiGo · 配置 YApi 连接**。假设你在浏览器中打开的地址是 `https://yapi.example.com/project/123/interface/api`，请按下表填写。

| 设置 | 示例或来源 |
| --- | --- |
| 服务根地址 | `https://yapi.example.com`，保留部署子路径，去掉 `/project/...` |
| 项目 ID | `123` |
| 路径前缀 | 通常留空。只补充 Controller 和 YApi 公共路径都未包含的部分 |
| 项目 Token | 在 YApi 项目设置中获取，勿写入代码或提交到 Git |

在方法中右键 **上传当前接口**，或在资源管理器右键 Java 文件选择 **上传整个 Controller**。选择分类，核对目标项目、路由和警告后确认。一个方法可对应多个路径或 HTTP 方法。分类列表不可用时可手动填写已有分类 ID。

**首次上传建议使用测试项目。** 同方法、同路径可能更新已有文档或移动分类。批量上传逐个执行，取消只停止后续请求。若中途失败，先核对已上传的接口再重试。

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
| 上传当前接口 | `Ctrl+Alt+Y` 再按 `U` | `Cmd+Option+Y` 再按 `U` |

命令面板中搜索 **YApiGo** 即可找到以下工具。

- **检测 JDK 环境** 在扩展宿主中启动解析器，并实际解析一段 Java 代码。
- **测试 YApi 连接和 Token** 读取项目和分类，检查项目 ID 是否匹配。不会写入接口，不能证明写入权限。若服务器允许匿名读取，成功也不能单独证明 Token 有效。
- **查看日志** 打开输出面板。日志记录操作、计数及成败，不记录 Token、源码和完整 URL。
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

**找不到 Java？** 扩展优先使用 `JAVA_HOME`，随后尝试 `PATH`。可将用户设置 `yapigo.javaPath` 指向可执行文件，例如 `C:\Java\jdk-21\bin\java.exe`。远程开发时在运行扩展的远程环境安装 JDK。

**哪些数据会离开工作区？** Java 源码交给扩展宿主上的 JDK 解析。连接信息按工作区存入 VS Code SecretStorage，可运行 **YApiGo · 清除 YApi 连接** 删除。连接检测、分类读取和接口查找时，YApi 的 GET 请求会在查询参数中携带 Token，可能进入服务日志。建议使用 HTTPS 并限制日志访问。确认上传后，扩展将接口文档、项目和分类 ID、Token 发往配置的 YApi 服务。请勿在接口注释中写入敏感数据。

[构建与发布](https://github.com/yushilab/YApiGo/blob/main/BUILD.md) · [贡献指南](https://github.com/yushilab/YApiGo/blob/main/CONTRIBUTING.md) · [安全报告](https://github.com/yushilab/YApiGo/blob/main/SECURITY.md) · [MIT 许可证](https://github.com/yushilab/YApiGo/blob/main/LICENSE)

YApiGo 是独立的社区项目。
