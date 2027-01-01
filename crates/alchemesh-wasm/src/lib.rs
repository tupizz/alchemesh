//! Zero-dependency WebAssembly C-ABI bridge for `alchemesh` (runs in Node.js, Deno, Bun, and browsers).
//! Build with:
//!   cargo build --release --target wasm32-unknown-unknown --manifest-path crates/alchemesh-wasm/Cargo.toml

use alchemesh_app::adrift::Told;
use alchemesh_app::edit::{edit_script, numbers, points};
use alchemesh_app::{export_bytes, export_without, faceted_in_step, laid_flat, larger_than_bed, render, sandboxed_scene, transaction, Preview, Selection};
use alchemesh_core::scene::MotionNumbers;
use alchemesh_core::screen::{Screen, ScreenMesh};
use alchemesh_core::{limits, Format, MeshInvariants, PreviewOptions, Scene, SceneError};
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script_with_unit, spec_topic, with_limits, Dialect, SPEC_COMPACT, SPEC_PIPE, SPEC_PIPE_GBNF};
use serde_json::json;
use std::cell::RefCell;
use std::collections::BTreeMap;

/// ABI capability for the explicit Boolean approximation reporting policy.
#[no_mangle]
pub extern "C" fn alchemesh_boolean_nudge_policy_version() -> u32 {
    2
}

struct WasmSession {
    live: Session,
    screen: Screen,
    told: RefCell<Told>,
}

struct WasmState {
    next_id: u32,
    sessions: BTreeMap<u32, WasmSession>,
    /// The triangles that JavaScript reads now
    mesh: ScreenMesh,
    /// Hold the last image until JavaScript copies it.
    image: Option<alchemesh_core::mesh::FileBytes>,
    /// Where everything goes in the last scene that moves
    motion: Vec<f32>,
    cuts: Vec<f32>,
    /// Where everything goes at the last second that somebody asked for
    instant: Vec<f64>,
    /// What the people of that scene do
    performance: Vec<f32>,
    result_buf: Vec<u8>,
    result_is_err: u32,
}

impl WasmState {
    fn new() -> Self {
        Self {
            next_id: 1,
            sessions: BTreeMap::new(),
            mesh: ScreenMesh::default(),
            image: None,
            motion: Vec::new(),
            cuts: Vec::new(),
            instant: Vec::new(),
            performance: Vec::new(),
            result_buf: Vec::new(),
            result_is_err: 0,
        }
    }

    fn add_session(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1).max(1);
        self.sessions.insert(id, WasmSession { live: Session::new(sandboxed_scene(), DEFAULT_MEMORY), screen: Screen::default(), told: RefCell::default() });
        id
    }

    fn scene(&self, id: u32) -> Option<&Scene> {
        self.sessions.get(&id).map(|session| session.live.scene())
    }

    fn scene_mut(&mut self, id: u32) -> Option<&mut Scene> {
        self.sessions.get_mut(&id).map(|session| session.live.scene_mut())
    }

    /// What `ask` says about a scene without the parts of a JSON list of names.
    fn of_parts<T>(&self, id: u32, names: Result<String, String>, ask: impl FnOnce(&Scene, &[String]) -> Result<T, SceneError>) -> Result<T, String> {
        let scene = self.scene(id).ok_or_else(|| format!("invalid session id {id}"))?;
        let names: Vec<String> = serde_json::from_str(&names?).map_err(|e| format!("the names of the parts: {e}"))?;
        ask(scene, &names).map_err(|e| e.to_string())
    }

    fn set_ok_bytes(&mut self, bytes: Vec<u8>) -> u32 {
        self.result_buf = bytes;
        self.result_is_err = 0;
        self.result_buf.len() as u32
    }

    fn set_ok_str(&mut self, s: impl Into<String>) -> u32 {
        self.set_ok_bytes(s.into().into_bytes())
    }

    fn set_err(&mut self, msg: impl Into<String>) -> u32 {
        self.result_buf = msg.into().into_bytes();
        self.result_is_err = 1;
        self.result_buf.len() as u32
    }
}

thread_local! {
    static STATE: RefCell<WasmState> = RefCell::new(WasmState::new());
}

/// The four labelled views, in 512 pixels when the caller sends no size.
fn studio_preview(size: u32) -> Preview<'static> {
    Preview { size: if size == 0 { 512 } else { size as usize }, view: "quad", options: PreviewOptions::default() }
}

/// Reads a caller-provided UTF-8 byte slice from WASM linear memory.
///
/// # Safety
///
/// When `len > 0`, `ptr` must be valid for reads of `len` bytes for the duration of this call.
unsafe fn read_utf8(ptr: *const u8, len: usize) -> Result<String, String> {
    if len == 0 {
        return Ok(String::new());
    }
    if ptr.is_null() {
        return Err("null pointer with non-zero length".to_string());
    }
    if len > isize::MAX as usize {
        return Err(format!("slice length {len} exceeds isize::MAX"));
    }
    // SAFETY: Caller guarantees `ptr` is valid for reads of `len` bytes; we checked `ptr` is
    // non-null and `len <= isize::MAX`.
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(slice)
        .map(str::to_owned)
        .map_err(|e| format!("invalid utf-8: {e}"))
}

/// Copies a caller-provided byte slice from WASM linear memory.
///
/// # Safety
///
/// When `len > 0` and `ptr` is non-null, `ptr` must be valid for reads of `len` bytes for the
/// duration of this call.
unsafe fn read_bytes(ptr: *const u8, len: usize) -> Result<Vec<u8>, String> {
    if len == 0 || ptr.is_null() {
        return Ok(Vec::new());
    }
    if len > isize::MAX as usize {
        return Err(format!("slice length {len} exceeds isize::MAX"));
    }
    // SAFETY: Caller guarantees `ptr` is valid for reads of `len` bytes; we checked `ptr` is
    // non-null and `len <= isize::MAX`.
    Ok(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec())
}

/// Allocates a buffer of at least `len.max(1)` bytes in WASM linear memory.
#[no_mangle]
pub extern "C" fn alchemesh_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Frees a buffer previously allocated by [`alchemesh_alloc`].
///
/// # Safety
///
/// `ptr` must be null or a pointer returned by [`alchemesh_alloc`] with the same `len` that has not
/// already been deallocated.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        // SAFETY: Caller guarantees `ptr` was allocated by `alchemesh_alloc(len)` and is not double-freed.
        unsafe {
            let _ = Vec::from_raw_parts(ptr, 0, len.max(1));
        }
    }
}

#[no_mangle]
pub extern "C" fn alchemesh_result_ptr() -> *const u8 {
    STATE.with(|st| st.borrow().result_buf.as_ptr())
}

#[no_mangle]
pub extern "C" fn alchemesh_result_len() -> u32 {
    STATE.with(|st| st.borrow().result_buf.len() as u32)
}

#[no_mangle]
pub extern "C" fn alchemesh_result_is_err() -> u32 {
    STATE.with(|st| st.borrow().result_is_err)
}

/// Return language spec (dialect: 0=pipe, 1=compact) or GBNF grammar (gbnf != 0).
#[no_mangle]
pub extern "C" fn alchemesh_spec(dialect: u32, gbnf: u32) -> u32 {
    let text = if gbnf != 0 {
        SPEC_PIPE_GBNF.into()
    } else if dialect == 1 {
        SPEC_COMPACT.into()
    } else {
        with_limits(SPEC_PIPE)
    };
    STATE.with(|st| st.borrow_mut().set_ok_str(text))
}

/// Return the file formats as a JSON array, in the order that lists show. `read` and `write` say what
/// this module does alone; a format with neither needs Blender, which only the host can start.
#[no_mangle]
pub extern "C" fn alchemesh_formats() -> u32 {
    let formats: Vec<_> = Format::ALL
        .iter()
        .map(|format| {
            json!({
                "extensions": format.extensions(),
                "aliases": format.names().skip(format.extensions().len()).collect::<Vec<_>>(),
                "mime": format.mime_type(),
                "read": format.can_import(),
                "write": format.can_export(),
            })
        })
        .collect();
    STATE.with(|st| st.borrow_mut().set_ok_str(serde_json::Value::from(formats).to_string()))
}

/// Return the tools of the MCP server as a JSON array.
#[no_mangle]
pub extern "C" fn alchemesh_mcp_tools() -> u32 {
    STATE.with(|st| st.borrow_mut().set_ok_str(alchemesh_app::tools::schema().to_string()))
}

/// Limit the bytes and the faces that `load()` accepts from now on, in every new session.
/// Zero keeps the current limit.
#[no_mangle]
pub extern "C" fn alchemesh_set_import_limits(max_bytes: usize, max_faces: usize) {
    let given = |limit| (limit > 0).then_some(limit);
    alchemesh_core::import::set_import_limits(given(max_bytes), given(max_faces));
}

/// The limits of a program that works for strangers, in every session from now on.
#[no_mangle]
pub extern "C" fn alchemesh_use_server_limits() {
    limits::set_limits(limits::SERVER);
}

/// How many bytes a file can have now.
#[no_mangle]
pub extern "C" fn alchemesh_max_file_bytes() -> u32 {
    limits::limits().file_bytes as u32
}

/// Return progressive on-demand domain spec for `topic` (`deform|curves|uv|remesh|scene`).
///
/// # Safety
///
/// When `topic_len > 0`, `topic_ptr` must be valid for reads of `topic_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_spec_topic(topic_ptr: *const u8, topic_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `topic_ptr`/`topic_len`.
    let topic = match unsafe { read_utf8(topic_ptr, topic_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        match spec_topic(&topic) {
            Ok(text) => s.set_ok_str(with_limits(text)),
            Err(e) => s.set_err(e),
        }
    })
}

#[no_mangle]
pub extern "C" fn alchemesh_session_new() -> u32 {
    STATE.with(|st| st.borrow_mut().add_session())
}

/// Set the model unit for a session (`m`, `cm`, `mm`, `um`, `in`, `ft`).
///
/// # Safety
///
/// When `unit_len > 0`, `unit_ptr` must be valid for reads of `unit_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_set_unit(
    id: u32,
    unit_ptr: *const u8,
    unit_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `unit_ptr`/`unit_len`.
    let unit_str = match unsafe { read_utf8(unit_ptr, unit_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    let unit = match alchemesh_core::Unit::parse(&unit_str) {
        Ok(u) => u,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        session.live.configure(|scene| scene.set_unit(unit));
        session.live.scene_mut().set_unit(unit);
        s.set_ok_str(unit.symbol())
    })
}

#[no_mangle]
pub extern "C" fn alchemesh_session_free(id: u32) {
    STATE.with(|st| {
        st.borrow_mut().sessions.remove(&id);
    });
}

/// Attach an in-memory binary asset (`.glb`, `.obj`, `.stl`) so `load("name")` works inside WASM.
///
/// # Safety
///
/// When non-zero, `name_ptr`/`name_len` and `data_ptr`/`data_len` must be valid for reads of
/// their respective byte lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_insert_asset(
    id: u32,
    name_ptr: *const u8,
    name_len: usize,
    data_ptr: *const u8,
    data_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `name_ptr`/`name_len`.
    let name = match unsafe { read_utf8(name_ptr, name_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    // SAFETY: Caller upholds the `# Safety` contract for `data_ptr`/`data_len`.
    let bytes = match unsafe { read_bytes(data_ptr, data_len) } {
        Ok(b) => b,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        session.live.insert_asset(name, bytes);
        s.set_ok_str("OK")
    })
}

/// Forget an attached file. The scene keeps what came from it.
///
/// # Safety
///
/// When non-zero, `name_ptr`/`name_len` must be valid for reads.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_remove_asset(id: u32, name_ptr: *const u8, name_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `name_ptr`/`name_len`.
    let name = match unsafe { read_utf8(name_ptr, name_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        session.live.remove_asset(&name);
        s.set_ok_str("OK")
    })
}

/// Evaluate script in session; sets result buffer to JSON Observation (or error string).
/// dialect: 0 = pipe, 1 = compact.
///
/// # Safety
///
/// When `code_len > 0`, `code_ptr` must be valid for reads of `code_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_eval(
    id: u32,
    code_ptr: *const u8,
    code_len: usize,
    dialect: u32,
    strict: u32,
) -> u32 {
    // SAFETY: Same code slice contract, with no unit override.
    unsafe { alchemesh_session_eval_with_unit(id, code_ptr, code_len, dialect, strict, std::ptr::null(), 0) }
}

/// Evaluate with an optional transactional unit override.
///
/// # Safety
/// Each pointer must be readable for its corresponding nonzero length.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_eval_with_unit(
    id: u32,
    code_ptr: *const u8,
    code_len: usize,
    dialect: u32,
    strict: u32,
    unit_ptr: *const u8,
    unit_len: usize,
) -> u32 {
    let unit = if unit_ptr.is_null() {
        None
    } else {
        // SAFETY: The caller supplies a readable unit slice.
        match unsafe { read_utf8(unit_ptr, unit_len) }.and_then(|name| alchemesh_core::Unit::parse(&name)) {
            Ok(unit) => Some(unit),
            Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
        }
    };
    // SAFETY: Caller upholds the `# Safety` contract for `code_ptr`/`code_len`.
    let code = match unsafe { read_utf8(code_ptr, code_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    let d = if dialect == 1 {
        Dialect::Compact
    } else {
        Dialect::Pipe
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let result = session.live.with_files(|scene| {
            scene.strict_manifold = strict != 0;
            eval_script_with_unit(scene, d, &code, unit)
        });
        match result {
            Ok(obs) => {
                let payload = serde_json::to_string(&obs).unwrap_or_else(|e| {
                    json!({ "ok": false, "text": format!("ERR: {e}") }).to_string()
                });
                s.set_ok_str(payload)
            }
            Err(e) => s.set_err(e),
        }
    })
}

/// Make the scene the one that a Pipe script describes, and calculate only what changed since the
/// last run. The result is the observation with `nodes`: every part and copy, with the name of its mesh.
///
/// # Safety
///
/// When `code_len > 0`, `code_ptr` must be valid for reads of `code_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_run(id: u32, code_ptr: *const u8, code_len: usize, strict: u32) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `code_ptr`/`code_len`.
    let code = match unsafe { read_utf8(code_ptr, code_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(WasmSession { live, screen, .. }) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        live.set_strict(strict != 0);
        let observation = match live.run(&code) {
            Ok(observation) => observation,
            Err(e) => return s.set_err(e.to_string()),
        };
        let mut answer = json!(observation);
        let shown = screen.show(live.scene());
        let performance = screen.performance();
        answer["nodes"] = json!(shown.nodes);
        if let Some(rig) = shown.rig {
            answer["rig"] = json!(rig);
        }
        answer["unit"] = json!(live.scene().unit.symbol());
        let lights = live.scene().lights();
        if !lights.is_empty() {
            answer["lights"] = lights.iter().map(|light| {
                let mut one = json!({
                    "kind": light.kind.as_str(),
                    "color": light.color,
                    "intensity": light.intensity,
                    "at": light.pos.to_array(),
                    "target": light.target.to_array(),
                });
                if light.kind == alchemesh_core::SceneLightKind::Spot {
                    one["cone"] = json!([light.inner_cone_deg, light.outer_cone_deg]);
                }
                one
            }).collect();
        }
        if let Some(MotionNumbers { seconds, nodes, places, cuts }) = live.scene().motion_numbers() {
            answer["motion"] = json!({"seconds": seconds, "nodes": nodes, "places": [places.as_ptr() as usize, places.len()]});
            let timeline = live.scene().timeline().expect("a scene that moves");
            // An empty list says that what looks like a cut is a quick move.
            if !timeline.cuts.is_empty() || timeline.is_quick {
                answer["motion"]["cuts"] = json!({"seconds": timeline.cuts, "places": [cuts.as_ptr() as usize, cuts.len()]});
            }
            if !performance.people.is_empty() {
                let start = performance.numbers.as_ptr() as usize;
                answer["motion"]["people"] = performance.people.iter().map(|person| {
                    let [first, count] = person.numbers;
                    let mut one = json!({"mesh": person.mesh, "bones": person.bones, "numbers": [start + 4 * first, count]});
                    if let Some(alchemesh_core::screen::Recorded { seconds, moments, shapes, start, clip, clips }) = &person.recorded {
                        one["recorded"] = json!({"seconds": seconds, "moments": moments, "shapes": shapes, "start": start, "clip": clip, "clips": clips});
                    }
                    one
                }).collect();
            }
            // The numbers do not move with the lists that hold them.
            (s.motion, s.cuts, s.performance) = (places, cuts, performance.numbers);
        }
        s.set_ok_str(answer.to_string())
    })
}

/// Where a changed script has everything at one second, from the scene of the last run, which stays. The
/// result names what moves, and says where sixteen numbers for each are, column by column.
///
/// # Safety
///
/// When `code_len > 0`, `code_ptr` must be valid for reads of `code_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_at(id: u32, code_ptr: *const u8, code_len: usize, second: f64) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `code_ptr`/`code_len`.
    let code = match unsafe { read_utf8(code_ptr, code_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(WasmSession { live, .. }) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let now = match live.at(&code, second) {
            Ok(now) => now,
            Err(e) => return s.set_err(e.to_string()),
        };
        let names: Vec<_> = now.goes.iter().map(|(name, _)| name.as_str()).collect();
        let matrices: Vec<f64> = now.goes.iter().flat_map(|(_, trs)| trs.to_matrix()).collect();
        let cameras: Vec<_> = now.cameras.iter().map(|camera| json!({
            "name": camera.name,
            "eye": camera.eye.to_array(),
            "target": camera.target.to_array(),
            "up": camera.up.to_array(),
            "fov": camera.fov_deg,
        })).collect();
        let answer = json!({ "nodes": names, "matrices": [matrices.as_ptr() as usize, matrices.len()], "cameras": cameras });
        s.instant = matrices;
        s.set_ok_str(answer.to_string())
    })
}

/// Prepare the triangles of a mesh of the last run. The result says where each array is in the
/// memory, as `[address, numbers]`. They stay there until the next call to the engine.
///
/// # Safety
///
/// When `mesh_len > 0`, `mesh_ptr` must be valid for reads of `mesh_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_mesh(id: u32, mesh_ptr: *const u8, mesh_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `mesh_ptr`/`mesh_len`.
    let name = match unsafe { read_utf8(mesh_ptr, mesh_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    fn place<T, const N: usize>(items: &[[T; N]]) -> [usize; 2] {
        [items.as_ptr() as usize, items.len() * N]
    }
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let Some(mesh) = session.screen.mesh(&name) else {
            return s.set_err(format!("no mesh '{name}' in the last run"));
        };
        let mut answer = json!({
            "positions": place(&mesh.positions),
            "normals": place(&mesh.normals),
            "colors": (!mesh.colors.is_empty()).then(|| place(&mesh.colors)),
            "uvs": (!mesh.uvs.is_empty()).then(|| place(&mesh.uvs)),
            "indices": [mesh.indices.as_ptr() as usize, mesh.indices.len()],
            "follows": (!mesh.follows.is_empty()).then(|| place(&mesh.follows)),
            "groups": mesh.groups,
            "materials": mesh.materials,
        });
        if let Some(recorded) = &mesh.recorded {
            answer["recorded"] = json!({
                "positions": place(&recorded.positions),
                "follows": place(&recorded.follows),
                "shapes": [recorded.shapes.as_ptr() as usize, recorded.shapes.len()],
            });
        }
        // The arrays do not move with the struct that holds them.
        s.mesh = mesh;
        s.set_ok_str(answer.to_string())
    })
}

/// The PNG or the JPEG of an image that a mesh of the last run has, as
/// `{"type": "image/png", "bytes": [address, numbers]}`. They stay there until the next call to the engine.
///
/// # Safety
///
/// When `image_len > 0`, `image_ptr` must be valid for reads of `image_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_image(id: u32, image_ptr: *const u8, image_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `image_ptr`/`image_len`.
    let name = unsafe { read_utf8(image_ptr, image_len) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(image) = name.ok().and_then(|name| s.sessions.get(&id)?.screen.image(&name)) else {
            return s.set_err("no such image in the last run");
        };
        let data = alchemesh_core::look::pixels(image);
        let answer = json!({"type": image.mime, "bytes": [data.as_ptr() as usize, data.len()]});
        s.image = Some(data);
        s.set_ok_str(answer.to_string())
    })
}

/// The script with one part changed, and the names of the other parts that change with it.
/// `change_ptr` is the change in JSON. With nothing the result is the list of the numbers that shape
/// the part, and with `points` it is where a person has the hands, the feet, the hips and the head.
///
/// # Safety
///
/// Each pointer must be readable for its corresponding nonzero length.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_edit(
    id: u32,
    code_ptr: *const u8,
    code_len: usize,
    part_ptr: *const u8,
    part_len: usize,
    change_ptr: *const u8,
    change_len: usize,
) -> u32 {
    let texts = [
        // SAFETY: Caller upholds the `# Safety` contract for `code_ptr`/`code_len`.
        unsafe { read_utf8(code_ptr, code_len) },
        // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
        unsafe { read_utf8(part_ptr, part_len) },
        // SAFETY: Caller upholds the `# Safety` contract for `change_ptr`/`change_len`.
        unsafe { read_utf8(change_ptr, change_len) },
    ];
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let [Ok(code), Ok(part), Ok(change)] = texts else {
            return s.set_err("the script, the part and the change are UTF-8 texts");
        };
        let Some(WasmSession { live, .. }) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let answer = match change.is_empty() {
            true => numbers(live, &code, &part),
            false if change == "points" => points(live, &code, &part),
            false => serde_json::from_str(&change)
                .map_err(|e| format!("the change is not JSON: {e}"))
                .and_then(|change| edit_script(live, &code, &part, &change)),
        };
        match answer {
            Ok(answer) => s.set_ok_str(answer.to_string()),
            Err(e) => s.set_err(e),
        }
    })
}

/// Inspect current scene state without mutating it.
#[no_mangle]
pub extern "C" fn alchemesh_session_inspect(id: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let obs = alchemesh_app::inspect(scene);
        let payload = serde_json::to_string(&obs).unwrap_or_else(|e| {
            json!({ "ok": false, "text": format!("ERR: {e}") }).to_string()
        });
        s.set_ok_str(payload)
    })
}

/// Inspect a single named part's invariants, tags, and sync status without dumping the full scene.
///
/// # Safety
///
/// When `part_len > 0`, `part_ptr` must be valid for reads of `part_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_inspect_part(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match scene.observe_part(&part) {
            Ok(text) => s.set_ok_str(text),
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Return JSON sync status (`rev`, `stale_render`, `stale_export`, `text`) for a session.
#[no_mangle]
pub extern "C" fn alchemesh_session_sync_status(id: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let (_, omitted_parts, omitted_count) = scene
            .implicit_single_export_omitted()
            .unwrap_or(("", Vec::new(), 0));
        let payload = json!({
            "rev": scene.revision(),
            "stale_render": scene.is_stale_since_render(),
            "stale_export": scene.is_stale_since_export(),
            "parts": scene.part_names().len(),
            "instances": scene.total_instance_count(),
            "last_part": scene.last_part_name(),
            "omitted_parts": omitted_parts,
            "omitted_count": omitted_count,
            "text": scene.sync_status(false).unwrap_or_default(),
            "consumed_helpers": scene.consumed_helper_names(),
        })
        .to_string();
        s.set_ok_str(payload)
    })
}

/// Run deterministic Layer A craftsmanship lint + pairwise contact graph; returns JSON report with `text`.
#[no_mangle]
pub extern "C" fn alchemesh_session_lint(id: u32, include_raw_box: u32) -> u32 {
    alchemesh_session_lint_profile(id, include_raw_box, 0)
}

/// Like [`alchemesh_session_lint`], with lint profile code (`0` = general, `1` = mechanical, `2` = print) (#859).
#[no_mangle]
pub extern "C" fn alchemesh_session_lint_profile(id: u32, include_raw_box: u32, profile: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let lint_profile = match profile {
            0 => alchemesh_core::LintProfile::General,
            1 => alchemesh_core::LintProfile::Mechanical,
            2 => alchemesh_core::LintProfile::Print,
            other => {
                return s.set_err(format!(
                    "unknown lint profile code {other} (expected 0=general, 1=mechanical, 2=print)"
                ));
            }
        };
        let mut opts = alchemesh_core::LintOptions::for_profile(lint_profile);
        opts.include_raw_box = include_raw_box != 0;
        let mut rep = scene.lint(opts);
        let mut payload = json!({
            "clean": rep.clean,
            "findings": rep.findings,
            "contacts": rep.contacts,
        });
        scene.summarize_lint(&mut rep);
        payload["text"] = json!(rep.full_text());
        payload["critique"] = json!(rep.critique_text());
        s.set_ok_str(payload.to_string())
    })
}

/// A line about the parts that nothing holds and that the reader of this session does not know yet, or an empty text.
/// The reader also knows the scene of the session `before`, unless it is 0. With `all` they know nothing.
#[no_mangle]
pub extern "C" fn alchemesh_session_adrift(id: u32, before: u32, all: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let mut told = session.told.take();
        if all != 0 {
            told = Told::default();
        }
        let line = told.news(session.live.scene(), s.scene(before));
        session.told.replace(told);
        s.set_ok_str(line.unwrap_or_default())
    })
}

/// Transactional control: action = checkpoint|rollback|undo|reset.
///
/// # Safety
///
/// When non-zero, `action_ptr`/`action_len` and `tag_ptr`/`tag_len` must be valid for reads of
/// their respective byte lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_tx(
    id: u32,
    action_ptr: *const u8,
    action_len: usize,
    tag_ptr: *const u8,
    tag_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `action_ptr`/`action_len`.
    let action = match unsafe { read_utf8(action_ptr, action_len) } {
        Ok(s) => s,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    // SAFETY: Caller upholds the `# Safety` contract for `tag_ptr`/`tag_len`.
    let tag_opt = match unsafe { read_utf8(tag_ptr, tag_len) } {
        Ok(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(session) = s.sessions.get_mut(&id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let change = |scene: &mut Scene| transaction(scene, &action, tag_opt.as_deref());
        let result = if action == "reset" { session.live.restart(change) } else { change(session.live.scene_mut()) };
        match result {
            Ok(msg) => s.set_ok_str(msg),
            Err(e) => s.set_err(e),
        }
    })
}

/// Export mesh bytes in any format that [`alchemesh_formats`] says it writes.
/// `part_len == 0` exports the default merged/latest part.
///
/// # Safety
///
/// When non-zero, `ext_ptr`/`ext_len` and `part_ptr`/`part_len` must be valid for reads of
/// their respective byte lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export(
    id: u32,
    ext_ptr: *const u8,
    ext_len: usize,
    part_ptr: *const u8,
    part_len: usize,
    size: u32,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `ext_ptr`/`ext_len`.
    let ext = match unsafe { read_utf8(ext_ptr, ext_len) } {
        Ok(s) => s.trim_start_matches('.').to_lowercase(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match export_bytes(scene, &ext, Selection::Part(part_opt.as_deref()), &studio_preview(size)) {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e),
        }
    })
}

/// Export all named scene parts as a multi-node binary glTF 2.0 (`.glb`) scene graph.
#[no_mangle]
pub extern "C" fn alchemesh_session_export_scene(id: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match scene.posed().export_scene_glb_bytes(true) {
            Ok(bytes) => {
                scene.mark_exported();
                s.set_ok_bytes(bytes)
            }
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Export all named scene parts in any format that [`alchemesh_formats`] says it writes.
///
/// # Safety
///
/// When `ext_len > 0`, `ext_ptr` must be valid for reads of `ext_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_scene_format(
    id: u32,
    ext_ptr: *const u8,
    ext_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `ext_ptr`/`ext_len`.
    let ext = match unsafe { read_utf8(ext_ptr, ext_len) } {
        Ok(s) => s.trim().trim_start_matches('.').to_lowercase(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match export_bytes(scene, &ext, Selection::Scene, &studio_preview(0)) {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e),
        }
    })
}

/// Export the scene as [`alchemesh_session_export_scene_format`] does, without some of its parts and copies.
/// `names` is a JSON list of the names that a run gives them.
///
/// # Safety
///
/// Each non-empty pointer and length pair must be valid for reads of that many bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_scene_without(
    id: u32,
    ext_ptr: *const u8,
    ext_len: usize,
    names_ptr: *const u8,
    names_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `ext_ptr`/`ext_len`.
    let ext = unsafe { read_utf8(ext_ptr, ext_len) };
    // SAFETY: Caller upholds the `# Safety` contract for `names_ptr`/`names_len`.
    let names = unsafe { read_utf8(names_ptr, names_len) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let written = ext.and_then(|ext| {
            let names: Vec<String> = serde_json::from_str(&names?).map_err(|e| format!("the names of the parts: {e}"))?;
            export_without(scene, &ext, &names)
        });
        match written {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e),
        }
    })
}

/// Makes a session with the scene laid flat for a 3D printer, without some of its parts and copies. `names` is as in
/// [`alchemesh_session_export_scene_without`]. The answer is the number of the new session.
///
/// # Safety
///
/// A non-empty pointer and length pair must be valid for reads of that many bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_laid_flat(id: u32, names_ptr: *const u8, names_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `names_ptr`/`names_len`.
    let names = unsafe { read_utf8(names_ptr, names_len) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        match s.of_parts(id, names, laid_flat) {
            Ok(laid) => {
                let session = s.add_session();
                if let Some(empty) = s.scene_mut(session) {
                    *empty = laid;
                }
                s.set_ok_str(session.to_string())
            }
            Err(e) => s.set_err(e),
        }
    })
}

/// A sentence about the parts of [`alchemesh_session_laid_flat`] that a common bed is too small for, or nothing.
///
/// # Safety
///
/// A non-empty pointer and length pair must be valid for reads of that many bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_larger_than_bed(id: u32, names_ptr: *const u8, names_len: usize) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `names_ptr`/`names_len`.
    let names = unsafe { read_utf8(names_ptr, names_len) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        match s.of_parts(id, names, larger_than_bed) {
            Ok(sentence) => s.set_ok_str(sentence.unwrap_or_default()),
            Err(e) => s.set_err(e),
        }
    })
}

/// A sentence about the parts whose round faces are flat facets in a STEP file, or nothing. `is_scene` asks about all of
/// them without the ones of the list, and otherwise it is about one part, or the last one when it has no name.
///
/// # Safety
///
/// A non-empty pointer and length pair must be valid for reads of that many bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_faceted_in_step(id: u32, is_scene: u32, part_ptr: *const u8, part_len: usize, names_ptr: *const u8, names_len: usize) -> u32 {
    // SAFETY: The caller guarantees both ranges.
    unsafe { file_note(id, is_scene, (part_ptr, part_len), (names_ptr, names_len), faceted_in_step) }
}

/// One note about the materials in a batch of exported files.
///
/// # Safety
///
/// Both ranges must be valid for reads of their given lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_material_note(id: u32, is_scene: u32, part_ptr: *const u8, part_len: usize, paths_ptr: *const u8, paths_len: usize) -> u32 {
    // SAFETY: The caller guarantees both ranges.
    unsafe { file_note(id, is_scene, (part_ptr, part_len), (paths_ptr, paths_len), alchemesh_app::material_note) }
}

/// The material note for a scene exported without the named parts or copies.
///
/// # Safety
///
/// Both ranges must be valid for reads of their given lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_material_note_without(id: u32, paths_ptr: *const u8, paths_len: usize, names_ptr: *const u8, names_len: usize) -> u32 {
    // SAFETY: The caller guarantees both ranges.
    let paths = unsafe { read_utf8(paths_ptr, paths_len) };
    // SAFETY: As above.
    let names = unsafe { read_utf8(names_ptr, names_len) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let told = paths.and_then(|paths| {
            let paths: Vec<String> = serde_json::from_str(&paths).map_err(|e| e.to_string())?;
            let files = alchemesh_app::material_files(&paths);
            s.of_parts(id, names, |scene, without| Ok(files.note(scene, Selection::Scene, without)))
        });
        match told {
            Ok(sentence) => s.set_ok_str(sentence.unwrap_or_default()),
            Err(e) => s.set_err(e),
        }
    })
}

unsafe fn file_note(id: u32, is_scene: u32, part: (*const u8, usize), list: (*const u8, usize), note: fn(&Scene, Selection<'_>, &[String]) -> Option<String>) -> u32 {
    // SAFETY: The caller guarantees the part name range.
    let part = unsafe { read_utf8(part.0, part.1) };
    // SAFETY: The caller guarantees the list range.
    let names = unsafe { read_utf8(list.0, list.1) };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let told = part.and_then(|part| {
            let what = if is_scene != 0 { Selection::Scene } else { Selection::Part(Some(part.as_str()).filter(|name| !name.is_empty())) };
            s.of_parts(id, names, |scene, names| Ok(note(scene, what, names)))
        });
        match told {
            Ok(sentence) => s.set_ok_str(sentence.unwrap_or_default()),
            Err(e) => s.set_err(e),
        }
    })
}

/// Render a named view (`quad|front|back|right|left|top|iso`) of a part directly to PNG bytes.
///
/// # Safety
///
/// When non-zero, `part_ptr`/`part_len` and `view_ptr`/`view_len` must be valid for reads of
/// their respective byte lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_png_view(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    view_ptr: *const u8,
    view_len: usize,
    size: u32,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    // SAFETY: Caller upholds the `# Safety` contract for `view_ptr`/`view_len`.
    let view = match unsafe { read_utf8(view_ptr, view_len) } {
        Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
        Ok(_) => "quad".to_string(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match render(scene, Selection::Part(part_opt.as_deref()), &Preview { view: &view, ..studio_preview(size) }) {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Render a 2x2 studio quad preview PNG of all named scene parts combined.
#[no_mangle]
pub extern "C" fn alchemesh_session_export_scene_png(id: u32, size: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match render(scene, Selection::Scene, &studio_preview(size)) {
            Ok(bytes) => {
                scene.mark_rendered();
                s.set_ok_bytes(bytes)
            }
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Render a named view (`quad|front|back|right|left|top|iso`) PNG for either a single part or the full scene.
///
/// # Safety
///
/// When non-zero, `part_ptr`/`part_len` and `view_ptr`/`view_len` must be valid for reads of
/// their respective byte lengths.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_view_png(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    size: u32,
    view_ptr: *const u8,
    view_len: usize,
    is_scene: u32,
) -> u32 {
    // SAFETY: The pointers and lengths are forwarded unchanged.
    unsafe {
        alchemesh_session_export_view_png_opts(
            id, part_ptr, part_len, size, view_ptr, view_len, is_scene, 0, 0, 1,
        )
    }
}

/// Render a named PNG with optional transparent background and view annotations.
///
/// Render a named view with explicit background, label, and diagnostic mode (`shaded|section|wire|scale`).
///
/// # Safety
///
/// The pointer and length pairs must be readable as in `alchemesh_session_export_view_png`.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_view_png_mode(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    size: u32,
    view_ptr: *const u8,
    view_len: usize,
    mode_ptr: *const u8,
    mode_len: usize,
    is_scene: u32,
    transparent: u32,
    hide_labels: u32,
    mark_rendered: u32,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for pointer/length pairs.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    if is_scene != 0 && part_opt.is_some() {
        return STATE.with(|st| {
            st.borrow_mut()
                .set_err("Choose 'part' or 'scene=true' for export, not both")
        });
    }
    // SAFETY: Caller upholds the `# Safety` contract for pointer/length pairs.
    let view = match unsafe { read_utf8(view_ptr, view_len) } {
        Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
        Ok(_) => "quad".to_string(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    // SAFETY: Caller upholds the `# Safety` contract for pointer/length pairs.
    let mode_raw = match unsafe { read_utf8(mode_ptr, mode_len) } {
        Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
        Ok(_) => "shaded".to_string(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    let mode = match alchemesh_core::RenderMode::parse(&mode_raw) {
        Ok(m) => m,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let what = if is_scene != 0 { Selection::Scene } else { Selection::Part(part_opt.as_deref()) };
        let options = PreviewOptions {
            transparent: transparent != 0,
            hide_labels: hide_labels != 0,
            mode,
            ..Default::default()
        };
        match render(scene, what, &Preview { view: &view, options, ..studio_preview(size) }) {
            Ok(bytes) => {
                if mark_rendered != 0 {
                    scene.mark_rendered();
                }
                s.set_ok_bytes(bytes)
            }
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// # Safety
///
/// The pointer and length pairs must be readable as in `alchemesh_session_export_view_png`.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_view_png_opts(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    size: u32,
    view_ptr: *const u8,
    view_len: usize,
    is_scene: u32,
    transparent: u32,
    hide_labels: u32,
    mark_rendered: u32,
) -> u32 {
    // SAFETY: The pointers and lengths are forwarded unchanged; the empty mode is the shaded one.
    unsafe {
        alchemesh_session_export_view_png_mode(
            id, part_ptr, part_len, size, view_ptr, view_len, std::ptr::null(), 0,
            is_scene, transparent, hide_labels, mark_rendered,
        )
    }
}

/// Render a named view (`quad|front|back|right|left|top|iso`) of all named scene parts combined.
///
/// # Safety
///
/// When `view_len > 0`, `view_ptr` must be valid for reads of `view_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_scene_png_view(
    id: u32,
    view_ptr: *const u8,
    view_len: usize,
    size: u32,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `view_ptr`/`view_len`.
    let view = match unsafe { read_utf8(view_ptr, view_len) } {
        Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
        Ok(_) => "quad".to_string(),
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match render(scene, Selection::Scene, &Preview { view: &view, ..studio_preview(size) }) {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Record that the current scene revision has been visually rendered (e.g. after writing a PNG to disk).
#[no_mangle]
pub extern "C" fn alchemesh_session_mark_rendered(id: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        scene.mark_rendered();
        s.set_ok_str("OK")
    })
}

/// Render a 1200x900 dimensioned engineering SVG blueprint of all named scene parts combined.
#[no_mangle]
pub extern "C" fn alchemesh_session_export_scene_svg(id: u32) -> u32 {
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene_mut(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match scene.posed().export_blueprint_svg_scene_string() {
            Ok(svg) => {
                scene.mark_exported();
                s.set_ok_str(svg)
            }
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Return JSON invariants for the current (or named) part — useful for MCP `export` summaries.
///
/// # Safety
///
/// When `part_len > 0`, `part_ptr` must be valid for reads of `part_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_invariants(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let mesh = match scene.merged_mesh(part_opt.as_deref()) {
            Ok(m) => m,
            Err(e) => return s.set_err(e.to_string()),
        };
        let inv = MeshInvariants::compute(&mesh);
        let payload = serde_json::to_string(&inv)
            .unwrap_or_else(|e| json!({ "error": e.to_string() }).to_string());
        s.set_ok_str(payload)
    })
}

/// Compile (lazily cached) geometric features for the current or named part.
///
/// # Safety
///
/// When `part_len > 0`, `part_ptr` must be valid for reads of `part_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_features(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        match scene.features_owned(part_opt.as_deref()) {
            Ok((name, feats)) => {
                let text = feats.summary(&name, scene.unit);
                let payload = json!({
                    "part": name,
                    "unit": scene.unit.symbol(),
                    "text": text,
                    "features": feats,
                })
                .to_string();
                s.set_ok_str(payload)
            }
            Err(e) => s.set_err(e.to_string()),
        }
    })
}

/// Export the current or named part as one exact-size indexed-triangles buffer (`[nv: u32, ni: u32,
/// positions: f32[nv*3], indices: u32[ni]]`) for WebGL/WebGPU viewers (#820). When `normalize != 0`,
/// positions are centered and scaled into the unit box in `f64` before narrowing to `f32`.
///
/// # Safety
///
/// When `part_len > 0`, `part_ptr` must be valid for reads of `part_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_export_indexed_triangles(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    normalize: u32,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let mesh = match scene.merged_mesh(part_opt.as_deref()) {
            Ok(m) => m,
            Err(e) => return s.set_err(e.to_string()),
        };
        let res = if normalize != 0 {
            let bb = mesh.aabb();
            let sz = bb.size();
            let ext = sz.x.max(sz.y).max(sz.z);
            let (center, inv) = if ext.is_finite() && ext > 0.0 {
                (bb.center(), 1.0 / ext)
            } else {
                (alchemesh_core::math::Vec3::ZERO, 1.0)
            };
            alchemesh_core::export::write_indexed_triangles_bytes(&mesh, |p| (p - center) * inv)
        } else {
            alchemesh_core::export::write_indexed_triangles_bytes(&mesh, |p| p)
        };
        match res {
            Ok(bytes) => s.set_ok_bytes(bytes),
            Err(e) => s.set_err(e),
        }
    })
}

/// Check a caller-supplied flat `u32` buffer of `(face_a, face_b)` pairs with the exact
/// self-intersection predicate (`1` = intersection proven, `0` = none in listed pairs, #828).
///
/// # Safety
///
/// When `part_len > 0`, `part_ptr` must be valid for reads of `part_len` bytes. When
/// `pair_count > 0`, `pairs_ptr` must be valid for reads of `pair_count * 2` `u32` values.
#[no_mangle]
pub unsafe extern "C" fn alchemesh_session_face_pairs_self_intersect(
    id: u32,
    part_ptr: *const u8,
    part_len: usize,
    pairs_ptr: *const u32,
    pair_count: usize,
) -> u32 {
    // SAFETY: Caller upholds the `# Safety` contract for `part_ptr`/`part_len`.
    let part_opt = match unsafe { read_utf8(part_ptr, part_len) } {
        Ok(s) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => return STATE.with(|st| st.borrow_mut().set_err(e)),
    };
    let pairs: Vec<(usize, usize)> = if pair_count == 0 {
        Vec::new()
    } else if pairs_ptr.is_null() {
        return STATE.with(|st| st.borrow_mut().set_err("null pairs pointer".to_string()));
    } else {
        // SAFETY: Caller upholds `pairs_ptr` validity for `pair_count * 2` `u32` elements.
        let raw = unsafe { std::slice::from_raw_parts(pairs_ptr, pair_count * 2) };
        raw.chunks_exact(2)
            .map(|c| (c[0] as usize, c[1] as usize))
            .collect()
    };
    STATE.with(|st| {
        let mut s = st.borrow_mut();
        let Some(scene) = s.scene(id) else {
            return s.set_err(format!("invalid session id {id}"));
        };
        let mesh = match scene.merged_mesh(part_opt.as_deref()) {
            Ok(m) => m,
            Err(e) => return s.set_err(e.to_string()),
        };
        let hit = alchemesh_core::boolean::face_pairs_self_intersect(&mesh, &pairs);
        s.set_ok_str(if hit { "true" } else { "false" })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_utf8_rejects_null_pointer_with_nonzero_len() {
        // SAFETY: Passing a null pointer is explicitly handled by `read_utf8`'s null check.
        let err = unsafe { read_utf8(std::ptr::null(), 4) }.unwrap_err();
        assert!(err.contains("null pointer"), "{err}");
    }

    #[test]
    fn read_utf8_and_bytes_accept_zero_len() {
        // SAFETY: Zero length never dereferences the pointer.
        assert_eq!(unsafe { read_utf8(std::ptr::null(), 0) }.unwrap(), "");
        // SAFETY: Zero length never dereferences the pointer.
        assert!(unsafe { read_bytes(std::ptr::null(), 0) }.unwrap().is_empty());
    }
}
