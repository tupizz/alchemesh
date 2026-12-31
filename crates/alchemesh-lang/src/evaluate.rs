//! Calculates a script by walking its tree: statements, expressions, macros and lambdas.
//!
//! What a call or a step does with its values is in `pipeline.rs`. One function per level of the
//! grammar, as in `syntax/reader.rs`, and each counts the same levels of nesting as the reader.

use crate::arguments::{check_allowed_kwargs, check_step, refused};
use crate::budget::{mesh_units, WorkBudget, COPY, TEXT};
use crate::live::{Kind, Memory, Outcome, Target};
use crate::moments::{takes_a_place, Moments};
use crate::operations;
use crate::pipe_expr;
use crate::pipeline::{
    apply_slice, attach_topic_usage_hint, check_finite, edit_distance, eval_comparison,
    is_bare_selector_kw, is_builtin_name, is_reserved_constant, merge_of_list, unknown_step, val_is_truthy, ArgNames,
    units_in, CachedChecks, NameOnlyMaterial, PipeVal, Val, MAX_JOIN_BYTES, MAX_MACRO_DEPTH,
};
use crate::placement::Placement;
use crate::syntax::tree::{
    Arithmetic, Call, Clause, Element, ElementKind, Expr, ExprKind, Parameter, Script, Statement, StatementKind, Term,
};
use crate::syntax::{nesting_error, MAX_PARSE_DEPTH};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;
use alchemesh_core::instancing::Trs;
use alchemesh_core::{Pivot, PolyMesh, Scene};
use std::path::PathBuf;
use std::sync::Arc;

/// The place in a set of a copy that is not there.
const GONE: usize = usize::MAX;

/// Calculates one script in one scene.
pub(crate) struct Evaluator<'a> {
    /// The script that is calculated now: the main one, an included one or the one of a macro.
    pub(crate) script: Arc<Script>,
    pub(crate) scene: &'a mut Scene,
    pub(crate) vars: HashMap<String, Val>,
    pub(crate) macros: HashMap<String, MacroDef>,
    /// The results of earlier runs, in a live session.
    pub(crate) memory: Option<&'a mut Memory>,
    pub(crate) depth: usize,
    pub(crate) stmts: usize,
    /// How many loops the value of now is in
    pub(crate) loops: usize,
    pub(crate) budget: WorkBudget,
    pub(crate) join_bytes_left: usize,
    pub(crate) macro_depth: usize,
    pub(crate) current_dir: Option<PathBuf>,
    pub(crate) include_stack: Vec<String>,
    pub(crate) last_stmt_bare_selector: Option<(usize, String, String)>,
    /// The name that the current statement gives a value to.
    pub(crate) current_target: Option<String>,
    /// What `| group(...)` asked for the part of the current statement.
    pub(crate) pending_group: Option<(String, Option<Pivot>)>,
    pub(crate) bool_read_depth: usize,
    /// The parts that the current statement used in a boolean, and the ones that it refined.
    pub(crate) consumed_reads: Vec<String>,
    pub(crate) refined_reads: Vec<String>,
    pub(crate) invariant_err: Option<crate::LangError>,
    /// First name-only assignment for each material in this evaluation.
    pub(crate) name_only_mats: HashMap<String, NameOnlyMaterial>,
    /// The names of the sets of copies that this script placed with `inst()`.
    pub(crate) placed_sets: HashSet<String>,
    /// The sets that the current statement placed.
    pub(crate) new_sets: Vec<String>,
    /// How many times this script changed the scene by placing copies.
    pub(crate) placings: u64,
    /// The joints that this script made, and the ones that follow a target of it.
    pub(crate) new_joints: HashSet<String>,
    pub(crate) new_aims: HashSet<String>,
    /// The set that the last value stands for, when that is the value of an `inst(...)` and not a number
    /// that was calculated with it.
    pub(crate) copies: Option<String>,
    /// What a script with `animate` needs to be calculated at each moment
    pub(crate) moments: Option<&'a mut Moments>,
}

/// A `def` of a script.
#[derive(Clone)]
pub(crate) struct MacroDef {
    script: Arc<Script>,
    statement: usize,
}

/// The parameters and the body of the macro that a statement defines.
fn macro_parts(script: &Script, statement: usize) -> (&[Parameter], &Expr) {
    match &script.statements[statement].kind {
        StatementKind::Macro { parameters, body, .. } => (parameters, body),
        other => unreachable!("a macro is made from its own statement, not from {other:?}"),
    }
}

impl MacroDef {
    pub(crate) fn as_lambda(&self) -> LambdaDef {
        let (parameters, _) = macro_parts(&self.script, self.statement);
        LambdaDef {
            params: parameters.iter().map(|parameter| parameter.name.clone()).collect(),
            script: Arc::clone(&self.script),
            body: Body::Macro(self.statement),
        }
    }
}

/// `(p, n) -> value`, or a macro given as a value.
#[derive(Clone)]
pub(crate) struct LambdaDef {
    params: Vec<String>,
    script: Arc<Script>,
    body: Body,
}

#[derive(Clone, Copy)]
enum Body {
    /// One of the [`Script::lambda_bodies`]
    Lambda(usize),
    /// The statement of a macro
    Macro(usize),
}

impl LambdaDef {
    pub(crate) fn line(&self) -> usize {
        match self.body {
            Body::Lambda(index) => self.script.lambda_bodies[index].line,
            Body::Macro(statement) => self.script.statements[statement].line,
        }
    }
}

impl std::fmt::Debug for LambdaDef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Lambda(({}) -> ...)", self.params.join(", "))
    }
}

const NOTHING_KNOWN: CachedChecks = (None, None);

/// The values of a call, and the names that were written alone as values.
#[derive(Default)]
pub(crate) struct CallValues {
    pub(crate) positional: Vec<Val>,
    pub(crate) named: HashMap<String, Val>,
    pub(crate) names: ArgNames,
}

impl<'a> Evaluator<'a> {
    /// The variables of the scene are there from the start. The script comes later.
    pub(crate) fn new(scene: &'a mut Scene, mut memory: Option<&'a mut Memory>) -> Self {
        if let Some(memory) = &mut memory {
            memory.start_run();
        }
        Self {
            memory,
            script: Arc::default(),
            vars: scene.scalars().iter().map(|(name, value)| (name.clone(), Val::Num(*value))).collect(),
            macros: HashMap::new(),
            depth: 0,
            stmts: 0,
            loops: 0,
            budget: WorkBudget::default(),
            join_bytes_left: MAX_JOIN_BYTES,
            macro_depth: 0,
            current_dir: scene.script_dir().map(PathBuf::from),
            include_stack: Vec::new(),
            last_stmt_bare_selector: None,
            current_target: None,
            pending_group: None,
            bool_read_depth: 0,
            consumed_reads: Vec::new(),
            refined_reads: Vec::new(),
            invariant_err: None,
            name_only_mats: HashMap::new(),
            placed_sets: HashSet::new(),
            new_sets: Vec::new(),
            placings: 0,
            new_joints: HashSet::new(),
            new_aims: HashSet::new(),
            copies: None,
            moments: None,
            scene,
        }
    }

    /// Whether something is called `name`.
    pub(crate) fn has_name(&self, name: &str) -> bool {
        self.vars.contains_key(name) || self.macros.contains_key(name) || self.scene.find_part(name).is_some()
    }

    // ---------------------------------------------------------------------------------------
    // Statements
    // ---------------------------------------------------------------------------------------

    pub(crate) fn statements(&mut self) -> Result<(), String> {
        let script = Arc::clone(&self.script);
        for (index, statement) in script.statements.iter().enumerate() {
            self.stmts += 1;
            let max_stmts = self.scene.max_statements;
            if max_stmts > 0 && self.stmts > max_stmts {
                return Err(format!(
                    "script exceeds maximum statement limit ({max_stmts}). \
                     Use list comprehensions, at=[...], inst(), or split across multiple eval calls"
                ));
            }
            match statement.kind {
                StatementKind::Macro { .. } => self.statement(index, statement)?,
                _ => self.statement_in_time(index, statement, &|this| this.statement(index, statement))?,
            }
        }
        Ok(())
    }

    fn statement(&mut self, index: usize, statement: &Statement) -> Result<(), String> {
        self.last_stmt_bare_selector = None;
        self.current_target = None;
        self.pending_group = None;
        self.consumed_reads.clear();
        self.refined_reads.clear();
        self.new_sets.clear();
        let line = statement.line;
        match &statement.kind {
            StatementKind::Assign { name, value } => self.assign(statement, name, value),
            StatementKind::Macro { name, .. } => {
                if is_builtin_name(name) {
                    return Err(format!("line {line}: cannot redefine built-in '{name}'"));
                }
                self.macros.insert(name.clone(), MacroDef { script: Arc::clone(&self.script), statement: index });
                let (outcome, finished) = self.remembered(statement, &|_| Ok(Outcome::nothing()))?;
                self.keep(statement, Target::Macro(name), outcome, finished);
                Ok(())
            }
            StatementKind::Assert { condition, message } => {
                let (outcome, finished) = self.remembered(statement, &|this| {
                    this.assertion(line, condition, message.as_ref()).map(|()| Outcome::nothing())
                })?;
                self.keep(statement, Target::Nothing, outcome, finished);
                Ok(())
            }
            StatementKind::Expression(value) => self.expression_alone(statement, value),
        }
    }

    fn assign(&mut self, statement: &Statement, name: &str, value: &Expr) -> Result<(), String> {
        let line = statement.line;
        if is_reserved_constant(name) {
            return Err(format!("line {line}: cannot assign to built-in constant '{name}'"));
        }
        let mark = self.moments.is_some().then(|| self.scene.mark());
        self.current_target = Some(name.to_string());
        let (Outcome { value: result, certs, checks, part }, finished) =
            self.remembered(statement, &|this| this.certified(value).map(Outcome::new))?;
        if let (Some(word), Val::Str(text) | Val::BareAxis(text)) = (value.as_name(), &result) {
            if is_bare_selector_kw(word) && text == word {
                self.last_stmt_bare_selector = Some((line, name.to_string(), word.to_string()));
            }
        }
        let is_quiet = mark.is_some_and(|mark| self.is_quiet(&mark) || self.only_places_copies(statement));
        let is_helper = name.starts_with('_');
        let mut is_part = false;
        let stored = match result {
            Val::Mesh(mesh) if !is_helper => {
                is_part = true;
                Val::Mesh(self.assign_part(line, name, mesh, certs, checks, part.as_ref())?)
            }
            Val::Mesh(mut mesh) => {
                if let (Some((si, mf)), Some(mesh)) = (certs, Arc::get_mut(&mut mesh)) {
                    mesh.add_certificates(si, mf);
                }
                Val::Mesh(mesh)
            }
            Val::Num(number) => {
                if !is_helper && number.is_finite() {
                    self.scene.set_scalar(name.to_string(), number);
                }
                Val::Num(number)
            }
            Val::List(items) if !is_helper && items.iter().any(Val::contains_mesh) => {
                let existing = if self.scene.find_part(name).is_some() {
                    format!("; the earlier part '{name}' is still in the scene and will be exported")
                } else {
                    String::new()
                };
                self.scene.push_warning(format!(
                    "line {line}: '{name}' holds a list of meshes, which is not a scene part and is not exported; use '{name} = union([...])' for one part, or name it '_{name}' if it is a helper{existing}"
                ));
                Val::List(items)
            }
            other => other,
        };
        if finished.is_some() {
            let part = if is_part { self.scene.placed_part(name) } else { None };
            self.keep(statement, Target::Variable(name), Outcome { value: stored.clone(), certs, checks, part }, finished);
        }
        self.gave(line, name, &stored, is_quiet);
        self.vars.insert(name.to_string(), stored);
        Ok(())
    }

    fn assertion(&mut self, line: usize, condition: &Expr, message: Option<&Expr>) -> Result<(), String> {
        let ctx = format!("line {line}: assert");
        let (holds, detail) = if let ExprKind::Comparison { left, sign, right, .. } = &condition.kind {
            let left = self.nested(condition.line, |this| this.pipe(left))?.0;
            let right = self.nested(right.line, |this| this.pipe(right))?.0;
            eval_comparison(*sign, &left, &right, &ctx)?
        } else {
            (self.value(condition)?.as_bool(&ctx)?, "condition evaluated to false".to_string())
        };
        let message = message.map(|text| self.value(text)?.as_str(&ctx).map(str::to_string)).transpose()?;
        if holds {
            return Ok(());
        }
        let error = crate::LangError::InvariantViolation {
            context: format!("line {line}"),
            part: "assert".to_string(),
            reason: match message {
                Some(message) => format!("{message} ({detail})"),
                None => detail,
            },
        };
        let text = error.to_string();
        self.invariant_err = Some(error);
        Err(text)
    }

    fn expression_alone(&mut self, statement: &Statement, value: &Expr) -> Result<(), String> {
        let line = statement.line;
        let (notes, revision) = (self.scene.query_notes.len(), self.scene.revision());
        let (Outcome { value: result, certs, checks, part }, finished) =
            self.remembered(statement, &|this| this.certified(value).map(Outcome::new))?;
        // A measure on a line of its own is a question. Some of them have said more than the number, and `inst`
        // makes copies and gives their count.
        let is_question = self.scene.query_notes.len() == notes && self.scene.revision() == revision;
        if let (Val::Num(number), true) = (&result, is_question) {
            let note = format!("{} = {}", self.script.source[statement.span.start..statement.span.end].trim(), (number * 1e6).round() / 1e6);
            self.scene.push_note(note);
        }
        match result {
            // A single standalone mesh in an empty scene is the implicit result.
            Val::Mesh(mesh) if self.scene.last_part_name().is_none() => {
                let mesh = self.assign_part(line, "result", mesh, certs, checks, part.as_ref())?;
                let part = self.scene.placed_part("result");
                let outcome = Outcome { value: Val::Mesh(mesh), certs, checks, part };
                self.keep(statement, Target::Part("result"), outcome, finished);
                self.moves_as("result");
                Ok(())
            }
            Val::Mesh(_) => {
                let head = match &value.kind {
                    // Reading an existing part does not create geometry.
                    ExprKind::Name(name) if self.scene.find_part(name).is_some() => return Ok(()),
                    ExprKind::Pipe { input, operations } => input
                        .as_name()
                        .filter(|name| !name.starts_with('_'))
                        .map(|name| (name, operations[0].name.as_str(), operations.len() > 1)),
                    _ => None,
                };
                Err(crate::bare_expr::discarded_expr_error(line, head))
            }
            Val::List(items) if items.iter().any(Val::contains_mesh) => Err(format!(
                "line {line}: standalone mesh list would be discarded. Assign it to a variable or combine it with 'part = union([...])'."
            )),
            result => {
                self.keep(statement, Target::Nothing, Outcome { value: result, certs, checks, part }, finished);
                Ok(())
            }
        }
    }

    // ---------------------------------------------------------------------------------------
    // Conditions
    // ---------------------------------------------------------------------------------------

    /// Runs `calculate` one level deeper. The reader limits the nesting of a script, and this limits
    /// the nesting of the macros and lambdas that call each other.
    fn nested<T>(
        &mut self,
        line: usize,
        calculate: impl FnOnce(&mut Self) -> Result<T, String>,
    ) -> Result<T, String> {
        self.depth += 1;
        let result = if self.depth > MAX_PARSE_DEPTH { Err(nesting_error(line)) } else { calculate(self) };
        self.depth -= 1;
        result
    }

    pub(crate) fn value(&mut self, expr: &Expr) -> Result<Val, String> {
        let (mut value, certs, _) = self.certified(expr)?;
        if let (Val::Mesh(mesh), Some((si, mf))) = (&mut value, certs) {
            if let Some(mesh) = Arc::get_mut(mesh) {
                mesh.add_certificates(si, mf);
            }
        }
        Ok(value)
    }

    /// A value, with what is already known about it when it is a mesh.
    fn certified(&mut self, expr: &Expr) -> Result<PipeVal, String> {
        let truth = |holds: bool| Ok((Val::Bool(holds), None, NOTHING_KNOWN));
        match &expr.kind {
            ExprKind::Conditional { branches, otherwise } => self.nested(expr.line, |this| {
                for branch in branches {
                    if val_is_truthy(&this.certified(&branch.condition)?.0) {
                        return this.certified(&branch.value);
                    }
                }
                this.certified(otherwise)
            }),
            ExprKind::Or(values) => {
                for value in values {
                    if val_is_truthy(&self.certified(value)?.0) {
                        return truth(true);
                    }
                }
                truth(false)
            }
            ExprKind::And(values) => {
                for value in values {
                    if !val_is_truthy(&self.certified(value)?.0) {
                        return truth(false);
                    }
                }
                truth(true)
            }
            ExprKind::Not(value) => truth(!val_is_truthy(&self.certified(value)?.0)),
            ExprKind::Comparison { left, line, sign, right } => self.nested(expr.line, |this| {
                let left = this.pipe(left)?.0;
                let right = this.nested(right.line, |this| this.pipe(right))?.0;
                truth(eval_comparison(*sign, &left, &right, &format!("line {line}: comparison"))?.0)
            }),
            _ => self.nested(expr.line, |this| this.pipe(expr)),
        }
    }

    // ---------------------------------------------------------------------------------------
    // Values
    // ---------------------------------------------------------------------------------------

    /// `input | op(...) | op(...)`, or a value alone.
    fn pipe(&mut self, expr: &Expr) -> Result<PipeVal, String> {
        let (input, operations) = match &expr.kind {
            ExprKind::Pipe { input, operations } => (&**input, operations.as_slice()),
            _ => (expr, [].as_slice()),
        };
        let value = self.sum(input)?;
        let head = input.as_name();
        let checks = match (head, &value) {
            (Some(name), Val::Mesh(mesh)) => self.part_checks(name, mesh),
            _ => NOTHING_KNOWN,
        };
        if operations.is_empty() {
            return Ok((value, None, checks));
        }
        let mut current = (value, None, checks);
        for (index, step) in operations.iter().enumerate() {
            match self.copies.take().filter(|_| matches!(current.0, Val::Num(_))) {
                Some(set) if !self.macros.contains_key(&step.name) => {
                    self.place_copies(&set, step)?;
                    current.0 = Val::Num(self.scene.copies(&set).len() as f64);
                    self.copies = Some(set);
                }
                _ => current = self.step(current, step, head, index == 0, operations.get(index + 1))?,
            }
        }
        if let Some(name) = head.filter(|name| self.scene.find_part(name).is_some()) {
            if operations.iter().any(|step| operations::joins(&step.name)) {
                self.consumed_reads.push(name.to_string());
            } else if operations.iter().any(|step| operations::refines(&step.name)) {
                self.refined_reads.push(name.to_string());
            }
        }
        Ok(current)
    }

    /// What is known about a mesh when it is the part `name`.
    fn part_checks(&self, name: &str, mesh: &Arc<PolyMesh>) -> CachedChecks {
        let checks = if self.memory.is_some() {
            self.scene.first_part_checks_for_arc(name, mesh)
        } else {
            self.scene.part_checks_for_arc(name, mesh)
        };
        checks.unwrap_or(NOTHING_KNOWN)
    }

    /// The values of a call. A part that is read inside a boolean is one of its operands.
    fn call_values(&mut self, call: &Call) -> Result<CallValues, String> {
        let is_boolean = operations::joins(&call.name);
        self.bool_read_depth += usize::from(is_boolean);
        let values = self.arguments(call);
        self.bool_read_depth -= usize::from(is_boolean);
        values
    }

    fn arguments(&mut self, call: &Call) -> Result<CallValues, String> {
        let mut values = CallValues::default();
        for argument in &call.arguments {
            let value = self.value(&argument.value)?;
            let written = argument.value.as_name().map(str::to_string);
            match &argument.name {
                Some(name) => {
                    if let Some(written) = written {
                        values.names.kw.insert(name.clone(), written);
                    }
                    values.named.insert(name.clone(), value);
                }
                None => {
                    values.positional.push(value);
                    values.names.pos.push(written);
                }
            }
        }
        Ok(values)
    }

    /// `inst(...) | move(...)`: the step changes the place of every copy of the set.
    fn place_copies(&mut self, set: &str, step: &Call) -> Result<(), String> {
        let CallValues { positional, named, .. } = self.call_values(step)?;
        let (line, name) = (step.line, step.name.as_str());
        let ctx = format!("line {line}: | {name}()");
        let is_of_one = Placement::is_of_one_copy(name);
        if !is_of_one && !Placement::is_one(name) {
            let step = operations::find(name).filter(|known| known.step.is_some()).ok_or_else(|| unknown_step(name, &ctx))?;
            let advice = match step.names[0] {
                "group" => {
                    let group = positional.first().or_else(|| named.get("path")).or_else(|| named.get("name"));
                    let group = group.and_then(|group| group.as_str(&ctx).ok()).unwrap_or("...");
                    format!("Give the group in the call: inst(part, at=..., group=\"{group}\")")
                }
                _ => format!("Change the part that it copies: inst(part | {name}(...), at=..., name=\"{set}\")"),
            };
            return Err(format!("{ctx}: a set of copies takes only `move`, `rot`, `scale`, `change` and `without`. {advice}"));
        }
        check_step(name, &positional, &named, &ctx)?;
        self.budget.spend(self.scene.copies(set).len().saturating_mul(COPY), line)?;
        self.placings += 1;
        if is_of_one {
            return self.change_copy(set, step, positional.first().or_else(|| named.get("copy")), &named);
        }
        let placement = Placement::read(name, &positional, &ctx)?;
        let instead = match name {
            "scale" => format!(", or change the part that it copies: inst(part | scale(...), at=..., name=\"{set}\")"),
            _ => String::new(),
        };
        self.scene.place_copies(set, |copy| {
            placement.of_copy(&copy.trs).map_err(|why| format!("{ctx}: '{}' {why}{instead}", copy.name))
        })
    }

    /// `inst(...) | change(17, move=(1, 0, 0), was=(3, 2, 0))` changes one copy, and `| without(18)` takes one out.
    ///
    /// The number is the one in its name. `was` is where it stood when somebody took it, and says which one it is
    /// after the script changed: the copy on that spot of the ground, at the nearest height. When nobody is there,
    /// every copy stays as it is, because the change was for another one.
    fn change_copy(&mut self, set: &str, step: &Call, number: Option<&Val>, named: &HashMap<String, Val>) -> Result<(), String> {
        let number = number.map_or(Ok(-1.0), |number| number.as_num(&step.name))?;
        let ctx = format!("line {}: | {}({number})", step.line, step.name);
        if number < 0.0 || number.fract() != 0.0 {
            return Err(refused(&ctx, "give the number of one copy, from 0"));
        }
        let copies = self.scene.copies(set);
        let own = format!("{set}_{number}");
        let own = copies.iter().position(|copy| copy.name == own || (number == 0.0 && copy.name == set)).unwrap_or(GONE);
        let key = format!("{} {set}", step.span.start);
        let known = self.moments.as_deref().and_then(|moments| moments.taken.iter().find(|(step, _)| *step == key));
        let is_new = known.is_none();
        let mut told = None;
        let index = if let Some((_, index)) = known {
            *index
        } else {
            let mut index = own;
            if let Some(was) = named.get("was") {
                let was = was.as_vec3(&ctx)?.to_array();
                // As fine as the page writes a place.
                let fine = was.iter().fold(1.0, |most: f64, side| most.max(side.abs())) * 1e-5;
                let mut least = (f64::INFINITY, 0);
                index = GONE;
                for (at, copy) in copies.iter().enumerate() {
                    let [x, y, z] = [0, 1, 2].map(|side| ((copy.trs.translation[side] - was[side]) / fine).abs().floor());
                    let away = (z, own.abs_diff(at));
                    if x + y == 0.0 && away < least {
                        (least, index) = (away, at);
                    }
                }
            }
            if index == GONE {
                let now = copies.get(own).map_or(String::new(), |copy| format!(". That number is at {:?} now", copy.trs.translation));
                told = Some(format!("{ctx} changed nothing, because its copy is not there any more{now}"));
            } else if index != own {
                told = Some(format!("{ctx}: that copy is '{}' now, and still has the change. Write its new number", copies[index].name));
            }
            index
        };
        if let Some(copy) = copies.get(index) {
            let mut place = None;
            if step.name == "change" {
                let mut now = Trs { translation: [0.0; 3], ..copy.trs };
                for name in ["scale", "rot", "move"] {
                    if let Some(value) = named.get(name) {
                        let values = if let Val::List(values) = value { values } else { std::slice::from_ref(value) };
                        now = Placement::read(name, values, &ctx)?.of_copy(&now).map_err(|why| format!("{ctx}: it {why}"))?;
                    }
                }
                now.translation = [0, 1, 2].map(|side| now.translation[side] + copy.trs.translation[side]);
                place = Some(now);
            } else if copies.len() == 1 {
                return Err(format!("{ctx}: no copy of '{set}' would be left. Take its inst() out"));
            }
            self.scene.change_copy(set, index, place);
        }
        if let Some(moments) = self.moments.as_deref_mut().filter(|_| is_new) {
            moments.taken.push((key, index));
        }
        if let Some(told) = told {
            self.scene.push_warning(told);
        }
        Ok(())
    }

    /// One `| op(...)`. `head` is the name before the first `|`, when there is only a name there.
    fn step(&mut self, input: PipeVal, step: &Call, head: Option<&str>, is_first: bool, next: Option<&Call>) -> Result<PipeVal, String> {
        let CallValues { positional, named, .. } = self.call_values(step)?;
        self.copies = None;
        let (current, certs, checks) = input;
        let (line, name) = (step.line, step.name.as_str());
        let plain = |value: Val| Ok((value, None, NOTHING_KNOWN));
        self.saw(Kind::Macro, name);
        if let Some(definition) = self.macros.get(name).cloned() {
            let mut values = Vec::with_capacity(positional.len() + 1);
            values.push(current);
            values.extend(positional);
            return plain(self.eval_macro_call(name, &definition, values, named, line)?);
        }
        if operations::is_sketch(name) {
            return plain(
                self.apply_sketch_pipe_op(current, name, positional, named, line)
                    .map_err(|err| attach_topic_usage_hint(name, err))?,
            );
        }
        let whole_list = matches!(current, Val::List(_)) && positional.is_empty() && named.is_empty();
        // One mesh comes out of a list, and nobody else counts it.
        let is_list = matches!(current, Val::List(_));
        if is_list {
            self.budget.spend(units_in(&current), line)?;
        }
        if whole_list && name == "hull" {
            let ctx = format!("line {line}: | hull()");
            let hull = self.hull_of_list(&current, &ctx)?;
            self.budget.spend(units_in(&hull), line)?;
            return Ok((hull, Some((true, true)), NOTHING_KNOWN));
        }
        if whole_list && name == "merge" {
            let merged = merge_of_list(&current, &format!("line {line}: | merge()"))?;
            self.budget.spend(units_in(&merged), line)?;
            return plain(merged);
        }
        let base = self.mesh_or_union(current, &format!("line {line}: pipe into '{name}'"))?;
        if is_list {
            self.budget.spend(mesh_units(&base), line)?;
        }
        if whole_list && matches!(name, "add" | "union") {
            return plain(Val::Mesh(base));
        }
        let (certs, checks) = match head.filter(|_| is_first) {
            Some(head) => (
                self.scene.part_certificates_for_arc(head, &base),
                self.part_checks(head, &base),
            ),
            None if is_first => (None, NOTHING_KNOWN),
            None => (certs, checks),
        };
        if !self.plays() {
            let given = units_given(&base, &positional, &named);
            self.budget.spend(given, line)?;
            let (mesh, certs, checks) =
                self.apply_pipe_op_certified(base, certs, checks, name, positional, named, line, head, Some(step))?;
            self.budget.spend(mesh_units(&mesh).saturating_sub(given), line)?;
            return Ok((Val::Mesh(Arc::new(mesh)), certs, checks));
        }
        let given = CallValues { positional, named, ..CallValues::default() };
        let before = Arc::clone(&base);
        let is_passed_on = next.is_some_and(|next| takes_a_place(name) && takes_a_place(&next.name));
        self.at_this_moment(name, Some(&base), &given, is_passed_on, &|this, base| {
            let base = Arc::clone(base.unwrap_or(&before));
            let (pos, kw) = (given.positional.clone(), given.named.clone());
            let given = units_given(&base, &pos, &kw);
            this.budget.spend(given, line)?;
            let (mesh, certs, checks) =
                this.apply_pipe_op_certified(base, certs, checks, name, pos, kw, line, head, Some(step))?;
            this.budget.spend(mesh_units(&mesh).saturating_sub(given), line)?;
            Ok((Val::Mesh(Arc::new(mesh)), certs, checks))
        })
    }

    fn sum(&mut self, expr: &Expr) -> Result<Val, String> {
        let ExprKind::Arithmetic { first, rest } = &expr.kind else {
            return self.operand(expr);
        };
        let mut left = self.operand_of(rest, first)?;
        for term in rest {
            let right = self.operand_of(rest, &term.value)?;
            left = self.arithmetic(term, left, right)?;
        }
        self.copies = None;
        Ok(left)
    }

    /// A term of a sum can be a product without brackets. Any other sum or product is in brackets.
    fn operand_of(&mut self, terms: &[Term], expr: &Expr) -> Result<Val, String> {
        let is_sum = |terms: &[Term]| matches!(terms[0].sign, Arithmetic::Add | Arithmetic::Subtract);
        match &expr.kind {
            ExprKind::Arithmetic { rest, .. } if is_sum(terms) && !is_sum(rest) => self.sum(expr),
            _ => self.operand(expr),
        }
    }

    fn arithmetic(&mut self, term: &Term, left: Val, right: Val) -> Result<Val, String> {
        // Nearly every operation ends here, and the text for an error takes longer than the number.
        if let (Val::Num(a), Val::Num(b)) = (&left, &right) {
            if let Some(number) = calculate(term.sign, *a, *b).filter(|number| number.is_finite()) {
                return Ok(Val::Num(number));
            }
        }
        let ctx = format!("line {}: arithmetic", term.line);
        if term.sign == Arithmetic::Add {
            // `"book_" + n` joins strings (and numbers) so a palette macro can
            // mint a distinct material name per colour (#445). `-` never joins.
            if matches!(left, Val::Str(_)) || matches!(right, Val::Str(_)) {
                let mut text = left.into_concat_text(&ctx)?;
                let suffix = right.into_concat_text(&ctx)?;
                self.join_bytes_left = self
                    .join_bytes_left
                    .checked_sub(text.len().saturating_add(suffix.len()))
                    .ok_or_else(|| format!("{ctx}: string joins exceed {MAX_JOIN_BYTES} bytes per evaluation"))?;
                text.push_str(&suffix);
                return Ok(Val::Str(text));
            }
            match (left, right) {
                (Val::List(mut items), Val::List(more)) => {
                    self.budget.spend(more.len(), term.line)?;
                    items.extend(more);
                    return Ok(Val::List(items));
                }
                (Val::List(_), _) | (_, Val::List(_)) => {
                    return Err(refused(&ctx, "'+' requires two numbers or two lists"));
                }
                (left, right) => return finite(left.as_num(&ctx)? + right.as_num(&ctx)?, &ctx),
            }
        }
        let (a, b) = (left.as_num(&ctx)?, right.as_num(&ctx)?);
        let sign = if term.sign == Arithmetic::Remainder { "%" } else { "//" };
        finite(calculate(term.sign, a, b).ok_or_else(|| format!("{ctx}: '{sign}' by zero"))?, &ctx)
    }

    /// A value with nothing before or after it. What needs brackets to be here starts again from the
    /// first level.
    fn operand(&mut self, expr: &Expr) -> Result<Val, String> {
        self.budget.spend(1, expr.line)?;
        let value = self.nested(expr.line, |this| match &expr.kind {
            ExprKind::Number(number) => Ok(Val::Num(*number)),
            ExprKind::Text(text) => {
                this.budget.spend(text.len() / TEXT, expr.line)?;
                Ok(Val::Str(text.clone()))
            }
            ExprKind::Name(name) => this.name(expr.line, name),
            ExprKind::List(items) => {
                // Collecting results would keep room for four items in each list of one.
                let mut values = Vec::with_capacity(items.len());
                for item in items {
                    values.push(this.value(item)?);
                }
                Ok(Val::List(values))
            }
            ExprKind::Comprehension { item, clauses } => this.value_in_time(expr, |this| {
                let ctx = format!("line {}: list comprehension", expr.line);
                let mut items = Vec::new();
                this.loops += 1;
                let result = this.comprehension(clauses, item, &ctx, &mut items);
                this.loops -= 1;
                result.map(|()| Val::List(items))
            }),
            ExprKind::Call(call) => this.value_in_time(expr, |this| this.call(call)),
            ExprKind::Element { value, steps } => {
                let (value, done) = match value.as_name() {
                    Some(name) => this.named_element(value.line, name, steps)?,
                    None => (this.operand(value)?, 0),
                };
                steps[done..].iter().try_fold(value, |value, step| this.element(value, step))
            }
            ExprKind::Negative(value) => match this.operand(value)? {
                Val::Str(axis) | Val::BareAxis(axis) if matches!(axis.as_str(), "x" | "y" | "z") => {
                    Ok(Val::Str(format!("-{axis}")))
                }
                other => Ok(Val::Num(-other.as_num(&format!("line {}: unary '-'", expr.line))?)),
            },
            ExprKind::Power { base, line, exponent } => {
                let base = this.operand(base)?;
                let exponent = this.operand(exponent)?;
                let ctx = format!("line {line}: '**'");
                finite(base.as_num(&ctx)?.powf(exponent.as_num(&ctx)?), &ctx)
            }
            ExprKind::Lambda { parameters, body } => Ok(Val::Lambda(LambdaDef {
                params: parameters.clone(),
                script: Arc::clone(&this.script),
                body: Body::Lambda(*body),
            })),
            ExprKind::Arithmetic { .. }
            | ExprKind::Pipe { .. }
            | ExprKind::Comparison { .. }
            | ExprKind::Not(_)
            | ExprKind::And(_)
            | ExprKind::Or(_)
            | ExprKind::Conditional { .. } => this.value(expr),
        })?;
        // These can have the value of the call that they end with. A set in the others is only a part of it.
        if !matches!(expr.kind, ExprKind::Call(_) | ExprKind::Pipe { .. } | ExprKind::Conditional { .. }) {
            self.copies = None;
        }
        Ok(value)
    }

    fn call(&mut self, call: &Call) -> Result<Val, String> {
        let CallValues { positional, named, names } = self.call_values(call)?;
        if operations::refines(&call.name) {
            if let Some(Some(source)) = names.pos.first() {
                self.saw(Kind::Part, source);
                if self.scene.find_part(source).is_some() {
                    self.refined_reads.push(source.clone());
                }
            }
        }
        self.copies = None;
        if !self.plays() || self.macros.contains_key(&call.name) {
            return self.eval_call(&call.name, positional, named, &names, call.line);
        }
        // `move(part, ...)` is the same as `part | move(...)`.
        let mut given = CallValues { positional, named, names };
        let is_step = operations::find(&call.name).is_some_and(|known| known.step.is_some());
        let base = match given.positional.first() {
            Some(Val::Mesh(mesh)) if is_step => Some(Arc::clone(mesh)),
            _ => None,
        };
        if base.is_some() {
            given.positional.remove(0);
        }
        let result = self.at_this_moment(&call.name, base.as_ref(), &given, false, &|this, base| {
            let first = base.map(|mesh| Val::Mesh(Arc::clone(mesh)));
            let positional = first.into_iter().chain(given.positional.iter().cloned()).collect();
            let value = this.eval_call(&call.name, positional, given.named.clone(), &given.names, call.line)?;
            Ok((value, None, NOTHING_KNOWN))
        })?;
        Ok(result.0)
    }

    fn name(&mut self, line: usize, name: &str) -> Result<Val, String> {
        match name {
            "true" | "True" => return Ok(Val::Bool(true)),
            "false" | "False" => return Ok(Val::Bool(false)),
            "pi" | "PI" => return Ok(Val::Num(PI)),
            _ => {}
        }
        self.read(name);
        let part = self.scene.find_part(name);
        let found = self.vars.get(name).cloned().or_else(|| part.map(|mesh| Val::Mesh(Arc::clone(mesh))));
        if let Some(value) = found {
            self.budget.spend(value.copied_items(), line)?;
            return Ok(value);
        }
        self.saw(Kind::Macro, name);
        if let Some(definition) = self.macros.get(name) {
            return Ok(Val::Lambda(definition.as_lambda()));
        }
        if matches!(name, "x" | "y" | "z") {
            return Ok(Val::BareAxis(name.to_string()));
        }
        if is_bare_selector_kw(name) {
            return Ok(Val::Str(name.to_string()));
        }
        Err(self.unknown_name(line, name))
    }

    /// Writes down that the statement read a variable or a part.
    fn read(&mut self, name: &str) {
        self.saw(Kind::Variable, name);
        self.saw(Kind::Part, name);
        if self.bool_read_depth > 0 && self.scene.find_part(name).is_some() {
            self.consumed_reads.push(name.to_string());
        }
    }

    fn unknown_name(&self, line: usize, name: &str) -> String {
        let mut known: Vec<String> = self.vars.keys().cloned().collect();
        known.extend(self.scene.part_names().into_iter().filter(|part| !self.vars.contains_key(part)));
        let lower = name.to_lowercase();
        let closest = known.iter().map(|k| (edit_distance(&lower, &k.to_lowercase()), k.as_str())).min();
        let hint = match closest {
            Some((distance, known)) if distance <= 2.max(name.len() / 3) => format!(" (did you mean '{known}'?)"),
            _ if name.starts_with('_') => {
                " (`_`-prefixed names are local to a single eval and are not saved to the scene)".into()
            }
            _ => String::new(),
        };
        format!("line {line}: unknown identifier '{name}'{hint}")
    }

    /// The value of `name[i][j]`, and how many of the steps it took. The items of a list are read in
    /// their place: a copy of the whole list for each one would make a loop over it slow.
    fn named_element(&mut self, line: usize, name: &str, steps: &[Element]) -> Result<(Val, usize), String> {
        if !matches!((self.vars.get(name), &steps[0].kind), (Some(Val::List(_)), ElementKind::Index(_))) {
            return Ok((self.name(line, name)?, 0));
        }
        self.read(name);
        let mut path = Vec::new();
        while let Some(Val::List(items)) = self.vars.get(name).and_then(|list| item_at(list, &path)) {
            let length = items.len();
            let Some(Element { line, kind: ElementKind::Index(index) }) = steps.get(path.len()) else { break };
            path.push(place(self.whole(index, *line)?, length, "list", *line)?);
        }
        let item = self.vars.get(name).and_then(|list| item_at(list, &path)).cloned();
        let item = item.ok_or_else(|| self.unknown_name(line, name))?;
        self.budget.spend(1 + item.copied_items(), line)?;
        Ok((item, path.len()))
    }

    fn whole(&mut self, bound: &Expr, line: usize) -> Result<i64, String> {
        let number = self.value(bound)?.as_num(&format!("line {line}: list index"))?;
        if !number.is_finite() || number.fract() != 0.0 || number.abs() > 1e12 {
            return Err(format!("line {line}: list index must be an integer, got {number}"));
        }
        Ok(number as i64)
    }

    fn element(&mut self, value: Val, step: &Element) -> Result<Val, String> {
        let line = step.line;
        let index = match &step.kind {
            ElementKind::Index(index) => self.whole(index, line)?,
            ElementKind::Slice { start, stop, step } => {
                let mut bound = |bound: &Option<Expr>| bound.as_ref().map(|bound| self.whole(bound, line)).transpose();
                let (start, stop, step) = (bound(start)?, bound(stop)?, bound(step)?.unwrap_or(1));
                if step == 0 {
                    return Err(format!("line {line}: slice step cannot be zero"));
                }
                return apply_slice(value, start, stop, step, line);
            }
        };
        let kind = match value {
            Val::List(mut items) => {
                let at = place(index, items.len(), "list", line)?;
                return Ok(items.swap_remove(at));
            }
            Val::Str(text) => {
                let letters: Vec<char> = text.chars().collect();
                return Ok(Val::Str(letters[place(index, letters.len(), "string", line)?].to_string()));
            }
            Val::Num(_) => "number",
            Val::Bool(_) => "boolean",
            Val::BareAxis(_) => "axis",
            Val::Mesh(_) => "mesh",
            Val::Lambda(_) => "function",
        };
        Err(format!("line {line}: cannot index into {kind} with [...] (only lists, tuples and strings are indexable)"))
    }

    // ---------------------------------------------------------------------------------------
    // Names that last for a while: loops, macros and lambdas
    // ---------------------------------------------------------------------------------------

    /// Puts back the value that each name had before, last name first.
    fn restore(&mut self, shadowed: Vec<(String, Option<Val>)>) {
        self.unhide(shadowed.len());
        for (name, before) in shadowed.into_iter().rev() {
            match before {
                Some(value) => self.vars.insert(name, value),
                None => self.vars.remove(&name),
            };
        }
    }

    fn comprehension(&mut self, clauses: &[Clause], item: &Expr, ctx: &str, out: &mut Vec<Val>) -> Result<(), String> {
        let Some((clause, inner)) = clauses.split_first() else {
            out.push(self.value(item)?);
            return Ok(());
        };
        let values = match &clause.values.kind {
            ExprKind::Call(call) if call.name == "range" => {
                let CallValues { positional, named, .. } = self.arguments(call)?;
                let items = self.range(positional, named, ctx, call.line)?;
                self.budget.spend(items.len(), call.line)?;
                items
            }
            _ => pipe_expr::expect_comp_list(self.value(&clause.values)?, ctx)?,
        };
        let names = &clause.names;
        let shadowed = names.iter().map(|name| (name.clone(), self.vars.get(name).cloned())).collect();
        names.iter().for_each(|name| self.hide(name));
        let count = values.len();
        let result = values.into_iter().enumerate().try_for_each(|(index, value)| {
            if clause.unpack {
                let values = pipe_expr::unpack_comp_item(value, names.len(), index, count, ctx)?;
                self.vars.extend(names.iter().cloned().zip(values));
            } else {
                self.vars.insert(names[0].clone(), value);
            }
            self.comprehension(inner, item, ctx, out)
        });
        self.restore(shadowed);
        result
    }

    /// The numbers of a `range(...)`.
    pub(crate) fn range(
        &self,
        pos: Vec<Val>,
        kw: HashMap<String, Val>,
        ctx: &str,
        line: usize,
    ) -> Result<Vec<Val>, String> {
        let items = pipe_expr::range_items(pos, kw, ctx)?;
        self.budget.check(items.len(), line)?;
        Ok(items.collect())
    }

    pub(crate) fn eval_macro_call(
        &mut self,
        name: &str,
        definition: &MacroDef,
        pos: Vec<Val>,
        kw: HashMap<String, Val>,
        line: usize,
    ) -> Result<Val, String> {
        let ctx = format!("line {line}: {name}()");
        if self.macro_depth >= MAX_MACRO_DEPTH {
            return Err(format!(
                "{ctx}: macro call depth exceeds limit ({MAX_MACRO_DEPTH}). \
                 Check for recursion or flatten nested def calls"
            ));
        }
        let (parameters, body) = macro_parts(&definition.script, definition.statement);
        if pos.len() > parameters.len() {
            return Err(format!(
                "{ctx}: takes at most {} positional argument(s), got {}",
                parameters.len(),
                pos.len()
            ));
        }
        let names: Vec<&str> = parameters.iter().map(|parameter| parameter.name.as_str()).collect();
        check_allowed_kwargs(&kw, &names, &ctx)?;
        if let Some(name) = names.iter().take(pos.len()).find(|name| kw.contains_key(**name)) {
            return Err(format!("{ctx}: parameter '{name}' passed both positionally and by keyword"));
        }
        self.inside(&definition.script, |this, shadowed| {
            let mut pos = pos.into_iter();
            let mut kw = kw;
            for Parameter { name, default, .. } in parameters {
                let value = match (pos.next().or_else(|| kw.remove(name)), default) {
                    (Some(given), _) => given,
                    (None, Some(default)) => this.value(default)?,
                    (None, None) => return Err(format!("{ctx}: missing required argument '{name}'")),
                };
                this.hide(name);
                shadowed.push((name.clone(), this.vars.insert(name.clone(), value)));
            }
            this.value(body)
        })
    }

    pub(crate) fn eval_lambda(&mut self, lambda: &LambdaDef, args: &[Val], line: usize) -> Result<Val, String> {
        if self.macro_depth >= MAX_MACRO_DEPTH {
            return Err(format!("line {line}: lambda evaluation depth exceeds limit ({MAX_MACRO_DEPTH})"));
        }
        let body = match lambda.body {
            Body::Lambda(index) => &lambda.script.lambda_bodies[index],
            Body::Macro(statement) => macro_parts(&lambda.script, statement).1,
        };
        self.inside(&lambda.script, |this, shadowed| {
            for (name, value) in lambda.params.iter().zip(args) {
                this.hide(name);
                shadowed.push((name.clone(), this.vars.insert(name.clone(), value.clone())));
            }
            this.value(body)
        })
    }

    /// Calculates one level of macros deeper, in the script that the body comes from. The names that
    /// `calculate` leaves in the list go back to what they were.
    fn inside(
        &mut self,
        script: &Arc<Script>,
        calculate: impl FnOnce(&mut Self, &mut Vec<(String, Option<Val>)>) -> Result<Val, String>,
    ) -> Result<Val, String> {
        let caller = std::mem::replace(&mut self.script, Arc::clone(script));
        self.macro_depth += 1;
        let mut shadowed = Vec::new();
        let result = calculate(self, &mut shadowed);
        self.restore(shadowed);
        self.macro_depth -= 1;
        self.script = caller;
        result
    }
}

/// What an operation reads. It pays for this first, and then for how much more it makes.
fn units_given(mesh: &PolyMesh, positional: &[Val], named: &HashMap<String, Val>) -> usize {
    mesh_units(mesh) + positional.iter().chain(named.values()).map(units_in).sum::<usize>()
}

/// `None` for a floor division or a remainder by zero.
fn calculate(sign: Arithmetic, a: f64, b: f64) -> Option<f64> {
    match sign {
        Arithmetic::Add => Some(a + b),
        Arithmetic::Subtract => Some(a - b),
        Arithmetic::Multiply => Some(a * b),
        Arithmetic::Divide => Some(a / b),
        Arithmetic::FloorDivide => pipe_expr::floored_div(a, b),
        Arithmetic::Remainder => pipe_expr::floored_rem(a, b),
    }
}

/// The item of a list of lists that `path` leads to.
fn item_at<'v>(list: &'v Val, path: &[usize]) -> Option<&'v Val> {
    path.iter().try_fold(list, |value, index| if let Val::List(items) = value { items.get(*index) } else { None })
}

/// The place that an index means, which counts from the end when it is negative.
fn place(index: i64, length: usize, kind: &str, line: usize) -> Result<usize, String> {
    let at = if index < 0 { length as i64 + index } else { index };
    usize::try_from(at)
        .ok()
        .filter(|at| *at < length)
        .ok_or_else(|| format!("line {line}: index {index} out of range for {kind} of length {length}"))
}

fn finite(value: f64, ctx: &str) -> Result<Val, String> {
    Ok(Val::Num(check_finite(value, ctx)?))
}
