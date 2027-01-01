//! An opened top must still take a flat lid at the original height.
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn rim(script: &str, height: f64) -> Result<Vec<f64>, String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(
        &mut scene,
        Dialect::Pipe,
        &format!("units(\"mm\")\nt = 1.2\n{script}"),
    )?;
    let mesh = scene.get_part("cup").map_err(|e| e.to_string())?;
    let mut radii = Vec::new();
    for face in mesh.faces.iter().filter(|f| f.has_tag("rim")) {
        for &id in &face.verts {
            let p = mesh.verts[id];
            if (p.z - height).abs() >= 1e-8 {
                return Err(format!("{script}: rim at z={}, expected {height}", p.z));
            }
            radii.push(p.x.hypot(p.y));
        }
    }
    if radii.is_empty() {
        return Err(format!("{script}: missing rim"));
    }
    Ok(radii)
}

#[test]
fn a_twisted_vase_keeps_the_plane_of_its_opening() {
    rim(
        "cup = cyl(60,45,segs=8,z0=0) | deform(\"twist\",angle=50,subdivs=12) | shell(t)",
        45.0,
    )
    .expect("twisted vase");
}

#[test]
fn the_wall_meets_the_lid_at_full_thickness_on_either_slope() {
    for (script, rise) in [
        ("cup = cone(20,40,30,z0=5) | shell(t)", 30.0),
        ("cup = cone(20,40,5,z0=30) | shell(t)", 5.0),
        ("cup = shell(cone(40,20,30,z0=5), t)", 30.0),
        (
            "cup = cone(20,40,30,z0=5) | mat(\"glass\") | solidify(t,offset=0,open_top=true)",
            30.0,
        ),
    ] {
        let radii = rim(script, 35.0).expect("tapered cup");
        let width = radii.iter().copied().fold(f64::MIN, f64::max)
            - radii.iter().copied().fold(f64::MAX, f64::min);
        // At a facet midpoint, project the horizontal gap onto the sloping wall normal.
        let chord = (std::f64::consts::PI / 32.0).cos();
        let slope = 20.0 * chord / rise;
        let thickness = width * chord / slope.hypot(1.0);
        assert!(
            (thickness - 1.2).abs() < 1e-8,
            "{script}: wall is {thickness} mm"
        );
    }
}

#[test]
fn trimming_the_floor_of_a_dense_loft_keeps_the_open_rim_level() {
    // Four rings lie below the 1.2 mm cavity floor. A normal offset alone would
    // also carry the ring just below the lid through it.
    rim(
        "def ring(r) = [(r*cos(i*pi/6),r*sin(i*pi/6)) for i in range(12)]
         cup = loft([(j/4,ring(20+j/12)) for j in range(121)]) | shell(t)",
        30.0,
    )
    .expect("loft with a trimmed floor");
}

#[test]
fn a_shallow_tray_keeps_the_floor_even_when_it_is_close_to_the_rim() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(
        &mut scene,
        Dialect::Pipe,
        "tray = box(30,20,2,z0=0) | solidify(1.2,open_top=true)",
    )
    .expect("shallow tray");
    let volume = scene.get_invariants("tray").unwrap().signed_volume;
    let expected = 30.0 * 20.0 * 2.0 - 27.6 * 17.6 * 0.8;
    assert!(
        (volume - expected).abs() < 1e-8,
        "{volume} instead of {expected}"
    );
}

/// Runs the script in strict mode, with its own assertions.
fn holds(script: &str) {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect(script);
}

#[test]
fn a_rounded_top_edge_keeps_the_mouth_open() {
    // The flat top that opens is 52 x 32 mm. At 29.9 mm the outside is about 53.5 x 33.5 mm,
    // so a 2 mm wall leaves less than 53.5 * 33.5 - 48 * 28 = 448 mm2 of material there.
    for segs in [4, 8] {
        holds(&format!(
            "p = box(60,40,30,z0=0) | bevel(all,4,segs={segs}) | shell(2)\nassert section_area(p,29.9) < 448"
        ));
        // Half of the wall goes outward here. Every step of the rounding has to move alike.
        for shape in ["box(60,40,30,z0=0)", "cyl(30,30,z0=0)"] {
            holds(&format!("p = {shape} | bevel(top_rim,4,segs={segs}) | solidify(2,offset=0,open_top=true)"));
        }
    }
    // A chamfer narrower than the wall, with the wall outside: 64 x 44 mm around 60 x 40 mm,
    // and the edge under the chamfer stays below the lid, 2 mm from both faces.
    holds(
        "p = box(60,40,30,z0=0) | bevel(top_rim,1) | solidify(2,offset=1,open_top=true)
assert abs(size_z(p) - 32) < 0.001
assert abs(section_area(p,28) - 416) < 0.01
assert abs(section_area(p,29.89) - (64 * 44 - 58.22 * 38.22)) < 0.1",
    );
    holds("p = cyl(30,30,z0=0) | bevel(top_rim,3,segs=6) | shell(2.5)\nassert section_area(p,29.9) < 850");
}

#[test]
fn a_lip_under_the_opening_keeps_its_thickness() {
    // The underside climbs from (25,20) to (30,20.5). Moved 1.2 mm along its normal it
    // crosses z=21.5 at r=27.94, which leaves a ring of 373 mm2 on 32 sides.
    holds(
        "p = revolve([(0,0),(20,0),(25,20),(30,20.5),(30,22),(0,22)]) | shell(1.2)
assert section_area(p,21.5) > 350
assert section_area(p,21.5) < 410",
    );
}
