//! Pure-Rust, zero-dependency binary codecs used by importers and exporters:
//! - RFC 4648 Base64 encoding and decoding (for `.gltf` embedded buffers and images)
//! - RFC 1951 raw DEFLATE decompression (for compressed `.3mf` ZIP archives)
//! - Minimal ZIP archive reader (Stored + DEFLATE, with CRC-32 verification and zip-bomb caps)

use alchemesh_raster::{crc32, inflate_raw};

const BASE64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Encode bytes as standard RFC 4648 Base64 with `=` padding.
pub fn base64_encode(input: &[u8]) -> String {
    let cap = input.len().div_ceil(3).saturating_mul(4);
    let mut out = String::with_capacity(cap);
    let mut chunks = input.chunks_exact(3);
    for chunk in &mut chunks {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8) | u32::from(chunk[2]);
        out.push(BASE64_TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(BASE64_TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(BASE64_TABLE[((n >> 6) & 0x3F) as usize] as char);
        out.push(BASE64_TABLE[(n & 0x3F) as usize] as char);
    }
    match chunks.remainder() {
        [a] => {
            let n = u32::from(*a) << 16;
            out.push(BASE64_TABLE[((n >> 18) & 0x3F) as usize] as char);
            out.push(BASE64_TABLE[((n >> 12) & 0x3F) as usize] as char);
            out.push('=');
            out.push('=');
        }
        [a, b] => {
            let n = (u32::from(*a) << 16) | (u32::from(*b) << 8);
            out.push(BASE64_TABLE[((n >> 18) & 0x3F) as usize] as char);
            out.push(BASE64_TABLE[((n >> 12) & 0x3F) as usize] as char);
            out.push(BASE64_TABLE[((n >> 6) & 0x3F) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

/// Decode standard (or URL-safe) Base64 text, skipping ASCII whitespace, up to `max_output` bytes.
pub(crate) fn base64_decode(input: &str, max_output: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() / 4).saturating_mul(3).min(max_output));
    let mut quad = [0u8; 4];
    let mut qlen = 0usize;
    let mut saw_pad = false;

    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            saw_pad = true;
            quad[qlen] = 0xFF;
            qlen += 1;
        } else {
            if saw_pad {
                return Err("invalid base64: data after padding".into());
            }
            let val = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' | b'-' => 62,
                b'/' | b'_' => 63,
                _ => return Err(format!("invalid base64 byte 0x{b:02X}")),
            };
            quad[qlen] = val;
            qlen += 1;
        }
        if qlen == 4 {
            emit_base64_quad(quad, &mut out, max_output)?;
            qlen = 0;
        }
    }

    match qlen {
        0 => Ok(out),
        2 if !saw_pad => {
            // Accept unpadded 2-char tail (1 byte).
            emit_base64_quad([quad[0], quad[1], 0xFF, 0xFF], &mut out, max_output)?;
            Ok(out)
        }
        3 if !saw_pad => {
            // Accept unpadded 3-char tail (2 bytes).
            emit_base64_quad([quad[0], quad[1], quad[2], 0xFF], &mut out, max_output)?;
            Ok(out)
        }
        _ => Err("invalid base64: truncated final quantum".into()),
    }
}

fn emit_base64_quad(quad: [u8; 4], out: &mut Vec<u8>, max_output: usize) -> Result<(), String> {
    if quad[0] == 0xFF || quad[1] == 0xFF {
        return Err("invalid base64: unexpected padding".into());
    }
    let add = if quad[2] == 0xFF {
        if quad[3] != 0xFF {
            return Err("invalid base64: malformed padding".into());
        }
        1
    } else if quad[3] == 0xFF {
        2
    } else {
        3
    };
    if out.len().saturating_add(add) > max_output {
        return Err(format!(
            "base64 payload exceeds max size ({max_output} bytes)"
        ));
    }
    out.push((quad[0] << 2) | (quad[1] >> 4));
    if add >= 2 {
        out.push((quad[1] << 4) | (quad[2] >> 2));
    }
    if add == 3 {
        out.push((quad[2] << 6) | quad[3]);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Minimal pure-Rust ZIP reader (Stored + DEFLATE)
// ---------------------------------------------------------------------------

const ZIP_LOCAL_SIG: u32 = 0x0403_4B50;
const ZIP_CENTRAL_SIG: u32 = 0x0201_4B50;
const ZIP_EOCD_SIG: u32 = 0x0605_4B50;

fn read_u16_le(bytes: &[u8], off: usize) -> Result<u16, String> {
    let slice = bytes
        .get(off..off + 2)
        .ok_or_else(|| "truncated ZIP header".to_string())?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(bytes: &[u8], off: usize) -> Result<u32, String> {
    let slice = bytes
        .get(off..off + 4)
        .ok_or_else(|| "truncated ZIP header".to_string())?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Extract all regular file entries from a ZIP archive (supporting Stored and DEFLATE).
///
/// Enforces `max_total_bytes` across all extracted entries to prevent zip bombs.
pub(crate) fn read_zip_entries(
    bytes: &[u8],
    max_total_bytes: usize,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    if bytes.len() < 22 {
        return Err("ZIP archive too short".into());
    }
    // Locate End of Central Directory (EOCD) scanning backward up to 64 KiB + 22 bytes.
    let min_eocd = bytes.len().saturating_sub(22 + 65_535);
    let mut eocd_off = None;
    let mut pos = bytes.len() - 22;
    loop {
        if read_u32_le(bytes, pos)? == ZIP_EOCD_SIG {
            let comment_len = usize::from(read_u16_le(bytes, pos + 20)?);
            if pos + 22 + comment_len == bytes.len() {
                eocd_off = Some(pos);
                break;
            }
        }
        if pos == min_eocd {
            break;
        }
        pos -= 1;
    }
    let eocd = eocd_off.ok_or_else(|| "ZIP missing End of Central Directory record".to_string())?;
    let entry_count = usize::from(read_u16_le(bytes, eocd + 10)?);
    let cd_size = read_u32_le(bytes, eocd + 12)? as usize;
    let cd_off = read_u32_le(bytes, eocd + 16)? as usize;
    let cd_end = cd_off
        .checked_add(cd_size)
        .filter(|&end| end <= bytes.len())
        .ok_or_else(|| "ZIP central directory out of bounds".to_string())?;

    let mut entries = Vec::with_capacity(entry_count.min(256));
    let mut total_uncompressed = 0usize;
    let mut cur = cd_off;

    for _ in 0..entry_count {
        if cur + 46 > cd_end || read_u32_le(bytes, cur)? != ZIP_CENTRAL_SIG {
            return Err("ZIP corrupt central directory entry".into());
        }
        let method = read_u16_le(bytes, cur + 10)?;
        let expected_crc = read_u32_le(bytes, cur + 16)?;
        let comp_size = read_u32_le(bytes, cur + 20)? as usize;
        let uncomp_size = read_u32_le(bytes, cur + 24)? as usize;
        let name_len = usize::from(read_u16_le(bytes, cur + 28)?);
        let extra_len = usize::from(read_u16_le(bytes, cur + 30)?);
        let comment_len = usize::from(read_u16_le(bytes, cur + 32)?);
        let local_off = read_u32_le(bytes, cur + 42)? as usize;

        let name_end = cur + 46 + name_len;
        if name_end > cd_end {
            return Err("ZIP entry filename out of bounds".into());
        }
        let name = std::str::from_utf8(&bytes[cur + 46..name_end])
            .map_err(|e| format!("ZIP filename invalid UTF-8: {e}"))?
            .to_string();
        cur = name_end + extra_len + comment_len;

        if name.ends_with('/') {
            continue;
        }
        let remaining_budget = max_total_bytes.saturating_sub(total_uncompressed);
        if uncomp_size > remaining_budget {
            return Err(format!(
                "ZIP entry '{name}' exceeds decompressed size budget ({max_total_bytes} bytes)"
            ));
        }

        if local_off + 30 > bytes.len() || read_u32_le(bytes, local_off)? != ZIP_LOCAL_SIG {
            return Err(format!("ZIP corrupt local header for '{name}'"));
        }
        let local_name_len = usize::from(read_u16_le(bytes, local_off + 26)?);
        let local_extra_len = usize::from(read_u16_le(bytes, local_off + 28)?);
        let data_start = local_off
            .checked_add(30)
            .and_then(|v| v.checked_add(local_name_len))
            .and_then(|v| v.checked_add(local_extra_len))
            .ok_or_else(|| "ZIP data offset overflow".to_string())?;
        let data_end = data_start
            .checked_add(comp_size)
            .filter(|&end| end <= bytes.len())
            .ok_or_else(|| format!("ZIP data slice out of bounds for '{name}'"))?;
        let comp_data = &bytes[data_start..data_end];

        let data = match method {
            0 => comp_data.to_vec(),
            // It fits, so the entry stops where it said that it ends.
            8 => inflate_raw(comp_data, uncomp_size)
                .map_err(|why| format!("ZIP entry '{name}', which says that it has {uncomp_size} bytes: {why}"))?,
            other => {
                return Err(format!(
                    "ZIP entry '{name}' uses unsupported compression method {other} (supported: Store=0, Deflate=8)"
                ));
            }
        };
        if data.len() != uncomp_size {
            return Err(format!(
                "ZIP entry '{name}' size mismatch: expected {uncomp_size}, got {}",
                data.len()
            ));
        }
        let actual_crc = crc32(&[&data]);
        if actual_crc != expected_crc {
            return Err(format!(
                "ZIP entry '{name}' CRC-32 mismatch (expected 0x{expected_crc:08X}, got 0x{actual_crc:08X})"
            ));
        }
        total_uncompressed += data.len();
        entries.push((name, data));
    }

    Ok(entries)
}

/// Write an uncompressed (Stored, method 0) ZIP archive where each file's data payload starts
/// on an `align`-byte boundary (e.g. `align = 64` for Apple USDZ compliance).
pub(crate) fn write_zip_aligned_stored(entries: &[(&str, &[u8])], align: usize) -> Vec<u8> {
    let est: usize = entries
        .iter()
        .map(|(n, d)| n.len() * 2 + d.len() + 128)
        .sum();
    let mut zip = Vec::with_capacity(est + 64);
    let mut central = Vec::with_capacity(entries.len() * 64);

    for &(name, data) in entries {
        let off = zip.len() as u32;
        let crc = crc32(&[data]);
        let len = data.len() as u32;
        let nb = name.as_bytes();

        // Compute optional local extra-field padding so data payload starts on `align` boundary.
        let mut extra_len = 0usize;
        if align > 1 {
            let unaligned = zip.len() + 30 + nb.len();
            let rem = unaligned % align;
            if rem != 0 {
                let needed = align - rem;
                // ZIP extra field uses 4-byte header (id=0x1986 for USDZ, size=needed-4);
                // if needed < 4, pad an extra `align` bytes so the extra record is well-formed.
                extra_len = if needed >= 4 { needed } else { needed + align };
            }
        }

        zip.extend_from_slice(&ZIP_LOCAL_SIG.to_le_bytes());
        zip.extend_from_slice(&20u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&crc.to_le_bytes());
        zip.extend_from_slice(&len.to_le_bytes());
        zip.extend_from_slice(&len.to_le_bytes());
        zip.extend_from_slice(&(nb.len() as u16).to_le_bytes());
        zip.extend_from_slice(&(extra_len as u16).to_le_bytes());
        zip.extend_from_slice(nb);
        if extra_len >= 4 {
            // USDZ alignment extra field header (0x1986) + payload length + zero padding.
            zip.extend_from_slice(&0x1986u16.to_le_bytes());
            zip.extend_from_slice(&((extra_len - 4) as u16).to_le_bytes());
            zip.resize(zip.len() + extra_len - 4, 0);
        }
        zip.extend_from_slice(data);

        central.extend_from_slice(&ZIP_CENTRAL_SIG.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&len.to_le_bytes());
        central.extend_from_slice(&len.to_le_bytes());
        central.extend_from_slice(&(nb.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&off.to_le_bytes());
        central.extend_from_slice(nb);
    }

    let cd_off = zip.len() as u32;
    let cd_len = central.len() as u32;
    zip.extend_from_slice(&central);
    zip.extend_from_slice(&ZIP_EOCD_SIG.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    zip.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    zip.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    zip.extend_from_slice(&cd_len.to_le_bytes());
    zip.extend_from_slice(&cd_off.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    zip
}

#[cfg(test)]
mod tests {
    use super::{
        base64_decode, base64_encode, crc32, read_zip_entries, write_zip_aligned_stored,
    };

    #[test]
    fn base64_round_trip_various_lengths() {
        for len in [0usize, 1, 2, 3, 4, 5, 17, 64, 255] {
            let data: Vec<u8> = (0..len).map(|i| (i * 37 + 11) as u8).collect();
            let enc = base64_encode(&data);
            let dec = base64_decode(&enc, 1024).expect("valid base64");
            assert_eq!(dec, data, "length {len}");
        }
        let with_ws = "SGVs\r\nbG8g\nV29y bGQh";
        assert_eq!(
            base64_decode(with_ws, 64).expect("ws base64"),
            b"Hello World!"
        );
        assert!(base64_decode("SGVsbG8=", 2).is_err(), "budget cap enforced");
        assert!(base64_decode("@@@@", 64).is_err(), "invalid char rejected");
    }

    #[test]
    fn zip_reader_handles_stored_and_deflated_entries() {
        // Build a valid 2-entry ZIP with one Stored entry and one DEFLATE entry ("hello").
        let raw_a = b"stored content";
        let raw_b = b"hello";
        let defl_b: &[u8] = &[0xCB, 0x48, 0xCD, 0xC9, 0xC9, 0x07, 0x00];

        let mut zip = Vec::new();
        let mut cd = Vec::new();
        let items: [(&str, u16, &[u8], &[u8]); 2] =
            [("a.txt", 0, raw_a, raw_a), ("dir/b.txt", 8, raw_b, defl_b)];
        for (name, method, uncomp, comp) in items {
            let off = zip.len() as u32;
            let crc = crc32(&[uncomp]);
            let nb = name.as_bytes();
            zip.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
            zip.extend_from_slice(&20u16.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(&method.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(&crc.to_le_bytes());
            zip.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            zip.extend_from_slice(&(uncomp.len() as u32).to_le_bytes());
            zip.extend_from_slice(&(nb.len() as u16).to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(nb);
            zip.extend_from_slice(comp);

            cd.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&crc.to_le_bytes());
            cd.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(uncomp.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(nb.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&off.to_le_bytes());
            cd.extend_from_slice(nb);
        }
        let cd_off = zip.len() as u32;
        let cd_len = cd.len() as u32;
        zip.extend_from_slice(&cd);
        zip.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&2u16.to_le_bytes());
        zip.extend_from_slice(&2u16.to_le_bytes());
        zip.extend_from_slice(&cd_len.to_le_bytes());
        zip.extend_from_slice(&cd_off.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());

        let parsed = read_zip_entries(&zip, 1024).expect("valid zip");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "a.txt");
        assert_eq!(parsed[0].1, raw_a);
        assert_eq!(parsed[1].0, "dir/b.txt");
        assert_eq!(parsed[1].1, raw_b);
    }

    #[test]
    fn aligned_zip_handles_all_remainders() {
        // Test 64-byte aligned ZIP across filename lengths covering every remainder 0..64
        for name_len in 1usize..=68 {
            let name = "a".repeat(name_len);
            let payload = b"usdz-test-payload";
            let zip = write_zip_aligned_stored(&[(&name, payload), ("second.usda", b"ok")], 64);
            // Verify first entry's payload offset is 64-byte aligned
            let nl = u16::from_le_bytes([zip[26], zip[27]]) as usize;
            let el = u16::from_le_bytes([zip[28], zip[29]]) as usize;
            assert_eq!((30 + nl + el) % 64, 0, "name_len={name_len}");
            // Verify second entry's payload offset is also 64-byte aligned
            let off2 = 30 + nl + el + payload.len();
            assert_eq!(&zip[off2..off2 + 4], b"PK\x03\x04");
            let nl2 = u16::from_le_bytes([zip[off2 + 26], zip[off2 + 27]]) as usize;
            let el2 = u16::from_le_bytes([zip[off2 + 28], zip[off2 + 29]]) as usize;
            assert_eq!(
                (off2 + 30 + nl2 + el2) % 64,
                0,
                "entry2 name_len={name_len}"
            );
            // And verify our ZIP reader extracts both entries cleanly with CRC-32 check
            let entries = read_zip_entries(&zip, 4096).expect("read aligned zip");
            assert_eq!(entries.len(), 2);
            assert_eq!(entries[0].1, payload);
            assert_eq!(entries[1].1, b"ok");
        }
    }
}
