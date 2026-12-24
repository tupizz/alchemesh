//! Splitting the lines of a text model.

/// The words of [`str::split_whitespace`], found byte by byte. Model files hold millions, nearly
/// all of them ASCII.
pub(crate) fn words(line: &str) -> impl Iterator<Item = &str> {
    let (ascii, other) = if line.is_ascii() { (line, "") } else { ("", line) };
    AsciiWords(ascii).chain(other.split_whitespace())
}

struct AsciiWords<'a>(&'a str);

impl<'a> Iterator for AsciiWords<'a> {
    type Item = &'a str;

    fn next(&mut self) -> Option<&'a str> {
        let is_space = |b: &u8| matches!(b, b' ' | b'\t'..=b'\r');
        let bytes = self.0.as_bytes();
        let start = bytes.iter().position(|b| !is_space(b))?;
        let len = bytes[start..].iter().position(is_space);
        let (word, rest) = self.0.split_at(len.map_or(bytes.len(), |len| start + len));
        self.0 = rest;
        Some(&word[start..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_are_those_of_the_standard_library() {
        let marks = [" ", "\t", "\r", "\u{b}", "\u{c}", "\u{1f}", "\u{a0}", "\u{2003}", "\u{85}", "é"];
        for a in marks {
            for b in marks {
                for line in [format!("{a}v{b}1.5{a}{b}-2{b}"), format!("{a}{b}"), format!("f{a}1/2")] {
                    assert!(words(&line).eq(line.split_whitespace()), "{line:?}");
                }
            }
        }
        assert_eq!(words("").next(), None);
    }
}
