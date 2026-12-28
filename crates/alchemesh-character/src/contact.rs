//! What a hand or a foot holds on to, and from when to when.

use crate::model::{Model, Pose, Way, What};
use crate::place::{after, around, back, between, from_pair, rotate, unit, Place, STILL};
use alchemesh_geometry::math::Vec3;
use alchemesh_rig::reach;
use serde::{Deserialize, Serialize};

/// The contacts of each clip of a character.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Motion {
    pub clips: Vec<Part>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Part {
    pub clip: String,
    /// The end goes on to the start.
    #[serde(default)]
    pub repeats: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub carries: Vec<Carry>,
    /// In the order they are solved: what a hand holds comes before the hand.
    #[serde(default)]
    pub contacts: Vec<Contact>,
}

/// A body that goes along when a person moves something, so that its legs do not have to do it all.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Carry {
    pub node: String,
    /// What a person moves. The way that the clip itself moves it does not count.
    pub with: String,
    /// Times, and how much of the way the node goes: 0 stays and 1 goes all along
    pub keys: Vec<[f64; 2]>,
}

/// An arm or a leg that keeps its end on something.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub name: String,
    /// The three bones: shoulder, elbow and hand, or hip, knee and foot
    pub joints: [String; 3],
    /// The side of the elbow or the knee
    pub bend: [f64; 3],
    /// The node whose axes `bend` has. Without one they are the axes of the scene.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bend_on: Option<String>,
    /// The point of the palm or of the sole, in the last bone
    #[serde(default)]
    pub point: [f64; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roll: Option<Roll>,
    pub keys: Vec<Key>,
}

/// From this time on, the end goes from this hold to the one of the next key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub time: f64,
    /// Without one the clip moves the arm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold: Option<Hold>,
    /// How high it goes over the higher end, halfway to the next key. Without one it goes straight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lift: Option<f64>,
}

/// A place on a node: the point of the contact goes there, and moves with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hold {
    /// Without a node it is a place in the scene.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on: Option<String>,
    pub at: [f64; 3],
    /// How the last bone is turned there. Without one, the clip turns it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<[f64; 4]>,
}

/// A foot that rolls: the heel goes up over the ball, or the toes go up over the heel.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Roll {
    /// The bone in front of the ball, which stays flat. Only on the way to another place the clip bends it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toe: Option<String>,
    /// Points of the foot, in its bone
    pub ball: [f64; 3],
    pub heel: [f64; 3],
    /// Around it, a positive angle lifts the heel.
    pub across: [f64; 3],
    /// Times and degrees
    pub keys: Vec<[f64; 2]>,
}

/// A contact with the nodes that its names are.
pub(crate) struct Ready<'a> {
    pub contact: &'a Contact,
    joints: [usize; 3],
    bend_on: Option<usize>,
    toe: Option<usize>,
    holds: Vec<Option<usize>>,
    /// For a hold through extension, the incoming bend plane in the upper bone's axes.
    planes: Vec<Option<Vec3>>,
}

pub(crate) struct Carried<'a> {
    keys: &'a [[f64; 2]],
    pub node: usize,
    with: usize,
}

impl Carried<'_> {
    pub fn key_times(&self) -> impl Iterator<Item = f64> + '_ {
        self.keys.iter().map(|key| key[0])
    }

    /// Moves the node. `moved` says how far a person took each node, in the axes of its parent.
    pub fn apply(&self, model: &Model, pose: &mut Pose, time: f64, moved: &[[f64; 3]]) {
        let by = moved[self.with];
        if by == [0.0; 3] {
            return;
        }
        let (from, to, part) = segment(self.key_times(), time);
        let much = self.keys[from][1] + (self.keys[to][1] - self.keys[from][1]) * ease(part);
        let places = model.places(pose);
        let above = |node: usize| model.nodes[node].parent.map_or(Place::ORIGIN, |parent| places[parent]);
        let way = Vec3::from_array(above(self.with).point(by)) - Vec3::from_array(above(self.with).at);
        let own = above(self.node);
        let way = rotate(back(own.turn), way * much).to_array();
        (0..3).for_each(|k| pose.nodes[self.node].at[k] += way[k] / own.scale[k]);
    }
}

/// Starts and stops without a jump in speed or acceleration.
fn ease(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * t * (t * (6.0 * t - 15.0) + 10.0)
}

fn segment(times: impl Iterator<Item = f64>, time: f64) -> (usize, usize, f64) {
    let times: Vec<f64> = times.collect();
    let next = times.partition_point(|key| *key <= time);
    if next == 0 || next == times.len() {
        let end = next.saturating_sub(1);
        return (end, end, 0.0);
    }
    (next - 1, next, (time - times[next - 1]) / (times[next] - times[next - 1]))
}

impl Motion {
    /// Every node that it names.
    pub(crate) fn names(&self) -> impl Iterator<Item = &String> {
        let carries = self.clips.iter().flat_map(|part| &part.carries).flat_map(|carry| [&carry.node, &carry.with]);
        carries.chain(self.clips.iter().flat_map(|part| &part.contacts).flat_map(|contact| {
            let holds = contact.keys.iter().filter_map(|key| key.hold.as_ref()?.on.as_ref());
            contact.joints.iter().chain(&contact.bend_on).chain(contact.roll.iter().flat_map(|roll| &roll.toe)).chain(holds)
        }))
    }

    /// The bodies of a clip that go along with something, with their names found in the file.
    pub(crate) fn carried<'a>(&'a self, model: &Model, clip: &str) -> Result<Vec<Carried<'a>>, String> {
        let carries = self.clips.iter().filter(|part| part.clip == clip).flat_map(|part| &part.carries);
        carries.map(|carry| {
            let (node, with) = (model.find(&carry.node)?, model.find(&carry.with)?);
            if model.hangs(with, node) {
                return Err(format!("'{}' cannot go along with '{}', which hangs from it", carry.node, carry.with));
            }
            if carry.keys.is_empty() || carry.keys.iter().flatten().any(|v| !v.is_finite()) || carry.keys.windows(2).any(|two| two[0][0] >= two[1][0]) {
                return Err(format!("the keys of '{}' have to go forward in time", carry.node));
            }
            Ok(Carried { keys: &carry.keys, node, with })
        }).collect()
    }

    /// The contacts of a clip, with their names found in the file.
    pub(crate) fn ready<'a>(&'a self, model: &Model, clip: &str) -> Result<Vec<Ready<'a>>, String> {
        let contacts = self.clips.iter().filter(|part| part.clip == clip).flat_map(|part| &part.contacts);
        let ready: Vec<Ready> = contacts.map(|contact| Ready::new(model, clip, contact)).collect::<Result<_, _>>()?;
        for (at, one) in ready.iter().enumerate() {
            for hold in one.holds.iter().flatten() {
                if let Some(mover) = ready[at..].iter().find(|later| model.hangs(*hold, later.joints[0])) {
                    let node = &model.nodes[*hold].name;
                    return Err(format!("'{}' holds '{node}', which moves only after it with '{}'", one.contact.name, mover.contact.name));
                }
            }
        }
        Ok(ready)
    }
}

impl<'a> Ready<'a> {
    fn new(model: &Model, clip: &str, contact: &'a Contact) -> Result<Self, String> {
        let name = &contact.name;
        let [a, b, c] = [0, 1, 2].map(|k| model.find(&contact.joints[k]));
        let joints = [a?, b?, c?];
        for pair in joints.windows(2) {
            if model.nodes[pair[1]].parent != Some(pair[0]) {
                let [parent, child] = [pair[0], pair[1]].map(|node| &model.nodes[node].name);
                return Err(format!("'{name}' goes from '{parent}' to '{child}', and one does not hang from the other"));
            }
        }
        let times = |keys: &[f64]| keys.iter().all(|time| time.is_finite()) && keys.windows(2).all(|two| two[0] < two[1]);
        let keys: Vec<f64> = contact.keys.iter().map(|key| key.time).collect();
        let roll: Vec<f64> = contact.roll.iter().flat_map(|roll| &roll.keys).map(|key| key[0]).collect();
        if keys.is_empty() || !times(&keys) || !times(&roll) {
            return Err(format!("the keys of '{name}' have to go forward in time"));
        }
        let find = |node: &Option<String>| node.as_ref().map(|node| model.find(node)).transpose();
        Ok(Self {
            contact,
            joints,
            planes: crossing_planes(model, clip, joints, &contact.keys)?,
            bend_on: find(&contact.bend_on)?,
            toe: find(&contact.roll.as_ref().and_then(|roll| roll.toe.clone()))?,
            holds: contact.keys.iter().map(|key| find(&key.hold.as_ref().and_then(|hold| hold.on.clone()))).collect::<Result<_, _>>()?,
        })
    }

    /// The bones that it turns.
    pub fn moves(&self) -> impl Iterator<Item = usize> + '_ {
        self.joints.into_iter().chain(self.toe)
    }

    pub fn key_times(&self) -> impl Iterator<Item = f64> + '_ {
        let roll = self.contact.roll.iter().flat_map(|roll| &roll.keys).map(|key| key[0]);
        self.contact.keys.iter().map(|key| key.time).chain(roll)
    }

    /// Where the contact point goes and how the last bone is turned there, for one key.
    fn goal(&self, key: usize, places: &[Place], own: Place) -> Place {
        let Some(hold) = &self.contact.keys[key].hold else { return own };
        let on = self.holds[key].map_or(Place::ORIGIN, |node| places[node]);
        Place { at: on.point(hold.at), turn: hold.turn.map_or(own.turn, |turn| after(on.turn, unit(turn))), ..own }
    }

    /// Turns the bones of the pose, and gives how far the end still is from its goal.
    pub fn solve(&self, model: &Model, pose: &mut Pose, time: f64) -> Result<f64, String> {
        let Self { contact, joints: [upper, lower, end], .. } = self;
        let (from, to, part) = segment(contact.keys.iter().map(|key| key.time), time);
        let [held, holding] = [from, to].map(|key| contact.keys[key].hold.is_some());
        // How much of the pose is of the holds, and not of the clip
        let much = match (held, holding) {
            (false, false) => return Ok(0.0),
            (true, true) => 1.0,
            (false, true) => ease(part),
            (true, false) => 1.0 - ease(part),
        };
        if much == 0.0 {
            return Ok(0.0);
        }
        let places = model.places(pose);
        let [root, middle, last] = [*upper, *lower, *end].map(|node| places[node]);
        let own = Place { at: last.point(contact.point), ..last };
        let [a, b] = [from, to].map(|key| self.goal(key, &places, own));
        let eased = ease(part);
        let mut goal = Place { at: Vec3::from_array(a.at).lerp(Vec3::from_array(b.at), eased).to_array(), turn: between(a.turn, b.turn, eased), ..own };
        if let Some(lift) = contact.keys[from].lift {
            // Up first and then over, or over first and then down, so that it does not cut the corner.
            let climbs = b.at[1] > a.at[1];
            let part_up = if climbs { part / 0.45 } else { (part - 0.55) / 0.45 };
            goal.at[1] = a.at[1] + (b.at[1] - a.at[1]) * ease(part_up) + lift * 16.0 * (part * (1.0 - part)).powi(2);
        }

        let scaled = |point: [f64; 3]| Vec3::from_array([0, 1, 2].map(|k| last.scale[k] * point[k]));
        let mut toe = None;
        if let Some(roll) = &contact.roll {
            let (degrees, over) = roll.at(time);
            let flat = goal.turn;
            goal.turn = after(flat, around(roll.across, degrees));
            // The point that it rolls over does not move.
            let arm = scaled(over) - scaled(contact.point);
            goal.at = (Vec3::from_array(goal.at) + rotate(flat, arm) - rotate(goal.turn, arm)).to_array();
            toe = Some(if degrees > 0.0 { flat } else { goal.turn });
        }

        let wrist = Vec3::from_array(goal.at) - rotate(goal.turn, scaled(contact.point));
        let [p0, p1, p2] = [root, middle, last].map(|place| Vec3::from_array(place.at));
        let lengths = [(p1 - p0).len(), (p2 - p1).len()];
        // The side of the elbow in the clip, which an almost straight arm does not say.
        let asked = Vec3::from_array(contact.bend);
        let asked = self.bend_on.map_or(asked, |node| rotate(places[node].turn, asked)).normalized();
        let ahead = (p2 - p0).normalized();
        let bent = p1 - p0 - ahead * (p1 - p0).dot(ahead);
        let side = (bent + across(asked, ahead) * (0.02 * lengths[0])).normalized();
        let bend = side.lerp(asked, much);

        let found = reach(root.at, lengths, wrist.to_array(), bend.to_array()).map_err(|why| format!("'{}' cannot be solved: {why}", contact.name))?;
        let [q1, q2] = [found.middle, found.end].map(Vec3::from_array);
        let new_ahead = (q2 - p0).normalized();
        let new_side = across(bend, new_ahead);
        // A straight arm has no bend plane. Reconstructing it from the next pose can roll
        // both bones by half a turn. Keep the incoming normal through that hold, fading
        // the twist on approach and release. The target and the side used by reach stay put.
        let plane = self.planes[from].or(self.planes[to]).map(|normal| rotate(root.turn, normal));
        let turned = |before: Vec3, now: Vec3| {
            let align = |normal: Vec3| from_pair((before, normal.cross(before)), (now, new_ahead.cross(new_side).cross(now)));
            let own = ahead.cross(side);
            match plane {
                Some(normal) if normal.cross(before.normalized()).len() > 1e-6 => {
                    if much == 1.0 { align(normal) } else { between(align(own), align(normal), much) }
                }
                _ => align(own),
            }
        };
        let new_upper = after(turned(p1 - p0, q1 - p0), root.turn);
        let new_lower = after(turned(p2 - p1, q2 - q1), middle.turn);

        let above = model.nodes[*upper].parent.map_or(STILL, |parent| places[parent].turn);
        pose.nodes[*upper].turn = unit(after(back(above), new_upper));
        pose.nodes[*lower].turn = unit(after(back(new_upper), new_lower));
        pose.nodes[*end].turn = unit(after(back(new_lower), goal.turn));
        if let (Some(node), Some(turn)) = (self.toe, toe) {
            let away = if contact.keys[from].hold == contact.keys[to].hold { 0.0 } else { 16.0 * (part * (1.0 - part)).powi(2) };
            let own = between(model.nodes[node].rest.turn, pose.nodes[node].turn, away);
            pose.nodes[node].turn = unit(after(back(goal.turn), after(turn, own)));
        }
        Ok(found.missing)
    }

    /// How far the end is from its place in a pose that is already solved. `None` while it goes from one
    /// place to another, or moves with the clip.
    pub fn slip(&self, model: &Model, pose: &Pose, time: f64) -> Option<f64> {
        let (from, to, _) = segment(self.contact.keys.iter().map(|key| key.time), time);
        let [from_key, to_key] = [from, to].map(|key| &self.contact.keys[key]);
        if from_key.hold != to_key.hold || from_key.lift.is_some() {
            return None;
        }
        let hold = from_key.hold.as_ref()?;
        let places = model.places(pose);
        let (on, end) = (self.holds[from].map_or(Place::ORIGIN, |node| places[node]), places[self.joints[2]]);
        let mut wanted = Vec3::from_array(on.point(hold.at));
        let mut stays = self.contact.point;
        if let Some(roll) = &self.contact.roll {
            let (degrees, over) = roll.at(time);
            let flat = hold.turn.map_or_else(|| after(end.turn, back(around(roll.across, degrees))), |turn| after(on.turn, unit(turn)));
            let arm = Vec3::from_array([0, 1, 2].map(|k| end.scale[k] * (over[k] - self.contact.point[k])));
            wanted += rotate(flat, arm);
            stays = over;
        }
        Some((Vec3::from_array(end.point(stays)) - wanted).len())
    }
}

impl Roll {
    /// The angle at a time, and the point that the foot rolls over.
    fn at(&self, time: f64) -> (f64, [f64; 3]) {
        let (from, to, part) = segment(self.keys.iter().map(|key| key[0]), time);
        let degrees = self.keys.get(from).zip(self.keys.get(to)).map_or(0.0, |(a, b)| a[1] + (b[1] - a[1]) * ease(part));
        (degrees, if degrees > 0.0 { self.ball } else { self.heel })
    }
}

/// Find reversals once per run of held keys, independent of the order in which a viewer seeks.
/// Only a rotating hinge with fixed offsets is covered. A swivel with a bent arm must keep
/// its twist, so check extension inside the interval as well as the signs at its ends.
fn crossing_planes(model: &Model, clip: &str, [_, lower, end]: [usize; 3], keys: &[Key]) -> Result<Vec<Option<Vec3>>, String> {
    let mut planes = vec![None; keys.len()];
    let channels = &model.clips[model.clip(clip)?].channels;
    let Some(turn) = channels.iter().find(|c| c.node == lower && c.what == What::Turn) else {
        return Ok(planes);
    };
    if turn.way != Way::Linear || channels.iter().any(|c| [lower, end].contains(&c.node) && matches!(c.what, What::At | What::Scale)) {
        return Ok(planes);
    }
    let elbow = model.nodes[lower].rest;
    let upper = Vec3::from_array(elbow.at).normalized();
    let forearm = Vec3::from_array(model.nodes[end].rest.at).normalized();
    let direction = |time| {
        let q = turn.at(time);
        rotate(unit([q[0], q[1], q[2], q[3]]), forearm)
    };
    let mut start = 0;
    while start < keys.len() {
        if keys[start].hold.is_none() {
            start += 1;
            continue;
        }
        let mut last = start;
        while last + 1 < keys.len() && keys[last + 1].hold.is_some() { last += 1; }
        let (first, finish) = (keys[start].time, keys[last].time);
        let times = turn.times.iter().copied().filter(|t| first < *t && *t < finish);
        let mut previous: Option<(f64, Vec3)> = None;
        for time in std::iter::once(first).chain(times).chain([finish]) {
            let normal = direction(time).cross(upper);
            if normal.len() < 1e-6 { continue; }
            let next = normal.normalized();
            if let Some((before, incoming)) = previous {
                if incoming.dot(next) < -0.99 {
                    let (mut low, mut high) = (before, time);
                    for _ in 0..24 {
                        let mid = (low + high) * 0.5;
                        if direction(mid).cross(upper).dot(incoming) > 0.0 { low = mid; } else { high = mid; }
                    }
                    if (direction((low + high) * 0.5) - upper).len() < 1e-6 {
                        planes[start..=last].fill(Some(incoming));
                        break;
                    }
                }
            }
            previous = Some((time, next));
        }
        start = last + 1;
    }
    Ok(planes)
}

/// The part of a direction across another one.
fn across(direction: Vec3, along: Vec3) -> Vec3 {
    direction - along * direction.dot(along)
}
