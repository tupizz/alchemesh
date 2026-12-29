//! The link to the editor builds the scene again after the tool has answered. A part that breaks the
//! engine there costs the link and not the session of the assistant.

use std::io::{Read, Write};
use std::net::TcpStream;

use alchemesh_app::editor_link::{EditorLink, Mode};
use alchemesh_core::{instancing::Trs, Scene};
use alchemesh_lang::{eval_script, Dialect};
use serde_json::json;

const SCRIPT: &str = "part = box(1, 1, 1)";
const REASON: &str = "the engine stopped while it built the scene again";

fn scene() -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, SCRIPT).expect("a part");
    scene
}

/// One face names a corner that is not there, and the export does not expect it.
fn broken() -> Scene {
    let mut scene = scene();
    let mut mesh = scene.merged_mesh(Some("part")).expect("the part");
    mesh.faces[0].verts[0] = 99;
    scene.strict_manifold = false;
    scene.add_instances("broken", mesh, vec![Trs::IDENTITY], None).expect("the scene takes it");
    scene
}

fn after(link: &mut EditorLink, scene: &Scene) -> String {
    link.after(scene, "eval", &json!({ "code": SCRIPT }), false, 1.0).expect("a line about the editor")
}

#[test]
fn an_answer_with_the_whole_link_survives_a_broken_part() {
    let mut link = EditorLink::new(Mode::Full);
    assert_eq!(after(&mut link, &broken()), format!("editor: no link for this scene: {REASON}"));
    assert!(after(&mut link, &scene()).starts_with("editor: https://"), "the next scene has its link");
}

#[test]
fn the_page_of_the_address_survives_a_broken_part() {
    let mut link = EditorLink::new(Mode::Local);
    let line = after(&mut link, &broken());
    let address = line.split_whitespace().nth(1).expect("an address").to_owned();
    assert!(page(&address).contains(REASON));
    after(&mut link, &scene());
    assert!(page(&address).contains("location.replace"), "the next scene opens");
}

fn page(address: &str) -> String {
    let (host, path) = address.strip_prefix("http://").and_then(|rest| rest.split_once('/')).expect("host and path");
    let mut stream = TcpStream::connect(host).expect("the address answers");
    write!(stream, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n\r\n").expect("send");
    let mut answer = String::new();
    stream.read_to_string(&mut answer).expect("read");
    answer
}
