const assert = require("node:assert/strict");
const path = require("node:path"),
  http = require("node:http");
const root = process.env.INSTALLED || __dirname;
const { generate, checkJava } = require(path.join(root, "core"));
const { testConnection, interfaceId, upload } = require(
  path.join(root, "yapi"),
);
const sources = {
  Routes:
    'package shared; public interface Routes { String ROOT="/v"+Version.N; String USERS=ROOT+"/users"; String QUERY="query"; String LOOP=Routes.LOOP; }',
  Version:
    "package shared; public class Version { public static final int N=2; }",
  Other: 'package shared; public interface Other { String USERS="/another"; }',
};
const find = async (n) => (sources[n] ? [sources[n]] : []);
const cases = [];
function add(mapping, args, check, returns = "String") {
  const i = cases.length;
  cases.push({
    source:
      "/** Route " +
      i +
      " */\n@" +
      mapping.replaceAll("%", "/route" + i) +
      " " +
      returns +
      " api" +
      i +
      "(" +
      args +
      "){return null;}",
    check,
  });
}
const header = (d, n) => d.req_headers.find((x) => x.name === n);
const eq = assert.equal;
for (const [annotation, method] of Object.entries({
  Get: "GET",
  Post: "POST",
  Put: "PUT",
  Delete: "DELETE",
  Patch: "PATCH",
})) {
  add(annotation + 'Mapping("%")', "", (d) => eq(d.method, method));
  add(
    annotation + 'Mapping(path="%/{id}")',
    '@PathVariable("id") Long value',
    (d) => eq(d.req_params[0].name, "id"),
  );
  add(
    'RequestMapping(value="%", method=RequestMethod.' + method + ")",
    '@RequestParam(name="q") String text',
    (d) => eq(d.req_query[0].name, "q"),
  );
}
for (const [arg, req] of [
  ["String q", "1"],
  ["Optional<String> q", "0"],
  ["java.util.Optional<Integer> q", "0"],
  ["OptionalInt q", "0"],
  ["(required=false) String q", "0"],
  ['(defaultValue="") String q', "0"],
  ['(defaultValue="10") int q', "0"],
  ['(defaultValue="5") @NotNull Integer q', "0"],
  ["(required=true) String q", "1"],
]) {
  const binding = arg.startsWith("(") ? arg : " " + arg;
  add('GetMapping("%")', "@RequestParam" + binding, (d) =>
    eq(d.req_query[0].required, req),
  );
  add('GetMapping("%")', "@RequestHeader" + binding, (d) =>
    eq(d.req_headers[0].required, req),
  );
}
add('GetMapping("%")', '@CookieValue("sid") String id', (d) => {
  eq(d.req_query.length, 0);
  eq(header(d, "Cookie").example, "sid={sid}");
});
add(
  'GetMapping("%")',
  '@CookieValue(name="sid",required=false) String id',
  (d) => eq(header(d, "Cookie").required, "0"),
);
add(
  'GetMapping("%")',
  '@CookieValue("a") String a,@CookieValue("b") String b',
  (d) => eq(header(d, "Cookie").example, "a={a}; b={b}"),
);
add('GetMapping("%")', '@RequestParam(defaultValue="10") int page', (d) =>
  eq(d.req_query[0].example, "10"),
);
add('GetMapping("%")', "@RequestParam(Routes.QUERY) String q", (d) =>
  eq(d.req_query[0].name, "query"),
);
add(
  'GetMapping("%")',
  "@RequestParam(defaultValue=Routes.QUERY) String q",
  (d) => {
    eq(d.req_query[0].example, undefined);
    eq(d.req_query[0].required, "0");
  },
);
add('GetMapping("%")', '@RequestHeader("X-Tenant") String tenant', (d) =>
  eq(d.req_headers[0].name, "X-Tenant"),
);
add('GetMapping("%")', "@ModelAttribute Filter f", (d) =>
  eq(d.req_query.length, 2),
);
add('GetMapping("%")', "HttpServletRequest req, HttpServletResponse res", (d) =>
  eq(d.req_query.length, 0),
);
add('GetMapping("%")', "@SessionAttribute String user", (d) =>
  eq(d.req_query.length, 0),
);
add('GetMapping("%")', "Filter filter", (d) =>
  eq(d.req_query[0].required, "1"),
);
add('GetMapping("%/{id:[0-9]{2,5}}")', "@PathVariable String id", (d) =>
  assert.ok(d.path.endsWith("/{id}")),
);
add('GetMapping("%/{key:[a-z]+}/{code}")', "", (d) =>
  eq(d.req_params.length, 2),
);
add('GetMapping("%/{slug:[^/]+}")', "", (d) =>
  eq(d.req_params[0].name, "slug"),
);
add('GetMapping("%/"+Routes.QUERY)', "", (d) =>
  assert.ok(d.path.endsWith("/query")),
);
add('GetMapping("%"+USERS)', "", (d) =>
  assert.ok(d.path.endsWith("/v2/users")),
);
add('GetMapping("%"+(Routes.ROOT+"/x"))', "", (d) =>
  assert.ok(d.path.endsWith("/v2/x")),
);
add('GetMapping("%"+shared.Routes.USERS)', "", (d) =>
  assert.ok(d.path.endsWith("/v2/users")),
);
add('PostMapping("%")', "@RequestBody Filter f", (d) =>
  assert.deepEqual(JSON.parse(d.req_body_other).required, ["name"]),
);
add(
  'PostMapping(value="%", consumes=MediaType.APPLICATION_FORM_URLENCODED_VALUE)',
  "@RequestParam String q",
  (d) => {
    eq(d.req_body_type, "form");
    eq(d.req_query.length, 0);
    eq(d.req_body_form[0].type, "text");
  },
);
add(
  'PostMapping(path="%", consumes="application/x-www-form-urlencoded;charset=UTF-8")',
  "Filter f",
  (d) => eq(d.req_body_form.length, 2),
);
add(
  'PostMapping("%")',
  '@RequestParam("upload") MultipartFile file,@RequestParam String caption',
  (d) =>
    assert.deepEqual(
      d.req_body_form.map((f) => f.type),
      ["file", "text"],
    ),
);
add('PostMapping("%")', '@RequestPart("meta") Filter info', (d) =>
  assert.match(d.req_body_form[0].desc, /name/),
);
add(
  'PostMapping("%")',
  "@RequestPart(required=false) MultipartFile[] files",
  (d) => eq(d.req_body_form[0].required, "0"),
);
add(
  'PostMapping("%")',
  '@RequestPart("files") List<MultipartFile> files',
  (d) => eq(d.req_body_form[0].type, "file"),
);
add(
  'PostMapping(value="%",consumes="multipart/form-data")',
  "@RequestPart String label",
  (d) => eq(header(d, "Content-Type").value, "multipart/form-data"),
);
add(
  'PostMapping(value="%",consumes="text/plain")',
  "@RequestBody String text",
  (d) => eq(d.req_body_type, "raw"),
);
add(
  'PostMapping(value="%",consumes="application/problem+json")',
  "@RequestBody Filter f",
  (d) => eq(d.req_body_type, "json"),
);
add(
  'PostMapping(value="%",consumes=MediaType.APPLICATION_JSON_VALUE)',
  "@RequestBody Filter f",
  (d) => eq(header(d, "Content-Type").value, "application/json"),
);
add('GetMapping(value="%",produces=MediaType.TEXT_PLAIN_VALUE)', "", (d) =>
  eq(d.res_body_type, "raw"),
);
add(
  'GetMapping(value="%",produces={"application/json","text/plain"})',
  "",
  (d) => eq(header(d, "Accept").value, "application/json, text/plain"),
);
add(
  'GetMapping(value="%",produces="application/json")',
  '@RequestHeader("Accept") String accept',
  (d) => eq(d.req_headers.length, 1),
);
add(
  'GetMapping("%")',
  "",
  (d) => eq(JSON.parse(d.res_body).items.properties.name.type, "string"),
  "List<Filter>",
);

async function main() {
  const unit =
    "package demo; import shared.Routes; import static shared.Routes.USERS; import org.springframework.http.MediaType; @RequestMapping(Routes.ROOT) class C {\n" +
    cases.map((c) => c.source).join("\n") +
    "\n} record Filter(@NotBlank String name, Integer page) {}";
  const { docs } = await generate(unit, find);
  eq(docs.length, cases.length);
  for (const [i, c] of cases.entries()) {
    assert.ok(docs[i].path.startsWith("/v2/route" + i));
    try {
      c.check(docs[i]);
    } catch (e) {
      console.error(c.source, docs[i]);
      throw e;
    }
  }
  console.log("PASS:", cases.length, "Spring endpoint fixtures");
  for (const [expr, err] of [
    ["Routes.LOOP", /circular/],
    ["Paths.UNKNOWN", /path constant/],
    ['System.getenv("URL")', /Dynamic expression/],
    ['"/a/**"', /dynamic path/],
    ['"/a/{id"', /complex path/],
    ['"/$' + '{server}"', /dynamic path/],
  ]) {
    await assert.rejects(
      generate(
        "package demo; import shared.Routes; class C{@GetMapping(" +
          expr +
          ") int f(){return 1;}}",
        find,
      ),
      err,
    );
  }
  const fromStatic = async (imports) =>
    generate(
      "package demo; " +
        imports +
        " class C{@GetMapping(USERS) int f(){return 1;}}",
      find,
    );
  eq(
    (await fromStatic("import static shared.Routes.*;")).docs[0].path,
    "/v2/users",
  );
  await assert.rejects(
    fromStatic("import static shared.Routes.*; import static shared.Other.*;"),
    /Ambiguous/,
  );
  await checkJava("java");
  await assert.rejects(checkJava("yapigo-no-such-java-binary"), /JDK/);
  let calls = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    eq(req.method, "GET");
    calls++;
    const token = url.searchParams.get("token");
    if (token === "bad") {
      res.writeHead(403);
      res.end();
      return;
    }
    if (token === "broken") {
      res.end("not JSON");
      return;
    }
    if (token === "deny") {
      res.end(JSON.stringify({ errcode: 400, errmsg: "rejected deny" }));
      return;
    }
    const page = Number(url.searchParams.get("page"));
    const data =
      url.pathname === "/api/project/get"
        ? { _id: 17 }
        : url.pathname === "/api/interface/getCatMenu"
          ? [{ _id: 8, name: "Test" }]
          : {
              total: 2,
              list: page === 1 ? [] : [{ method: "GET", path: "/x", _id: 7 }],
            };
    res.end(JSON.stringify({ errcode: 0, data }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const p = {
      server: "http://127.0.0.1:" + server.address().port,
      id: 17,
      token: "good",
    };
    eq(await testConnection(p), 1);
    eq(calls, 2);
    await assert.rejects(testConnection({ ...p, id: 9 }), /mismatch/);
    await assert.rejects(testConnection({ ...p, token: "bad" }), /token/i);
    await assert.rejects(testConnection({ ...p, token: "broken" }), /JSON/);
    await assert.rejects(
      testConnection({ ...p, token: "deny" }),
      (e) => !e.message.includes("deny") && e.message.includes("***"),
    );
    const d = { method: "GET", path: "/x" };
    eq(await interfaceId(p, 8, d, [{ _id: 6 }]), 6);
    eq(await interfaceId(p, 8, d, []), 7);
    eq(await interfaceId(p, 8, { ...d, method: "POST" }, []), undefined);
    console.log(
      "PASS: invalid mappings, JDK, token, project validation, paginated links",
    );
  } finally {
    server.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
