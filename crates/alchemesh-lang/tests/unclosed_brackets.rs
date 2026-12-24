//! A bracket that never closes, or closes with the other kind, is an error with a line number, also where the evaluator skips the
//! code around it, and no arrangement of tokens takes the program down.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::panic::{catch_unwind, AssertUnwindSafe};

fn eval(src: &str) -> Result<String, String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, src).map(|obs| obs.text)
}

#[test]
fn an_open_bracket_in_skipped_code_is_reported_on_its_own_line() {
    for (src, line, bracket) in [
        ("a = 1 or (2", 1, "'('"),
        ("a = 0 and [1", 1, "'['"),
        ("a = 1 if true else (2", 1, "'('"),
        ("a = 1 or not (2", 1, "'('"),
        ("a = (p, n) -> max(p, 2", 1, "'('"),
        ("a = p -> [p, 2", 1, "'['"),
        ("b = 2\na = 1 or max(2, 3\nc = box(1, 1, 1)\n", 2, "'('"),
    ] {
        let err = eval(src).expect_err(src);
        assert!(err.starts_with(&format!("line {line}: ")), "{src:?}: {err}");
        assert!(err.contains(bracket), "{src:?}: {err}");
    }
}

#[test]
fn a_bracket_closed_by_the_other_kind_in_skipped_code_is_reported() {
    for (src, line, open, close) in [
        ("a = 1 or (2, 3]", 1, "'('", "']'"),
        ("a = 1 or [2)", 1, "'['", "')'"),
        ("a = 0 and (1, [2)", 1, "'['", "')'"),
        ("a = 0 and max(1, [2, 3)", 1, "'['", "')'"),
        ("a = 1 if true else (2]", 1, "'('", "']'"),
        ("a = (1 or [2)", 1, "'['", "')'"),
        ("a = p -> [p, 2)", 1, "'['", "')'"),
        ("b = 2\na = 1 or max(2,\n  3]\n", 3, "'('", "']'"),
    ] {
        let err = eval(src).expect_err(src);
        assert!(err.starts_with(&format!("line {line}: ")), "{src:?}: {err}");
        assert!(err.contains(open) && err.contains(close), "{src:?}: {err}");
    }
}

#[test]
fn closed_brackets_in_skipped_code_still_evaluate() {
    for src in [
        "a = 1 or (2)",
        "a = 0 and [1, (2)]",
        "a = 1 if true else (2, [3])",
        "a = [1 or (2), 0 and [3]]",
        "a = max(1 if true else (2), 3)",
        "a = (p, n) -> max(p, [n][0])",
    ] {
        assert_eq!(eval(src).err(), None, "{src:?}");
    }
}

/// Every case is a random run of tokens, so most of them are wrong. An error is fine, a panic is not.
#[test]
fn random_token_sequences_never_panic() {
    const TOKENS: &[&str] = &[
        "(", ")", "[", "]", ",", "=", "==", "<", ">=", "!=", "|", "+", "-", "*", "**", "/", "//", "%", ":", ";", "\n",
        "->", "0", "1", "2.5", "\"s\"", "a", "b", "x", "f", "_t", "true", "false", "pi", "if", "else", "for", "in",
        "range", "and", "or", "not", "def", "assert", "box(1,1,1)", "cut", "move", "max", "rect2d(1,1)", "len", "top",
    ];
    // SplitMix64: https://prng.di.unimi.it/splitmix64.c
    let mut state = 20_261_224_u64;
    let mut next = |bound: usize| {
        state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) % bound as u64) as usize
    };
    for case in 0..20_000 {
        let words: Vec<&str> = (0..3 + next(12)).map(|_| TOKENS[next(TOKENS.len())]).collect();
        let src = format!("a = {}", words.join(" "));
        let outcome = catch_unwind(AssertUnwindSafe(|| eval(&src)));
        assert!(outcome.is_ok(), "case {case} panicked: {src:?}");
    }
}
