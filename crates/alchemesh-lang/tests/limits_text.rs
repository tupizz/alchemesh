//! The limits that the program and its guides state are the ones that the evaluator applies.
//!
//! Each row gives a script at the limit, which must run, and one just past it, which must fail.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, spec_topic, Dialect, SPEC_PIPE};

const REFERENCE: &str = include_str!("../../../docs/reference/language-and-formats.md");
const SKILL: &str = include_str!("../../../skills/alchemesh/SKILL.md");

fn eval(script: &str) -> Result<(), String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).map(|_| ())
}

/// `2,048` and `` `2048` `` both read as `2048`.
fn plain(text: &str) -> String {
    text.replace([',', '`'], "")
}

fn assert_limit(name: &str, limit: usize, script: impl Fn(usize) -> String) {
    eval(&script(limit)).unwrap_or_else(|e| panic!("{name}: {limit} must be allowed: {e}"));
    let err = eval(&script(limit + 1)).expect_err(name);
    assert!(err.contains(&limit.to_string()), "{name}: the error must state {limit}: {err}");
}

#[test]
fn range_limit() {
    assert_limit("range", 2048, |n| format!("xs = [i for i in range({n})]"));
}

#[test]
fn placement_limit() {
    assert_limit("at=[...]", 512, |n| format!("p = box(1, 1, 1, at=[(2 * i, 0, 0) for i in range({n})])"));
}

#[test]
fn comprehension_step_limit() {
    let full = "xs = [i for i in range(2048)]\n".repeat(15);
    assert_limit("comprehension steps", 32_768, |n| {
        format!("{full}ys = [i for i in range(2047)]\nzs = [i for i in range({})]", n - 15 * 2048 - 2047)
    });
}

#[test]
fn macro_call_limit() {
    let full = "xs = [f(i) for i in range(2048)]\n".repeat(3);
    assert_limit("macro calls", 8192, |n| {
        format!("def f(a) = a\n{full}ys = [f(i) for i in range(2047)]\nzs = [f(i) for i in range({})]", n - 3 * 2048 - 2047)
    });
}

#[test]
fn macro_depth_limit() {
    assert_limit("macro depth", 16, |n| {
        let chain: String = (1..n).map(|i| format!("def f{i}(a) = f{}(a)\n", i - 1)).collect();
        format!("def f0(a) = a\n{chain}v = f{}(1)", n - 1)
    });
}

#[test]
fn statement_limit() {
    assert_limit("statements", 4096, |n| "a = 1\n".repeat(n));
}

#[test]
fn copy_limit() {
    assert_limit("array", 256, |n| format!("p = box(1, 1, 1) | array({n}, (2, 0, 0), union=false)"));
}

#[test]
fn every_text_states_those_limits() {
    let topic = spec_topic("limits").expect("limits topic exists");
    let texts = [
        ("spec", SPEC_PIPE, ["4096 stmts", "2048 range", "512 at/batch", "32768 comp", "16/8192 macro", "256 array"]),
        (
            "limits topic",
            topic,
            [
                "4096 default",
                "comprehensions: 2048 items",
                "batches: 512 items",
                "32768 total comprehension steps",
                "16 call depth 8192 macro calls",
                "max 256 copies",
            ],
        ),
        (
            "SKILL.md",
            SKILL,
            [
                "eval:** 4096",
                "comprehensions:** 2048 items",
                "batches:** 512 items",
                "32768 total comprehension steps",
                "16 call depth 8192 calls/eval",
                "max 256 copies",
            ],
        ),
        (
            "language reference",
            REFERENCE,
            [
                "statement limit is 4096",
                "2048 items per range()",
                "up to 512 placements",
                "32768 comprehension steps",
                "8192 macro calls",
                "nest 16 deep",
            ],
        ),
    ];
    for (name, text, phrases) in texts {
        let text = plain(text);
        for phrase in phrases {
            assert!(text.contains(phrase), "{name} does not state \"{phrase}\"");
        }
    }
}
