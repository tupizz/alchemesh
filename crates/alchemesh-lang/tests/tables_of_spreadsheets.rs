//! `load_csv` reads what Excel, Sheets and Numbers save.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// Runs a script beside the table. Every `check` in it is a box that is there only when the check holds.
fn holds(table: &str, options: &str, checks: &[&str]) {
    for check in checks {
        let mut scene = Scene::new();
        scene.insert_asset("t.csv", table.as_bytes().to_vec());
        let script = format!("rows = load_csv(\"t.csv\"{options})\na = box(1 if {check} else 2, 1, 1)");
        eval_script(&mut scene, Dialect::Pipe, &script).unwrap_or_else(|e| panic!("{check}: {e}"));
        let width = scene.get_part("a").expect("the box").aabb();
        assert!((width.max.x - width.min.x - 1.).abs() < 1e-9, "{check} in {table:?}");
    }
}

#[test]
fn quotes_hold_separators_line_breaks_and_quotes() {
    holds("\"Rio, RJ\",7\n", "", &["len(rows) == 1", "len(rows[0]) == 2", "rows[0][0] == 'Rio, RJ'", "rows[0][1] == 7"]);
    holds("\"two\nlines\",7\nnext,8\n", "", &["len(rows) == 2", "rows[0][1] == 7", "rows[1][1] == 8"]);
    holds("\"a \"\"b\"\"\",7\n", "", &["rows[0][0] == 'a \"b\"'"]);
    // A quote in the middle of a cell is a letter, as in inches.
    holds("pipe 5\",7\n", "", &["rows[0][0] == 'pipe 5\"'", "rows[0][1] == 7"]);
}

#[test]
fn a_decimal_comma_is_a_number_when_it_separates_no_cells() {
    holds("Jan;23,5\nFev;-1.234,75\n", ", sep=';'", &["rows[0][1] == 23.5", "rows[1][1] == -1234.75"]);
    holds("Jan;1.5\nFev;12,3,4\n", ", sep=';'", &["rows[0][1] == 1.5", "rows[1][1] == '12,3,4'"]);
    holds("23,5\n", "", &["len(rows[0]) == 2", "rows[0][0] == 23"]);
}

#[test]
fn the_mark_of_excel_is_not_in_the_first_cell() {
    holds("\u{feff}7,8\r\n9,10\r\n", "", &["rows[0][0] == 7", "rows[1][1] == 10", "len(rows) == 2"]);
}

#[test]
fn what_was_read_before_is_read_the_same() {
    holds("month,value\n\n# a note\nJan, 23 \nFev,\n", ", header=true", &["len(rows) == 2", "rows[0][1] == 23", "rows[1][1] == ''"]);
    holds("a\tb\n1\t2\n", ", header=true, sep='\t'", &["rows[0][1] == 2"]);
}

#[test]
fn a_quote_that_never_closes_is_an_error_with_its_line() {
    let mut scene = Scene::new();
    scene.insert_asset("t.csv", b"a,1\n\"b,2\nc,3\n".to_vec());
    let error = eval_script(&mut scene, Dialect::Pipe, "rows = load_csv(\"t.csv\")").expect_err("an open quote");
    assert!(error.contains("never closes"), "{error}");
}
