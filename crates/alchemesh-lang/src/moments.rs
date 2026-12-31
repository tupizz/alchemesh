//! `animate(...)`: a script that is a formula of time, calculated at each moment.
//!
//! The scene is the first moment, and it is calculated as any other. After it, the script runs once for each
//! moment, only to see where everything goes. A statement that does not depend on time is not calculated
//! again. A part that moves keeps its mesh: `move` and `rot` write down which mesh they placed and where, and
//! an operation on the same mesh gives back the result that it had.

use crate::arguments::refused;
use crate::evaluate::{CallValues, Evaluator};
use crate::live::{bytes_of_value, Counts};
use crate::pipeline::{CachedChecks, PipeVal, Val};
use crate::placement::Placement;
use crate::syntax::tree::{Expr, ExprKind, Script, Statement, StatementKind};
use alchemesh_core::instancing::mat3_mul;
use alchemesh_core::math::Vec3;
use alchemesh_core::rig::Motion;
use alchemesh_core::scene::{in_order, instants, start_and, Copies, Origin, Recorder, SceneMark, MAX_SECONDS, MOMENTS_PER_SECOND};
use alchemesh_core::{Pivot, PlacedPart, PolyMesh, Scene};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// A step between two keys is a cut when it is this many times as large as what comes right before and after it.
const JUMP: f64 = 10.0;
/// Two seconds that are closer than this are the same one.
const SAME: f64 = 1e-9;

/// A mesh that an operation made.
#[derive(Clone)]
struct Made {
    mesh: Arc<PolyMesh>,
    certs: Option<(bool, bool)>,
    checks: CachedChecks,
    /// The mesh that was placed, which is `mesh` when nothing placed it, and how it went from there
    origin: Origin,
    /// Whether it only turned and shifted
    is_rigid: bool,
    /// What it was made from. A key has their addresses, so they stay as long as it does.
    _inputs: Arc<[Arc<PolyMesh>]>,
    /// The last moment that used it
    moment: usize,
    /// The part that this mesh became, with its checks
    part: Option<PlacedPart>,
}

/// What a statement that does not depend on time did.
#[derive(Default)]
struct Still {
    /// The value that it gave to a name
    given: Option<(String, Val)>,
    part: Option<PlacedPart>,
    /// The copies that it placed
    sets: Vec<(String, Copies)>,
}

/// The most bytes that the values inside the moving lines of one run take. The ones that come after it is
/// full are calculated again at every moment, as if nobody could keep them.
const STILL_BYTES: usize = 16 << 20;

/// See [`Evaluator::besides_values`].
type Besides = (SceneMark, [usize; 6], Option<(String, Option<Pivot>)>, Option<String>);

/// Whether a value is the same for everybody who reads it. A mesh goes by the moment that made it ([`Made`]),
/// and the names in a function can mean something else at another moment.
fn is_plain(value: &Val) -> bool {
    match value {
        Val::List(items) => items.iter().all(is_plain),
        Val::Mesh(_) | Val::Lambda(_) => false,
        Val::Num(_) | Val::Bool(_) | Val::Str(_) | Val::BareAxis(_) => true,
    }
}

/// How [`Evaluator::at_this_moment`] calculates an operation on a mesh.
type Calculate<'c> = &'c dyn Fn(&mut Evaluator<'_>, Option<&Arc<PolyMesh>>) -> Result<PipeVal, String>;

#[derive(Default)]
pub(crate) struct Moments {
    script: Arc<Script>,
    /// `None` while the scene itself is calculated
    moment: Option<usize>,
    now: f64,
    /// The only second that somebody wants to see. `None` for the whole motion.
    pub(crate) only: Option<f64>,
    /// How long the longest `animate` takes
    pub(crate) seconds: f64,
    /// When a value changes at once
    cuts: Vec<f64>,
    /// Whether some moves are nearly as sudden
    is_quick: bool,
    /// Whether the statement of now depends on time, and the names that do
    is_moving: bool,
    moving: HashSet<String>,
    /// The statement of now, by its place in the script
    statement: usize,
    /// What each statement did. `None` for one that depends on time.
    still: Vec<Option<Still>>,
    /// The calls and loops inside the lines that depend on time, by where they start in the script: the value
    /// that each one always has and what it counts. `None` for one that is calculated at every moment.
    values: HashMap<usize, Option<(Val, Counts)>>,
    /// What `values` takes
    bytes: usize,
    /// By what made it ([`Key`]), and by the address of the mesh alone
    made: HashMap<Vec<u64>, Made>,
    /// How many times an operation gave a mesh
    given: usize,
    /// The line that made each part and each set of copies
    lines: Vec<(String, usize)>,
    /// Which copy each `change(...)` and `without(...)` takes, by the place of the step and the name of the set. A
    /// copy that moves is only at the place of `was=` in the scene itself.
    pub(crate) taken: Vec<(String, Option<usize>)>,
}

fn address(mesh: &Arc<PolyMesh>) -> u64 {
    Arc::as_ptr(mesh) as u64
}

/// What an operation is and everything that it gets. Two that are the same give the same mesh.
#[derive(Default)]
struct Key {
    words: Vec<u64>,
    meshes: Vec<Arc<PolyMesh>>,
}

impl Key {
    /// `None` when the result can depend on something else.
    fn of(name: &str, base: Option<&Arc<PolyMesh>>, given: &CallValues) -> Option<Self> {
        let mut key = Self::default();
        key.text(name);
        if let Some(base) = base {
            key.mesh(base);
        }
        given.positional.iter().try_for_each(|value| key.value(value))?;
        // In the order of the names, which are few.
        let mut last = "";
        while let Some((name, value)) = given.named.iter().filter(|(name, _)| ***name > *last).min_by_key(|(name, _)| *name) {
            key.text(name);
            key.value(value)?;
            last = name;
        }
        Some(key)
    }

    fn mesh(&mut self, mesh: &Arc<PolyMesh>) {
        self.words.extend([6, address(mesh)]);
        self.meshes.push(Arc::clone(mesh));
    }

    fn text(&mut self, text: &str) {
        self.words.push(text.len() as u64);
        self.words.extend(text.bytes().map(u64::from));
    }

    fn value(&mut self, value: &Val) -> Option<()> {
        match value {
            Val::Num(number) => self.words.extend([1, number.to_bits()]),
            Val::Bool(holds) => self.words.extend([2, u64::from(*holds)]),
            Val::Str(text) => {
                self.words.push(3);
                self.text(text);
            }
            Val::BareAxis(axis) => {
                self.words.push(4);
                self.text(axis);
            }
            Val::List(items) => {
                self.words.extend([5, items.len() as u64]);
                items.iter().try_for_each(|item| self.value(item))?;
            }
            Val::Mesh(mesh) => self.mesh(mesh),
            // The names in its body can mean something else at another moment.
            Val::Lambda(_) => return None,
        }
        Some(())
    }
}

/// Whether a step gives a mesh a colour or smooth edges.
fn paints(name: &str) -> bool {
    matches!(name, "mat" | "smooth" | "flat" | "color")
}

/// Whether a step gives the same result for a mesh at its first place, moved there after it.
pub(crate) fn takes_a_place(name: &str) -> bool {
    paints(name) || matches!(name, "move" | "translate" | "rot" | "rotate")
}

/// Where a mesh goes when it is placed again.
fn then(place: &Motion, next: Placement) -> Motion {
    let turn = match next {
        Placement::Move(by) => return Motion { shift: (Vec3::from_array(place.shift) + by).to_array(), ..*place },
        Placement::Turn(degrees) => Vec3::euler_xyz_deg_matrix(degrees.x, degrees.y, degrees.z),
        Placement::Size(size) => [[size.x, 0.0, 0.0], [0.0, size.y, 0.0], [0.0, 0.0, size.z]],
    };
    Motion { turn: mat3_mul(&turn, &place.turn), shift: Vec3::from_array(place.shift).mul_mat3(&turn).to_array() }
}

impl Moments {
    pub(crate) fn of(script: Arc<Script>, only: Option<f64>) -> Self {
        Self { script, only, ..Self::default() }
    }

    fn origin(&self, mesh: &Arc<PolyMesh>) -> (Origin, bool) {
        match self.made.get(&[address(mesh)][..]) {
            Some(made) => (made.origin.clone(), made.is_rigid),
            None => ((Arc::clone(mesh), Motion::REST), true),
        }
    }

    fn still_at(&mut self, statement: usize) -> &mut Still {
        if self.still.len() <= statement {
            self.still.resize_with(statement + 1, || None);
        }
        self.still[statement].get_or_insert_with(Still::default)
    }

    fn keep(&mut self, key: Vec<u64>, made: Made) -> PipeVal {
        self.given += 1;
        let result = (Val::Mesh(Arc::clone(&made.mesh)), made.certs, made.checks);
        self.at_mesh(&made);
        self.made.insert(key, made);
        result
    }

    /// The entry of a mesh, which this moment uses. `made` says what it is when nobody knew it.
    fn at_mesh(&mut self, made: &Made) -> &mut Made {
        let known = self.made.entry(vec![address(&made.mesh)]).or_insert_with(|| made.clone());
        known.moment = made.moment;
        known
    }

    /// Goes to a moment, and forgets the meshes that the last one did not use.
    fn go_to(&mut self, moment: usize, now: f64) {
        self.lines.clear();
        self.moment = Some(moment);
        self.now = now;
        self.moving.clear();
        self.made.retain(|_, made| made.moment + 1 >= moment);
    }

    /// Whether a name depends on time.
    pub(crate) fn moves(&self, name: &str) -> bool {
        self.moving.contains(name)
    }

    /// Runs the script at every moment. `start` is the scene before it.
    pub(crate) fn play(&mut self, start: &Scene, scene: &mut Scene, work: &mut usize) -> Result<(), String> {
        let mut recorder = Recorder::new(self.only);
        // The angle and the distance are others at every moment, and it is the same problem.
        let mut problems = Vec::new();
        let cuts = in_order(std::mem::take(&mut self.cuts));
        let all = self.only.map_or_else(|| instants(self.seconds, &cuts), |second| start_and(second, self.seconds, &cuts));
        for (moment, instant) in all.iter().enumerate() {
            self.go_to(moment, instant.asked);
            let when = format!("at {} s", (self.now * 100.0).round() / 100.0);
            let mut now = start.clone();
            let mut evaluator = Evaluator::new(&mut now, None);
            evaluator.script = Arc::clone(&self.script);
            evaluator.budget.replay(*work);
            evaluator.moments = Some(&mut *self);
            let result = evaluator.statements();
            *work = evaluator.budget.spent();
            drop(evaluator);
            result.map_err(|why| format!("{why} ({when} of the motion)"))?;
            recorder.take(&now, &|mesh| self.origin(mesh).0).map_err(|misfit| {
                let made = now.set_of_copy(&misfit.node).unwrap_or(&misfit.node);
                let line = self.lines.iter().rfind(|(name, _)| name == made);
                let line = line.map_or(String::new(), |(_, line)| format!("line {line}: "));
                format!("{line}'{}' {} {when}. animate() moves, turns and resizes a part. Make its shape with numbers that stay, and put move, rot and scale last", misfit.node, misfit.why)
            })?;
            if !now.joints().is_empty() {
                for problem in now.joint_problems() {
                    let kind = (problem.code, problem.joint.clone());
                    if problems.contains(&kind) {
                        continue;
                    }
                    if moment > 0 {
                        scene.push_warning(format!("{when} of the motion: {problem}"));
                    }
                    problems.push(kind);
                }
            }
        }
        for name in &recorder.repainted {
            scene.push_warning(format!("'{name}' changes its material or its light with time. The motion has the one of the first moment"));
        }
        scene.set_motion(start, self.seconds, cuts, self.is_quick, recorder);
        Ok(())
    }
}

/// How far a change is, from 0 to 1, when `part` of its time went by.
fn eased(ease: &str, part: f64, ctx: &str) -> Result<f64, String> {
    Ok(match ease {
        "linear" => part,
        "in" => part * part,
        "out" => part * (2.0 - part),
        "in_out" => part * part * (3.0 - 2.0 * part),
        "hold" => f64::from(part >= 1.0),
        _ => return Err(format!("{ctx}: ease is \"linear\", \"in\", \"out\", \"in_out\" or \"hold\", not \"{ease}\"")),
    })
}

fn mix(from: &Val, to: &Val, part: f64, ctx: &str) -> Result<Val, String> {
    match (from, to) {
        (Val::Num(from), Val::Num(to)) => Ok(Val::Num(from + (to - from) * part)),
        (Val::List(_), Val::List(_)) => {
            let (from, to) = (from.as_vec3(ctx)?, to.as_vec3(ctx)?);
            Ok(Val::List((from + (to - from) * part).to_array().map(Val::Num).to_vec()))
        }
        _ => Err(refused(ctx, "every value is a number, or every value is a point (x, y, z)")),
    }
}

/// How far it is from one value to another.
fn distance(from: &Val, to: &Val, ctx: &str) -> Result<f64, String> {
    // It says what is wrong with two values that do not go together.
    mix(from, to, 0.0, ctx)?;
    Ok(match (from, to) {
        (Val::Num(from), Val::Num(to)) => (to - from).abs(),
        _ => (to.as_vec3(ctx)? - from.as_vec3(ctx)?).len(),
    })
}

/// How something goes from one key to the next.
#[derive(Clone, Copy, PartialEq)]
enum Step {
    Move,
    /// A move that is nearly as sudden as a cut
    Quick,
    Cut,
}

/// With "hold" a step is a cut. The others are one when they take no longer than a moment, and go much
/// farther than what is right before and after them goes in a moment.
fn steps_of(keys: &[TimedKey], ctx: &str) -> Result<Vec<Step>, String> {
    const MOMENT: f64 = 1.0 / MOMENTS_PER_SECOND;
    let ways = keys.windows(2).map(|pair| Ok((pair[1].second - pair[0].second, distance(&pair[0].value, &pair[1].value, ctx)?))).collect::<Result<Vec<_>, String>>()?;
    let in_a_moment = |at: usize| ways.get(at).map_or(0.0, |(seconds, far)| far * (MOMENT / seconds).min(1.0));
    let step = |(at, (seconds, far)): (usize, &(f64, f64))| {
        let is_sudden = *far > JUMP * in_a_moment(at.wrapping_sub(1)).max(in_a_moment(at + 1));
        match () {
            () if *far == 0.0 => Step::Move,
            () if keys[at].ease == "hold" || is_sudden && *seconds <= MOMENT + SAME => Step::Cut,
            () if is_sudden && *seconds < 3.0 * MOMENT => Step::Quick,
            () => Step::Move,
        }
    };
    Ok(ways.iter().enumerate().map(step).collect())
}

struct TimedKey {
    second: f64,
    value: Val,
    /// How the value goes from here to the next key.
    ease: String,
}

/// The keys of `keys=[(0, value), (1, value, "hold")]`. One without a word has the `ease` of all.
fn read_keys(keys: &Val, ease: &str, ctx: &str) -> Result<Vec<TimedKey>, String> {
    let wrong = || refused(ctx, "keys needs two or more pairs of a second and a value, such as keys=[(0, 5), (2, 8)]");
    let Val::List(items) = keys else { return Err(wrong()) };
    let key = |item: &Val| match item {
        Val::List(key) if matches!(key.len(), 2 | 3) => {
            let ease = key.get(2).map_or(Ok(ease), |own| own.as_str(ctx))?;
            eased(ease, 0.0, ctx)?;
            Ok(TimedKey { second: key[0].as_num(ctx)?, value: key[1].clone(), ease: ease.to_string() })
        }
        _ => Err(wrong()),
    };
    let keys = items.iter().map(key).collect::<Result<Vec<_>, _>>()?;
    if keys.len() < 2 {
        return Err(wrong());
    }
    if keys[0].second < 0.0 {
        return Err(refused(ctx, "the first key is before 0 seconds"));
    }
    match keys.is_sorted_by(|a, b| a.second < b.second) {
        true => Ok(keys),
        false => Err(refused(ctx, "the seconds of the keys are not in order. Each one comes after the one before")),
    }
}

impl Evaluator<'_> {
    /// `animate(from, to, seconds=, ease=)` or `animate(keys=[(second, value, ease), ...], ease=)`
    pub(crate) fn animate(&mut self, given: &CallValues, ctx: &str) -> Result<Val, String> {
        let value = |name: &str, at: usize| given.named.get(name).or(given.positional.get(at));
        let ease = value("ease", 3).map_or(Ok("linear"), |ease| ease.as_str(ctx))?;
        let keys = match (given.named.get("keys"), value("from", 0), value("to", 1), value("seconds", 2)) {
            (Some(keys), None, None, None) => read_keys(keys, ease, ctx)?,
            (Some(_), ..) => return Err(refused(ctx, "keys already says every value and its second. Leave the others out")),
            (None, Some(from), Some(to), Some(seconds)) => {
                let seconds = seconds.as_num(ctx)?;
                if seconds <= 0.0 {
                    return Err(refused(ctx, "seconds is more than 0"));
                }
                [(0.0, from), (seconds, to)].map(|(second, value)| TimedKey { second, value: value.clone(), ease: ease.to_string() }).into()
            }
            _ => return Err(refused(ctx, "say animate(from, to, seconds=2), or animate(keys=[(0, value), (2, value)])")),
        };
        let last = keys[keys.len() - 1].second;
        if last > MAX_SECONDS {
            return Err(format!("{ctx}: a motion takes at most {MAX_SECONDS} seconds"));
        }
        let now = self.moments.as_deref_mut().map_or(0.0, |moments| {
            moments.is_moving = true;
            moments.seconds = moments.seconds.max(last);
            moments.now
        });
        // Every value is read, so a wrong one is not found later.
        let mut result = mix(&keys[0].value, &keys[0].value, 0.0, ctx)?;
        eased(ease, 0.0, ctx)?;
        for (pair, step) in keys.windows(2).zip(steps_of(&keys, ctx)?) {
            let [TimedKey { second: start, value: from, ease }, TimedKey { second: end, value: to, .. }] = pair else { continue };
            let is_cut = step == Step::Cut;
            let part = if is_cut { f64::from(now + SAME >= *end) } else { ((now - start) / (end - start)).clamp(0.0, 1.0) };
            let value = mix(from, to, eased(if is_cut { "hold" } else { ease }, part, ctx)?, ctx)?;
            if let Some(moments) = self.moments.as_deref_mut().filter(|moments| moments.moment.is_none()) {
                match step {
                    Step::Move => {}
                    Step::Quick => moments.is_quick = true,
                    Step::Cut => moments.cuts.push(*end),
                }
            }
            if now >= *start {
                result = value;
            }
        }
        Ok(result)
    }

    /// Whether the scene is there, and the script runs only to see where it goes.
    pub(crate) fn plays(&self) -> bool {
        self.moments.as_ref().is_some_and(|moments| moments.moment.is_some())
    }

    /// Calculates an operation, or gives the result that it had. `base` is the mesh that it changes. Nobody
    /// reads the corners of a result that `is_passed_on`: the next step takes a place too ([`takes_a_place`]).
    pub(crate) fn at_this_moment(
        &mut self,
        name: &str,
        base: Option<&Arc<PolyMesh>>,
        given: &CallValues,
        is_passed_on: bool,
        calculate: Calculate<'_>,
    ) -> Result<PipeVal, String> {
        let Some(mut key) = Key::of(name, base, given) else { return calculate(self, base) };
        key.words.push(u64::from(is_passed_on));
        let Some(moments) = self.moments.as_deref_mut() else { return calculate(self, base) };
        let moment = moments.moment.unwrap_or(0);
        if let Some(made) = moments.made.get_mut(&key.words) {
            made.moment = moment;
            let made = made.clone();
            return Ok(moments.keep(key.words, made));
        }
        let origin = base.map(|base| moments.origin(base));
        let known = base.and_then(|base| moments.made.get(&[address(base)][..])).and_then(|made| made.certs);
        // The part of a mesh is checked at the first moment, and used again at the others.
        let is_checked = origin.as_ref().is_some_and(|((source, _), _)| moments.made.get(&[address(source)][..]).is_some_and(|made| made.part.is_some()));
        let inputs: Arc<[_]> = key.meshes.into();
        let mut made = Made { mesh: Arc::default(), certs: None, checks: (None, None), origin: (Arc::default(), Motion::REST), is_rigid: true, _inputs: inputs, moment, part: None };
        match origin {
            // From here on it only takes another place, so its corners are moved once, at the end of the line.
            Some(((source, place), true)) if takes_a_place(name) && !(paints(name) && base.is_some_and(|base| Arc::ptr_eq(base, &source))) => {
                if paints(name) {
                    // A part has the same colours and the same smooth edges wherever it is.
                    let (value, certs, _) = self.at_this_moment(name, Some(&source), given, false, calculate)?;
                    let Val::Mesh(source) = value else { return Ok((value, certs, (None, None))) };
                    (made.origin, made.certs) = ((source, place), certs.map(|(_, is_closed)| (false, is_closed)));
                } else {
                    made.origin = (source, then(&place, Placement::read(name, &given.positional, "")?));
                    made.certs = known.map(|(_, is_closed)| (false, is_closed));
                }
                if !is_passed_on {
                    let (source, place) = &made.origin;
                    let mut mesh = PolyMesh::clone(source);
                    mesh.turn(&place.turn);
                    mesh.translate(Vec3::from_array(place.shift));
                    if !is_checked {
                        let kept = self.kept_when_placed(source, made.certs, (None, None), "move", &place.shift.map(Val::Num));
                        (made.certs, made.checks) = self.known_after(&kept, &mesh);
                    }
                    made.mesh = Arc::new(mesh);
                }
            }
            origin => {
                let (value, certs, checks) = calculate(self, base)?;
                let Val::Mesh(mesh) = value else { return Ok((value, certs, checks)) };
                (made.origin, made.is_rigid) = match origin.filter(|_| Placement::is_one(name)) {
                    Some(((source, place), is_rigid)) => {
                        let next = Placement::read(name, &given.positional, "")?;
                        ((source, then(&place, next)), is_rigid && !matches!(next, Placement::Size(_)))
                    }
                    None => ((Arc::clone(&mesh), Motion::REST), true),
                };
                (made.mesh, made.certs, made.checks) = (mesh, certs, checks);
            }
        }
        match self.moments.as_deref_mut() {
            Some(moments) => Ok(moments.keep(key.words, made)),
            None => Ok((Val::Mesh(made.mesh), made.certs, made.checks)),
        }
    }

    /// The statement of now read a name.
    pub(crate) fn depends_on(&mut self, name: &str) {
        if let Some(moments) = self.moments.as_deref_mut() {
            moments.is_moving |= moments.moving.contains(name);
        }
    }

    /// The statement of now read something of the whole scene.
    pub(crate) fn depends_on_scene(&mut self) {
        if let Some(moments) = self.moments.as_deref_mut() {
            moments.is_moving |= !moments.moving.is_empty();
        }
    }

    /// Runs a statement that is no `def`, or gives back what it gave when time changes nothing in it.
    pub(crate) fn statement_in_time(
        &mut self,
        index: usize,
        statement: &Statement,
        run: &dyn Fn(&mut Self) -> Result<(), String>,
    ) -> Result<(), String> {
        let Some(moments) = self.moments.as_deref_mut() else { return run(self) };
        let line = statement.line;
        let is_main = Arc::ptr_eq(&moments.script, &self.script);
        let plays = moments.moment.is_some();
        if is_main {
            moments.statement = index;
            if let Some(Some(still)) = moments.still.get(index).filter(|_| plays) {
                for (set, copies) in &still.sets {
                    self.scene.put_copies(set, Arc::clone(copies));
                }
                if let Some((name, value)) = &still.given {
                    if let Some(part) = &still.part {
                        self.scene.place_part(name, part).map_err(|why| format!("line {line}: {why}"))?;
                    }
                    self.vars.insert(name.clone(), value.clone());
                }
                return Ok(());
            }
        }
        // An included script has statements inside a statement.
        let outer = std::mem::replace(&mut moments.is_moving, false);
        let mark = self.scene.mark();
        run(self)?;
        let is_quiet = self.is_quiet(&mark) || self.only_places_copies(statement);
        let Some(moments) = self.moments.as_deref_mut() else { return Ok(()) };
        moments.lines.extend(self.new_sets.iter().map(|set| (set.clone(), line)));
        if !plays && is_main && !moments.is_moving && is_quiet {
            let sets = self.new_sets.iter().filter_map(|set| Some((set.clone(), self.scene.shared_copies(set)?)));
            moments.still_at(index).sets = sets.collect();
        }
        moments.is_moving |= outer;
        Ok(())
    }

    /// The value of a call or a loop inside a line that depends on time, or the one that it always has.
    ///
    /// It counts the same as when it is calculated. A value that would pass a limit is calculated again, so
    /// the script stops at the same place with the same words.
    pub(crate) fn value_in_time(
        &mut self,
        expr: &Expr,
        calculate: impl FnOnce(&mut Self) -> Result<Val, String>,
    ) -> Result<Val, String> {
        // The names of a loop or a function are others at each turn.
        if !self.plays() || self.macro_depth > 0 || self.loops > 0 {
            return calculate(self);
        }
        let start = expr.span.start;
        let Some(moments) = self.moments.as_deref().filter(|moments| Arc::ptr_eq(&moments.script, &self.script)) else {
            return calculate(self);
        };
        match moments.values.get(&start) {
            None => {}
            Some(Some((value, counts))) if self.counts_fit(counts) => {
                let value = value.clone();
                self.budget.replay(counts.work);
                self.join_bytes_left -= counts.join_bytes;
                self.copies = None;
                return Ok(value);
            }
            Some(_) => return calculate(self),
        }
        let before = self.besides_values();
        let (spent, join_bytes) = (self.budget.spent(), self.join_bytes_left);
        let outer = self.moments.as_deref_mut().is_some_and(|moments| std::mem::take(&mut moments.is_moving));
        let value = calculate(self)?;
        let only_gives_it = is_plain(&value) && self.besides_values() == before;
        let counts = Counts { work: self.budget.spent() - spent, join_bytes: join_bytes - self.join_bytes_left };
        let Some(moments) = self.moments.as_deref_mut() else { return Ok(value) };
        let bytes = moments.bytes + bytes_of_value(&value);
        let can_stay = only_gives_it && !moments.is_moving && bytes <= STILL_BYTES;
        if can_stay {
            moments.bytes = bytes;
        }
        moments.values.insert(start, can_stay.then(|| (value.clone(), counts)));
        moments.is_moving |= outer;
        Ok(value)
    }

    /// Everything that a calculation can change besides giving a value. A mesh is one of these: it costs its
    /// faces at the moment that makes it, and nothing at the next ones ([`Made`]).
    fn besides_values(&self) -> Besides {
        let meshes = self.moments.as_deref().map_or(0, |moments| moments.given);
        let sizes = [self.stmts, self.consumed_reads.len(), self.refined_reads.len(), self.new_sets.len(), self.name_only_mats.len(), meshes];
        (self.scene.mark(), sizes, self.pending_group.clone(), self.copies.clone())
    }

    /// Whether a statement is an `inst(...)` with nothing after it but steps for copies.
    pub(crate) fn only_places_copies(&self, statement: &Statement) -> bool {
        let (StatementKind::Assign { value, .. } | StatementKind::Expression(value)) = &statement.kind else { return false };
        let (input, steps) = match &value.kind {
            ExprKind::Pipe { input, operations } => (&**input, operations.as_slice()),
            _ => (value, [].as_slice()),
        };
        let is_known = |name: &str| !self.macros.contains_key(name);
        matches!(&input.kind, ExprKind::Call(call) if call.name == "inst" && is_known("inst"))
            && steps.iter().all(|step| (Placement::is_one(&step.name) || Placement::is_of_one_copy(&step.name)) && is_known(&step.name))
    }

    /// Whether everything since `mark` was only a calculation.
    pub(crate) fn is_quiet(&self, mark: &SceneMark) -> bool {
        self.moments.is_some() && self.scene.traces_since(mark, 0).is_some()
    }

    /// The statement of now made `name` without saying it.
    pub(crate) fn moves_as(&mut self, name: &str) {
        if let Some(moments) = self.moments.as_deref_mut().filter(|moments| moments.is_moving) {
            moments.moving.insert(name.to_string());
        }
    }

    /// Writes down what a statement gave to a name. `is_quiet` when it did nothing else.
    pub(crate) fn gave(&mut self, line: usize, name: &str, value: &Val, is_quiet: bool) {
        let Some(moments) = self.moments.as_deref_mut() else { return };
        moments.lines.push((name.to_string(), line));
        if moments.is_moving {
            moments.moving.insert(name.to_string());
            return;
        }
        moments.moving.remove(name);
        if is_quiet && moments.moment.is_none() && Arc::ptr_eq(&moments.script, &self.script) {
            let part = if matches!(value, Val::Mesh(_)) { self.scene.placed_part(name) } else { None };
            *moments.still_at(moments.statement) = Still { given: Some((name.to_string(), value.clone())), part, sets: Vec::new() };
        }
    }

    /// The part that a mesh makes, when one from the same mesh was checked at another place.
    pub(crate) fn checked_elsewhere(&mut self, mesh: &Arc<PolyMesh>) -> Option<PlacedPart> {
        let moments = self.moments.as_deref_mut()?;
        let moment = moments.moment?;
        let ((source, _), is_rigid) = moments.origin(mesh);
        let known = moments.made.get_mut(&[address(&source)][..]).filter(|_| is_rigid)?;
        known.moment = moment;
        Some(known.part.as_ref()?.moved(Arc::clone(mesh)))
    }

    /// The scene has `now` for the mesh `given`, which can be another one with its faces turned outwards.
    pub(crate) fn became_part(&mut self, name: &str, given: &Arc<PolyMesh>, now: &Arc<PolyMesh>) {
        let part = self.scene.placed_part(name);
        let Some(moments) = self.moments.as_deref_mut() else { return };
        let turned_out = given.faces.first().map(|face| &face.verts) != now.faces.first().map(|face| &face.verts);
        let (origin, is_rigid) = moments.origin(given);
        let moment = moments.moment.unwrap_or(0);
        let made = |mesh: &Arc<PolyMesh>, origin, is_rigid| {
            Made { mesh: Arc::clone(mesh), certs: None, checks: (None, None), origin, is_rigid, _inputs: Arc::default(), moment, part: None }
        };
        if is_rigid && !turned_out {
            let source = moments.at_mesh(&made(&origin.0, (Arc::clone(&origin.0), Motion::REST), true));
            source.part = source.part.take().or(part);
        }
        let origin = if turned_out { (Arc::clone(now), Motion::REST) } else { origin };
        moments.at_mesh(&made(now, origin, is_rigid));
    }
}
