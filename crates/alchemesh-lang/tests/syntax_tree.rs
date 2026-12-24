//! The reader says whether a script is well written, and what it says, without calculating it.

use alchemesh_lang::syntax::read;
use alchemesh_lang::syntax::tree::{Arithmetic, Call, Comparison, Element, Expr, ExprKind, StatementKind};

/// Writes an expression with a bracket around every operation, so its shape can be read.
fn show(e: &Expr) -> String {
    let all = |items: &[Expr], between: &str| items.iter().map(show).collect::<Vec<_>>().join(between);
    let bound = |e: &Option<Expr>| e.as_ref().map(show).unwrap_or_default();
    match &e.kind {
        ExprKind::Number(n) => n.to_string(),
        ExprKind::Text(t) => format!("'{t}'"),
        ExprKind::Name(n) => n.clone(),
        ExprKind::List(items) => format!("[{}]", all(items, ", ")),
        ExprKind::Comprehension { item, clauses } => {
            let clause = |names: &[String], unpack: bool| if unpack { format!("({},)", names.join(",")) } else { names.join(",") };
            let loops: String =
                clauses.iter().map(|c| format!(" for {} in {}", clause(&c.names, c.unpack), show(&c.values))).collect();
            format!("[{}{loops}]", show(item))
        }
        ExprKind::Call(call) => show_call(call),
        ExprKind::Element { value, steps } => {
            let step = |s: &Element| match s {
                Element::Index(i) => format!("[{}]", show(i)),
                Element::Slice { start, stop, step } => format!("[{}:{}:{}]", bound(start), bound(stop), bound(step)),
            };
            format!("{}{}", show(value), steps.iter().map(step).collect::<String>())
        }
        ExprKind::Negative(v) => format!("(-{})", show(v)),
        ExprKind::Power { base, exponent } => format!("({} ** {})", show(base), show(exponent)),
        ExprKind::Arithmetic { first, rest } => rest.iter().fold(show(first), |left, (sign, right)| {
            let sign = match sign {
                Arithmetic::Add => "+",
                Arithmetic::Subtract => "-",
                Arithmetic::Multiply => "*",
                Arithmetic::Divide => "/",
                Arithmetic::FloorDivide => "//",
                Arithmetic::Remainder => "%",
            };
            format!("({left} {sign} {})", show(right))
        }),
        ExprKind::Pipe { input, operations } => {
            operations.iter().fold(show(input), |left, call| format!("({left} | {})", show_call(call)))
        }
        ExprKind::Comparison { left, sign, right } => {
            let sign = match sign {
                Comparison::Equal => "==",
                Comparison::NotEqual => "!=",
                Comparison::Less => "<",
                Comparison::LessOrEqual => "<=",
                Comparison::Greater => ">",
                Comparison::GreaterOrEqual => ">=",
            };
            format!("({} {sign} {})", show(left), show(right))
        }
        ExprKind::Not(v) => format!("(not {})", show(v)),
        ExprKind::And(values) => format!("({})", all(values, " and ")),
        ExprKind::Or(values) => format!("({})", all(values, " or ")),
        ExprKind::Conditional { branches, otherwise } => {
            let branches: String =
                branches.iter().map(|b| format!("{} if {} else ", show(&b.value), show(&b.condition))).collect();
            format!("({branches}{})", show(otherwise))
        }
        ExprKind::Lambda { parameters, body } => format!("({} -> #{body})", parameters.join(",")),
    }
}

fn show_call(call: &Call) -> String {
    let argument = |(name, value): (&Option<String>, &Expr)| match name {
        Some(name) => format!("{name}={}", show(value)),
        None => show(value),
    };
    let arguments: Vec<String> = call.arguments.iter().map(|a| argument((&a.name, &a.value))).collect();
    format!("{}({})", call.name, arguments.join(", "))
}

fn shape(expression: &str) -> String {
    match read(expression) {
        Ok(script) => match script.statements.as_slice() {
            [only] => match &only.kind {
                StatementKind::Expression(e) => show(e),
                other => format!("{other:?}"),
            },
            other => format!("{} statements", other.len()),
        },
        Err(error) => error,
    }
}

/// The expected shapes are the ones that Python gives to the same operators.
#[test]
fn operators_bind_as_in_python() {
    for (written, expected) in [
        ("1 + 2 * 3 - 4", "((1 + (2 * 3)) - 4)"),
        ("8 / 4 // 2 % 3", "(((8 / 4) // 2) % 3)"),
        ("-2 ** 2", "(-(2 ** 2))"),
        ("2 ** 3 ** 2", "(2 ** (3 ** 2))"),
        ("2 ** -1", "(2 ** (-1))"),
        ("- + 1", "(-1)"),
        ("a + 1 < b * 2", "((a + 1) < (b * 2))"),
        ("not a and b or c", "(((not a) and b) or c)"),
        ("a or b and not c == d", "(a or (b and (not (c == d))))"),
        ("a if b else c if d else e", "(a if b else c if d else e)"),
        ("(a if b else c) if d else e", "((a if b else c) if d else e)"),
        ("a or b if c and d else e", "((a or b) if (c and d) else e)"),
        ("xs[0][1:][::2]", "xs[0][1::][::2]"),
        ("xs[a if b else c]", "xs[(a if b else c)]"),
    ] {
        assert_eq!(shape(written), expected, "{written}");
    }
}

#[test]
fn calls_lists_and_pipes_keep_their_order() {
    for (written, expected) in [
        ("box(1, h=2, 3)", "box(1, h=2, 3)"),
        ("a | cut(b | move(1, 0, 0)) | mat('x')", "((a | cut((b | move(1, 0, 0)))) | mat('x'))"),
        ("1 + a | f() > 2", "(((1 + a) | f()) > 2)"),
        ("()", "[]"),
        ("(1)", "1"),
        ("(1, 2,)", "[1, 2]"),
        ("[(1,), [2]]", "[[1], [2]]"),
        ("[i for i in range(3)]", "[i for i in range(3)]"),
        ("[x + z for x, z in ps]", "[(x + z) for (x,z,) in ps]"),
        ("[x for (x,) in ps for (y) in x]", "[x for (x,) in ps for y in x]"),
        ("f(x -> x + 1, fn=(p, n) -> p)", "f((x -> #0), fn=(p,n -> #1))"),
    ] {
        assert_eq!(shape(written), expected, "{written}");
    }
}

#[test]
fn the_body_of_a_lambda_ends_where_the_evaluator_ends_it() {
    let script = read("f(x -> x + 1, fn=(p, n) -> [p | g(), n], 3)\n").expect("well written");

    let bodies: Vec<String> = script.lambda_bodies.iter().map(show).collect();

    assert_eq!(bodies, ["(x + 1)", "[(p | g()), n]"]);
}

#[test]
fn every_statement_and_every_part_of_it_knows_its_line() {
    let script = read(
        "# a plate\nplate = box(\n  4, 2,\n  0.4)\n  | cut(cyl(0.5, 1))\n\ndef half(n,\n  by=2) = n / by; assert half(4) ==\\\n 2, 'half'\n",
    )
    .expect("well written");

    let lines: Vec<usize> = script.statements.iter().map(|s| s.line).collect();
    assert_eq!(lines, [2, 7, 8]);
    let StatementKind::Assign { value: Expr { kind: ExprKind::Pipe { input, operations }, .. }, .. } =
        &script.statements[0].kind
    else {
        unreachable!("{:?}", script.statements[0])
    };
    let ExprKind::Call(plate) = &input.kind else { unreachable!("{input:?}") };
    let arguments: Vec<usize> = plate.arguments.iter().map(|a| a.value.line).collect();
    assert_eq!(arguments, [3, 3, 4]);
    assert_eq!(operations[0].line, 5);
    let StatementKind::Macro { parameters, .. } = &script.statements[1].kind else {
        unreachable!("{:?}", script.statements[1])
    };
    assert_eq!(parameters[1].line, 8);
    let StatementKind::Assert { message: Some(message), .. } = &script.statements[2].kind else {
        unreachable!("{:?}", script.statements[2])
    };
    assert_eq!(message.line, 9);
}

/// Each of these ends with `OK` when only the part that is calculated is read.
#[test]
fn a_mistake_is_found_where_nothing_is_calculated() {
    for (script, line) in [
        ("v = 1 if true else 1 2", 1),
        ("v = 1 if true else max(1,, 2)", 1),
        ("xs = [x if x > 0 else for x in [1]]", 1),
        ("a = 1\nv = 1 2 if false else 3", 2),
        ("v = 1 + if false else 2", 1),
        ("v = 1 if true else [1, 2", 1),
        ("a = 1\n\nv = true or (2, 3]", 3),
        ("v = false and max(1 2)", 1),
        ("v = false and box(w=1, w=2)", 1),
        ("v = true or a[]", 1),
        ("v = true or a | 3", 1),
        ("def f(x) = x 2", 1),
        ("a = 1\ndef f(x, y=1 +) = x", 2),
        ("f = x -> x x", 1),
        ("f = (x, y) -> [x,\n  y y]", 2),
        ("xs = [x x for x in []]", 1),
        ("xs = [x if x else for x in []]", 1),
        ("xs = [y for x in [] for y in x x]", 1),
    ] {
        let error = read(script).expect_err(script);

        assert!(error.starts_with(&format!("line {line}: ")), "{script}: {error}");
    }
}

/// A word of the language is also a name that a part or a variable can have.
#[test]
fn a_word_of_the_language_is_a_name_where_a_value_goes() {
    for script in [
        "for = box(1, 1, 1)\nres = for | move(1, 0, 0)",
        "if = 1\nelse = 2\na = if + else\nb = if if if else else",
        "and = 1\nor = and\na = and and or or or",
        "in = [1]\nxs = [x for x in in]",
        "def = 1\nassert = def\nassert assert == def",
    ] {
        assert_eq!(read(script).err(), None, "{script}");
    }
}

/// `not` depends on the scene: it is a name when a part or a variable has it. Both ways of reading
/// these scripts are well written, and the reader does not know which one applies.
#[test]
fn not_is_accepted_as_an_operator_and_as_a_name() {
    for script in [
        "a = not true",
        "a = not not 1 > 2",
        "a = not -1",
        "a = not [1, 2]",
        "a = not [x for x in [1]]",
        "a = not []",
        "a = 1 if not true else 2",
        "not = 3\na = not - 1\nb = not + 1\nc = not * 2\nd = max(not, 1)",
        "not = [1, 2]\na = not[0]\nb = not[0:1]\nc = not[:]\nd = not[1 | f():]\ne = [not]",
        "not = 1\na = not and 1\nb = not or 1\nc = 1 if not else 2\nd = not if not else not",
        "and = 1\na = not and",
        "else = 1\na = not else and 2",
        "for = 1\na = not for - 1",
        "in = 1\na = 1 if not in else not in + 2",
        "if = 1\nor = 1\na = not if or not or",
        "not = box(1, 1, 1)\nq = not | move(1, 0, 0)",
        "a = not(1)",
        "f = not -> not + 1",
        "xs = [not for not in [1]]",
    ] {
        assert_eq!(read(script).err(), None, "{script}");
    }
}

#[test]
fn nesting_has_the_limit_that_the_language_announces() {
    let nested = |depth: usize| format!("a = {}1{}", "(".repeat(depth), ")".repeat(depth));

    assert_eq!(read(&nested(63)).err(), None);
    let error = read(&nested(64)).expect_err("one level too deep");
    assert!(error.starts_with("line 1: expression nesting exceeds limit (128 parser levels)"), "{error}");
}

/// WebAssembly gives a program 1 MB of stack. This gives the reader half of it, for scripts that
/// repeat 100,000 times everything that can be repeated.
#[test]
fn no_script_exhausts_the_stack_or_the_patience() {
    let many = 100_000;
    let scripts = [
        ("(", format!("a = {}", "(".repeat(many)), false),
        ("[ and ]", format!("a = {}{}", "[".repeat(many), "]".repeat(many)), false),
        ("-", format!("a = {}1", "-".repeat(many)), false),
        ("**", format!("a = 1{}", " ** 1".repeat(many)), false),
        ("63 brackets", format!("a = {}1{}", "max([".repeat(31), "])".repeat(31)), true),
        ("+", format!("a = 1{}", " + 1".repeat(many)), true),
        ("*", format!("a = 1{}", " * 1".repeat(many)), true),
        ("not", format!("a = {}1", "not ".repeat(many)), true),
        ("or", format!("a = 1{}", " or 1".repeat(many)), true),
        ("|", format!("a = b{}", " | f()".repeat(many)), true),
        ("[0]", format!("a = b{}", "[0]".repeat(many)), true),
        ("else", format!("a = {}1", "1 if b else ".repeat(many)), true),
        ("for", format!("a = [1{}]", " for x in y".repeat(many)), true),
        ("->", format!("a = {}1", "x -> ".repeat(many)), true),
        ("1 + x ->", format!("a = {}1", "1 + x -> ".repeat(many)), true),
        ("(x -> )", format!("a = {}1{}", "(x -> ".repeat(many), ")".repeat(many)), true),
        ("x -> not[ ]", format!("a = {}1{}", "x -> not[".repeat(many), "]".repeat(many)), true),
        ("x=1", format!("a = f({})", (0..many).map(|i| format!("x{i}=1,")).collect::<String>()), true),
        ("lines", "a = 1\n".repeat(many), true),
    ];

    let answers = std::thread::Builder::new()
        .stack_size(512 * 1024)
        .spawn(move || scripts.map(|(what, script, expected)| (what, read(&script).is_ok(), expected)))
        .expect("a thread starts")
        .join()
        .expect("no script stops the reader");

    for (what, accepted, expected) in answers {
        assert_eq!(accepted, expected, "{what}");
    }
}
