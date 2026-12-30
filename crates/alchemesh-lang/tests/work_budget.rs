//! One budget for everything that a script can repeat.
//!
//! A scene that takes about a second runs, however it is written. A script without an end stops,
//! at the same step on every computer, and says why.

use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};

fn run(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    scene
}

fn refusal(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err(script)
}

fn number(scene: &Scene, name: &str) -> f64 {
    scene.get_scalar(name).unwrap_or_else(|| panic!("no number '{name}'"))
}

/// The error of a script that asks for too much.
fn assert_stops(script: &str, line: usize) {
    let error = refusal(script);
    assert!(error.starts_with(&format!("line {line}: ")), "{error}\n{script}");
    assert!(error.contains("work budget"), "{error}\n{script}");
}

// Scenes that people make

const LAWN: &str = "\
_b = tube([(0,0,0),(0,0.02,0.1),(0,0.06,0.18)], r=0.008, segs=3, scale_end=0.05)
n = inst(_b, at=[(rand(i,1)*10-5, rand(i,2)*10-5, 0) for i in range(20000)], \
rot=[(rand(i,3)*30-15, rand(i,4)*30-15, rand(i,5)*360) for i in range(20000)], \
scale=[0.6+rand(i,6)*0.9 for i in range(20000)], name=\"blade\")";

#[test]
fn a_lawn_of_20000_blades_each_with_its_own_turn_and_size() {
    assert_eq!(number(&run(LAWN), "n"), 20_000.0);
}

#[test]
fn a_terrain_of_200_by_200_points() {
    let scene = run("_h = [[noise(x*0.03, y*0.03) for x in range(200)] for y in range(200)]\n\
                     land = heightfield(_h, cell=0.05, base=-0.3)");
    let size = scene.get_part("land").expect("the terrain").aabb();
    assert!((size.max.x - size.min.x - 199.0 * 0.05).abs() < 1e-9, "{size:?}");
}

#[test]
fn a_stone_at_each_of_5000_scattered_points() {
    let scene = run("_p = scatter(box(10, 10, 0.1), 5000, faces=top)\n\
                     n = inst(icosphere(0.02), at=[(p[0], p[1], p[2] + 0.01*rand(i)) for (i, p) in \
                     [(i, _p[i]) for i in range(len(_p))]], name=\"stone\")");
    assert_eq!(number(&scene, "n"), 5000.0);
}

#[test]
fn a_board_with_the_rings_of_wood_by_formula_and_a_helper() {
    // 64 x 64 squares on each side, and the helper runs three times at each corner.
    let scene = run("def ring(p) = 0.5 + 0.5*sin(40*(hypot(p[0], p[2]) + 0.15*noise(p[0]*2, p[1]*0.6, p[2]*2)))\n\
                     board = box(1, 3, 0.1) | subsurf(4, crease=true) | subsurf(2, crease=true) \
                     | vcolor(fn=(p, n) -> (0.35+0.3*ring(p), 0.2+0.2*ring(p), 0.1+0.08*ring(p)))");
    let board = scene.get_part("board").expect("the board");
    assert_eq!(board.faces.len(), 6 * 64 * 64);
    assert!(board.faces.iter().all(|face| face.colors.len() == face.verts.len()));
}

#[test]
fn a_tree_of_seven_levels_that_joins_lists() {
    let scene = run("def twig(a, b, r) = tube([a, b], r=r, segs=6, scale_end=0.7)\n\
        def grow(x, y, z, az, el, len, r, n, x2=x+len*cos(el)*cos(az), y2=y+len*cos(el)*sin(az), z2=z+len*sin(el)) = \
        [twig((x,y,z), (x2,y2,z2), r)] + ([] if n <= 0 else concat(\
        grow(x2, y2, z2, az+0.4, el-0.35, len*0.78, r*0.7, n-1), \
        grow(x2, y2, z2, az+2.5, el-0.3, len*0.75, r*0.65, n-1), \
        grow(x2, y2, z2, az+4.5, el-0.1, len*0.8, r*0.68, n-1)))\n\
        _all = grow(0, 0, 0, 0, pi/2, 1.2, 0.12, 6)\n\
        n = len(_all)\n\
        tree = merge(_all)");
    assert_eq!(number(&scene, "n"), 1093.0, "1 + 3 + 9 + ... + 729 branches");
    assert!(scene.get_part("tree").is_ok());
}

#[test]
fn a_long_list_is_made_joined_read_and_added() {
    let scene = run("_a = [i for i in range(30000)] + [i for i in range(30000)]\n\
                     n = len(_a)\ns = sum([_a[i] for i in range(n)])\nm = len(linspace(0, 1, 3000))");
    assert_eq!((number(&scene, "n"), number(&scene, "m")), (60_000.0, 3000.0));
    assert_eq!(number(&scene, "s"), 30_000.0 * 29_999.0);
}

// Scripts without an end

#[test]
fn loops_inside_loops_stop() {
    assert_stops("a = 1\nx = [i*j*k for i in range(2000) for j in range(2000) for k in range(2000)]", 2);
}

#[test]
fn a_recursion_that_grows_stops() {
    // Fifteen levels are allowed. Four calls in each would be a thousand million.
    assert_stops("def f(n) = 1 if n <= 0 else f(n-1) + f(n-1) + f(n-1) + f(n-1)\nx = f(15)", 1);
}

#[test]
fn a_list_that_doubles_stops() {
    let joined = format!("x = [1]\n{}", "x = x + x\n".repeat(60));
    let nested = format!("x = [1]\n{}", "x = [x, x]\n".repeat(60));
    let concat = format!("x = [1]\n{}", "x = concat(x, x, x)\n".repeat(60));
    for script in [joined, nested, concat] {
        let error = refusal(&script);
        assert!(error.contains("work budget"), "{error}");
    }
}

#[test]
fn a_count_with_no_measure_stops_before_it_takes_memory() {
    assert_stops("x = range(1000000000)", 1);
    assert_stops("a = 1\nx = [i for i in range(-1000000000, 1000000000)]", 2);
    assert_stops("x = linspace(0, 1, 1000000000)", 1);
    assert_stops("_b = box(1, 1, 1)\nx = scatter(_b, 1000000000)", 2);
}

#[test]
fn copies_of_a_long_text_or_list_stop() {
    let long = format!("s = \"0123456789abcdef\"\n{}", "s = s + s\n".repeat(15));
    assert_stops(&format!("{long}x = [s for i in range(1000000)]"), 17);
    assert_stops("_x = [i for i in range(20000)]\ny = [_x for i in range(100000)]", 2);
}

#[test]
fn geometry_in_a_loop_stops() {
    assert_stops("_x = [icosphere(1, 5) for i in range(1000000)]", 1);
    assert_stops("_x = [circle2d(1, segs=128) for i in range(1000000)]", 1);
    assert_stops("_b = icosphere(1, 5)\n_x = [_b | move(i, 0, 0) for i in range(1000000)]", 2);
}

#[test]
fn a_formula_that_is_too_expensive_stops() {
    assert_stops(
        "def slow(p) = sum([noise(p[0]*i) for i in range(500)])\n\
         a = icosphere(1, 5) | vcolor(fn=(p, n) -> (slow(p), slow(p), slow(p)))",
        1,
    );
}

// The same answer every time

/// Each of the three needs about 38 of the 80 million units: every `len(_x)` copies 100,000 items.
const LIST: &str = "_x = range(100000)\n";
const A: &str = "a = sum([len(_x) for i in range(380)])\n";
const B: &str = "b = sum([len(_x) for i in range(379)])\n";
const C: &str = "c = sum([len(_x) for i in range(378)])\n";

#[test]
fn each_evaluation_has_a_budget_of_its_own() {
    let mut scene = Scene::new();
    for _ in 0..3 {
        eval_script(&mut scene, Dialect::Pipe, &format!("{LIST}{A}{B}")).expect("two fit");
    }
    let error = eval_script(&mut scene, Dialect::Pipe, &format!("{LIST}{A}{B}{C}")).expect_err("three do not");
    assert!(error.starts_with("line 4: ") && error.contains("work budget"), "{error}");
    eval_script(&mut scene, Dialect::Pipe, &format!("{LIST}{C}")).expect("a refusal takes nothing from the next one");
}

#[test]
fn a_live_session_counts_the_results_that_it_gives_back() {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    for script in [format!("{LIST}{A}{B}"), format!("{LIST}{A}{B}"), format!("{LIST}{B}{C}")] {
        session.run(&script).expect("two fit, calculated or not");
    }
    assert!(session.work().reused > 0, "the last run had nothing new");
    // Without the count, only the third statement would be new and all of them would fit.
    let script = format!("{LIST}{A}{B}{C}");
    let error = session.run(&script).expect_err("three do not fit");
    assert_eq!(error.to_string(), refusal(&script), "the answer of a new scene");
    session.run(&format!("{LIST}{A}{C}")).expect("two fit again");
}

#[test]
fn an_answer_does_not_grow_without_end() {
    // 32,768 loop steps used to be the only thing that kept these reports short.
    assert_stops("p = box(1, 1, 1)\nx = [section(p, 0) for i in range(1000000)]", 2);
}

// A mesh that goes through a function is the same mesh

const FUNCTIONS: &str = "def same(p) = p\n\
    def painted(p) = p | mat(\"brass\", color=(0.9, 0.7, 0.3))\n\
    def stood(p, turn) = p | rot(0, 0, turn) | move(0, 0, 2)\n";

fn assert_lasts(scene: &Scene, seconds: usize) {
    let motion = scene.motion_text().unwrap_or_default();
    assert!(motion.contains(&format!("motion: {seconds} s")), "{motion}");
}

#[test]
fn a_clock_of_30_seconds_plays() {
    let clock = include_str!("../../../apps/playground/src/about/objects/clock.alchemesh");
    let longer = clock.replacen("seconds = 5\n", "seconds = 30\n", 1);
    assert_ne!(clock, longer, "the clock says how many seconds it takes");
    assert_lasts(&run(&longer), 30);
}

#[test]
fn wheels_that_go_through_two_functions_turn_for_30_seconds() {
    let scene = run(&format!(
        "{FUNCTIONS}turn = animate(0, 360, seconds=30)\n\
         a = stood(painted(icosphere(1, 4)), turn)\nb = stood(painted(icosphere(2, 4)), -turn)"
    ));
    assert_lasts(&scene, 30);
}

#[test]
fn a_function_that_makes_a_mesh_pays_for_it() {
    let ball = "def ball(i) = icosphere(1, 5)\n_x = [ball(i) for i in range(1000000)]";
    let merged = "_l = [icosphere(1, 5), icosphere(1, 5)]\ndef merged(l) = l | merge()\n_x = [merged(_l) for i in range(1000000)]";
    for script in [ball, merged] {
        let error = refusal(script);
        assert!(error.contains("work budget"), "{error}\n{script}");
    }
}

#[test]
fn a_function_that_is_called_a_million_times_with_a_mesh_stops() {
    assert_stops(&format!("{FUNCTIONS}_b = box(1, 1, 1)\n_x = [same(_b) for i in range(1000000)]"), 5);
}

#[test]
fn a_list_of_meshes_is_not_copied_for_free_by_a_function() {
    assert_stops(&format!("{FUNCTIONS}_l = [box(1, 1, 1) for i in range(1000)]\n_x = [same(_l) for i in range(1000000)]"), 5);
    let error = refusal(&format!("def twice(l) = [l, l]\nx = [box(1, 1, 1)]\n{}", "x = twice(x)\n".repeat(60)));
    assert!(error.contains("work budget"), "{error}");
}

// A cube divided 7 times has 6 * 4^7 = 98,304 faces and 98,306 corners: 3 * 98,304 + 4 * 98,306 + 40 = 688,176 units.
// 80,000,000 has room for 116 of them.
const LARGE: &str = "_a = box(1, 1, 1) | subsurf(4) | subsurf(3)\n";

#[test]
fn an_operation_pays_for_the_larger_of_what_goes_in_and_what_comes_out() {
    for step in ["_b = _a | move(1, 0, 0)\n", "_b = move(_a, 1, 0, 0)\n"] {
        run(&format!("{LARGE}{}", step.repeat(110)));
        let error = refusal(&format!("{LARGE}{}", step.repeat(120)));
        assert!(error.contains("work budget"), "{error}");
    }
}

#[test]
fn a_question_about_a_large_part_still_pays_for_reading_it() {
    let ask = "x = section_area(_a, 0)\n";
    run(&format!("{LARGE}{}", ask.repeat(110)));
    assert!(refusal(&format!("{LARGE}{}", ask.repeat(120))).contains("work budget"));
}

#[test]
fn a_division_that_does_not_fit_stops_before_it_is_made() {
    // Nine divisions make 1,572,864 faces: 11 million units each. The seventh one does not fit, and nobody makes it.
    let error = refusal("_a = box(1, 1, 1) | subsurf(4) | subsurf(4)\n_x = [_a | subsurf(1) for i in range(20)]");
    assert!(error.starts_with("line 2: ") && error.contains("work budget"), "{error}");
}
