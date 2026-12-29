//! A change of a part, as an interface asks for it in JSON, and the new script.

use alchemesh_core::sorting::map_of;
use alchemesh_lang::edit::Change;
use alchemesh_lang::live::Session;
use serde_json::{json, Value};

/// The script with one part changed, as `{"script": text, "also": [names]}`. The names are the other
/// parts and copies that change with it. `session` is where the script runs.
///
/// The change is one of `{"move": [x, y, z]}`, `{"rotate": [x, y, z]}` in degrees, `{"scale": [x, y, z]}`,
/// `{"color": [r, g, b]}` in sRGB from 0 to 1, or `{"number": index, "value": n}`. A turn or a size goes
/// around the middle of the part, unless it has a point in `around`.
///
/// `{"target": [x, y, z]}` and `{"lock": true}` change the `aim(...)` or the `reach(...)` of a
/// joint, and `part` is its name.
pub fn edit_script(session: &mut Session, script: &str, part: &str, change: &Value) -> Result<Value, String> {
    let edited = session.edit(script, part, &read_change(change)?)?;
    let mut answer = json!({ "script": edited.script, "also": edited.also });
    if edited.is_far {
        answer["far"] = json!(true);
    }
    Ok(answer)
}

/// Where the hands, the feet, the hips and the head of a person are in the scene, by their names in `person(...)`.
/// `body` is what the host was asked for, and `matrix` brings that body, in metres, to where it is in the scene.
pub fn points(session: &mut Session, script: &str, part: &str) -> Result<Value, String> {
    let person = session.points(script, part)?;
    let points: serde_json::Map<_, _> = map_of(person.points().into_iter().map(|(name, at)| (name, json!(at))));
    Ok(json!({ "points": points, "body": person.body, "matrix": person.place.to_matrix() }))
}

fn read_change(change: &Value) -> Result<Change, String> {
    let fields = change.as_object().ok_or("a change is an object, such as {\"move\": [1, 0, 0]}")?;
    let (kind, other): (&str, &[&str]) = match fields {
        _ if fields.contains_key("move") => ("move", &[]),
        _ if fields.contains_key("rotate") => ("rotate", &["around"]),
        _ if fields.contains_key("scale") => ("scale", &["around"]),
        _ if fields.contains_key("color") => ("color", &[]),
        _ if fields.contains_key("number") => ("number", &["value"]),
        _ if fields.contains_key("target") => ("target", &[]),
        _ if fields.contains_key("lock") => ("lock", &[]),
        _ if fields.contains_key("point") => ("point", &["at"]),
        _ => return Err("a change has one of `move`, `rotate`, `scale`, `color`, `number`, `target`, `lock` and `point`".to_string()),
    };
    if let Some(unknown) = fields.keys().find(|name| *name != kind && !other.contains(&name.as_str())) {
        return Err(format!("a change with `{kind}` takes no `{unknown}`"));
    }
    let point = |name: &str| {
        let values = fields.get(name).and_then(Value::as_array).map(|values| values.iter().filter_map(Value::as_f64).collect::<Vec<_>>());
        values.and_then(|values| <[f64; 3]>::try_from(values).ok()).ok_or(format!("`{name}` is a list of three numbers"))
    };
    let around = || fields.contains_key("around").then(|| point("around")).transpose();
    Ok(match kind {
        "move" => Change::Move(point("move")?),
        "rotate" => Change::Rotate { degrees: point("rotate")?, around: around()? },
        "scale" => Change::Scale { factors: point("scale")?, around: around()? },
        "color" => Change::Color(point("color")?),
        "target" => Change::Target(point("target")?),
        "lock" => Change::Lock(fields["lock"].as_bool().ok_or("`lock` is true or false")?),
        "point" => Change::Point { part: fields["point"].as_str().ok_or("`point` is the name of a part of a person, such as \"left_hand\"")?.to_string(), at: point("at")? },
        _ => Change::Number {
            index: fields["number"].as_u64().ok_or("`number` is the place of the number in the list")? as usize,
            value: fields.get("value").and_then(Value::as_f64).ok_or("`value` is a number")?,
        },
    })
}

/// The numbers that shape a part, in the order that `{"number": index}` counts them. `from` and `to`
/// say where each is written, in the units that JavaScript counts text in.
pub fn numbers(session: &mut Session, script: &str, part: &str) -> Result<Value, String> {
    let place = |at: usize| script[..at].encode_utf16().count();
    let found = session.numbers(script, part)?.into_iter().map(|number| {
        json!({
            "operation": number.operation,
            "argument": number.argument,
            "value": number.value,
            "variable": number.variable,
            "whole": number.whole,
            "min": number.min,
            "max": number.max,
            "from": place(number.span.start),
            "to": place(number.span.end),
        })
    });
    Ok(found.collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use alchemesh_core::Scene;
    use alchemesh_lang::live::DEFAULT_MEMORY;

    fn session() -> Session {
        Session::new(Scene::new(), DEFAULT_MEMORY)
    }

    fn change(script: &str, change: Value) -> Result<Value, String> {
        edit_script(&mut session(), script, "a", &change)
    }

    #[test]
    fn a_turn_goes_around_the_middle_of_the_part_or_around_a_point() {
        let script = "a = box(2, 6, 2, at=(10, 0, 0))";
        for (asked, step) in [
            (json!({"rotate": [0, 0, 180]}), "rot(0, 0, 180) | move(20, 0, 0)"),
            (json!({"scale": [2, 2, 2]}), "scale(2) | move(-10, 0, 0)"),
            (json!({"scale": [2, 2, 2], "around": [0, 0, 0]}), "scale(2)"),
        ] {
            assert_eq!(change(script, asked).unwrap(), json!({"script": format!("{script} | {step}"), "also": []}));
        }
    }

    #[test]
    fn a_change_that_is_not_one_says_what_it_should_be() {
        for (wrong, expected) in [
            (json!([1, 0, 0]), "object"),
            (json!({"shift": [1, 0, 0]}), "`move`"),
            (json!({"move": [1, 0]}), "three numbers"),
            (json!({"move": [1, 0, "0"]}), "three numbers"),
            (json!({"move": [1, 0, 0], "around": [0, 0, 0]}), "takes no `around`"),
            (json!({"number": -1, "value": 2}), "place"),
            (json!({"number": 0}), "`value`"),
            (json!({"target": [1, 0]}), "three numbers"),
            (json!({"target": [1, 0, 0], "lock": true}), "takes no `lock`"),
            (json!({"lock": 1}), "true or false"),
        ] {
            let error = change("a = box(1, 1, 1)", wrong.clone()).expect_err("not a change");
            assert!(error.contains(expected), "{wrong}: {error}");
        }
    }

    #[test]
    fn a_joint_gets_another_target_and_a_lock() {
        let script = |aim: &str| format!("a = box(1, 1, 1)\njoint(\"neck\", \"a\", at=(0, 0, 0))\naim(\"neck\", {aim})");
        let before = script("(0, 0, 5), along=(0, 0, 1)");
        for (asked, after, also) in [
            (json!({"target": [5, 0, 0]}), "(5, 0, 0), along=(0, 0, 1)", json!(["a"])),
            (json!({"lock": true}), "(0, 0, 5), along=(0, 0, 1), lock=true", json!([])),
        ] {
            let edited = edit_script(&mut session(), &before, "neck", &asked).unwrap();

            assert_eq!(edited, json!({"script": script(after), "also": also}));
        }
    }

    #[test]
    fn places_count_as_javascript_counts() {
        let found = numbers(&mut session(), "# 😀 é\na = box(7, 1, 1)", "a").unwrap();

        assert_eq!((&found[0]["from"], &found[0]["to"]), (&json!(15), &json!(16)));
    }
}
