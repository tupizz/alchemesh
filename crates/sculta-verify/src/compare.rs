use crate::glb::{add, cross, dot, length, reach, sub, Affine, Document, Mesh, Node, Triangle, V3};
use crate::report::{Check, Comparison, Status};
use crate::single::{Moved, Sight, Worst};
use crate::Request;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Accepted turn of a local axis or a tangent frame, in degrees. At one metre from the
/// pivot it displaces a point by 0.017 mm.
const AXIS_TOLERANCE_DEG: f64 = 1e-3;
/// Accepted turn of a normal, in degrees. Editors store normals with fewer bits.
const NORMAL_TOLERANCE_DEG: f64 = 0.1;
/// Accepted error of numbers without a unit: scale ratios, UVs, colours, material factors.
const FACTOR_TOLERANCE: f64 = 1e-5;

#[derive(Clone, Copy)]
pub(crate) enum Edit<'a> {
    /// The two files should hold the same scene.
    None,
    Move(&'a Request),
}

type Parsed = Result<Document, String>;

pub(crate) fn compare(units: &Request, a: &Parsed, b: &Parsed, edit: Edit) -> Comparison {
    let mut unreadable = Vec::new();
    for (which, file) in [("first file", a), ("second file", b)] {
        if let Err(why) = file {
            unreadable.push(file_check(which, "readable", why.clone()));
        }
    }
    let (Ok(a), Ok(b)) = (a, b) else {
        return Comparison::new(unreadable);
    };
    let mut pair = Pair {
        units,
        a,
        b,
        sight: [Sight::of(&a.nodes), Sight::of(&b.nodes)],
        matches: Vec::new(),
        target: None,
        checks: Vec::new(),
    };
    pair.check_files();
    pair.match_nodes();
    if let Edit::Move(request) = edit {
        pair.find_target(request);
        if pair.target.is_none() {
            // Without a target there is no telling a wanted displacement from damage.
            return Comparison::new(pair.checks);
        }
    }
    for at in 0..a.nodes.len() {
        if let Some(to) = pair.matches[at] {
            pair.check_node(at, to);
        }
    }
    pair.check_sharing();
    Comparison::new(pair.checks)
}

fn file_check(object: &str, property: &str, note: String) -> Check {
    Check {
        role: "file",
        note: Some(note),
        ..blank(object, property, Status::Inconclusive)
    }
}

fn blank(object: &str, property: &str, status: Status) -> Check {
    Check {
        object: object.into(),
        role: "protected",
        property: property.into(),
        status,
        expected: Value::Null,
        actual: Value::Null,
        deviation: None,
        delta: None,
        unit: None,
        tolerance: None,
        note: None,
        source: None,
    }
}

fn pass(ok: bool) -> Status {
    if ok {
        Status::Verified
    } else {
        Status::Rejected
    }
}

/// Six decimals keep the report readable. Adding zero turns -0 into 0.
pub(crate) fn round(v: f64) -> f64 {
    (v * 1e6).round() / 1e6 + 0.0
}

/// Degrees between two directions. Exact near zero, where `acos` is not.
fn angle(a: V3, b: V3) -> f64 {
    match (length(a) > 0.0, length(b) > 0.0) {
        (true, true) => length(cross(a, b)).atan2(dot(a, b)).to_degrees(),
        (false, false) => 0.0,
        _ => 180.0,
    }
}

struct Target {
    node: usize,
    /// Expected displacement, in glTF metres.
    by: V3,
}

struct Pair<'a> {
    units: &'a Request,
    a: &'a Document,
    b: &'a Document,
    /// The nodes of each file as readers in single precision place them.
    sight: [Sight; 2],
    /// For each node of `a`, the same object in `b`.
    matches: Vec<Option<usize>>,
    target: Option<Target>,
    checks: Vec<Check>,
}

/// Nodes of a file under one key. More than one means the key does not identify an object.
fn index_by<'a>(
    nodes: &'a [Node],
    key: impl Fn(&'a Node) -> Option<&'a String>,
) -> HashMap<&'a str, Vec<usize>> {
    let mut out: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, node) in nodes.iter().enumerate() {
        if let Some(key) = key(node) {
            out.entry(key.as_str()).or_default().push(i);
        }
    }
    out
}

pub(crate) fn label(nodes: &[Node], at: usize) -> String {
    let node = &nodes[at];
    node.path.clone().unwrap_or_else(|| {
        let name = node.name.as_deref().unwrap_or("(unnamed)");
        format!("{name} (object {at}, no full path)")
    })
}

impl Pair<'_> {
    fn check_files(&mut self) {
        for (which, doc) in [("first file", self.a), ("second file", self.b)] {
            for what in &doc.unsupported {
                self.checks.push(file_check(
                    which,
                    "static GLB",
                    format!("not covered: {what}"),
                ));
            }
        }
    }

    /// Pairs objects by full path, or by a name that is unique in both files when the
    /// hierarchy changed. Never by position in the file and never by shape.
    fn match_nodes(&mut self) {
        let (a, b) = (&self.a.nodes, &self.b.nodes);
        let (paths_a, paths_b) = (
            index_by(a, |n| n.path.as_ref()),
            index_by(b, |n| n.path.as_ref()),
        );
        let (names_a, names_b) = (
            index_by(a, |n| n.name.as_ref()),
            index_by(b, |n| n.name.as_ref()),
        );
        let mut used = vec![false; b.len()];
        let mut identified = true;
        for (at, node) in a.iter().enumerate() {
            let same_path = node.path.as_deref().map(|p| {
                let there = paths_b.get(p).map_or(&[][..], Vec::as_slice);
                (paths_a[p].len(), there)
            });
            let same_name = node.name.as_deref().map(|n| {
                let there = names_b.get(n).map_or(&[][..], Vec::as_slice);
                (names_a[n].len(), there)
            });
            let found = match (same_path, same_name) {
                (Some((1, [to])), _) => Ok(*to),
                (Some((1, [])), Some((1, [to]))) => Ok(*to),
                (Some((1, [])), Some((_, []))) => {
                    Err(blank(&label(a, at), "exists", Status::Rejected))
                }
                (None, _) => Err(Check {
                    note: Some("an object or one of its parents has no name".into()),
                    ..blank(&label(a, at), "identity", Status::Inconclusive)
                }),
                _ => Err(Check {
                    note: Some("several objects have this name".into()),
                    ..blank(&label(a, at), "identity", Status::Inconclusive)
                }),
            };
            self.matches.push(match found {
                Ok(to) => {
                    used[to] = true;
                    self.checks
                        .push(blank(&label(a, at), "exists", Status::Verified));
                    Some(to)
                }
                Err(check) => {
                    identified &= check.status != Status::Inconclusive;
                    self.checks.push(Check {
                        expected: json!(true),
                        actual: json!(false),
                        ..check
                    });
                    None
                }
            });
        }
        // An object left over is new, unless it may be one of those that could not be told apart.
        for at in (0..b.len()).filter(|at| !used[*at]) {
            self.checks.push(Check {
                expected: json!(false),
                actual: json!(true),
                note: Some("only in the second file".into()),
                ..blank(
                    &label(b, at),
                    "exists",
                    if identified {
                        Status::Rejected
                    } else {
                        Status::Inconclusive
                    },
                )
            });
        }
    }

    fn find_target(&mut self, request: &Request) {
        let suffix = format!("/{}", request.node);
        let hits: Vec<usize> = (0..self.a.nodes.len())
            .filter(|at| {
                let node = &self.a.nodes[*at];
                node.name.as_ref() == Some(&request.node)
                    || node
                        .path
                        .as_ref()
                        .is_some_and(|p| *p == request.node || p.ends_with(&suffix))
            })
            .collect();
        let by = request.to_gltf(request.translation);
        let problem = match hits.as_slice() {
            [] => "no object has this name".to_owned(),
            // A smaller move could pass whether it happened or not.
            [_] if length(by) <= 2.0 * request.tolerance_m() => {
                "the move is too small to tell apart from no move at this tolerance".to_owned()
            }
            [node] if self.under_skew(*node) => {
                "a parent has a skewed matrix, which glTF does not allow and readers place \
                 differently"
                    .to_owned()
            }
            [node] => {
                self.target = Some(Target { node: *node, by });
                return;
            }
            several => {
                let names: Vec<String> =
                    several.iter().map(|at| label(&self.a.nodes, *at)).collect();
                format!("several objects have this name: {}", names.join(", "))
            }
        };
        self.checks.push(Check {
            role: "target",
            note: Some(problem),
            ..blank(&request.node, "target", Status::Inconclusive)
        });
    }

    fn under_skew(&self, at: usize) -> bool {
        let mut above = self.a.nodes[at].parent;
        while let Some(parent) = above {
            if self.a.nodes[parent].skewed {
                return true;
            }
            above = self.a.nodes[parent].parent;
        }
        false
    }

    fn role(&self, at: usize) -> &'static str {
        let Some(target) = &self.target else {
            return "protected";
        };
        if at == target.node {
            return "target";
        }
        let mut above = self.a.nodes[at].parent;
        while let Some(parent) = above {
            if parent == target.node {
                return "follows target";
            }
            above = self.a.nodes[parent].parent;
        }
        "protected"
    }

    fn check_node(&mut self, at: usize, to: usize) {
        let (a, b) = (&self.a.nodes[at], &self.b.nodes[to]);
        let role = self.role(at);
        let by = match &self.target {
            Some(target) if role != "protected" => target.by,
            _ => [0.0; 3],
        };
        let name = label(&self.a.nodes, at);
        let mut found = Vec::new();
        for node in [a, b] {
            if let Some(why) = &node.unsupported {
                found.push(Check {
                    note: Some(format!("not covered: {why}")),
                    ..blank(&name, "static node", Status::Inconclusive)
                });
            }
        }
        found.push(self.parent(&name, a, b));
        let moved = self.sight[0].moved(at, &self.sight[1], to);
        let pivot = self.pivot(&name, a, b, by);
        // Only a file that says the right thing leaves the reader to blame.
        if pivot.status == Status::Verified {
            let worst = moved.pivot(by);
            found.push(Check {
                expected: json!(self.vector(by)),
                actual: json!(self.vector(worst.step)),
                ..self.as_read(&name, "pivot", worst)
            });
        }
        found.push(pivot);
        found.extend(axes_and_scale(&name, &a.world, &b.world));
        found.extend(extras_and_camera(&name, a, b));
        self.geometry(&name, (a, b), &moved, by, &mut found);
        for check in &mut found {
            check.role = role;
        }
        self.checks.extend(found);
    }

    fn parent(&self, name: &str, a: &Node, b: &Node) -> Check {
        let expected = a.parent.and_then(|p| self.matches[p]);
        let status = if a.parent.is_some() && expected.is_none() {
            Status::Inconclusive
        } else {
            pass(expected == b.parent)
        };
        let path = |nodes: &[Node], parent: Option<usize>| match parent {
            Some(p) => json!(label(nodes, p)),
            None => json!("(scene)"),
        };
        Check {
            expected: path(&self.a.nodes, a.parent),
            actual: path(&self.b.nodes, b.parent),
            ..blank(name, "parent", status)
        }
    }

    /// A distance check. Differences the file's own `f32` numbers cannot resolve at this
    /// distance from the origin stay open instead of counting as damage.
    fn distance(&self, name: &str, property: &str, off: f64, magnitude: f64) -> Check {
        let tolerance = self.units.tolerance_m();
        let resolution = 8.0 * f64::from(f32::EPSILON) * magnitude;
        let status = if off <= tolerance {
            Status::Verified
        } else if off <= resolution {
            Status::Inconclusive
        } else {
            Status::Rejected
        };
        let metres = self.units.unit.metres();
        Check {
            deviation: Some(round(off / metres)),
            unit: Some(self.units.unit.name()),
            tolerance: Some(self.units.tolerance),
            note: (status == Status::Inconclusive)
                .then(|| "below what the file can resolve this far from the origin".into()),
            ..blank(name, property, status)
        }
    }

    fn vector(&self, v: V3) -> [f64; 3] {
        self.units.to_request(v).map(round)
    }

    fn pivot(&self, name: &str, a: &Node, b: &Node, by: V3) -> Check {
        let expected = add(a.world.origin, by);
        let off = sub(b.world.origin, expected);
        Check {
            expected: json!(self.vector(expected)),
            actual: json!(self.vector(b.world.origin)),
            delta: Some(self.vector(off)),
            ..self.distance(name, "pivot", length(off), a.reach.max(b.reach))
        }
    }

    /// How far from the request the worst reader sees something.
    fn as_read(&self, name: &str, what: &str, worst: Worst) -> Check {
        let near = worst.off <= self.units.tolerance_m();
        let (reading, note) = if worst.as_written && !near {
            (
                "with rotations as written",
                "a rotation here is not exactly a unit quaternion, and programs that do not \
                 normalize it, such as three.js, show this far from where the others do",
            )
        } else {
            (
                "in single precision",
                "the file is right, and programs that keep f32 numbers, such as Blender, may \
                 show the move this far off",
            )
        };
        let status = if near {
            Status::Verified
        } else {
            Status::Inconclusive
        };
        Check {
            deviation: Some(round(worst.off / self.units.unit.metres())),
            unit: Some(self.units.unit.name()),
            tolerance: Some(self.units.tolerance),
            note: (!near).then(|| note.into()),
            ..blank(name, &format!("{what} {reading}"), status)
        }
    }

    fn geometry(
        &self,
        name: &str,
        (a, b): (&Node, &Node),
        moved: &Moved,
        by: V3,
        found: &mut Vec<Check>,
    ) {
        let (one, two) = match (a.mesh, b.mesh) {
            (None, None) => return,
            (Some(one), Some(two)) => (&self.a.meshes[one], &self.b.meshes[two]),
            (one, two) => {
                found.push(Check {
                    expected: json!(one.is_some()),
                    actual: json!(two.is_some()),
                    ..blank(name, "has a mesh", Status::Rejected)
                });
                return;
            }
        };
        let (one, two) = match (one, two) {
            (Ok(one), Ok(two)) => (one, two),
            (Err(why), _) | (_, Err(why)) => {
                found.push(Check {
                    note: Some(format!("not covered: {why}")),
                    ..blank(name, "geometry", Status::Inconclusive)
                });
                return;
            }
        };
        let (one, two) = (
            Placed::new(one, &a.world, by),
            Placed::new(two, &b.world, [0.0; 3]),
        );
        let magnitude = [a.reach, b.reach, one.reach, two.reach]
            .into_iter()
            .fold(0.0, f64::max);
        let (check, pairs) = self.surface(name, &one, &two, magnitude);
        let right = check.status == Status::Verified;
        found.push(check);
        if let Some(pairs) = pairs {
            if right {
                let corners = pairs.iter().flat_map(|p| {
                    let (was, is) = (one.corners(p.a), two.corners(p.b));
                    (0..3).map(move |c| (was[c], is[(c + p.turn) % 3]))
                });
                found.push(self.as_read(name, "geometry", moved.vertices(corners, by)));
            }
            found.extend(attributes(name, &one, &two, &pairs));
            found.push(self.material(name, &one, &two, &pairs));
        }
    }

    /// Finds, for every triangle, one with the same corners in the same winding.
    fn surface(
        &self,
        name: &str,
        one: &Placed,
        two: &Placed,
        magnitude: f64,
    ) -> (Check, Option<Vec<Match>>) {
        let tolerance = self.units.tolerance_m();
        let pairs = match_triangles(&one.triangles, &two.triangles, tolerance);
        let (total, matched) = (one.triangles.len(), pairs.len());
        let counts = (
            json!({"triangles": total}),
            json!({"triangles": two.triangles.len(), "matched": matched}),
        );
        if matched == total && total == two.triangles.len() {
            let off = pairs.iter().fold(0.0, |m: f64, p| m.max(p.off));
            let check = Check {
                expected: counts.0,
                actual: counts.1,
                ..self.distance(name, "geometry", off, magnitude)
            };
            return (check, Some(pairs));
        }
        let (low, high) = (sub(two.low, one.low), sub(two.high, one.high));
        let off = length(low).max(length(high));
        let mut check = self.distance(name, "geometry", off, magnitude);
        check.expected = counts.0;
        check.actual = counts.1;
        check.delta = Some(self.vector(add(low, high).map(|v| v / 2.0)));
        if check.status == Status::Verified {
            // Same extents, other triangles. Say how it differs, or leave it open.
            let area = (two.area - one.area).abs() / one.area.max(f64::MIN_POSITIVE);
            let stray = stray_corners(one, two, tolerance) + stray_corners(two, one, tolerance);
            (check.status, check.note) = if stray > 0 {
                let note = format!("{stray} corners have no counterpart");
                (Status::Rejected, Some(note))
            } else if area > FACTOR_TOLERANCE {
                let note = format!("surface area differs by {}%", round(area * 100.0));
                (Status::Rejected, Some(note))
            } else {
                let note = "same corners joined by other triangles, or facing the other way";
                (Status::Inconclusive, Some(note.into()))
            };
        }
        (check, None)
    }

    fn material(&self, name: &str, one: &Placed, two: &Placed, pairs: &[Match]) -> Check {
        let used: BTreeSet<_> = pairs
            .iter()
            .map(|p| (one.material(p.a), two.material(p.b)))
            .collect();
        let mut check = Check {
            tolerance: Some(FACTOR_TOLERANCE),
            ..blank(name, "material", Status::Verified)
        };
        let (mut expected, mut actual) = (Map::new(), Map::new());
        for (from, to) in used {
            let (from, mut to) = match (self.a.material(from), self.b.material(to)) {
                (Ok(from), Ok(to)) => (from, to),
                (Err(why), _) | (_, Err(why)) => {
                    check.status = Status::Inconclusive;
                    check.note = Some(format!("not covered: {why}"));
                    return check;
                }
            };
            // Naming a material that had no name loses nothing.
            if from["name"].is_null() {
                to["name"].take();
            }
            differences("", &from, &to, &mut |path, from, to| {
                expected.insert(path.into(), from.clone());
                actual.insert(path.into(), to.clone());
            });
        }
        if !expected.is_empty() {
            // Other bytes can still be the same picture, and an extension can restate a default.
            let open = |path: &String| path.contains("image sha256") || path.contains("extensions");
            check.status = if expected.keys().all(open) {
                check.note = Some("images and extensions are compared by content only".into());
                Status::Inconclusive
            } else {
                Status::Rejected
            };
            (check.expected, check.actual) = (expected.into(), actual.into());
        }
        check
    }

    /// Which other objects use the same mesh, and the same material.
    fn check_sharing(&mut self) {
        let meshes = |doc: &Document, at: usize| Some(doc.nodes[at].mesh.into_iter().collect());
        let materials = |doc: &Document, at: usize| {
            let Some(mesh) = doc.nodes[at].mesh else {
                return Some(Vec::new());
            };
            let mesh = doc.meshes[mesh].as_ref().ok()?;
            Some(mesh.primitives.iter().filter_map(|p| p.material).collect())
        };
        self.sharing("mesh sharing", &meshes);
        self.sharing("material sharing", &materials);
    }

    /// `uses` lists the resources of a node, or nothing when its mesh could not be read.
    fn sharing(&mut self, property: &str, uses: &dyn Fn(&Document, usize) -> Option<Vec<usize>>) {
        let known: Vec<(usize, [Vec<usize>; 2])> = self
            .matches
            .iter()
            .enumerate()
            .filter_map(|(at, to)| Some((at, [uses(self.a, at)?, uses(self.b, (*to)?)?])))
            .collect();
        // For each file, which objects (by position in `known`) use each resource.
        let users = [0, 1].map(|file| {
            let mut users: BTreeMap<usize, BTreeSet<usize>> = BTreeMap::new();
            for (i, (_, used)) in known.iter().enumerate() {
                for resource in &used[file] {
                    users.entry(*resource).or_default().insert(i);
                }
            }
            users
        });
        for (i, (at, used)) in known.iter().enumerate() {
            if used.iter().all(Vec::is_empty) {
                continue;
            }
            let [was, is] = [0, 1].map(|file| {
                let all = used[file].iter().flat_map(|r| &users[file][r]);
                all.copied().filter(|p| *p != i).collect::<BTreeSet<_>>()
            });
            let mut check = Check {
                role: self.role(*at),
                ..blank(&label(&self.a.nodes, *at), property, pass(was == is))
            };
            if was != is {
                let names = |peers: BTreeSet<usize>| -> Value {
                    let names = peers.into_iter().map(|p| label(&self.a.nodes, known[p].0));
                    names.collect()
                };
                (check.expected, check.actual) = (names(was), names(is));
            }
            self.checks.push(check);
        }
    }
}

fn axes_and_scale(name: &str, a: &Affine, b: &Affine) -> [Check; 2] {
    let turn = (0..3).fold(0.0, |m: f64, c| m.max(angle(a.cols[c], b.cols[c])));
    let (from, to) = (a.cols.map(length), b.cols.map(length));
    let ratio = (0..3).fold(0.0, |m: f64, c| {
        m.max((to[c] / from[c].max(f64::MIN_POSITIVE) - 1.0).abs())
    });
    [
        Check {
            deviation: Some(round(turn)),
            unit: Some("deg"),
            tolerance: Some(AXIS_TOLERANCE_DEG),
            ..blank(name, "axes", pass(turn <= AXIS_TOLERANCE_DEG))
        },
        Check {
            expected: json!(from.map(round)),
            actual: json!(to.map(round)),
            deviation: Some(round(ratio)),
            unit: Some("ratio"),
            tolerance: Some(FACTOR_TOLERANCE),
            ..blank(name, "scale", pass(ratio <= FACTOR_TOLERANCE))
        },
    ]
}

/// Custom properties the original had must survive. New ones are fine.
fn extras_and_camera(name: &str, a: &Node, b: &Node) -> Vec<Check> {
    let mut found = Vec::new();
    if let Some(before) = a.extras.as_object() {
        let kept = before.iter().all(|(key, value)| {
            let mut same = true;
            differences("", value, &b.extras[key.as_str()], &mut |_, _, _| {
                same = false
            });
            same
        });
        found.push(Check {
            expected: a.extras.clone(),
            actual: b.extras.clone(),
            ..blank(name, "extras", pass(kept))
        });
    }
    if !a.camera.is_null() || !b.camera.is_null() {
        let mut same = true;
        differences("", &a.camera, &b.camera, &mut |_, _, _| same = false);
        found.push(Check {
            expected: a.camera.clone(),
            actual: b.camera.clone(),
            tolerance: Some(FACTOR_TOLERANCE),
            ..blank(name, "camera", pass(same))
        });
    }
    found
}

/// Reports every leaf where two JSON values differ, numbers within the factor tolerance.
fn differences(path: &str, a: &Value, b: &Value, report: &mut dyn FnMut(&str, &Value, &Value)) {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let keys: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
            for key in keys.into_iter().filter(|key| *key != "extras") {
                let path = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}/{key}")
                };
                differences(&path, &a[key.as_str()], &b[key.as_str()], report);
            }
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            let mut same = true;
            for (x, y) in x.iter().zip(y) {
                differences("", x, y, &mut |_, _, _| same = false);
            }
            if !same {
                report(path, a, b);
            }
        }
        _ => {
            let close = match (a.as_f64(), b.as_f64()) {
                (Some(x), Some(y)) => (x - y).abs() <= FACTOR_TOLERANCE,
                _ => a == b,
            };
            if !close {
                report(path, a, b);
            }
        }
    }
}

/// A mesh put in world space, in glTF metres.
struct Placed<'a> {
    mesh: &'a Mesh,
    world: &'a Affine,
    triangles: Vec<[V3; 3]>,
    low: V3,
    high: V3,
    area: f64,
    reach: f64,
}

impl<'a> Placed<'a> {
    fn new(mesh: &'a Mesh, world: &'a Affine, by: V3) -> Self {
        let mut out = Self {
            mesh,
            world,
            triangles: Vec::with_capacity(mesh.triangles.len()),
            low: [f64::INFINITY; 3],
            high: [f64::NEG_INFINITY; 3],
            area: 0.0,
            reach: 0.0,
        };
        for triangle in &mesh.triangles {
            // A mirroring transform also flips the front side. Both files are read the same
            // way here, and a mirror in only one of them fails the axes check.
            let positions = &mesh.primitives[triangle.primitive].positions;
            let points = triangle.corners.map(|c| {
                let offset = world.vector(positions[c]);
                let point = add(add(offset, world.origin), by);
                out.reach = out.reach.max(reach(offset)).max(reach(point));
                for axis in 0..3 {
                    out.low[axis] = out.low[axis].min(point[axis]);
                    out.high[axis] = out.high[axis].max(point[axis]);
                }
                point
            });
            let [p, q, r] = points;
            out.area += length(cross(sub(q, p), sub(r, p))) / 2.0;
            out.triangles.push(points);
        }
        out
    }

    /// The corners of a triangle in the space of the node.
    fn corners(&self, triangle: usize) -> [V3; 3] {
        let Triangle { primitive, corners } = self.mesh.triangles[triangle];
        corners.map(|c| self.mesh.primitives[primitive].positions[c])
    }

    fn material(&self, triangle: usize) -> Option<usize> {
        self.mesh.primitives[self.mesh.triangles[triangle].primitive].material
    }
}

/// Triangle `a` is triangle `b` started `turn` corners later.
struct Match {
    a: usize,
    b: usize,
    turn: usize,
    off: f64,
}

/// Points sorted into cubes one tolerance wide, so close points are in neighbouring cubes.
struct Grid {
    cell: f64,
    cubes: HashMap<[i64; 3], Vec<usize>>,
}

impl Grid {
    fn new(points: impl Iterator<Item = V3>, cell: f64) -> Self {
        let mut cubes: HashMap<_, Vec<usize>> = HashMap::new();
        for (i, p) in points.enumerate() {
            cubes.entry(cube(p, cell)).or_default().push(i);
        }
        Self { cell, cubes }
    }

    fn near(&self, p: V3) -> impl Iterator<Item = usize> + '_ {
        let [x, y, z] = cube(p, self.cell);
        (0..27).flat_map(move |i| {
            let key = [x + i % 3 - 1, y + i / 3 % 3 - 1, z + i / 9 - 1];
            self.cubes.get(&key).into_iter().flatten().copied()
        })
    }
}

fn cube(p: V3, cell: f64) -> [i64; 3] {
    // Halved so that the neighbours of the outermost cube still have a number.
    p.map(|v| ((v / cell).floor() as i64).clamp(i64::MIN / 2, i64::MAX / 2))
}

fn centre([p, q, r]: [V3; 3]) -> V3 {
    add(add(p, q), r).map(|v| v / 3.0)
}

fn match_triangles(one: &[[V3; 3]], two: &[[V3; 3]], tolerance: f64) -> Vec<Match> {
    let grid = Grid::new(two.iter().map(|t| centre(*t)), tolerance);
    let mut taken = vec![false; two.len()];
    let mut out = Vec::with_capacity(one.len());
    for (a, triangle) in one.iter().enumerate() {
        let best = grid
            .near(centre(*triangle))
            .filter(|b| !taken[*b])
            .flat_map(|b| (0..3).map(move |turn| (b, turn)))
            .map(|(b, turn)| {
                let off = (0..3).fold(0.0, |m: f64, c| {
                    m.max(length(sub(triangle[c], two[b][(c + turn) % 3])))
                });
                Match { a, b, turn, off }
            })
            .filter(|m| m.off <= tolerance)
            .min_by(|x, y| x.off.total_cmp(&y.off));
        if let Some(found) = best {
            taken[found.b] = true;
            out.push(found);
        }
    }
    out
}

/// Corners of `one` farther than the tolerance from every corner of `two`.
fn stray_corners(one: &Placed, two: &Placed, tolerance: f64) -> usize {
    let there: Vec<V3> = two.triangles.iter().flatten().copied().collect();
    let grid = Grid::new(there.iter().copied(), tolerance);
    let strays = one.triangles.iter().flatten().filter(|p| {
        !grid
            .near(**p)
            .any(|i| length(sub(**p, there[i])) <= tolerance)
    });
    strays.count()
}

/// Normals, tangents, UVs, colours and custom attributes on matched corners.
fn attributes(name: &str, one: &Placed, two: &Placed, pairs: &[Match]) -> Vec<Check> {
    #[derive(Default)]
    struct Seen {
        off: f64,
        lost: bool,
        gained: bool,
    }
    let mut seen: BTreeMap<&str, Seen> = BTreeMap::new();
    for pair in pairs {
        let (from, to) = (one.mesh.triangles[pair.a], two.mesh.triangles[pair.b]);
        let old = &one.mesh.primitives[from.primitive].attributes;
        let new = &two.mesh.primitives[to.primitive].attributes;
        for key in new.keys().filter(|key| !old.contains_key(*key)) {
            seen.entry(key).or_default().gained = true;
        }
        for (key, before) in old {
            let entry = seen.entry(key).or_default();
            let Some(after) = new.get(key) else {
                entry.lost = true;
                continue;
            };
            for c in 0..3 {
                let x = before[from.corners[c]];
                let y = after[to.corners[(c + pair.turn) % 3]];
                let off = match key.as_str() {
                    "NORMAL" => angle(
                        one.world.normal([x[0], x[1], x[2]]),
                        two.world.normal([y[0], y[1], y[2]]),
                    ),
                    "TANGENT" if x[3] != y[3] => 180.0,
                    "TANGENT" => angle(
                        one.world.vector([x[0], x[1], x[2]]),
                        two.world.vector([y[0], y[1], y[2]]),
                    ),
                    _ => (0..4).fold(0.0, |m: f64, i| m.max((x[i] - y[i]).abs())),
                };
                entry.off = entry.off.max(off);
            }
        }
    }
    let check = |(key, seen): (&str, Seen)| {
        let (unit, tolerance) = match key {
            "NORMAL" | "TANGENT" => (Some("deg"), NORMAL_TOLERANCE_DEG),
            _ => (None, FACTOR_TOLERANCE),
        };
        let (status, note) = if seen.lost {
            (Status::Rejected, Some("missing in the second file"))
        } else if seen.off > tolerance {
            (Status::Rejected, None)
        } else if seen.gained {
            (Status::Inconclusive, Some("only in the second file"))
        } else {
            (Status::Verified, None)
        };
        Check {
            deviation: (!seen.lost && !seen.gained).then(|| round(seen.off)),
            unit,
            tolerance: Some(tolerance),
            note: note.map(str::to_owned),
            ..blank(name, key, status)
        }
    };
    seen.into_iter().map(check).collect()
}
