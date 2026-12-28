const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  { execFileSync } = require("node:child_process");
const { generate } = require(
  path.join(process.env.INSTALLED || __dirname, "core"),
);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yapigo SDK "));
const repository = path.join(temp, "repository");
function write(file, txt) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, txt);
  return file;
}
const pom = (id, body = "") =>
  '<project xmlns="http://maven.apache.org/POM/4.0.0"><groupId>lab</groupId><artifactId>' +
  id +
  "</artifactId><version>1</version>" +
  body +
  "</project>";
const dep = (id, version = "1", extra = "") =>
  "<dependency><groupId>lab</groupId><artifactId>" +
  id +
  "</artifactId><version>" +
  version +
  "</version>" +
  extra +
  "</dependency>";
const deps = (...items) =>
  "<dependencies>" + items.join("") + "</dependencies>";
const manage = (...items) =>
  "<dependencyManagement>" + deps(...items) + "</dependencyManagement>";
function artifact(id, ext) {
  return path.join(repository, "lab", id, "1", id + "-1" + ext);
}
function run(root, source, module = "", options = {}, selection = null) {
  const file = write(
    path.join(root, module, "src/main/java/demo/C.java"),
    source,
  );
  return generate(source, async () => [], "java", selection, "", {
    file,
    root,
    repository,
    ...options,
  });
}
async function main() {
  // Build real, isolated JARs with the test JDK. No Maven installation or network.
  const marker = path.join(temp, "initialized").replaceAll("\\", "/");
  const builder = write(
    path.join(temp, "Fixture.java"),
    `import java.nio.file.*;
  import java.util.jar.*;
  class Fixture {
    public static void main(String[] args)throws Exception{
      Path dir=Path.of(args[0]);
      try(var jar=new JarOutputStream(Files.newOutputStream(Path.of(args[1])));var files=Files.walk(dir)){
        for(Path p:files.filter(Files::isRegularFile).toList()){
          jar.putNextEntry(new JarEntry(dir.relativize(p).toString().replace((char)92,'/')));
          Files.copy(p,jar);jar.closeEntry();
        }
      }
    }
  }`,
  );
  const classes = path.join(temp, "classes");
  const sdk = write(
    path.join(temp, "Envelope.java"),
    `package sdk;
    import java.util.*;
    import java.lang.annotation.*;
    @Retention(RetentionPolicy.RUNTIME) @interface JsonProperty { String value(); }
    @Retention(RetentionPolicy.RUNTIME) @interface JsonIgnore {}
    @Retention(RetentionPolicy.RUNTIME) @interface NotNull {}
    @Retention(RetentionPolicy.RUNTIME) @interface GetMapping { String[] value(); }
    class Parent<A,B> { A code; B data; }
    public class Envelope<T> extends Parent<Long,Map<String,List<? extends T[]>>> {
      public static final String ROOT="/sdk";
      static { try { new java.io.File("${marker}").createNewFile(); } catch(Exception e) {} }
      @JsonIgnore String secret;
      transient int internal;
      @NotNull @JsonProperty("request_id") String id;
      public enum State { OK, FAIL }
      State status;
      public static class Box<V> { V value; }
    }
    interface Api<X> { @GetMapping("/inherited") Envelope<X> detail(); }
    class Link<X> { X value; Link<X> next; }
    class Source { String binaryOnly; }
  `,
  );
  execFileSync("java", [
    "Compile.java",
    "-encoding",
    "UTF-8",
    "-d",
    classes,
    sdk,
  ]);
  write(artifact("sdk", ".pom"), pom("sdk"));
  execFileSync("java", [builder, classes, artifact("sdk", ".jar")]);
  const single = path.join(temp, "single");
  write(path.join(single, "pom.xml"), pom("app", deps(dep("sdk"))));
  const controller = `package demo;
    import sdk.Envelope;
    import sdk.Api;
    @RestController @RequestMapping(Envelope.ROOT)
    class C implements Api<User> {
      @PostMapping("/save") Envelope<Envelope.Box<User>> save(@RequestBody Envelope.Box<User> body){return null;}
      @Override public Envelope<User> detail(){return null;}
      @GetMapping("/cycle") sdk.Link<User> cycle(){return null;}
      @GetMapping("/page") org.springframework.data.domain.Page<User> page(){return null;}
    }
    record User(long id) {}`;
  const result = await run(single, controller);
  const body = (result, url) =>
    JSON.parse(result.docs.find((d) => d.path === url).res_body);
  const saved = body(result, "/sdk/save");
  assert.equal(saved.properties.code.type, "integer");
  assert.equal(
    saved.properties.data.additionalProperties.items.items.properties.value
      .properties.id.type,
    "integer",
  );
  assert.deepEqual(saved.properties.status.enum, ["OK", "FAIL"]);
  assert.deepEqual(saved.required, ["request_id"]);
  assert(!saved.properties.secret && !saved.properties.internal);
  assert.equal(
    JSON.parse(result.docs[0].req_body_other).properties.value.properties.id
      .type,
    "integer",
  );
  assert.equal(
    body(result, "/sdk/inherited").properties.data.additionalProperties.items
      .items.properties.id.type,
    "integer",
  );
  assert.equal(
    body(result, "/sdk/page").properties.content.items.properties.id.type,
    "integer",
  );
  assert(result.warnings.some((w) => w.includes("Circular reference")));
  assert(!fs.existsSync(marker));
  assert.deepEqual(
    (await run(single, controller, "", {}, 7)).docs.map((d) => d.path),
    ["/sdk/inherited"],
  );
  console.log(
    "PASS binary JAR: annotations, enum, inherited API, nested generic request/response, cycles, no initialization",
  );
  const oldOptions = process.env.JAVA_TOOL_OPTIONS;
  write(
    path.join(temp, ".m2/settings.xml"),
    "<settings><localRepository>&#36;{user.home}/repository</localRepository></settings>",
  );
  try {
    process.env.JAVA_TOOL_OPTIONS = '-Duser.home="' + temp + '"';
    const settings = await run(
      single,
      'import sdk.Envelope.Box; class C { @GetMapping("/settings") Box<Long> get(){return null;} }',
      "",
      { repository: "" },
    );
    assert.equal(body(settings, "/settings").properties.value.type, "integer");
  } finally {
    if (oldOptions === undefined) delete process.env.JAVA_TOOL_OPTIONS;
    else process.env.JAVA_TOOL_OPTIONS = oldOptions;
  }
  const src = path.join(temp, "src");
  write(
    path.join(src, "sdk/Source.java"),
    "package sdk; public class Source { /** 中文说明 */ String title; }",
  );
  execFileSync("java", [builder, src, artifact("sdk", "-sources.jar")]);
  write(artifact("bridge", ".pom"), pom("bridge", deps(dep("sdk"))));
  write(artifact("bom", ".pom"), pom("bom", manage(dep("bridge"))));
  const bom = path.join(temp, "bom");
  write(
    path.join(bom, "pom.xml"),
    pom(
      "app",
      manage(dep("bom", "1", "<scope>import</scope><type>pom</type>")) +
        deps(dep("bridge", "")),
    ),
  );
  const read =
    'import sdk.*; class C { @GetMapping("/read") Source read(){return null;} }';
  const res = await run(bom, read);
  assert.equal(body(res, "/read").properties.title.description, "中文说明");
  write(
    path.join(bom, "pom.xml"),
    pom(
      "app",
      deps(
        dep(
          "bridge",
          "1",
          "<exclusions><exclusion><groupId>lab</groupId><artifactId>sdk</artifactId></exclusion></exclusions>",
        ),
      ),
    ),
  );
  assert.match(body(await run(bom, read), "/read").description, /Source/);
  console.log("PASS BOM: transitive source JAR, JavaDoc, exclusion");
  const root = path.join(temp, "reactor");
  write(
    path.join(root, "pom.xml"),
    pom(
      "parent",
      "<properties><sdk.version>1</sdk.version></properties><modules><module>app</module><module>dto</module></modules>" +
        manage(dep("sdk", "${sdk.version}")),
    ),
  );
  write(
    path.join(root, "app/pom.xml"),
    pom(
      "app",
      "<parent><groupId>lab</groupId><artifactId>parent</artifactId><version>1</version></parent>" +
        deps(dep("dto"), dep("sdk", "")),
    ),
  );
  write(path.join(root, "dto/pom.xml"), pom("dto"));
  write(
    path.join(root, "dto/src/main/java/dto/Item.java"),
    "package dto; record Item(String text){}",
  );
  const multi = await run(
    root,
    'import dto.Item; import sdk.Envelope.Box; @RestController class C extends Base<Item>{} abstract class Base<T>{@GetMapping("/mix") Box<List<T>> mix(){return null;}}',
    "app",
  );
  assert.equal(
    body(multi, "/mix").properties.value.items.properties.text.type,
    "string",
  );
  write(
    path.join(root, "dto/src/main/java/alt/Item.java"),
    "package alt; record Item(int number){}",
  );
  const same = await run(
    root,
    `import dto.Item;
    @RestController class C extends Parent<Item>{
      @GetMapping("/number") alt.Item get(int number){return null;}
      @Override Item get(String title){return null;}
    }
    class Parent<T>{@GetMapping("/text") T get(String title){return null;}}`,
    "app",
    {
      open: (name) =>
        name.endsWith(path.join("dto", "Item.java"))
          ? "package dto; record Item(String unsaved){}"
          : undefined,
    },
  );
  assert.equal(body(same, "/number").properties.number.type, "integer");
  assert.equal(body(same, "/text").properties.unsaved.type, "string");
  console.log(
    "PASS settings.xml, qualified names, unsaved DTO and overloaded controller",
  );
  console.log(
    "PASS multi-module: parent management, reactor DTO, inherited generic controller and nested class",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() =>
    fs.rmSync(temp, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 300,
    }),
  );
