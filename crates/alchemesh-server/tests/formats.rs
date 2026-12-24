//! What a client of the HTTP server gets for each file format, over a real connection.

use alchemesh_core::{Format, Scene, Unit};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, ChildStderr, Command, Stdio};

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

struct Server {
    process: Child,
    address: String,
    /// Open for as long as the server runs, so that it can write to it.
    _messages: BufReader<ChildStderr>,
}

impl Server {
    /// Starts a server on a port that the system chooses, and waits until it listens.
    fn start() -> Self {
        let mut process = Command::new(env!("CARGO_BIN_EXE_alchemesh-server"))
            .args(["--bind", "127.0.0.1:0"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("start the server");
        let mut messages = BufReader::new(process.stderr.take().expect("its messages"));
        let mut line = String::new();
        messages.read_line(&mut line).expect("its first message");
        let address = line.split("http://").nth(1).and_then(|rest| rest.split(' ').next());
        let address = address.unwrap_or_else(|| panic!("no address in {line:?}")).to_string();
        Self { process, address, _messages: messages }
    }

    /// Status, content type and body of the answer.
    fn post(&self, path: &str, body: &Value) -> (u16, String, Vec<u8>) {
        let mut stream = TcpStream::connect(&self.address).expect("the server listens");
        let body = body.to_string();
        write!(
            stream,
            "POST {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .expect("send");
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).expect("status line");
        let status = line.split(' ').nth(1).and_then(|s| s.parse().ok()).expect("status");
        let mut content_type = String::new();
        loop {
            line.clear();
            reader.read_line(&mut line).expect("header");
            if line.trim().is_empty() {
                break;
            }
            if let Some(value) = line.strip_prefix("Content-Type: ") {
                content_type = value.trim().into();
            }
        }
        let mut body = Vec::new();
        reader.read_to_end(&mut body).expect("body");
        (status, content_type, body)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn base64(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let group = chunk.iter().fold(0, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - chunk.len()));
        for i in 0..4 {
            let digit = BASE64[(group >> (18 - 6 * i) & 63) as usize];
            out.push(if i <= chunk.len() { digit.into() } else { '=' });
        }
    }
    out
}

/// A plate of 40 x 30 x 15 mm.
fn plate() -> Scene {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    let plate = alchemesh_core::primitives::make_box(40.0, 30.0, 15.0, 1);
    scene.set_part("plate", plate).expect("a solid part");
    scene
}

#[test]
fn process_keeps_the_size_of_every_file_that_declares_its_unit() {
    let server = Server::start();
    let mut wrong = Vec::new();
    for ext in ["glb", "gltf", "3mf", "usda", "usdz", "dae", "amf"] {
        let file = plate().export_scene_bytes(ext).expect("write the input");
        for (unit, expected) in [("cm", [4.0, 3.0, 1.5]), ("mm", [40.0, 30.0, 15.0])] {
            let request = json!({
                "asset_base64": base64(&file), "input_format": ext, "output_format": "stl", "unit": unit,
            });
            let (status, _, body) = server.post("/v1/process", &request);
            assert_eq!(status, 200, ".{ext}: {}", String::from_utf8_lossy(&body));
            let size = alchemesh_core::import::read_stl_bytes(&body).expect("an STL").aabb().size();
            let size = [size.x, size.y, size.z];
            if size.iter().zip(expected).any(|(a, b)| (a - b).abs() > 1e-4) {
                wrong.push(format!(".{ext} in {unit}: {size:?}, not {expected:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn every_answer_has_the_registered_type_of_its_format() {
    // From https://www.iana.org/assignments/media-types, except .obj and .step, which keep the
    // types that clients of this server already receive. The formats left out have no entry there.
    let registered = [
        ("glb", "model/gltf-binary"),
        ("gltf", "model/gltf+json"),
        ("obj", "text/plain; charset=utf-8"),
        ("stl", "model/stl"),
        ("3mf", "model/3mf"),
        ("usda", "model/vnd.usda"),
        ("usdz", "model/vnd.usdz+zip"),
        ("dae", "model/vnd.collada+xml"),
        ("x3d", "model/x3d+xml"),
        ("wrl", "model/vrml"),
        ("vrml", "model/vrml"),
        ("dxf", "image/vnd.dxf"),
        ("pdf", "application/pdf"),
        ("step", "application/step"),
        ("stp", "application/step"),
        ("svg", "image/svg+xml"),
        ("png", "image/png"),
        ("ply", "application/octet-stream"),
    ];
    let server = Server::start();
    for (ext, expected) in registered {
        let request = json!({ "code": "part = box(4, 2, 1)", "format": ext });
        let (status, content_type, body) = server.post("/v1/eval", &request);
        assert_eq!(status, 200, ".{ext}: {}", String::from_utf8_lossy(&body));
        assert_eq!(content_type, expected, ".{ext}");
    }
}

#[test]
fn the_server_writes_every_format_that_needs_no_blender() {
    let server = Server::start();
    for format in Format::ALL {
        let request = json!({ "code": "part = box(4, 2, 1)", "format": format.extension() });
        let (status, _, body) = server.post("/v1/eval", &request);
        let text = String::from_utf8_lossy(&body);
        if matches!(format, Format::Blend | Format::Fbx) {
            assert!(status == 400 && text.contains("supported: .glb"), "{format}: {status} {text}");
        } else {
            assert_eq!(status, 200, "{format}: {text}");
        }
    }
}

#[test]
fn process_refuses_an_option_that_it_does_not_understand() {
    let server = Server::start();
    let file = base64(&plate().export_scene_bytes("glb").expect("write the input"));
    let wrong = [
        ("size", json!(-1), "'size' must be a non-negative integer, got -1"),
        ("yup", json!("true"), "'yup' must be a boolean, got \"true\""),
        ("center_z0", json!(1), "'center_z0' must be a boolean, got 1"),
        ("decimate", json!("0.5"), "'decimate' must be a number, got \"0.5\""),
        ("target_faces", json!(1.5), "'target_faces' must be a non-negative integer, got 1.5"),
        ("unit", json!(3), "'unit' must be a string, got 3"),
        ("smooth", json!(true), "unknown argument 'smooth'"),
    ];
    for (option, value, expected) in wrong {
        let mut request = json!({ "asset_base64": file });
        request[option] = value;
        let (status, _, body) = server.post("/v1/process", &request);
        let text = String::from_utf8_lossy(&body).replace("\\\"", "\"");
        assert!(status == 400 && text.contains(expected), "{option}: {status} {text}");
    }
}
