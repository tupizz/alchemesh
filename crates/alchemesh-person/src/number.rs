//! Numbers as text. The ones of the standard library are exact to the last bit of any number, and that is a
//! quarter of the module that a page downloads. A person needs a height and some shares.

/// Reads digits with a point and a sign, as `format!` writes a number. `None` for anything else.
pub(crate) fn read(text: &str) -> Option<f64> {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let (whole, part) = digits.split_once('.').unwrap_or((digits, ""));
    let mut value = 0.0;
    let mut size = 1.0;
    for digit in whole.bytes().chain(part.bytes()) {
        if !digit.is_ascii_digit() {
            return None;
        }
        value = value * 10.0 + f64::from(digit - b'0');
    }
    for _ in part.bytes() {
        size *= 10.0;
    }
    let value = value / size;
    (!whole.is_empty() && value.is_finite()).then_some(if digits.len() < text.len() { -value } else { value })
}

/// Writes a number with three decimals at most.
pub(crate) fn write(number: f64) -> String {
    let mut rest = (number.abs() * 1000.0).round() as u64;
    let mut text = String::new();
    // From the last digit to the first one, and zeros at the end of the decimals stay out.
    for place in 0.. {
        if place > 3 && rest == 0 {
            break;
        }
        if place == 3 && !text.is_empty() {
            text.insert(0, '.');
        }
        let digit = (rest % 10) as u8;
        if place > 2 || digit > 0 || !text.is_empty() {
            text.insert(0, char::from(b'0' + digit));
        }
        rest /= 10;
    }
    if number < 0.0 {
        text.insert(0, '-');
    }
    text
}

/// The sine and the cosine. The ones of the standard library are ready for angles of any size, and that is
/// six thousand bytes. A person turns a few times at most.
#[inline(never)]
pub(crate) fn sin_cos(angle: f64) -> (f64, f64) {
    use std::f64::consts::FRAC_PI_2;
    let quarters = (angle / FRAC_PI_2).round();
    let near = angle - quarters * FRAC_PI_2;
    // The series up to the 19th power, exact to the last digits within an eighth of a turn.
    let series = |first: f64| {
        let mut sum = 1.0;
        let mut at = 18.0;
        while at > 0.0 {
            sum = 1.0 - sum * near * near / ((at + first) * (at + first - 1.0));
            at -= 2.0;
        }
        sum
    };
    let (sin, cos) = (near * series(1.0), series(0.0));
    match quarters as i64 & 3 {
        0 => (sin, cos),
        1 => (cos, -sin),
        2 => (-sin, -cos),
        _ => (-cos, sin),
    }
}

#[cfg(test)]
mod tests {
    use super::{read, sin_cos, write};

    #[test]
    fn turns_as_the_standard_library_does() {
        for step in -4000..=4000 {
            let angle = f64::from(step) * 0.01;
            let ((sin, cos), (wants_sin, wants_cos)) = (sin_cos(angle), angle.sin_cos());
            assert!((sin - wants_sin).abs() < 1e-14 && (cos - wants_cos).abs() < 1e-14, "{angle}: {sin} {cos}");
        }
    }

    #[test]
    fn reads_what_the_engine_writes() {
        for number in [0.0, 1.7, 1.45, 0.1 + 0.2, 1.0 / 3.0, -0.25, 170.0, 1e-9, 123_456.789] {
            let found = read(&format!("{number}")).expect("a number");
            assert!((found - number).abs() <= number.abs() * 1e-15, "{number} became {found}");
        }
        for wrong in ["", "-", ".", "tall", "1.7m", "1.7.1", "NaN", "inf", "1e3", " 1"] {
            assert_eq!(read(wrong), None, "'{wrong}'");
        }
    }

    #[test]
    fn writes_as_a_person_would() {
        let texts = [(1.45, "1.45"), (170.0, "170"), (0.0, "0"), (-0.25, "-0.25"), (1.0 / 3.0, "0.333"), (100.5, "100.5")];
        for (number, text) in texts {
            assert_eq!(write(number), text);
        }
    }
}
