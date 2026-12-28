//! Tables as spreadsheets write them.

/// The cells of each row. Empty lines and those that start with `#` are not rows.
/// A cell in quotes can hold the separator, a line break, and a quote that is written twice.
pub(crate) fn rows(text: &str, separator: char) -> Result<Vec<Vec<String>>, String> {
    // Excel writes a mark at the start.
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut rows = Vec::new();
    let mut rest = text;
    while !rest.is_empty() {
        let line = rest.split('\n').next().unwrap_or_default();
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            rest = rest.get(line.len() + 1..).unwrap_or_default();
            continue;
        }
        let mut row = Vec::new();
        loop {
            let (cell, after) = cell(rest, separator).ok_or_else(|| {
                let at = text.len() - rest.len();
                format!("a quote opens after line {} and never closes", text[..at].matches('\n').count())
            })?;
            row.push(cell);
            rest = after.get(1..).unwrap_or_default();
            if !after.starts_with(separator) {
                break;
            }
            rest = &after[separator.len_utf8()..];
        }
        rows.push(row);
    }
    Ok(rows)
}

/// The first cell, and the text from the separator or the line break after it. `None` when its quote never closes.
fn cell(text: &str, separator: char) -> Option<(String, &str)> {
    let ends = |c: char| c == separator || c == '\n';
    let plain = |from: &str| from.find(ends).unwrap_or(from.len());
    // A tab can be the separator, so it is no space here.
    let start = text.trim_start_matches(|c: char| c != separator && c != '\n' && c.is_whitespace());
    let Some(mut inside) = start.strip_prefix('"') else {
        let end = plain(start);
        return Some((start[..end].trim().to_string(), &start[end..]));
    };
    let mut written = String::new();
    loop {
        let end = inside.find('"')?;
        written.push_str(&inside[..end]);
        inside = &inside[end + 1..];
        let Some(more) = inside.strip_prefix('"') else { break };
        written.push('"');
        inside = more;
    }
    let end = plain(inside);
    written.push_str(inside[..end].trim());
    Some((written, &inside[end..]))
}

/// The number in a cell. A comma can be the decimal point when it does not separate the cells:
/// `23,5`, and `1.234,5` with points between the thousands.
pub(crate) fn number(cell: &str, separator: char) -> Option<f64> {
    let cell = cell.trim();
    let written = match cell.split_once(',') {
        Some((whole, part)) if separator != ',' && !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()) => {
            let digits = whole.trim_start_matches(['-', '+']);
            let mut groups = digits.split('.');
            let first = groups.next().unwrap_or_default();
            let is_whole = !first.is_empty() && first.bytes().all(|b| b.is_ascii_digit());
            let mut has_groups = false;
            let are_thousands = groups.all(|group| {
                has_groups = true;
                group.len() == 3 && group.bytes().all(|b| b.is_ascii_digit())
            });
            if !is_whole || !are_thousands || (has_groups && first.len() > 3) {
                return None;
            }
            format!("{}.{part}", whole.replace('.', ""))
        }
        _ => cell.to_string(),
    };
    written.parse().ok().filter(|number: &f64| number.is_finite())
}
