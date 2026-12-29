//! A live session reads an attached file once, however often the rest of its line changes. What it
//! shows and says is what a new scene shows and says.

use alchemesh_core::import::files_read;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

/// A square with `side`, a hole and a second color.
fn drawing(side: f64) -> Vec<u8> {
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 40 40\"><path fill=\"#102030\" fill-rule=\"evenodd\" \
         d=\"M0 0H{side}V{side}H0ZM2 2H4V4H2Z\"/><rect x=\"30\" y=\"30\" width=\"4\" height=\"5\" fill=\"#ff0000\"/></svg>"
    )
    .into_bytes()
}

/// The same with a text, which the reader leaves out and says so.
fn drawing_with_a_text(side: f64) -> Vec<u8> {
    let file = String::from_utf8(drawing(side)).expect("a text");
    file.replace("</svg>", "<text x=\"1\" y=\"1\">a</text></svg>").into_bytes()
}

fn session(memory: usize, files: &[(&str, Vec<u8>)]) -> Session {
    let mut start = Scene::new();
    start.allow_fs_import = false;
    let mut session = Session::new(start, memory);
    session.set_strict(false);
    for (name, bytes) in files {
        session.insert_asset(*name, bytes.clone());
    }
    session
}

/// All that a run leaves: every field of every face, the notes and the warnings, or the error.
fn left(session: &mut Session, script: &str) -> String {
    // After an error the scene is the one before it.
    let said = match session.run(script) {
        Ok(seen) => seen.warnings,
        Err(error) => return error.to_string(),
    };
    let scene = session.scene();
    let parts: Vec<_> = scene.part_names().iter().map(|name| format!("{name}: {:?}", scene.get_part(name))).collect();
    format!("{said:?}\n{}", parts.join("\n"))
}

/// Run `script` in the live session, and compare all with a session that starts now. Says how many
/// files the live one read.
fn read_by(live: &mut Session, files: &[(&str, Vec<u8>)], script: &str) -> usize {
    let before = files_read();
    let seen = left(live, script);
    let read = files_read() - before;
    assert!(seen == left(&mut session(DEFAULT_MEMORY, files), script), "not the same as a new scene: {script}\n{:.400}", seen);
    read
}

#[test]
fn a_file_is_read_once_while_the_rest_of_its_line_changes() {
    let files = [("a.svg", drawing(20.0)), ("said.svg", drawing_with_a_text(20.0))];
    for name in ["a.svg", "said.svg"] {
        let mut live = session(DEFAULT_MEMORY, &files);
        let first = format!("p = load(\"{name}\") | move(1, 0, 0)");
        assert_eq!(read_by(&mut live, &files, &first), 1);
        for line in [
            "p = load(FILE) | move(2, 0, 0)",
            "p = load(FILE, at=(3, 0, 0)) | rot(0, 0, 30)",
            "q = box(1, 1, 1) | bevel(all, 0.1)\np = load(FILE) | scale(2) | mat(\"ink\", color=(0.1, 0.2, 0.6))",
            "p = load(FILE) | cut(box(3, 3, 9))",
            "def stood(x) = load(FILE) | move(x, 0, 0)\np = stood(4)\nq = stood(90)",
            "p = load(FILE) | move(1, 0, 0)",
        ] {
            let script = line.replace("FILE", &format!("\"{name}\""));
            assert_eq!(read_by(&mut live, &files, &script), 0, "{script}");
        }
    }
    let mut live = session(DEFAULT_MEMORY, &files);
    assert!(left(&mut live, "p = load(\"said.svg\") | move(1, 0, 0)").contains("text"), "the reader says what it left out");
}

#[test]
fn another_file_under_the_same_name_takes_its_place() {
    let line = |x: f64| format!("p = load(\"a.svg\") | move({x}, 0, 0)");
    let (old, new) = ([("a.svg", drawing(20.0))], [("a.svg", drawing_with_a_text(25.0))]);
    let mut live = session(DEFAULT_MEMORY, &old);
    assert_eq!(read_by(&mut live, &old, &line(1.0)), 1);

    live.insert_asset("a.svg", new[0].1.clone());
    assert_eq!(read_by(&mut live, &new, &line(1.0)), 1, "the same line, and another file");
    assert_eq!(read_by(&mut live, &new, &line(2.0)), 0);

    live.insert_asset("a.svg", b"no drawing".to_vec());
    for _ in 0..2 {
        assert_eq!(read_by(&mut live, &[("a.svg", b"no drawing".to_vec())], &line(3.0)), 1, "an error is not kept");
    }

    live.remove_asset("a.svg");
    assert!(left(&mut live, &line(2.0)).contains("upload 'a.svg'"), "a file that is gone does not load");

    live.insert_asset("a.svg", old[0].1.clone());
    read_by(&mut live, &old, &line(2.0));
}

#[test]
fn a_file_is_read_again_when_it_is_read_in_another_way() {
    let solid = b"v 0 0 0\nv 2 0 0\nv 0 6 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n".to_vec();
    let files = [("a.svg", drawing(20.0)), ("b.obj", solid.clone()), ("b.stl", solid)];
    let mut live = session(DEFAULT_MEMORY, &files);
    for script in [
        "p = load(\"a.svg\")",
        "p = load(\"a.svg\", colors=true)",
        "p = load(\"a.svg\", colors=false)",
        "p = load(\"b.obj\")",
        "p = load(\"b.obj\", yup=true)",
        "p = load(\"b.obj\", yup=false)",
        "p = load(\"b.stl\")",
        "units(\"cm\")\np = load(\"a.svg\")",
    ] {
        assert_eq!(read_by(&mut live, &files, script), 1, "{script}");
    }
}

#[test]
fn the_kept_files_stay_inside_the_memory_of_the_session() {
    let names = ["a.svg", "b.svg", "c.svg", "d.svg"];
    let files: Vec<_> = names.iter().zip([20.0, 21.0, 22.0, 23.0]).map(|(name, side)| (*name, drawing(side))).collect();
    let line = |name: &str, x: usize| format!("p = load(\"{name}\") | move({x}, 0, 0)");
    let mut scene = Scene::new();
    scene.insert_asset("a.svg", files[0].1.clone());
    let loaded = scene.load_asset_mesh_with_opts("a.svg", None).expect("a drawing");
    // The lists of a mesh reserve room while they grow, and a copy has none of it.
    let kept = loaded.clone();
    let one = kept.heap_bytes();
    assert!(loaded.heap_bytes() > one, "the reader left no room to test with");

    // Half of the memory is for these results, so two and a half fit.
    let mut live = session(5 * one, &files);
    for (x, name) in names.iter().enumerate() {
        assert_eq!(read_by(&mut live, &files, &line(name, x)), 1);
    }
    assert_eq!(read_by(&mut live, &files, &line("d.svg", 10)), 0, "the last one is there");
    assert_eq!(read_by(&mut live, &files, &line("a.svg", 11)), 1, "the first one made room");

    // One can take half of that room and no more.
    for (memory, read) in [(4 * one, 0), (4 * one - 8, 1)] {
        let mut small = session(memory, &files);
        assert_eq!(read_by(&mut small, &files, &line("a.svg", 1)), 1);
        assert_eq!(read_by(&mut small, &files, &line("a.svg", 2)), read, "{memory} bytes for one of {one}");
    }
}
