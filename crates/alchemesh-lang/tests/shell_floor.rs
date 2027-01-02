//! Sections just above and below a flat cap distinguish a floor from an empty cavity.
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn strict(script: &str) -> Result<(), String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| ())
}

#[test]
fn a_flat_floor_moves_by_the_requested_share_on_each_side() {
    for (shape, height) in [
        ("cone(50,10,10,z0=5)", 10),
        ("cone(40,20,30,z0=5)", 30),
        (
            "cyl(60,45,segs=8,z0=5) | deform(\"twist\",angle=50,subdivs=12)",
            45,
        ),
    ] {
        for open in [true, false] {
            for (op, outside) in [
                (format!("shell(t,open_top={open})"), 0.0),
                (format!("solidify(t,offset=-1,open_top={open})"), 0.0),
                (format!("solidify(t,offset=0,open_top={open})"), 0.6),
                (format!("solidify(t,offset=1,open_top={open})"), 1.2),
            ] {
                let script = format!(
                    "t=1.2\np={shape} | {op}\nbase=5-{outside}\n\
                     assert section_loops(p,base-0.001)==0\n\
                     assert section_loops(p,base+0.001)==1\n\
                     assert section_loops(p,base+t-0.001)==1\n\
                     assert section_loops(p,base+t+0.001)==2\n\
                     assert section_loops(p,5+{height}/2)==2"
                );
                strict(&script).unwrap_or_else(|err| panic!("{script}: {err}"));
            }
        }
    }
}

#[test]
fn the_wall_above_a_wide_foot_is_not_thinner_than_the_floor() {
    // At z=1.25 the outside radius is 45. Project 1.2 mm normal to a sloping
    // facet into the section, then subtract the two regular 32-gon areas.
    let a = std::f64::consts::PI / 32.0;
    let gap = 1.2 * (4.0 * a.cos()).hypot(1.0) / a.cos();
    let area = 16.0 * (2.0 * a).sin() * (45.0_f64.powi(2) - (45.0 - gap).powi(2));
    strict(&format!(
        "p=cone(50,10,10,z0=0) | shell(1.2)\nassert section_area(p,1.25)>={}",
        area - 1e-5
    ))
    .expect("the sloping wall must still carry 1.2 mm of material");
}

#[test]
fn a_flat_ceiling_works_upside_down_and_when_the_floor_is_trimmed() {
    for shape in [
        "cone(10,50,10,z0=0)",
        "loft([(j/4,[((10+j)*cos(i*pi/12),(10+j)*sin(i*pi/12)) for i in range(24)]) for j in range(41)])",
    ] {
        strict(&format!(
            "p={shape} | solidify(1.2,offset=0,open_top=false)\n\
             assert section_loops(p,0.599)==1\nassert section_loops(p,0.601)==2\n\
             assert section_loops(p,9.399)==2\nassert section_loops(p,9.401)==1\n\
             assert section_loops(p,10.599)==1"
        ))
        .unwrap_or_else(|err| panic!("{shape}: {err}"));
    }
}

#[test]
fn the_floor_must_leave_room_for_the_cavity() {
    for op in [
        "shell(1.2)",
        "solidify(1.2,open_top=true)",
        "solidify(1.2,offset=0,open_top=false)",
        "shell(0.6,open_top=false)",
    ] {
        for z in [0, 1, 20] {
            let src = format!("p=box(40,30,1.2,z0={z}) | {op}");
            let err = strict(&src).expect_err("no cavity remains");
            assert!(
                err.contains("floor") && err.contains("thickness"),
                "{src}: {err}"
            );
        }
    }
    strict("p=box(40,30,1.205,z0=0) | shell(1.2)\nassert section_loops(p,1.202)==2")
        .expect("a shallow cavity still fits");
    strict("p=box(40,30,1,z0=0) | solidify(1.2,offset=1)\nassert section_loops(p,0.5)==2")
        .expect("an outward offset leaves the entire cavity");
}

#[test]
fn a_shallow_lid_has_only_a_ceiling_to_offset() {
    // A 2.1 mm high box with its lower face missing.
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    scene.insert_asset(
        "lid.obj",
        b"v -14 -14 0\nv 14 -14 0\nv 14 14 0\nv -14 14 0\n\
          v -14 -14 2.1\nv 14 -14 2.1\nv 14 14 2.1\nv -14 14 2.1\n\
          f 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\nf 5 6 7 8\n"
            .to_vec(),
    );
    eval_script(
        &mut scene,
        Dialect::Pipe,
        "p=load(\"lid.obj\") | shell(1.2,open_top=false)\n\
         assert section_loops(p,0.899)==2\nassert section_loops(p,0.901)==1",
    )
    .expect("the opening leaves 0.9 mm of cavity below the ceiling");
}

#[test]
fn a_bottom_that_was_turned_and_turned_back_gets_the_same_floor() {
    // 1e-5 degrees is what is left after a turn in a 32-bit file. The cavity starts 1.2 mm up,
    // so a cut just below it is the whole disk and a cut just above it is a ring.
    for turn in ["", " | rot(0,1e-5,0)", " | rot(0,-1e-7,0)"] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!(
            "units(\"mm\")\np = cone(50,10,10,z0=0){turn} | shell(1.2)
assert section_loops(p,1.199) == 1\nassert section_loops(p,1.201) == 2"
        );
        eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
    }
}

#[test]
fn a_cavity_that_a_file_cannot_hold_is_refused() {
    for script in [
        "p = box(30,20,1.2000001,z0=0) | shell(1.2)",
        "p = box(30,20,2.4000001,z0=0) | shell(1.2,open_top=false)",
        "p = cone(20,15,1.2000001,z0=0) | shell(1.2)",
    ] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let error = eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect_err(script);
        assert!(error.contains("no room for a cavity"), "{script}: {error}");
    }
}

#[test]
fn a_chamfer_narrower_than_the_wall_keeps_the_floor_and_the_wall() {
    // The offset chamfer ends under the floor, so the cavity is a plain box.
    for (width, wall) in [(0.5, 1.0), (0.5, 1.2), (0.8, 2.0), (1.0, 2.0)] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let (below, above) = (wall - 0.01, wall + 0.01);
        let ring = 60.0 * 40.0 - (60.0 - 2.0 * wall) * (40.0 - 2.0 * wall);
        let script = format!(
            "units(\"mm\")\np = box(60,40,30,z0=0) | bevel(bottom_rim,{width}) | shell({wall})
assert section_loops(p,{below}) == 1\nassert section_loops(p,{above}) == 2
assert abs(section_area(p,{wall}+1) - {ring}) < 0.01"
        );
        eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
    }
}
