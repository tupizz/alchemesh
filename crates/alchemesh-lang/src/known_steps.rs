//! Finds a step that nobody defined, such as `| fillet(1)`, before anything is calculated.
//!
//! Only a step that surely runs and surely has no meaning counts. In a macro, a list or a condition it may
//! never run, and a name that the script also writes elsewhere may be defined there, so those wait for the
//! run, which finds them as always.

use crate::lexer::{tokenize, Tok};
use crate::operations;
use crate::pipeline::unknown_step;
use crate::syntax::tree::{Call, ElementKind, Expr, ExprKind, Script, StatementKind};
use alchemesh_core::Scene;

/// The error of the first such step, the same one that the run would give.
pub(crate) fn check(script: &Script, scene: &Scene) -> Result<(), String> {
    // Another file can define anything.
    if script.source.contains("include") {
        return Ok(());
    }
    let mut steps = Vec::new();
    for statement in &script.statements {
        match &statement.kind {
            StatementKind::Assign { value, .. } | StatementKind::Expression(value) => certain_steps(value, &mut steps),
            StatementKind::Assert { condition, .. } => certain_steps(condition, &mut steps),
            StatementKind::Macro { .. } => {}
        }
    }
    steps.retain(|step| operations::find(&step.name).is_none() && scene.find_part(&step.name).is_none() && !scene.scalars().contains_key(&step.name));
    if steps.is_empty() {
        return Ok(());
    }
    let symbols: Vec<Tok> = tokenize(&script.source)?.into_iter().map(|symbol| symbol.tok).collect();
    let is_only_a_step = |name: &str| (0..symbols.len()).filter(|&at| symbols[at].is(name)).all(|at| at > 0 && symbols[at - 1] == Tok::Pipe);
    match steps.into_iter().find(|step| is_only_a_step(&step.name)) {
        Some(Call { line, name, .. }) => Err(unknown_step(name, &format!("line {line}: | {name}()"))),
        None => Ok(()),
    }
}

/// The steps that run whenever the value is calculated, in the order that they do.
fn certain_steps<'a>(expr: &'a Expr, steps: &mut Vec<&'a Call>) {
    match &expr.kind {
        ExprKind::Number(_) | ExprKind::Text(_) | ExprKind::Name(_) | ExprKind::Lambda { .. } => {}
        ExprKind::List(items) => items.iter().for_each(|item| certain_steps(item, steps)),
        ExprKind::Comprehension { clauses, .. } => clauses.first().into_iter().for_each(|clause| certain_steps(&clause.values, steps)),
        ExprKind::Call(call) => arguments(call, steps),
        ExprKind::Element { value, steps: elements } => {
            certain_steps(value, steps);
            for element in elements {
                match &element.kind {
                    ElementKind::Index(index) => certain_steps(index, steps),
                    ElementKind::Slice { start, stop, step } => [start, stop, step].into_iter().flatten().for_each(|bound| certain_steps(bound, steps)),
                }
            }
        }
        ExprKind::Negative(value) | ExprKind::Not(value) => certain_steps(value, steps),
        ExprKind::Power { base, exponent, .. } => [base, exponent].into_iter().for_each(|value| certain_steps(value, steps)),
        ExprKind::Arithmetic { first, rest } => {
            certain_steps(first, steps);
            rest.iter().for_each(|term| certain_steps(&term.value, steps));
        }
        ExprKind::Pipe { input, operations } => {
            certain_steps(input, steps);
            for step in operations {
                arguments(step, steps);
                steps.push(step);
            }
        }
        ExprKind::Comparison { left, right, .. } => [left, right].into_iter().for_each(|value| certain_steps(value, steps)),
        ExprKind::And(values) | ExprKind::Or(values) => values.first().into_iter().for_each(|value| certain_steps(value, steps)),
        ExprKind::Conditional { branches, otherwise } => certain_steps(branches.first().map_or(otherwise, |branch| &branch.condition), steps),
    }
}

fn arguments<'a>(call: &'a Call, steps: &mut Vec<&'a Call>) {
    call.arguments.iter().for_each(|argument| certain_steps(&argument.value, steps));
}
