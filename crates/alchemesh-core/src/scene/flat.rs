//! A scene with every part on its best side, one beside the other, as the bed of a 3D printer wants it.
//!
//! Each part lies on the side that puts the most of it on the bed and leaves the least of it in the air. Between two
//! sides that are as good, a part stays as it is, and one that has a back lies on it.
//!
//! A part is never cut, scaled or taken apart. A ball is as good on every side, so it only comes down to the bed.

use super::Scene;
use crate::instancing::{mat3_mul, SceneExportNode};
use crate::math::{Aabb, Vec3};
use crate::mesh::PolyMesh;
use crate::ops::convex_hull_points;
use std::collections::BTreeMap;
use std::sync::Arc;

type Turn = [[f64; 3]; 3];

/// Between two parts, and between the first ones and the corner of the bed.
const GAP_MM: f64 = 5.0;
/// The bed of the most common printers has 220 mm or more on each side.
pub const COMMON_BED_MM: f64 = 220.0;

/// A face that leans more than 45 degrees over the air needs something below it.
const LEANS: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// Two directions this near are one side.
const SAME: f64 = 0.9998;
/// A side less than 10 degrees from a larger one is not worth a look.
const NEAR: f64 = 0.985;
/// How many sides a part tries, the largest first.
const MOST_SIDES: usize = 64;
/// A hull of this many points takes two milliseconds. A part with more gives the ones that stand out.
const HULL_POINTS: usize = 1000;
/// How many of them a part with many points tries again, at rest.
const FIRST_LOOKS: usize = 6;
/// A side has to be better by this much of the surface of the part to be worth a turn.
const WORTH: f64 = 0.01;
/// A side that is this much higher is not as good.
const HIGHER: f64 = 0.02;
/// A part that touches the bed with less than this of its shadow is on a point or an edge.
const POINT: f64 = 0.03;
/// What the pictures of a scene do not show: the bottom, then the back, then the left.
const UNSEEN: Vec3 = Vec3::new(-0.25, 0.5, -1.0);

/// How a part goes to the bed: what turns it, and the box that it takes then.
#[derive(Clone, Copy)]
struct Lying {
    turn: Turn,
    low: Vec3,
    size: Vec3,
}

impl Scene {
    /// Every part and copy on its best side, beside the others, on z = 0. Nothing moves in it.
    pub fn laid_flat(&self) -> Self {
        let mut laid = self.posed().into_owned();
        laid.meta.timeline = None;
        let mut lying: Vec<Lying> = Vec::new();
        // Copies that stand the same way lie the same way.
        let mut before: Option<(&Arc<PolyMesh>, Turn)> = None;
        for node in laid.placed_nodes() {
            let (stands, mesh) = (node.trs.linear_mat3(), node.world_mesh());
            let known = before.filter(|(same, stood)| Arc::ptr_eq(same, node.mesh) && *stood == stands).and_then(|_| lying.last());
            let turn = known.map_or_else(|| best_turn(&mesh), |last| last.turn);
            lying.push(Lying::of(&mesh, turn));
            before = Some((node.mesh, stands));
        }
        let gap = GAP_MM / self.millimetres();
        let mut moves = in_rows(&lying, gap).into_iter().zip(&lying).map(|(place, part)| (part.turn, place - part.low));

        for part in laid.parts.values_mut() {
            let Some((turn, shift)) = moves.next() else { break };
            *part = Arc::new(part.moved(&turn, shift));
        }
        for copy in laid.instances.values_mut().flat_map(Arc::make_mut) {
            let Some((turn, shift)) = moves.next() else { break };
            copy.trs = copy.trs.then_turned_by(&turn).then_moved(shift);
            copy.track = None;
        }
        laid
    }

    /// The parts and copies with a side longer than a common bed, as they stand.
    pub fn larger_than_bed(&self) -> Vec<String> {
        let bed = COMMON_BED_MM / self.millimetres() * (1.0 + 1e-9);
        let is_larger = |node: &SceneExportNode<'_>| {
            let around = node.mesh.aabb().size().len() * node.trs.scale.into_iter().map(f64::abs).fold(0.0, f64::max);
            let size = || node.world_mesh().aabb().size();
            // Most parts are too short for that whichever way they stand.
            !node.mesh.faces.is_empty() && around > bed && size().to_array().into_iter().fold(0.0, f64::max) > bed
        };
        self.placed_nodes().filter(is_larger).map(|node| node.name.to_string()).collect()
    }

    /// The length of one unit of the scene.
    fn millimetres(&self) -> f64 {
        self.unit.meters_per_unit() * 1000.0
    }
}

impl Lying {
    fn of(mesh: &PolyMesh, turn: Turn) -> Self {
        let mut taken = Aabb::empty();
        for &point in &mesh.verts {
            taken.include(point.mul_mat3(&turn));
        }
        if mesh.verts.is_empty() {
            return Self { turn, low: Vec3::ZERO, size: Vec3::ZERO };
        }
        Self { turn, low: taken.min, size: taken.size() }
    }
}

/// Where the low corner of each part goes: in rows, the deepest parts first. Of all the widths of a row, the one that
/// makes the smallest square, which fits on the most beds.
fn in_rows(parts: &[Lying], gap: f64) -> Vec<Vec3> {
    const WIDTHS: usize = 32;
    let mut order: Vec<usize> = (0..parts.len()).filter(|&at| parts[at].size != Vec3::ZERO).collect();
    order.sort_by(|&a, &b| {
        let [a, b] = [parts[a].size, parts[b].size];
        b.y.total_cmp(&a.y).then(b.x.total_cmp(&a.x))
    });
    let widest = parts.iter().map(|part| part.size.x + gap).fold(0.0, f64::max);
    let area: f64 = parts.iter().map(|part| (part.size.x + gap) * (part.size.y + gap)).sum();
    let least = widest.max(area.sqrt());
    let mut best = (f64::INFINITY, Vec::new());
    for step in 0..WIDTHS {
        let width = least * (1.0 + step as f64 / (WIDTHS - 1) as f64);
        let mut places = vec![Vec3::ZERO; parts.len()];
        let (mut x, mut y, mut deep, mut side) = (0.0, 0.0, 0.0, 0.0_f64);
        for &at in &order {
            let size = parts[at].size;
            if x > 0.0 && x + size.x + gap > width * (1.0 + 1e-12) {
                y += deep;
                x = 0.0;
            }
            if x == 0.0 {
                deep = size.y + gap;
            }
            places[at] = Vec3::new(gap + x, gap + y, 0.0);
            x += size.x + gap;
            side = side.max(x).max(y + deep);
        }
        if side < best.0 {
            best = (side, places);
        }
    }
    best.1
}

/// A side that a part can lie on.
struct Side {
    down: Vec3,
    /// As an area: what touches the bed, and a part of the ground that it stands around, less what hangs in the air and
    /// less what a high part needs.
    score: f64,
    high: f64,
    /// Above zero when what touches the bed was made as a bottom, and below zero for a top.
    back: i8,
}

/// A part, and what every side of it is measured with.
struct Part<'a> {
    mesh: &'a PolyMesh,
    /// The normal and the area of each face.
    faces: Vec<(Vec3, f64)>,
    /// The same of the hull around the part. Of what is flat, both of its sides.
    hull: Vec<(Vec3, f64)>,
    surface: f64,
    across: f64,
    is_dense: bool,
}

/// The rotation that puts the best side of a part down.
fn best_turn(mesh: &PolyMesh) -> Turn {
    const AS_IT_IS: Turn = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let part = Part::of(mesh);
    let as_it_is = part.side(-Vec3::Z);
    let mut sides: Vec<Side> = part.directions().into_iter().map(|down| part.side(down)).collect();
    if part.is_dense {
        // The hull was a first look, so the best ones have to come to rest before one of them wins.
        sides.sort_by(|a, b| b.score.total_cmp(&a.score));
        sides.truncate(FIRST_LOOKS);
        sides = sides.iter().map(|side| part.at_rest(side.down)).collect();
    }
    let Some(best) = sides.into_iter().max_by(|a, b| a.score.total_cmp(&b.score)) else {
        return AS_IT_IS;
    };
    let (least, most_high) = (best.score - WORTH * part.surface, best.high * (1.0 + HIGHER));
    let is_as_good = |side: &Side| side.score >= least && side.high <= most_high;
    let chosen = if is_as_good(&as_it_is) { as_it_is } else { best };
    let other = part.at_rest(-chosen.down);
    let hides = |side: &Side| (side.back, side.down.dot(UNSEEN));
    let down = if is_as_good(&other) && hides(&other) > hides(&chosen) { other.down } else { chosen.down };
    square_up(&mesh.verts, lay_down(down))
}

impl<'a> Part<'a> {
    fn of(mesh: &'a PolyMesh) -> Self {
        let faces = normals(mesh);
        let is_dense = mesh.verts.len() > HULL_POINTS;
        let mut hull = if is_dense { hull_around(&standing_out(&outermost(&mesh.verts, mesh.aabb().center()), Vec3::Z, -1.0)) } else { hull_around(&mesh.verts) };
        if hull.is_empty() {
            hull = faces.iter().flat_map(|&(normal, area)| [(normal, area), (-normal, area)]).collect();
        }
        Self { surface: faces.iter().map(|(_, area)| area).sum(), across: mesh.aabb().size().len(), mesh, faces, hull, is_dense }
    }

    /// The directions of the sides, the largest first: of the faces, and of the hull, which has the sides that no face
    /// has, such as the ground between the legs of a table.
    fn directions(&self) -> Vec<Vec3> {
        let mut sums: BTreeMap<[i32; 3], (Vec3, f64)> = BTreeMap::new();
        for &(normal, area) in self.faces.iter().chain(&self.hull).filter(|(_, area)| *area > 0.0) {
            let (sum, all) = sums.entry(normal.to_array().map(|axis| (axis * 1000.0).round() as i32)).or_insert((Vec3::ZERO, 0.0));
            *sum += normal * area;
            *all += area;
        }
        let mut sums: Vec<(Vec3, f64)> = sums.into_values().collect();
        sums.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut directions: Vec<Vec3> = Vec::new();
        for (sum, _) in sums {
            let direction = sum.normalized();
            if directions.iter().all(|known| known.dot(direction) < NEAR) {
                directions.push(direction);
            }
            if directions.len() == MOST_SIDES {
                break;
            }
        }
        directions
    }

    /// The side near this direction that the part comes to rest on.
    fn at_rest(&self, down: Vec3) -> Side {
        self.side(if self.is_dense { settle(&self.mesh.verts, down) } else { down })
    }

    fn side(&self, down: Vec3) -> Side {
        let Self { mesh, across, .. } = *self;
        let (mut top, mut bed) = (f64::INFINITY, f64::NEG_INFINITY);
        for point in &mesh.verts {
            let at = point.dot(down);
            top = top.min(at);
            bed = bed.max(at);
        }
        let is_on_bed = |point: Vec3| point.dot(down) > bed - across / 10_000.0;
        let from_above = lay_down(down);
        let mut touching: Vec<Vec3> = mesh.verts.iter().filter(|&&point| is_on_bed(point)).map(|point| point.mul_mat3(&from_above)).collect();
        let around = area_of(&outline(&mut touching));
        let shadow: f64 = self.hull.iter().map(|(normal, area)| area * normal.dot(down).max(0.0)).sum();

        let (mut touches, mut hangs, mut back) = (0.0, 0.0, 0.0);
        for (at, (face, &(normal, area))) in mesh.faces.iter().zip(&self.faces).enumerate() {
            let leans = normal.dot(down);
            if leans <= LEANS {
                continue;
            }
            if leans > SAME && face.verts.iter().all(|&corner| is_on_bed(mesh.verts[corner])) {
                touches += area;
                back += area * (f64::from(u8::from(face.has_tag("bottom"))) - f64::from(u8::from(face.has_tag("top"))));
            } else {
                // Low over the bed it needs little below it.
                hangs += area * leans * (bed - mesh.face_centroid(at).dot(down)) / across;
            }
        }
        let high = bed - top;
        let on_a_point = if touches < POINT * shadow { self.surface / 10.0 } else { 0.0 };
        Side {
            down,
            score: touches + around / 4.0 - hangs - high * high / 16.0 - on_a_point,
            high,
            back: i8::from(back > 0.0) - i8::from(back < 0.0),
        }
    }
}

/// The normal and the area of each face.
fn normals(mesh: &PolyMesh) -> Vec<(Vec3, f64)> {
    (0..mesh.faces.len()).map(|face| (mesh.face_normal(face), mesh.face_area(face))).collect()
}

/// The faces of the hull around some points. Points in one plane have none.
fn hull_around(points: &[Vec3]) -> Vec<(Vec3, f64)> {
    convex_hull_points(points, 0).map(|hull| normals(&hull)).unwrap_or_default()
}

/// Of many points, the ones that are the farthest in some direction. The directions fill a cap around `middle`, down to
/// this cosine.
fn standing_out(points: &[Vec3], middle: Vec3, cap: f64) -> Vec<Vec3> {
    const DIRECTIONS: usize = 400;
    let [x, y, z] = lay_down(-middle).map(Vec3::from_array);
    let step = std::f64::consts::PI * (3.0 - 5_f64.sqrt());
    let mut far: Vec<usize> = (0..DIRECTIONS)
        .map(|at| {
            let high = 1.0 - (1.0 - cap) * (at as f64 + 0.5) / DIRECTIONS as f64;
            let wide = (1.0 - high * high).sqrt();
            let (sin, cos) = (step * at as f64).sin_cos();
            let direction = x * (wide * cos) + y * (wide * sin) + z * high;
            let mut far = (f64::NEG_INFINITY, 0);
            for (at, point) in points.iter().enumerate() {
                let reach = point.dot(direction);
                if reach > far.0 {
                    far = (reach, at);
                }
            }
            far.1
        })
        .collect();
    far.sort_unstable();
    far.dedup();
    far.into_iter().filter_map(|at| points.get(at).copied()).collect()
}

/// Of many points, the farthest one from the middle in each direction. It is enough for a first look at the hull.
fn outermost(points: &[Vec3], middle: Vec3) -> Vec<Vec3> {
    const STEPS: f64 = 12.0;
    let mut far: BTreeMap<[i8; 3], (f64, Vec3)> = BTreeMap::new();
    for &point in points {
        let arm = point - middle;
        let long = arm.len();
        let known = far.entry((arm / long.max(f64::MIN_POSITIVE)).to_array().map(|axis| (axis * STEPS).round() as i8)).or_insert((long, point));
        if long > known.0 {
            *known = (long, point);
        }
    }
    far.into_values().map(|(_, point)| point).collect()
}

/// How a part with many points comes to rest when it goes down near this direction: on the plane under the points that
/// are the lowest there. Each look is closer than the one before.
fn settle(points: &[Vec3], mut down: Vec3) -> Vec3 {
    let across = points.iter().map(|point| (*point - points[0]).len()).fold(0.0, f64::max) * 2.0;
    for cap in [0.97_f64, 0.9995, 0.999_99] {
        // Whoever is higher than this is not the lowest in any direction of the cap.
        let bed = points.iter().map(|point| point.dot(down)).fold(f64::NEG_INFINITY, f64::max) - across * (1.0 - cap * cap).sqrt() / cap;
        let mut near: Vec<Vec3> = points.iter().copied().filter(|point| point.dot(down) >= bed).collect();
        if cap < 0.98 {
            // The first look only says where to look closer.
            near = near.iter().copied().step_by(near.len() / 2000 + 1).collect();
        }
        let mut low = standing_out(&near, down, cap);
        let Some(first) = low.first().copied() else { break };
        // Something above them, so that they have a hull.
        let wide = low.iter().map(|point| (*point - first).len()).fold(0.0, f64::max);
        let middle = low.iter().fold(Vec3::ZERO, |sum, point| sum + *point) / low.len() as f64;
        low.push(middle - down * wide);
        let ground = hull_around(&low).into_iter().filter(|(normal, _)| normal.dot(down) > cap - 0.03).max_by(|a, b| a.1.total_cmp(&b.1));
        let Some((normal, _)) = ground else { break };
        down = normal;
    }
    down
}

/// The rotation that takes a direction down. What stood upright then points away from who looks at the bed, so a letter
/// of a sign on a wall can be read.
fn lay_down(down: Vec3) -> Turn {
    let up = -down;
    let away = if up.z.abs() < LEANS { Vec3::Z } else { Vec3::Y };
    let y = (away - up * up.dot(away)).normalized();
    [y.cross(up).to_array(), y.to_array(), up.to_array()]
}

/// Turns a part on the bed until the box around it is the smallest. Only when the box is much smaller then, or the part
/// fills it as a board does: the box of a letter that stands askew can be a little smaller too.
fn square_up(points: &[Vec3], turn: Turn) -> Turn {
    let mut flat: Vec<Vec3> = points.iter().map(|point| point.mul_mat3(&turn)).collect();
    let edges = outline(&mut flat);
    let next = |at: usize| edges[(at + 1) % edges.len()];
    let taken = |angle: f64| {
        let mut taken = Aabb::empty();
        for &point in &edges {
            taken.include(point.rotate_z(angle));
        }
        taken.size().x * taken.size().y
    };
    let quarter = std::f64::consts::FRAC_PI_2;
    let best = (0..edges.len())
        .map(|at| next(at) - edges[at])
        .map(|edge| -edge.y.atan2(edge.x))
        .map(|angle| angle - (angle / quarter).round() * quarter)
        .map(|angle| (taken(angle), angle))
        .min_by(|a, b| a.0.total_cmp(&b.0));
    let Some((least, angle)) = best else { return turn };
    let (now, own) = (taken(0.0), area_of(&edges));
    if least > 0.85 * now && least - own > (now - own) / 2.0 {
        return turn;
    }
    let (sin, cos) = angle.sin_cos();
    mat3_mul(&[[cos, -sin, 0.0], [sin, cos, 0.0], [0.0, 0.0, 1.0]], &turn)
}

/// The corners of the polygon around some points, seen from above.
fn outline(points: &mut [Vec3]) -> Vec<Vec3> {
    points.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let half = |points: &mut dyn Iterator<Item = &Vec3>| {
        let mut half: Vec<Vec3> = Vec::new();
        for &point in points {
            while let [.., before, last] = half[..] {
                if (last - before).cross(point - before).z > 0.0 {
                    break;
                }
                half.pop();
            }
            half.push(point);
        }
        half.pop();
        half
    };
    let mut around = half(&mut points.iter());
    around.extend(half(&mut points.iter().rev()));
    around
}

fn area_of(polygon: &[Vec3]) -> f64 {
    polygon.iter().zip(polygon.iter().cycle().skip(1)).map(|(a, b)| a.x * b.y - a.y * b.x).sum::<f64>() / 2.0
}
