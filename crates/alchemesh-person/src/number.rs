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
    let parts = (number.abs() * 1000.0).round() as u64;
    let text = format!("{}{}.{:03}", if number < 0.0 { "-" } else { "" }, parts / 1000, parts % 1000);
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests {
    use super::{read, write};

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
