use alchemesh_core::export::export_mesh_bytes_with_unit;
use alchemesh_core::primitives::make_box;
use alchemesh_core::Unit;
use std::process::Command;

#[test]
fn inspect_reports_geometry_in_the_requested_unit() {
    let mesh = make_box(12.0, 10.0, 8.0, 1);
    for (ext, unit, width, expected_volume) in [
        ("glb", "mm", 12.0, 960.0),
        ("glb", "m", 0.012, 9.60e-7),
        ("obj", "mm", 12.0, 960.0),
        ("stl", "mm", 12.0, 960.0),
    ] {
        let path =
            std::env::temp_dir().join(format!("alchemesh-inspect-units-{}.{ext}", std::process::id()));
        let bytes = export_mesh_bytes_with_unit(&mesh, ext, Unit::Millimeter).unwrap();
        std::fs::write(&path, bytes).unwrap();
        let output = Command::new(env!("CARGO_BIN_EXE_alchemesh"))
            .args(["inspect", "--unit", unit, "--json"])
            .arg(&path)
            .output()
            .unwrap();
        std::fs::remove_file(path).unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(report["unit"], unit);
        for field in ["features", "invariants"] {
            let actual = report[field]["size"][0].as_f64().unwrap();
            assert!(
                (actual - width).abs() < width * 1e-6,
                "{ext} {field}: {actual} {unit}"
            );
        }
        let volume = report["invariants"]["volume"].as_f64().unwrap();
        assert!(
            (volume - expected_volume).abs() < expected_volume * 1e-6,
            "{ext}: {volume}"
        );
    }
}

#[test]
fn inspect_says_what_the_file_loses() {
    let path = std::env::temp_dir().join(format!("alchemesh-inspect-losses-{}.obj", std::process::id()));
    std::fs::write(&path, "v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl steel\nf 1 2 3\nl 1 2\n").unwrap();
    let run = |more: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_alchemesh")).arg("inspect").arg(&path).args(more).output().unwrap()
    };
    let loss = "OBJ features not kept on import: materials, lines and points";

    let text = run(&[]);
    let json = run(&["--json"]);
    std::fs::remove_file(&path).unwrap();

    assert!(String::from_utf8_lossy(&text.stderr).contains(&format!("WARN: {loss}")), "{text:?}");
    let answer: serde_json::Value = serde_json::from_slice(&json.stdout).unwrap();
    assert_eq!(answer["warnings"], serde_json::json!([loss]), "{answer}");
}
