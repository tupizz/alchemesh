//! The table of file formats. Every list of extensions and every choice of a reader or writer in
//! this crate comes from here.
//!
//! To add a format, put its reader, its writer and its [`FormatPlugin`] row in a file of its own in
//! this folder, declare the file in `mod.rs`, and add one line to `format_table!` below.

use super::{
    glb_to_gltf_bytes, obj_left_out, ply_left_out, read_3mf, read_amf, read_dae, read_dxf,
    read_fbx, read_obj_parts_with_warnings, read_ply_bytes, read_svg, read_usda, read_usdz, read_vox,
    read_wrl, read_x3d, write_amf_bytes_with_unit,
    write_dae_bytes_with_unit, write_dxf_mesh_bytes, write_dxf_section_bytes,
    write_ply_ascii_bytes, write_ply_bytes, write_scene_amf_bytes_with_unit,
    write_scene_dae_bytes_with_unit, write_scene_usda_bytes_with_unit,
    write_scene_usdz_bytes_with_unit, write_scene_wrl_bytes, write_scene_x3d_bytes,
    write_stl_ascii_bytes, write_svg_section_bytes, write_usda_bytes_with_unit,
    write_usdz_bytes_with_unit, write_vox_bytes, write_wrl_bytes, write_x3d_bytes, NamedParts,
};
use crate::convert::{transform_mesh_verts, yup_to_zup, zup_to_yup, ConvertOptions, Encoding};
use crate::export::{
    write_3mf_bytes_with_unit, write_grouped_scene_step_bytes_with_unit, write_named_glb_bytes,
    write_obj_bytes, write_scene_3mf_bytes_with_unit, write_scene_obj_bytes,
    write_step_bytes_with_unit, write_stl_binary_bytes,
};
use crate::export_opts::{
    smoothed_for_export, write_glb_bytes_opts_named, write_obj_bytes_with_settings, GlbOptions,
};
use crate::import::{
    Folder,
    detect_obj_yup_header, obj_maker_with_y_up, read_glb_geometry, read_gltf_geometry, read_obj_mesh, read_stl_bytes, stl_left_out,
    GlbImportWarnings,
};
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::render::{
    render_blueprint_pdf_bytes_with_options, render_blueprint_svg_string_with_unit,
    render_quad_png_bytes, BlueprintOptions,
};
use crate::scene::{Scene, SceneError};
use crate::units::Unit;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::path::Path;

type Read = fn(&ReadInput) -> Result<Loaded, String>;
type WritePart = fn(&PartInput) -> Result<Vec<u8>, String>;
type WriteScene = fn(&SceneInput) -> Result<Vec<u8>, SceneError>;
type FileToGlb = fn(&Path) -> Result<Vec<u8>, String>;
type GlbToFile = fn(&[u8], &Path) -> Result<(), String>;

/// One file format. An empty column means that the format cannot do it.
pub(crate) struct FormatPlugin {
    /// File extensions without the dot, the canonical one first.
    pub names: &'static [&'static str],
    /// Other spellings that every command accepts. No list shows them.
    pub aliases: &'static [&'static str],
    /// Media type for HTTP, from the IANA registry when the format has an entry there.
    pub mime: &'static str,
    /// Coordinates are Y-up unless the caller asks for something else.
    pub yup: bool,
    /// Writing a scene keeps its parts apart.
    pub many_parts: bool,
    /// Call it through [`FormatPlugin::load`], which applies the axis that the caller asks for.
    pub read: Option<Read>,
    pub write_part: Option<WritePart>,
    pub write_scene: Option<WriteScene>,
    pub blender: Option<Blender>,
}

/// How a format goes through a local Blender, which exchanges `.glb` with us.
pub(crate) struct Blender {
    pub read: Option<FileToGlb>,
    pub write: GlbToFile,
}

/// What a reader receives.
pub(crate) struct ReadInput<'a> {
    pub bytes: &'a [u8],
    /// Folder that relative references inside the file start from.
    pub folder: Option<Folder<'a>>,
    /// Part name for a file that stores none.
    pub name: &'a str,
    /// Keep the parts of the file apart.
    pub split: bool,
    /// Axis asked for by the caller, which wins over what the file says. A reader may ignore it,
    /// because [`FormatPlugin::load`] corrects the result from [`Loaded::yup`].
    pub yup: Option<bool>,
    /// Thickness given to a 2D drawing, in the unit of the file.
    pub extrude_depth: f64,
    /// Whether a drawing keeps its colors, each in its place. Only for `.svg`. `None` keeps what older versions made.
    pub colors: Option<bool>,
}

/// What a reader returns: Z-up geometry in the units of the file.
pub(crate) struct Loaded {
    /// Name, group path and mesh of each part.
    pub parts: Vec<(String, String, PolyMesh)>,
    /// Unit the file declares.
    pub unit: Option<Unit>,
    /// Whether the reader took the coordinates of the file as Y-up.
    pub yup: bool,
    pub warnings: GlbImportWarnings,
}

/// The answer of every format to geometry without faces.
pub(crate) const NO_FACES: &str = "nothing to export: the geometry has no faces";

/// What a single-part writer receives. It always has faces.
pub(crate) struct PartInput<'a> {
    pub mesh: &'a PolyMesh,
    /// `None` uses the default name of the format.
    pub name: Option<&'a str>,
    pub unit: Unit,
    /// Pivot, smoothing and axis for glTF, and smoothing for OBJ. `None` writes the mesh as it is.
    pub options: Option<&'a GlbOptions>,
}

/// What a scene writer receives. At least one part has faces.
pub(crate) struct SceneInput<'a> {
    pub scene: &'a Scene,
    pub yup: bool,
    pub options: &'a ConvertOptions,
}

impl FormatPlugin {
    /// Read a file on the axis that the caller asks for, or on the axis of the file.
    /// `None` when the format has no reader.
    pub fn load(&self, input: &ReadInput) -> Option<Result<Loaded, String>> {
        let read = self.read?;
        Some(read(input).map(|loaded| loaded.on_axis(input.yup)))
    }
}

impl Loaded {
    /// Turn the parts when the reader took the file for the other axis.
    fn on_axis(mut self, yup: Option<bool>) -> Self {
        let Some(yup) = yup.filter(|yup| *yup != self.yup) else {
            return self;
        };
        let turn = if yup { yup_to_zup } else { zup_to_yup };
        for (_, _, mesh) in &mut self.parts {
            transform_mesh_verts(mesh, turn);
        }
        self.yup = yup;
        self
    }

    pub(super) fn one(input: &ReadInput, mesh: PolyMesh) -> Self {
        Self::named(vec![(input.name.to_string(), mesh)], None, false)
    }

    pub(super) fn named(parts: NamedParts, unit: Option<Unit>, yup: bool) -> Self {
        Self {
            parts: parts
                .into_iter()
                .map(|(name, mesh)| (name, String::new(), mesh))
                .collect(),
            unit,
            yup,
            warnings: GlbImportWarnings::default(),
        }
    }

    /// Say what the reader left out of the file.
    pub(super) fn without(mut self, left_out: GlbImportWarnings) -> Self {
        self.warnings = left_out;
        self
    }

    /// All parts as one mesh.
    pub fn into_mesh(self) -> Result<PolyMesh, String> {
        let mut meshes = self.parts.into_iter().map(|(_, _, mesh)| mesh);
        let mut merged = meshes.next().ok_or("file contained no meshes")?;
        for mesh in meshes {
            merged.append_mesh(&mesh);
        }
        Ok(merged)
    }
}

impl<'a> PartInput<'a> {
    pub fn new(
        mesh: &'a PolyMesh,
        name: Option<&'a str>,
        unit: Unit,
        options: Option<&'a GlbOptions>,
    ) -> Result<Self, String> {
        if mesh.faces.is_empty() {
            return Err(NO_FACES.into());
        }
        Ok(Self {
            mesh,
            name,
            unit,
            options,
        })
    }
}

impl<'a> SceneInput<'a> {
    pub fn new(
        scene: &'a Scene,
        yup: bool,
        options: &'a ConvertOptions,
    ) -> Result<Self, SceneError> {
        scene.require_faces()?;
        Ok(Self {
            scene,
            yup,
            options,
        })
    }

    /// The scene in the axis asked for, for formats that write coordinates as they are.
    pub(super) fn turned(&self) -> Cow<'_, Scene> {
        if !self.yup {
            return Cow::Borrowed(self.scene);
        }
        let mut turned = self.scene.map_world_vertices(|v| Vec3::new(v.x, v.z, -v.y));
        turned.export_settings = self.scene.export_settings;
        Cow::Owned(turned)
    }
}

/// Write every part of the scene, in world coordinates.
pub(super) fn write_parts(
    scene: &Scene,
    write: impl Fn(&[(&str, &PolyMesh)]) -> Result<Vec<u8>, String>,
) -> Result<Vec<u8>, SceneError> {
    let parts = scene.collect_scene_meshes()?;
    let refs: Vec<(&str, &PolyMesh)> = parts
        .iter()
        .map(|(name, mesh)| (name.as_str(), mesh.as_ref()))
        .collect();
    write(&refs).map_err(SceneError::OpFailed)
}

/// Write the whole scene as one mesh.
pub(super) fn write_merged(
    scene: &Scene,
    write: impl Fn(&PolyMesh) -> Result<Vec<u8>, String>,
) -> Result<Vec<u8>, SceneError> {
    write(&scene.merged_scene_mesh()?).map_err(SceneError::OpFailed)
}

/// Declares [`Format`] and the table behind it, one format per line, in the order that lists show.
macro_rules! format_table {
    ($($(#[$attr:meta])* $variant:ident = $row:expr,)+) => {
        /// Supported 3D mesh, CAD, voxel, 2D vector, blueprint, and preview formats.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        #[serde(rename_all = "lowercase")]
        #[non_exhaustive]
        pub enum Format {
            $($(#[$attr])* $variant,)+
        }

        impl Format {
            /// Every format, including those that this build target cannot read or write.
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];
        }

        const TABLE: &[FormatPlugin] = &[$($row),+];
    };
}

format_table! {
    Glb = GLB,
    Gltf = GLTF,
    Obj = OBJ,
    Stl = STL,
    #[serde(rename = "3mf")]
    ThreeMf = THREE_MF,
    Ply = PLY,
    Off = super::off::PLUGIN,
    Usda = USDA,
    Usdz = USDZ,
    Dae = DAE,
    Amf = AMF,
    X3d = X3D,
    Wrl = WRL,
    Blend = BLEND,
    Fbx = FBX,
    Vox = VOX,
    Dxf = DXF,
    Pdf = PDF,
    Step = STEP,
    Svg = SVG,
    Png = PNG,
}

impl Format {
    pub(crate) const fn plugin(self) -> &'static FormatPlugin {
        &TABLE[self as usize]
    }

    /// The extensions that lists show, the canonical one first.
    pub const fn extensions(self) -> &'static [&'static str] {
        self.plugin().names
    }

    /// Every spelling that [`Format::from_extension`] accepts, the canonical one first.
    pub fn names(self) -> impl Iterator<Item = &'static str> {
        let plugin = self.plugin();
        plugin.names.iter().chain(plugin.aliases).copied()
    }

    /// The format of the extension `ext`, given with or without the dot in any case.
    pub(crate) fn find(ext: &str) -> Option<Self> {
        let ext = ext.trim_start_matches('.').to_lowercase();
        let named = |format: &Self| format.names().any(|name| name == ext);
        Self::ALL.iter().copied().find(named)
    }
}

/// The lists of extensions that the crate shows and checks.
#[derive(Clone, Copy)]
pub(crate) enum List {
    /// Inputs of `load()` from bytes.
    Read,
    /// Inputs of `convert`.
    ConvertInput,
    /// Outputs of `convert`.
    ConvertOutput,
    /// Outputs of a single part, in memory and to a file.
    Part,
    PartFile,
    /// Outputs of a whole scene, in memory and to a file.
    Scene,
    SceneFile,
}

impl List {
    /// Whether the list has `format` in the pass over direct formats or in the pass over Blender's.
    const fn has(self, format: &FormatPlugin, through_blender: bool) -> bool {
        match (self, &format.blender, through_blender) {
            (Self::Read | Self::ConvertInput, _, false) => format.read.is_some(),
            (Self::ConvertOutput | Self::Scene | Self::SceneFile, _, false) => {
                format.write_scene.is_some()
            }
            (Self::Part | Self::PartFile, _, false) => format.write_part.is_some(),
            (Self::ConvertInput, Some(blender), true) => blender.read.is_some(),
            (Self::ConvertOutput | Self::PartFile | Self::SceneFile, Some(_), true) => true,
            _ => false,
        }
    }

    pub const fn contains(self, format: Format) -> bool {
        self.has(format.plugin(), false) || self.has(format.plugin(), true)
    }

    pub const fn len(self) -> usize {
        self.fill([""; 64]).1
    }

    /// The names in table order, with the formats that need Blender at the end.
    pub const fn names<const N: usize>(self) -> [&'static str; N] {
        self.fill([""; N]).0
    }

    const fn fill<const N: usize>(self, mut out: [&'static str; N]) -> ([&'static str; N], usize) {
        let mut len = 0;
        let mut pass = 0;
        while pass < 2 {
            let mut row = 0;
            while row < TABLE.len() {
                let mut name = 0;
                while self.has(&TABLE[row], pass == 1) && name < TABLE[row].names.len() {
                    out[len] = TABLE[row].names[name];
                    len += 1;
                    name += 1;
                }
                row += 1;
            }
            pass += 1;
        }
        (out, len)
    }
}

/// A row starts from here and names only what the format can do.
pub(super) const NOTHING: FormatPlugin = FormatPlugin {
    names: &[],
    aliases: &[],
    mime: "application/octet-stream",
    yup: false,
    many_parts: false,
    read: None,
    write_part: None,
    write_scene: None,
    blender: None,
};

const GLB: FormatPlugin = FormatPlugin {
    names: &["glb"],
    mime: "model/gltf-binary",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        read_gltf_family(input, |split, warnings| {
            read_glb_geometry(input.bytes, input.yup, split, None, warnings)
        })
    }),
    write_part: Some(write_glb_part),
    write_scene: Some(write_glb_scene),
    ..NOTHING
};

const GLTF: FormatPlugin = FormatPlugin {
    names: &["gltf"],
    mime: "model/gltf+json",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        read_gltf_family(input, |split, warnings| {
            read_gltf_geometry(
                input.bytes,
                input.folder,
                input.yup,
                split,
                None,
                warnings,
            )
        })
    }),
    write_part: Some(|input| glb_to_gltf_bytes(&write_glb_part(input)?)),
    write_scene: Some(|input| {
        glb_to_gltf_bytes(&write_glb_scene(input)?).map_err(SceneError::OpFailed)
    }),
    ..NOTHING
};

/// Read a glTF scene as parts when asked, or as one mesh when it cannot be split.
fn read_gltf_family(
    input: &ReadInput,
    read: impl Fn(bool, &mut GlbImportWarnings) -> Result<Vec<(String, String, PolyMesh)>, String>,
) -> Result<Loaded, String> {
    let mut warnings = GlbImportWarnings::default();
    let mut parts = read(input.split, &mut warnings);
    if parts.is_err() && input.split {
        warnings = GlbImportWarnings::default();
        parts = read(false, &mut warnings);
    }
    Ok(Loaded {
        parts: parts?,
        unit: Some(Unit::Meter),
        yup: input.yup.unwrap_or(true),
        warnings,
    })
}

pub(crate) fn write_glb_part(input: &PartInput) -> Result<Vec<u8>, String> {
    let name = input.name.unwrap_or("alchemesh_mesh");
    match input.options {
        Some(options) => write_glb_bytes_opts_named(input.mesh, options, name),
        None => write_named_glb_bytes(input.mesh, true, input.unit, name),
    }
}

pub(crate) fn write_glb_scene(input: &SceneInput) -> Result<Vec<u8>, SceneError> {
    input.scene.export_scene_glb_bytes(input.yup)
}

const OBJ: FormatPlugin = FormatPlugin {
    names: &["obj"],
    mime: "text/plain; charset=utf-8",
    many_parts: true,
    read: Some(|input| {
        let text = std::str::from_utf8(input.bytes).unwrap_or_default();
        let known = input.yup.or_else(|| detect_obj_yup_header(text));
        let yup = known.unwrap_or(false);
        let mut left_out = GlbImportWarnings::of("OBJ");
        let parts = if input.split {
            read_obj_parts_with_warnings(input.bytes, Some(yup), &mut left_out)?
        } else {
            let mesh = read_obj_mesh(input.bytes, Some(yup), &mut left_out)?;
            vec![(input.name.to_string(), mesh)]
        };
        obj_left_out(input.bytes, &mut left_out);
        if let (None, Some(maker)) = (known, obj_maker_with_y_up(text)) {
            left_out.note(&format!(
                "read as Z up, and {maker} usually writes Y up. If it lies down, set yup=true \
                 (convert: --from-up y). yup=false keeps it so"
            ));
        }
        Ok(Loaded::named(parts, None, yup).without(left_out))
    }),
    write_part: Some(|input| match input.options {
        Some(options) => write_obj_bytes_with_settings(input.mesh, false, &options.settings),
        None => write_obj_bytes(input.mesh),
    }),
    write_scene: Some(|input| {
        let scene = input.turned();
        let parts: Vec<(String, Cow<PolyMesh>)> = scene
            .collect_scene_meshes()?
            .into_iter()
            .map(|(name, mesh)| (name, smoothed_for_export(mesh, &scene.export_settings)))
            .collect();
        let refs: Vec<(&str, &PolyMesh)> = parts
            .iter()
            .map(|(name, mesh)| (name.as_str(), mesh.as_ref()))
            .collect();
        write_scene_obj_bytes(&refs).map_err(SceneError::OpFailed)
    }),
    ..NOTHING
};

const STL: FormatPlugin = FormatPlugin {
    names: &["stl"],
    mime: "model/stl",
    read: Some(|input| {
        let mesh = read_stl_bytes(input.bytes)?;
        let mut left_out = GlbImportWarnings::of("STL");
        stl_left_out(input.bytes, &mut left_out);
        Ok(Loaded::one(input, mesh).without(left_out))
    }),
    write_part: Some(|input| write_stl_binary_bytes(input.mesh)),
    write_scene: Some(|input| {
        let scene = input.turned();
        write_merged(&scene, |mesh| match input.options.encoding {
            Encoding::Ascii => {
                write_stl_ascii_bytes(mesh, scene.last_part_name().unwrap_or("alchemesh"))
            }
            Encoding::Auto | Encoding::Binary => write_stl_binary_bytes(mesh),
        })
    }),
    ..NOTHING
};

const THREE_MF: FormatPlugin = FormatPlugin {
    names: &["3mf"],
    mime: "model/3mf",
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("3MF");
        let (unit, parts) = read_3mf(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), false).without(left_out))
    }),
    write_part: Some(|input| write_3mf_bytes_with_unit(input.mesh, input.unit)),
    write_scene: Some(|input| {
        write_parts(&input.turned(), |parts| {
            write_scene_3mf_bytes_with_unit(parts, input.scene.unit)
        })
    }),
    ..NOTHING
};

const PLY: FormatPlugin = FormatPlugin {
    names: &["ply"],
    read: Some(|input| {
        let mesh = read_ply_bytes(input.bytes)?;
        let mut left_out = GlbImportWarnings::of("PLY");
        ply_left_out(input.bytes, &mut left_out);
        Ok(Loaded::one(input, mesh).without(left_out))
    }),
    write_part: Some(|input| write_ply_bytes(input.mesh)),
    write_scene: Some(|input| {
        write_merged(&input.turned(), |mesh| match input.options.encoding {
            Encoding::Ascii => write_ply_ascii_bytes(mesh),
            Encoding::Auto | Encoding::Binary => write_ply_bytes(mesh),
        })
    }),
    ..NOTHING
};

const USDA: FormatPlugin = FormatPlugin {
    names: &["usda"],
    mime: "model/vnd.usda",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("USDA");
        let (unit, file_yup, parts) = read_usda(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), file_yup).without(left_out))
    }),
    write_part: Some(|input| write_usda_bytes_with_unit(input.mesh, input.unit, true)),
    write_scene: Some(|input| {
        write_parts(input.scene, |parts| {
            write_scene_usda_bytes_with_unit(parts, input.scene.unit, input.yup)
        })
    }),
    ..NOTHING
};

const USDZ: FormatPlugin = FormatPlugin {
    names: &["usdz"],
    mime: "model/vnd.usdz+zip",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("USDZ");
        let (unit, file_yup, parts) = read_usdz(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), file_yup).without(left_out))
    }),
    write_part: Some(|input| write_usdz_bytes_with_unit(input.mesh, input.unit, true)),
    write_scene: Some(|input| {
        write_parts(input.scene, |parts| {
            write_scene_usdz_bytes_with_unit(parts, input.scene.unit, input.yup)
        })
    }),
    ..NOTHING
};

const DAE: FormatPlugin = FormatPlugin {
    names: &["dae"],
    mime: "model/vnd.collada+xml",
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("DAE");
        let (unit, file_yup, parts) = read_dae(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), file_yup).without(left_out))
    }),
    write_part: Some(|input| write_dae_bytes_with_unit(input.mesh, input.unit, false)),
    write_scene: Some(|input| {
        write_parts(input.scene, |parts| {
            write_scene_dae_bytes_with_unit(parts, input.scene.unit, input.yup)
        })
    }),
    ..NOTHING
};

const AMF: FormatPlugin = FormatPlugin {
    names: &["amf"],
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("AMF");
        let (unit, parts) = read_amf(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), false).without(left_out))
    }),
    write_part: Some(|input| write_amf_bytes_with_unit(input.mesh, input.unit)),
    write_scene: Some(|input| {
        write_parts(&input.turned(), |parts| {
            write_scene_amf_bytes_with_unit(parts, input.scene.unit)
        })
    }),
    ..NOTHING
};

const X3D: FormatPlugin = FormatPlugin {
    names: &["x3d"],
    mime: "model/x3d+xml",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        let yup = input.yup.unwrap_or(true);
        let mut left_out = GlbImportWarnings::of("X3D");
        let parts = read_x3d(input.bytes, yup, &mut left_out)?;
        Ok(Loaded::named(parts, None, yup).without(left_out))
    }),
    write_part: Some(|input| write_x3d_bytes(input.mesh, true)),
    write_scene: Some(|input| {
        write_parts(input.scene, |parts| write_scene_x3d_bytes(parts, input.yup))
    }),
    ..NOTHING
};

const WRL: FormatPlugin = FormatPlugin {
    names: &["wrl"],
    aliases: &["vrml"],
    mime: "model/vrml",
    yup: true,
    many_parts: true,
    read: Some(|input| {
        let yup = input.yup.unwrap_or(true);
        let mut left_out = GlbImportWarnings::of("WRL");
        let parts = read_wrl(input.bytes, yup, &mut left_out)?;
        Ok(Loaded::named(parts, None, yup).without(left_out))
    }),
    write_part: Some(|input| write_wrl_bytes(input.mesh, true)),
    write_scene: Some(|input| {
        write_parts(input.scene, |parts| write_scene_wrl_bytes(parts, input.yup))
    }),
    ..NOTHING
};

const BLEND: FormatPlugin = FormatPlugin {
    names: &["blend"],
    yup: true,
    many_parts: true,
    #[cfg(not(target_arch = "wasm32"))]
    blender: Some(Blender {
        read: Some(crate::export::read_blend_to_glb_bytes),
        write: crate::export::write_blend_from_glb_bytes,
    }),
    ..NOTHING
};

const FBX: FormatPlugin = FormatPlugin {
    names: &["fbx"],
    yup: true,
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("FBX");
        let (unit, file_yup, parts) = read_fbx(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, Some(unit), file_yup).without(left_out))
    }),
    #[cfg(not(target_arch = "wasm32"))]
    blender: Some(Blender {
        read: None,
        write: crate::export::write_fbx_from_glb_bytes,
    }),
    ..NOTHING
};

const VOX: FormatPlugin = FormatPlugin {
    names: &["vox"],
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("VOX");
        let parts = read_vox(input.bytes, &mut left_out)?;
        Ok(Loaded::named(parts, None, false).without(left_out))
    }),
    write_part: Some(|input| write_vox_bytes(input.mesh, 32)),
    write_scene: Some(|input| {
        write_merged(&input.turned(), |mesh| {
            write_vox_bytes(mesh, input.options.voxel_res)
        })
    }),
    ..NOTHING
};

const DXF: FormatPlugin = FormatPlugin {
    names: &["dxf"],
    mime: "image/vnd.dxf",
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("DXF");
        let (unit, mesh) = read_dxf(input.bytes, input.extrude_depth, &mut left_out)?;
        Ok(Loaded { unit, ..Loaded::one(input, mesh) }.without(left_out))
    }),
    write_part: Some(|input| write_dxf_mesh_bytes(&[(input.name.unwrap_or("mesh"), input.mesh)])),
    write_scene: Some(|input| match input.options.section_z {
        Some(z) => write_merged(input.scene, |mesh| write_dxf_section_bytes(mesh, z)),
        None => write_parts(&input.turned(), write_dxf_mesh_bytes),
    }),
    ..NOTHING
};

/// The drawing that `--draw` makes, on an A4 page.
const PDF: FormatPlugin = FormatPlugin {
    names: &["pdf"],
    mime: "application/pdf",
    many_parts: true,
    write_part: Some(|input| {
        let title = input.name.unwrap_or("alchemesh_part");
        render_blueprint_pdf_bytes_with_options(
            input.mesh,
            title,
            input.unit,
            &BlueprintOptions::default(),
        )
    }),
    write_scene: Some(|input| {
        let scene = input.turned();
        write_merged(&scene, |mesh| {
            render_blueprint_pdf_bytes_with_options(
                mesh,
                "alchemesh_scene",
                scene.unit,
                &BlueprintOptions::default(),
            )
        })
    }),
    ..NOTHING
};

const STEP: FormatPlugin = FormatPlugin {
    names: &["step", "stp"],
    mime: "application/step",
    many_parts: true,
    write_part: Some(|input| write_step_bytes_with_unit(input.mesh, input.unit)),
    write_scene: Some(|input| {
        let scene = input.turned();
        let nodes: Vec<(&str, Option<&str>, Cow<PolyMesh>)> = scene
            .placed_nodes()
            .map(|node| (node.name, node.group, node.world_mesh()))
            .collect();
        let refs: Vec<(&str, Option<&str>, &PolyMesh)> = nodes
            .iter()
            .map(|(name, group, mesh)| (*name, *group, mesh.as_ref()))
            .collect();
        write_grouped_scene_step_bytes_with_unit(&refs, scene.unit).map_err(SceneError::OpFailed)
    }),
    ..NOTHING
};

const SVG: FormatPlugin = FormatPlugin {
    names: &["svg"],
    mime: "image/svg+xml",
    many_parts: true,
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("SVG");
        let (unit, mesh) = read_svg(input.bytes, input.extrude_depth, input.colors, &mut left_out)?;
        Ok(Loaded { unit, ..Loaded::one(input, mesh) }.without(left_out))
    }),
    write_part: Some(|input| {
        let title = input.name.unwrap_or("alchemesh_part");
        render_blueprint_svg_string_with_unit(input.mesh, title, input.unit).map(String::into_bytes)
    }),
    write_scene: Some(|input| match input.options.section_z {
        Some(z) => write_merged(input.scene, |mesh| write_svg_section_bytes(mesh, z)),
        None => input
            .turned()
            .export_blueprint_svg_scene_string()
            .map(String::into_bytes),
    }),
    ..NOTHING
};

const PNG: FormatPlugin = FormatPlugin {
    names: &["png"],
    mime: "image/png",
    many_parts: true,
    write_part: Some(|input| {
        render_quad_png_bytes(input.mesh, ConvertOptions::default().render_size)
    }),
    write_scene: Some(|input| {
        let options = input.options;
        input
            .turned()
            .render_preview_scene_view_bytes(options.render_size, &options.render_view)
    }),
    ..NOTHING
};
