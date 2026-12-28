import com.sun.source.tree.*;
import com.sun.source.util.*;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;
import javax.tools.*;

// Parse only. No type checking, class loading from the workspace or annotation processing.
public class Reader {

  static String json(Object x) {
    if (
      x == null || x instanceof Number || x instanceof Boolean
    ) return String.valueOf(x);
    if (x instanceof Map<?, ?> m) return m
      .entrySet()
      .stream()
      .map(e -> json(e.getKey()) + ":" + json(e.getValue()))
      .collect(Collectors.joining(",", "{", "}"));
    if (x instanceof List<?> l) return l
      .stream()
      .map(Reader::json)
      .collect(Collectors.joining(",", "[", "]"));
    StringBuilder b = new StringBuilder("\"");
    for (char c : x.toString().toCharArray()) {
      if (c == '"' || c == '\\') b.append('\\');
      if (c < 32) b.append(String.format("\\u%04x", (int) c));
      else b.append(c);
    }
    return b.append('"').toString();
  }

  static Object value(ExpressionTree e) {
    if (e instanceof LiteralTree l) return l.getValue() == null
      ? Map.of("ref", "null")
      : l.getValue();
    if (e instanceof NewArrayTree a && a.getInitializers() != null) return a
      .getInitializers()
      .stream()
      .map(Reader::value)
      .toList();
    if (e instanceof ParenthesizedTree p) return value(p.getExpression());
    if (
      e instanceof BinaryTree b && b.getKind() == Tree.Kind.PLUS
    ) return Map.of(
      "concat",
      List.of(value(b.getLeftOperand()), value(b.getRightOperand()))
    );
    return Map.of("ref", e.toString());
  }

  static Object ann(ModifiersTree m) {
    Map<String, Object> all = new LinkedHashMap<>();
    for (var a : m.getAnnotations()) {
      Map<String, Object> args = new LinkedHashMap<>();
      for (var e : a.getArguments()) {
        if (e instanceof AssignmentTree v) args.put(
          v.getVariable().toString(),
          value(v.getExpression())
        );
        else args.put("value", value(e));
      }
      all.put(
        a.getAnnotationType().toString().replaceFirst("^.*\\.", ""),
        args
      );
    }
    return all;
  }

  CompilationUnitTree unit;
  Trees trees;

  String doc(Tree t) {
    return Objects.toString(
      trees.getDocComment(TreePath.getPath(unit, t)),
      ""
    ).trim();
  }

  Object field(VariableTree v) {
    var pos = trees.getSourcePositions().getStartPosition(unit, v);
    var line = unit.getLineMap().getLineNumber(pos);
    return Map.of(
      "name",
      v.getName(),
      "type",
      Objects.toString(v.getType(), ""),
      "a",
      ann(v.getModifiers()),
      "doc",
      doc(v),
      "flags",
      v.getModifiers().getFlags().toString(),
      "line",
      line
    );
  }

  void scan(ClassTree c, List<Object> out, String parent) {
    var o = new LinkedHashMap<String, Object>();
    out.add(o);
    var name = parent + c.getSimpleName();
    o.put("name", name);
    o.put("a", ann(c.getModifiers()));
    o.put("doc", doc(c));
    o.put("kind", c.getKind());
    o.put("interfaces", c.getImplementsClause());
    o.put("base", Objects.toString(c.getExtendsClause(), ""));
    o.put(
      "vars",
      c
        .getTypeParameters()
        .stream()
        .map(t -> t.getName())
        .toList()
    );
    var fields = new ArrayList<>();
    var methods = new ArrayList<>();
    var constants = new LinkedHashMap<String, Object>();
    o.put("fields", fields);
    o.put("methods", methods);
    o.put("constants", constants);
    for (var t : c.getMembers()) {
      if (t instanceof ClassTree n) scan(n, out, name + ".");
      if (t instanceof VariableTree v) {
        fields.add(field(v));
        if (
          v.getInitializer() != null &&
          (c.getKind() == Tree.Kind.INTERFACE ||
            v
              .getModifiers()
              .getFlags()
              .contains(javax.lang.model.element.Modifier.FINAL))
        ) constants.put(v.getName().toString(), value(v.getInitializer()));
      }
      if (t instanceof MethodTree m && m.getReturnType() != null) {
        var p = trees.getSourcePositions();
        var lm = unit.getLineMap();
        methods.add(
          Map.of(
            "name",
            m.getName(),
            "type",
            m.getReturnType(),
            "doc",
            doc(m),
            "a",
            ann(m.getModifiers()),
            "args",
            m.getParameters().stream().map(this::field).toList(),
            "start",
            lm.getLineNumber(p.getStartPosition(unit, t)),
            "end",
            lm.getLineNumber(p.getEndPosition(unit, t) - 1)
          )
        );
      }
    }
  }

  Object parse(String src) throws Exception {
    var file = new SimpleJavaFileObject(
      URI.create("string:///Input.java"),
      JavaFileObject.Kind.SOURCE
    ) {
      public CharSequence getCharContent(boolean ignore) {
        return src;
      }
    };
    var errors = new DiagnosticCollector<JavaFileObject>();
    var task = (JavacTask) ToolProvider.getSystemJavaCompiler().getTask(
      null,
      null,
      errors,
      List.of("-proc:none"),
      null,
      List.of(file)
    );
    unit = task.parse().iterator().next();
    trees = Trees.instance(task);
    for (var d : errors.getDiagnostics())
      if (d.getKind() == Diagnostic.Kind.ERROR) return Map.of(
        "error",
        "Java L" + d.getLineNumber() + " " + d.getCode()
      );
    List<Object> classes = new ArrayList<>();
    for (var t : unit.getTypeDecls())
      if (t instanceof ClassTree c) scan(c, classes, "");
    return Map.of(
      "pkg",
      Objects.toString(unit.getPackageName(), ""),
      "staticImports",
      unit
        .getImports()
        .stream()
        .filter(ImportTree::isStatic)
        .map(i -> i.getQualifiedIdentifier())
        .toList(),
      "imports",
      unit
        .getImports()
        .stream()
        .filter(i -> !i.isStatic())
        .map(i -> i.getQualifiedIdentifier())
        .toList(),
      "classes",
      classes
    );
  }

  public static void main(String[] args) throws Exception {
    var in = new BufferedReader(
      new InputStreamReader(System.in, StandardCharsets.UTF_8)
    );
    var out = new PrintWriter(
      new OutputStreamWriter(System.out, StandardCharsets.UTF_8),
      true
    );
    Maven maven = null;
    String line;
    while ((line = in.readLine()) != null) {
      try {
        if (line.startsWith("!")) {
          if (maven == null) maven = new Maven(args);
          String[] query = line.substring(1).split("\t");
          var result =
            query.length > 2
              ? maven.bytecode(query[0])
              : maven.lookup(query[0], query[1]);
          out.println(
            json(
              Map.of(
                "unit",
                result,
                "warnings",
                maven.warnings.stream().toList()
              )
            )
          );
          continue;
        }
        out.println(
          json(
            new Reader().parse(
              new String(
                Base64.getDecoder().decode(line),
                StandardCharsets.UTF_8
              )
            )
          )
        );
      } catch (Throwable t) {
        out.println(json(Map.of("error", t.getClass().getSimpleName())));
      }
    }
  }
}
