/// CSV reader with the quoting rules of the old implementation (quotes only open at cell start,
/// `""` is an escaped quote, CR/LF/CRLF end a row, fully empty rows are dropped).
pub fn parse_csv(input: &str, delim: char) -> Vec<Vec<String>> {
    let text = input.strip_prefix('\u{feff}').unwrap_or(input);
    let chars: Vec<char> = text.chars().collect();
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut touched = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if quoted {
            if c == '"' {
                if chars.get(i + 1) == Some(&'"') {
                    cell.push('"');
                    i += 1;
                } else {
                    quoted = false;
                }
            } else {
                cell.push(c);
            }
        } else if c == '"' && cell.is_empty() {
            quoted = true;
            touched = true;
        } else if c == delim {
            row.push(std::mem::take(&mut cell));
            touched = true;
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.get(i + 1) == Some(&'\n') {
                i += 1;
            }
            if touched || !cell.is_empty() {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            row.clear();
            cell.clear();
            touched = false;
        } else {
            cell.push(c);
            touched = true;
        }
        i += 1;
    }
    if touched || !cell.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

pub fn csv_cell(s: &str) -> String {
    if s.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}
