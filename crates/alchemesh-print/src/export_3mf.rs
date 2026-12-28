//! Pure-Rust mm-scaled Deflate `.3mf` (with Bambu/Orca/Prusa slicer metadata and
//! 256x256 studio thumbnail) and mm-scaled faceted AP214 `.step` exporter.

use crate::profiles::{MaterialProfile, PrinterProfile};
use crate::units::scale_mesh_to_mm;
use crate::PrintError;
use alchemesh_core::math::{Aabb, Vec3};
use alchemesh_core::render::render_quad_png_bytes;
use alchemesh_core::{Material, PolyMesh, Scene};
use alchemesh_raster::deflate_raw;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

/// Options controlling `.3mf` export scaling, slicer metadata, and thumbnail embedding.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Export3mfOptions {
    /// Part/model display name used in 3MF object metadata and slicer configs.
    pub part_name: String,
    /// Unit scale factor applied to input coordinates before export (default `1.0` = already mm;
    /// pass `1000.0` or `UnitScale::scale_to_mm` when exporting raw meter-unit meshes).
    pub scale_to_mm: f64,
    /// Optional layer height override in mm (defaults to `printer.default_layer_height_mm`).
    pub layer_height_mm: Option<f64>,
    /// Optional nozzle diameter override in mm (defaults to `printer.default_nozzle_mm`).
    pub nozzle_mm: Option<f64>,
    /// Scene part names that should be tagged as `subtype="modifier_part"` in Bambu/Orca
    /// and `volume_type="ParameterModifier"` in PrusaSlicer.
    pub modifier_parts: Vec<String>,
    /// Whether to render and embed the 256x256 `Metadata/plate_1.png` thumbnail (default `true`).
    pub include_thumbnail: bool,
    /// Optional bed-placement translation `[tx, ty, tz]` in mm written as a 3MF `<item transform="..."/>`
    /// attribute so the exported `.3mf` preserves the exact checked pose (#876).
    #[serde(default)]
    pub build_transform_mm: Option<[f64; 3]>,
}

impl Default for Export3mfOptions {
    fn default() -> Self {
        Self {
            part_name: "alchemesh_part".into(),
            scale_to_mm: 1.0,
            layer_height_mm: None,
            nozzle_mm: None,
            modifier_parts: Vec::new(),
            include_thumbnail: true,
            build_transform_mm: None,
        }
    }
}

// ============================================================================
// Pure-Rust OPC ZIP Writer (CRC-32 + Deflate method = 8)
// ============================================================================

const fn make_crc32_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut crc = i as u32;
        let mut j = 0;
        while j < 8 {
            crc = if (crc & 1) != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
            j += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
}

const CRC32_TABLE: [u32; 256] = make_crc32_table();

fn zip_crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc = (crc >> 8) ^ CRC32_TABLE[((crc ^ u32::from(b)) & 0xFF) as usize];
    }
    !crc
}

fn write_zip(entries: &[(&str, &[u8])]) -> crate::Result<Vec<u8>> {
    if entries.len() > u16::MAX as usize {
        return Err(PrintError::Export(
            "too many ZIP entries for standard 32-bit archive".into(),
        ));
    }

    let mut zip = Vec::with_capacity(entries.iter().map(|(_, d)| d.len() / 2 + 128).sum());
    let mut central = Vec::with_capacity(entries.len() * 96);

    for &(name, data) in entries {
        let nb = name.as_bytes();
        let name_len = u16::try_from(nb.len())
            .map_err(|_| PrintError::Export(format!("ZIP entry name too long: '{name}'")))?;
        let uncomp_len = u32::try_from(data.len())
            .map_err(|_| PrintError::Export(format!("ZIP entry '{name}' exceeds 4 GiB")))?;
        let comp = deflate_raw(data);
        let comp_len = u32::try_from(comp.len())
            .map_err(|_| PrintError::Export(format!("compressed '{name}' exceeds 4 GiB")))?;
        let local_off = u32::try_from(zip.len())
            .map_err(|_| PrintError::Export("ZIP archive exceeds 4 GiB".into()))?;

        let crc = zip_crc32(data);
        let flags: u16 = if name.is_ascii() { 0x0000 } else { 0x0800 };
        let method: u16 = 8; // Deflate
        let dos_time: u16 = 0x0000; // 00:00:00
        let dos_date: u16 = 0x0021; // 1980-01-01 (valid calendar date)

        // Local file header
        zip.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        zip.extend_from_slice(&20u16.to_le_bytes());
        zip.extend_from_slice(&flags.to_le_bytes());
        zip.extend_from_slice(&method.to_le_bytes());
        zip.extend_from_slice(&dos_time.to_le_bytes());
        zip.extend_from_slice(&dos_date.to_le_bytes());
        zip.extend_from_slice(&crc.to_le_bytes());
        zip.extend_from_slice(&comp_len.to_le_bytes());
        zip.extend_from_slice(&uncomp_len.to_le_bytes());
        zip.extend_from_slice(&name_len.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(nb);
        zip.extend_from_slice(&comp);

        // Central directory header
        central.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&flags.to_le_bytes());
        central.extend_from_slice(&method.to_le_bytes());
        central.extend_from_slice(&dos_time.to_le_bytes());
        central.extend_from_slice(&dos_date.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&comp_len.to_le_bytes());
        central.extend_from_slice(&uncomp_len.to_le_bytes());
        central.extend_from_slice(&name_len.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&local_off.to_le_bytes());
        central.extend_from_slice(nb);
    }

    let cd_off = u32::try_from(zip.len())
        .map_err(|_| PrintError::Export("ZIP central directory offset exceeds 4 GiB".into()))?;
    let cd_len = u32::try_from(central.len())
        .map_err(|_| PrintError::Export("ZIP central directory exceeds 4 GiB".into()))?;
    let n_entries = entries.len() as u16;

    zip.extend_from_slice(&central);
    zip.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    zip.extend_from_slice(&n_entries.to_le_bytes());
    zip.extend_from_slice(&n_entries.to_le_bytes());
    zip.extend_from_slice(&cd_len.to_le_bytes());
    zip.extend_from_slice(&cd_off.to_le_bytes());
    zip.extend_from_slice(&0u16.to_le_bytes());
    Ok(zip)
}

// ============================================================================
// 3MF Document & Slicer Metadata Export
// ============================================================================

fn validate_mesh_bounds(mesh: &PolyMesh, label: &str) -> crate::Result<()> {
    if mesh.verts.is_empty() || mesh.faces.is_empty() {
        return Err(PrintError::InvalidMesh(format!(
            "cannot export empty mesh '{label}'"
        )));
    }
    if mesh.verts.iter().any(|v| !v.is_finite()) {
        return Err(PrintError::InvalidMesh(format!(
            "mesh '{label}' contains non-finite vertex coordinates"
        )));
    }
    if mesh
        .faces
        .iter()
        .any(|f| f.verts.iter().any(|&vi| vi >= mesh.verts.len()))
    {
        return Err(PrintError::InvalidMesh(format!(
            "mesh '{label}' contains out-of-bounds vertex index"
        )));
    }
    Ok(())
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

#[inline]
fn rgba_u8(c: [f32; 4]) -> [u8; 4] {
    [
        (c[0].clamp(0.0, 1.0) * 255.0).round() as u8,
        (c[1].clamp(0.0, 1.0) * 255.0).round() as u8,
        (c[2].clamp(0.0, 1.0) * 255.0).round() as u8,
        (c[3].clamp(0.0, 1.0) * 255.0).round() as u8,
    ]
}

struct SubMeshInfo {
    sub_obj_id: usize,
    name: String,
    extruder_1based: usize,
    tri_start: usize,
    tri_end: usize,
    is_modifier: bool,
}

struct AssemblyInfo {
    asm_obj_id: usize,
    part_name: String,
    bbox: Aabb,
    area_mm2: f64,
    submeshes: Vec<SubMeshInfo>,
}

fn export_3mf_parts(
    parts: &[(String, PolyMesh)],
    printer: &PrinterProfile,
    material: &MaterialProfile,
    options: &Export3mfOptions,
) -> crate::Result<Vec<u8>> {
    if parts.is_empty() {
        return Err(PrintError::InvalidMesh(
            "cannot export empty scene to 3MF".into(),
        ));
    }
    for (name, mesh) in parts {
        validate_mesh_bounds(mesh, name)?;
        let area_mm2: f64 = (0..mesh.faces.len()).map(|fi| mesh.face_area(fi)).sum();
        let has_valid_face = (0..mesh.faces.len()).any(|fi| {
            let fnrm = mesh.face_normal(fi);
            fnrm.is_finite() && fnrm.len_sq() >= 0.5 && mesh.face_area(fi).is_finite()
        });
        if !has_valid_face || !area_mm2.is_finite() || area_mm2 <= 0.0 {
            return Err(PrintError::InvalidMesh(format!(
                "mesh '{name}' has no valid finite non-degenerate faces for 3MF export"
            )));
        }
    }

    // Step 1: Global material deduplication across all parts
    let mut global_mats: Vec<(String, [u8; 4])> = Vec::new();
    let mut mat_lookup: HashMap<(String, [u8; 4]), usize> = HashMap::new();
    let mut part_slot_groups: Vec<BTreeMap<usize, Vec<usize>>> = Vec::with_capacity(parts.len());

    let default_rgba = rgba_u8(Material::default().color);
    for (_, mesh) in parts {
        for m in &mesh.materials {
            let key = (m.name.clone(), rgba_u8(m.color));
            if !mat_lookup.contains_key(&key) {
                let s = global_mats.len();
                mat_lookup.insert(key.clone(), s);
                global_mats.push(key);
            }
        }
        let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (fi, f) in mesh.faces.iter().enumerate() {
            let (mname, mrgba) = if mesh.materials.is_empty() {
                (material.id.to_string(), default_rgba)
            } else {
                let idx = (f.mat_id as usize).min(mesh.materials.len() - 1);
                let m = &mesh.materials[idx];
                (m.name.clone(), rgba_u8(m.color))
            };
            let key = (mname, mrgba);
            let slot = if let Some(&s) = mat_lookup.get(&key) {
                s
            } else {
                let s = global_mats.len();
                mat_lookup.insert(key.clone(), s);
                global_mats.push(key);
                s
            };
            groups.entry(slot).or_default().push(fi);
        }
        part_slot_groups.push(groups);
    }

    // Step 2: Build 3D/3dmodel.model XML with <basematerials id="1">, <m:colorgroup id="2">,
    // per-mat_id compacted sub-meshes, and parent assembly <components>.
    let mut model_xml = String::with_capacity(4096);
    model_xml.push_str(
        r#"<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/05"><metadata name="Application">alchemesh-print</metadata><resources>"#,
    );

    model_xml.push_str(r#"<basematerials id="1">"#);
    for (mname, rgba) in &global_mats {
        if rgba[3] == 255 {
            let _ = write!(
                model_xml,
                r##"<base name="{}" displaycolor="#{:02X}{:02X}{:02X}"/>"##,
                xml_escape(mname),
                rgba[0],
                rgba[1],
                rgba[2]
            );
        } else {
            let _ = write!(
                model_xml,
                r##"<base name="{}" displaycolor="#{:02X}{:02X}{:02X}{:02X}"/>"##,
                xml_escape(mname),
                rgba[0],
                rgba[1],
                rgba[2],
                rgba[3]
            );
        }
    }
    model_xml.push_str("</basematerials>");

    model_xml.push_str(r#"<m:colorgroup id="2">"#);
    for (_, rgba) in &global_mats {
        let _ = write!(
            model_xml,
            r##"<m:color color="#{:02X}{:02X}{:02X}{:02X}"/>"##,
            rgba[0], rgba[1], rgba[2], rgba[3]
        );
    }
    model_xml.push_str("</m:colorgroup>");

    let max_slots = usize::from(printer.multi_material_slots.max(1));
    let mut next_obj_id = 3usize;
    let mut assemblies: Vec<AssemblyInfo> = Vec::with_capacity(parts.len());

    for ((part_name, mesh), groups) in parts.iter().zip(part_slot_groups.iter()) {
        let mut submeshes = Vec::new();
        let mut tri_offset = 0usize;
        let is_mod = options.modifier_parts.iter().any(|m| m == part_name);

        for (&slot, face_indices) in groups {
            let mut remap = vec![usize::MAX; mesh.verts.len()];
            let mut sub_verts: Vec<Vec3> = Vec::new();
            let mut sub_tris: Vec<[usize; 3]> = Vec::new();

            for &fi in face_indices {
                for [a, b, c] in mesh.triangulate_face(fi) {
                    let mut map_v = |vi: usize| -> usize {
                        if remap[vi] == usize::MAX {
                            remap[vi] = sub_verts.len();
                            sub_verts.push(mesh.verts[vi]);
                        }
                        remap[vi]
                    };
                    let ra = map_v(a);
                    let rb = map_v(b);
                    let rc = map_v(c);
                    sub_tris.push([ra, rb, rc]);
                }
            }
            if sub_tris.is_empty() {
                continue;
            }

            let sub_obj_id = next_obj_id;
            next_obj_id += 1;

            let _ = write!(
                model_xml,
                r#"<object id="{sub_obj_id}" type="model" pid="1" pindex="{slot}"><mesh><vertices>"#
            );
            for v in &sub_verts {
                let _ = write!(
                    model_xml,
                    r#"<vertex x="{:.6}" y="{:.6}" z="{:.6}"/>"#,
                    v.x, v.y, v.z
                );
            }
            model_xml.push_str("</vertices><triangles>");
            for [a, b, c] in &sub_tris {
                let _ = write!(
                    model_xml,
                    r#"<triangle v1="{a}" v2="{b}" v3="{c}"/>"#
                );
            }
            model_xml.push_str("</triangles></mesh></object>");

            let tri_count = sub_tris.len();
            submeshes.push(SubMeshInfo {
                sub_obj_id,
                name: format!("{part_name}_slot{}", slot + 1),
                extruder_1based: (slot % max_slots) + 1,
                tri_start: tri_offset,
                tri_end: tri_offset + tri_count - 1,
                is_modifier: is_mod,
            });
            tri_offset += tri_count;
        }

        if submeshes.is_empty() {
            return Err(PrintError::Export(format!(
                "part '{part_name}' produced zero triangles for 3MF export"
            )));
        }

        let asm_obj_id = next_obj_id;
        next_obj_id += 1;
        let _ = write!(
            model_xml,
            r#"<object id="{asm_obj_id}" type="model" name="{}"><components>"#,
            xml_escape(part_name)
        );
        for sm in &submeshes {
            let _ = write!(
                model_xml,
                r#"<component objectid="{}"/>"#,
                sm.sub_obj_id
            );
        }
        model_xml.push_str("</components></object>");

        let area_mm2: f64 = (0..mesh.faces.len()).map(|fi| mesh.face_area(fi)).sum();
        assemblies.push(AssemblyInfo {
            asm_obj_id,
            part_name: part_name.clone(),
            bbox: mesh.aabb(),
            area_mm2,
            submeshes,
        });
    }

    let build_shift = options
        .build_transform_mm
        .filter(|t| t[0].abs() + t[1].abs() + t[2].abs() > 1e-9);
    model_xml.push_str("</resources><build>");
    for asm in &assemblies {
        if let Some([tx, ty, tz]) = build_shift {
            let _ = write!(
                model_xml,
                r#"<item objectid="{}" transform="1 0 0 0 1 0 0 0 1 {:.6} {:.6} {:.6}"/>"#,
                asm.asm_obj_id, tx, ty, tz
            );
        } else {
            let _ = write!(model_xml, r#"<item objectid="{}"/>"#, asm.asm_obj_id);
        }
    }
    model_xml.push_str("</build></model>");

    // Step 3: OPC [Content_Types].xml & _rels/.rels
    let content_types = concat!(
        r#"<?xml version="1.0" encoding="UTF-8"?>"#,
        r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">"#,
        r#"<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>"#,
        r#"<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>"#,
        r#"<Default Extension="png" ContentType="image/png"/>"#,
        r#"<Default Extension="config" ContentType="text/plain"/>"#,
        r#"<Default Extension="json" ContentType="application/json"/>"#,
        r#"</Types>"#
    );

    let mut rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>"#,
    );
    if options.include_thumbnail {
        rels.push_str(
            r#"<Relationship Target="/Metadata/plate_1.png" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>"#,
        );
    }
    rels.push_str("</Relationships>");

    // Step 4: Bambu Studio / OrcaSlicer Metadata/model_settings.config
    let mut model_settings = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><config>"#);
    for asm in &assemblies {
        let first_ext = asm.submeshes.first().map_or(1, |s| s.extruder_1based);
        let _ = write!(
            model_settings,
            r#"<object id="{}"><metadata key="name" value="{}"/><metadata key="extruder" value="{}"/>"#,
            asm.asm_obj_id,
            xml_escape(&asm.part_name),
            first_ext
        );
        for sm in &asm.submeshes {
            let subtype = if sm.is_modifier {
                "modifier_part"
            } else {
                "normal_part"
            };
            let _ = write!(
                model_settings,
                r#"<part id="{}" subtype="{subtype}"><metadata key="name" value="{}"/><metadata key="extruder" value="{}"/></part>"#,
                sm.sub_obj_id,
                xml_escape(&sm.name),
                sm.extruder_1based
            );
        }
        model_settings.push_str("</object>");
    }
    model_settings.push_str(
        r#"<plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value=""/>"#,
    );
    for asm in &assemblies {
        let _ = write!(
            model_settings,
            r#"<model_instance><metadata key="object_id" value="{}"/><metadata key="instance_id" value="0"/></model_instance>"#,
            asm.asm_obj_id
        );
    }
    model_settings.push_str("</plate></config>");

    // Step 5: PrusaSlicer / SuperSlicer Metadata/Slic3r_PE_model.config
    let mut prusa_config = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><config>"#);
    for asm in &assemblies {
        let _ = write!(
            prusa_config,
            r#"<object id="{}" instances_count="1"><metadata type="object" key="name" value="{}"/>"#,
            asm.asm_obj_id,
            xml_escape(&asm.part_name)
        );
        for sm in &asm.submeshes {
            let vtype = if sm.is_modifier {
                "ParameterModifier"
            } else {
                "ModelPart"
            };
            let _ = write!(
                prusa_config,
                r#"<volume firstid="{}" lastid="{}"><metadata type="volume" key="name" value="{}"/><metadata type="volume" key="extruder" value="{}"/><metadata type="volume" key="volume_type" value="{vtype}"/></volume>"#,
                sm.tri_start,
                sm.tri_end,
                xml_escape(&sm.name),
                sm.extruder_1based
            );
        }
        prusa_config.push_str("</object>");
    }
    prusa_config.push_str("</config>");

    // Step 6: Metadata/project_settings.config (JSON)
    let nozzle = options
        .nozzle_mm
        .unwrap_or(printer.default_nozzle_mm)
        .max(0.01);
    let layer_h = options
        .layer_height_mm
        .unwrap_or(printer.default_layer_height_mm)
        .max(0.01);
    let nozzle_temp = material
        .nozzle_temp_c
        .map_or(0, |[lo, hi]| ((u32::from(lo) + u32::from(hi)) / 2) as u16);
    let bed_temp = material
        .bed_temp_c
        .map_or(0, |[lo, hi]| ((u32::from(lo) + u32::from(hi)) / 2) as u16);

    let filament_colours: Vec<String> = global_mats
        .iter()
        .map(|(_, rgba)| format!("#{:02X}{:02X}{:02X}", rgba[0], rgba[1], rgba[2]))
        .collect();
    let filament_types: Vec<String> = vec![material.id.to_string(); global_mats.len()];
    let filament_densities: Vec<String> =
        vec![format!("{:.2}", material.density_g_cm3); global_mats.len()];

    let bx = printer.build_volume_mm[0];
    let by = printer.build_volume_mm[1];
    let bz = printer.build_volume_mm[2];
    let project_settings_json = json!({
        "printer_model": printer.name,
        "printer_id": printer.id,
        "nozzle_diameter": [format!("{nozzle:.2}")],
        "layer_height": format!("{layer_h:.2}"),
        "initial_layer_print_height": format!("{layer_h:.2}"),
        "printable_area": [
            "0x0",
            format!("{bx:.1}x0"),
            format!("{bx:.1}x{by:.1}"),
            format!("0x{by:.1}")
        ],
        "printable_height": format!("{bz:.1}"),
        "nozzle_temperature": [nozzle_temp],
        "hot_plate_temp": [bed_temp],
        "filament_colour": filament_colours,
        "filament_type": filament_types,
        "filament_density": filament_densities,
    });
    let project_settings = serde_json::to_string_pretty(&project_settings_json)
        .map_err(|e| PrintError::Export(e.to_string()))?;

    // Step 7: Metadata/plate_1.json
    let shift_vec = build_shift
        .map(Vec3::from_array)
        .unwrap_or(Vec3::ZERO);
    let mut full_bb = Aabb::empty();
    for asm in &assemblies {
        if asm.bbox.is_valid() {
            full_bb.include(asm.bbox.min + shift_vec);
            full_bb.include(asm.bbox.max + shift_vec);
        }
    }
    let bbox_objects: Vec<serde_json::Value> = assemblies
        .iter()
        .map(|asm| {
            json!({
                "id": asm.asm_obj_id,
                "name": asm.part_name,
                "bbox": [
                    asm.bbox.min.x,
                    asm.bbox.min.y,
                    asm.bbox.max.x,
                    asm.bbox.max.y
                ],
                "layer_height": layer_h,
                "area": asm.area_mm2
            })
        })
        .collect();
    let plate_json_val = json!({
        "plate_id": 1,
        "printer_id": printer.id,
        "build_volume_mm": printer.build_volume_mm,
        "bbox_min_mm": full_bb.min.to_array(),
        "bbox_max_mm": full_bb.max.to_array(),
        "bbox_objects": bbox_objects,
        "filament_ids": filament_types,
        "filament_colors": filament_colours,
        "nozzle_diameter": nozzle,
        "is_seq_print": false,
    });
    let plate_json = serde_json::to_string_pretty(&plate_json_val)
        .map_err(|e| PrintError::Export(e.to_string()))?;

    // Step 8: Optional 256x256 Metadata/plate_1.png thumbnail
    let thumb_png = if options.include_thumbnail {
        let mut merged = PolyMesh::new();
        for (_, m) in parts {
            merged.append_mesh(m);
        }
        Some(render_quad_png_bytes(&merged, 256).map_err(PrintError::Render)?)
    } else {
        None
    };

    let mut entries: Vec<(&str, &[u8])> = vec![
        ("[Content_Types].xml", content_types.as_bytes()),
        ("_rels/.rels", rels.as_bytes()),
        ("3D/3dmodel.model", model_xml.as_bytes()),
        ("Metadata/model_settings.config", model_settings.as_bytes()),
        ("Metadata/project_settings.config", project_settings.as_bytes()),
        ("Metadata/plate_1.json", plate_json.as_bytes()),
        ("Metadata/Slic3r_PE_model.config", prusa_config.as_bytes()),
    ];
    if let Some(ref png) = thumb_png {
        entries.push(("Metadata/plate_1.png", png.as_slice()));
    }

    write_zip(&entries)
}

/// Export a single [`PolyMesh`] to an OPC Deflate `.3mf` archive (`unit="millimeter"`)
/// with `<basematerials>`, `<m:colorgroup>`, per-`mat_id` sub-meshes, slicer
/// `Metadata/*`, and optional 256x256 `Metadata/plate_1.png` thumbnail.
pub fn export_3mf_bytes(
    mesh: &PolyMesh,
    printer: &PrinterProfile,
    material: &MaterialProfile,
    options: &Export3mfOptions,
) -> crate::Result<Vec<u8>> {
    if !options.scale_to_mm.is_finite() || options.scale_to_mm <= 0.0 {
        return Err(PrintError::InvalidUnit(format!(
            "scale_to_mm must be finite and > 0, got {}",
            options.scale_to_mm
        )));
    }
    validate_mesh_bounds(mesh, &options.part_name)?;
    let scaled = scale_mesh_to_mm(mesh, options.scale_to_mm);
    let name = if options.part_name.trim().is_empty() {
        "alchemesh_part".to_string()
    } else {
        options.part_name.clone()
    };
    export_3mf_parts(&[(name, scaled)], printer, material, options)
}

/// Export a multi-part [`Scene`] to an OPC Deflate `.3mf` archive (`unit="millimeter"`),
/// preserving all non-empty named parts and placed instances.
pub fn export_3mf_scene_bytes(
    scene: &Scene,
    printer: &PrinterProfile,
    material: &MaterialProfile,
    options: &Export3mfOptions,
) -> crate::Result<Vec<u8>> {
    if !options.scale_to_mm.is_finite() || options.scale_to_mm <= 0.0 {
        return Err(PrintError::InvalidUnit(format!(
            "scale_to_mm must be finite and > 0, got {}",
            options.scale_to_mm
        )));
    }
    let mut parts = Vec::new();
    for node in scene.placed_nodes() {
        if node.mesh.verts.is_empty() || node.mesh.faces.is_empty() {
            continue;
        }
        let mut part = node.world_mesh().into_owned();
        if options.scale_to_mm != 1.0 {
            part.scale(Vec3::splat(options.scale_to_mm));
        }
        parts.push((node.name.to_owned(), part));
    }
    export_3mf_parts(&parts, printer, material, options)
}

// ============================================================================
// mm-Scaled Analytic B-Rep AP214 STEP Exporter
// ============================================================================

/// Export a [`PolyMesh`] assumed to already be in **millimeters** to an analytic
/// B-Rep ISO-10303-21 AP214 `.step` byte buffer (`SI_UNIT(.MILLI.,.METRE.)`),
/// delegating to `alchemesh_core::export::write_step_bytes_with_unit`.
pub fn export_step_mm_bytes(mesh: &PolyMesh) -> crate::Result<Vec<u8>> {
    export_step_scaled_mm_bytes(mesh, 1.0)
}

/// Scale `mesh` (and its analytic surface table) by `scale_to_mm` and export to
/// an analytic B-Rep ISO-10303-21 AP214 `.step` byte buffer
/// (`SI_UNIT(.MILLI.,.METRE.)`) with finiteness and bounds guards.
pub fn export_step_scaled_mm_bytes(mesh: &PolyMesh, scale_to_mm: f64) -> crate::Result<Vec<u8>> {
    if !scale_to_mm.is_finite() || scale_to_mm <= 0.0 {
        return Err(PrintError::InvalidUnit(format!(
            "scale_to_mm must be finite and > 0, got {scale_to_mm}"
        )));
    }
    validate_mesh_bounds(mesh, "step_part")?;
    let mut scaled = scale_mesh_to_mm(mesh, scale_to_mm);
    validate_mesh_bounds(&scaled, "step_part")?;
    // Repeated corners cannot define an EDGE_CURVE. Keep the first vertex of each run.
    let same_point = |a: usize, b: usize| (scaled.verts[a] - scaled.verts[b]).len_sq() <= 1e-18;
    for face in &mut scaled.faces {
        face.verts.dedup_by(|a, b| same_point(*a, *b));
        if face.verts.len() > 1 && same_point(face.verts[0], face.verts[face.verts.len() - 1]) {
            face.verts.pop();
        }
    }
    alchemesh_core::export::write_step_bytes_with_unit(&scaled, alchemesh_core::Unit::Millimeter)
        .map_err(PrintError::Export)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::{get_material, get_printer};
    use alchemesh_core::primitives::make_box;
    use alchemesh_raster::inflate_raw;

    struct ZipEntry {
        name: String,
        method: u16,
        dos_date: u16,
        crc: u32,
        comp_size: u32,
        uncomp_size: u32,
        data: Vec<u8>,
    }

    fn parse_and_verify_zip(zip: &[u8]) -> BTreeMap<String, ZipEntry> {
        let eocd_off = zip
            .windows(4)
            .rposition(|w| w == 0x0605_4B50u32.to_le_bytes())
            .expect("missing EOCD");
        let entries_total = u16::from_le_bytes([zip[eocd_off + 10], zip[eocd_off + 11]]) as usize;
        let cd_off = u32::from_le_bytes(zip[eocd_off + 16..eocd_off + 20].try_into().unwrap()) as usize;

        let mut map = BTreeMap::new();
        let mut p = cd_off;
        for _ in 0..entries_total {
            assert_eq!(&zip[p..p + 4], &0x0201_4B50u32.to_le_bytes());
            let method = u16::from_le_bytes([zip[p + 10], zip[p + 11]]);
            let dos_date = u16::from_le_bytes([zip[p + 14], zip[p + 15]]);
            let crc = u32::from_le_bytes(zip[p + 16..p + 20].try_into().unwrap());
            let comp_size = u32::from_le_bytes(zip[p + 20..p + 24].try_into().unwrap());
            let uncomp_size = u32::from_le_bytes(zip[p + 24..p + 28].try_into().unwrap());
            let name_len = u16::from_le_bytes([zip[p + 28], zip[p + 29]]) as usize;
            let extra_len = u16::from_le_bytes([zip[p + 30], zip[p + 31]]) as usize;
            let comment_len = u16::from_le_bytes([zip[p + 32], zip[p + 33]]) as usize;
            let lfh_off = u32::from_le_bytes(zip[p + 42..p + 46].try_into().unwrap()) as usize;
            let name = String::from_utf8(zip[p + 46..p + 46 + name_len].to_vec()).unwrap();
            p += 46 + name_len + extra_len + comment_len;

            assert_eq!(&zip[lfh_off..lfh_off + 4], &0x0403_4B50u32.to_le_bytes());
            let l_method = u16::from_le_bytes([zip[lfh_off + 8], zip[lfh_off + 9]]);
            let l_name_len = u16::from_le_bytes([zip[lfh_off + 26], zip[lfh_off + 27]]) as usize;
            let l_extra_len = u16::from_le_bytes([zip[lfh_off + 28], zip[lfh_off + 29]]) as usize;
            assert_eq!(l_method, method);

            let data_start = lfh_off + 30 + l_name_len + l_extra_len;
            let comp_bytes = &zip[data_start..data_start + comp_size as usize];
            let uncomp = if method == 8 {
                inflate_raw(comp_bytes, uncomp_size as usize).unwrap()
            } else {
                comp_bytes.to_vec()
            };
            assert_eq!(uncomp.len(), uncomp_size as usize);
            assert_eq!(zip_crc32(&uncomp), crc);

            map.insert(
                name.clone(),
                ZipEntry {
                    name,
                    method,
                    dos_date,
                    crc,
                    comp_size,
                    uncomp_size,
                    data: uncomp,
                },
            );
        }
        map
    }

    #[test]
    fn test_zip_headers_crc_and_method8() {
        let mut b = make_box(20.0, 20.0, 20.0, 1);
        b.translate(Vec3::new(0.0, 0.0, 10.0));
        let printer = get_printer("bambu_p1s").unwrap();
        let mat = get_material("PLA").unwrap();
        let bytes = export_3mf_bytes(&b, printer, mat, &Export3mfOptions::default()).unwrap();

        let entries = parse_and_verify_zip(&bytes);
        assert_eq!(entries.len(), 8);
        for expected in [
            "[Content_Types].xml",
            "_rels/.rels",
            "3D/3dmodel.model",
            "Metadata/model_settings.config",
            "Metadata/project_settings.config",
            "Metadata/plate_1.json",
            "Metadata/Slic3r_PE_model.config",
            "Metadata/plate_1.png",
        ] {
            let e = entries.get(expected).expect(expected);
            assert_eq!(e.name, expected);
            assert_eq!(e.method, 8, "entry {expected} not Deflate method 8");
            assert_ne!(e.dos_date, 0, "entry {expected} has invalid dos_date 0");
            assert!(e.uncomp_size > 0);
            assert!(e.comp_size > 0);
            assert_eq!(zip_crc32(&e.data), e.crc);
        }
    }

    #[test]
    fn test_3mf_unit_scaling_and_namespaces() {
        let mut meter_box = make_box(0.04, 0.03, 0.02, 1);
        meter_box.translate(Vec3::new(0.0, 0.0, 0.01));
        let printer = get_printer("bambu_p1s").unwrap();
        let mat = get_material("PLA").unwrap();
        let opts = Export3mfOptions {
            scale_to_mm: 1000.0,
            ..Default::default()
        };
        let bytes = export_3mf_bytes(&meter_box, printer, mat, &opts).unwrap();
        let entries = parse_and_verify_zip(&bytes);

        let model = std::str::from_utf8(&entries["3D/3dmodel.model"].data).unwrap();
        assert!(model.contains(r#"unit="millimeter""#));
        assert!(model.contains("http://schemas.microsoft.com/3dmanufacturing/material/2015/05"));
        assert!(model.contains("<basematerials id=\"1\">"));
        assert!(model.contains("<m:colorgroup id=\"2\">"));
        assert!(model.contains(r#"x="20.000000""#));
        assert!(model.contains(r#"y="15.000000""#));
        assert!(model.contains(r#"z="20.000000""#));

        let ct = std::str::from_utf8(&entries["[Content_Types].xml"].data).unwrap();
        assert!(ct.contains(r#"Extension="png""#));
        assert!(ct.contains(r#"Extension="config""#));
        assert!(ct.contains(r#"Extension="json""#));

        let rels = std::str::from_utf8(&entries["_rels/.rels"].data).unwrap();
        assert!(rels.contains("/3D/3dmodel.model"));
        assert!(rels.contains("/Metadata/plate_1.png"));
    }

    #[test]
    fn test_3mf_multi_material_submeshes_and_slicer_metadata() {
        let mut m = make_box(20.0, 20.0, 20.0, 1);
        m.translate(Vec3::new(0.0, 0.0, 10.0));
        m.assign_material(
            Material {
                name: "base & mat".into(),
                color: [0.8, 0.2, 0.2, 1.0],
                metallic: 0.0,
                roughness: 0.5,
                ..Default::default()
            },
            None,
        );
        m.assign_material(
            Material {
                name: "top <accent>".into(),
                color: [0.2, 0.8, 0.3, 1.0],
                metallic: 0.0,
                roughness: 0.5,
                ..Default::default()
            },
            Some("top"),
        );

        let printer = get_printer("bambu_p1s").unwrap();
        let mat = get_material("PLA").unwrap();
        let opts = Export3mfOptions {
            part_name: r#"a & b <1> "test""#.into(),
            ..Default::default()
        };
        let bytes = export_3mf_bytes(&m, printer, mat, &opts).unwrap();
        let entries = parse_and_verify_zip(&bytes);

        let model = std::str::from_utf8(&entries["3D/3dmodel.model"].data).unwrap();
        assert!(model.contains("a &amp; b &lt;1&gt; &quot;test&quot;"));
        assert!(model.contains("base &amp; mat"));
        assert!(model.contains("top &lt;accent&gt;"));
        assert!(model.contains(r#"pindex="0""#));
        assert!(model.contains(r#"pindex="1""#));
        assert!(model.contains("<components>"));

        let ms = std::str::from_utf8(&entries["Metadata/model_settings.config"].data).unwrap();
        assert!(ms.contains(r#"key="extruder" value="1""#));
        assert!(ms.contains(r#"key="extruder" value="2""#));
        assert!(ms.contains("subtype=\"normal_part\""));

        let prusa = std::str::from_utf8(&entries["Metadata/Slic3r_PE_model.config"].data).unwrap();
        // Box has 6 quad faces = 12 tris: 5 faces (10 tris: 0..=9) + 1 top face (2 tris: 10..=11)
        assert!(prusa.contains(r#"firstid="0" lastid="9""#), "{prusa}");
        assert!(prusa.contains(r#"firstid="10" lastid="11""#), "{prusa}");

        let proj: serde_json::Value =
            serde_json::from_slice(&entries["Metadata/project_settings.config"].data).unwrap();
        assert_eq!(proj["printer_id"], "bambu_p1s");
        assert_eq!(proj["filament_colour"].as_array().unwrap().len(), 2);

        let plate: serde_json::Value =
            serde_json::from_slice(&entries["Metadata/plate_1.json"].data).unwrap();
        assert_eq!(plate["plate_id"], 1);
        assert_eq!(plate["printer_id"], "bambu_p1s");
    }

    #[test]
    fn test_3mf_scene_and_256px_thumbnail() {
        let mut scene = Scene::new();
        let mut part_a = make_box(20.0, 20.0, 20.0, 1);
        part_a.translate(Vec3::new(-20.0, 0.0, 10.0));
        let mut part_b = make_box(15.0, 15.0, 10.0, 2);
        part_b.translate(Vec3::new(20.0, 0.0, 5.0));
        scene.set_part("body", part_a).unwrap();
        scene.set_part("enforcer", part_b).unwrap();

        let printer = get_printer("prusa_mk4s").unwrap();
        let mat = get_material("PETG").unwrap();
        let opts = Export3mfOptions {
            modifier_parts: vec!["enforcer".into()],
            ..Default::default()
        };
        let bytes = export_3mf_scene_bytes(&scene, printer, mat, &opts).unwrap();
        let entries = parse_and_verify_zip(&bytes);

        let model = std::str::from_utf8(&entries["3D/3dmodel.model"].data).unwrap();
        assert!(model.contains(r#"name="body""#));
        assert!(model.contains(r#"name="enforcer""#));

        let ms = std::str::from_utf8(&entries["Metadata/model_settings.config"].data).unwrap();
        assert!(ms.contains(r#"subtype="modifier_part""#));
        assert!(ms.contains(r#"subtype="normal_part""#));

        let prusa = std::str::from_utf8(&entries["Metadata/Slic3r_PE_model.config"].data).unwrap();
        assert!(prusa.contains(r#"value="ParameterModifier""#));
        assert!(prusa.contains(r#"value="ModelPart""#));

        let png = &entries["Metadata/plate_1.png"].data;
        assert_eq!(&png[0..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(&png[12..16], b"IHDR");
        let w = u32::from_be_bytes(png[16..20].try_into().unwrap());
        let h = u32::from_be_bytes(png[20..24].try_into().unwrap());
        assert_eq!((w, h), (256, 256));
    }

    #[test]
    fn scene_3mf_build_items_reference_both_placed_pins() {
        let script =
            "body=box(10,10,10)\n_pin=box(2,2,2)\ninst(_pin, at=[(20,0,0),(40,0,0)], name=\"pin\")";
        let loaded = crate::load_alchemesh_script(script, "assembly").unwrap();
        let bytes = loaded
            .export_3mf(
                get_printer("bambu_p1s").unwrap(),
                get_material("PLA").unwrap(),
                &Export3mfOptions::default(),
            )
            .unwrap();
        let entries = parse_and_verify_zip(&bytes);
        let model = std::str::from_utf8(&entries["3D/3dmodel.model"].data).unwrap();
        assert_eq!(model.matches("<item objectid=").count(), 3);
        for name in ["body", "pin_0", "pin_1"] {
            let object = model
                .split("<object id=\"")
                .skip(1)
                .find(|entry| {
                    entry
                        .split('>')
                        .next()
                        .unwrap()
                        .contains(&format!("name=\"{name}\""))
                })
                .expect("placed object in 3MF resources");
            let id = object.split('"').next().unwrap();
            assert!(model.contains(&format!("<item objectid=\"{id}\"/>")));
        }
        assert!(model.contains("<vertex x=\"41.000000\""));
    }

    #[test]
    fn test_step_mm_export_and_guards() {
        let mut m = make_box(40.0, 30.0, 20.0, 1);
        m.translate(Vec3::new(0.0, 0.0, 10.0));
        let step_bytes = export_step_mm_bytes(&m).unwrap();
        let step = String::from_utf8(step_bytes).unwrap();
        assert!(step.starts_with("ISO-10303-21;"));
        assert!(step.contains("SI_UNIT(.MILLI.,.METRE.)"));
        assert!(step.contains("CLOSED_SHELL"));
        assert!(step.contains("MANIFOLD_SOLID_BREP"));
        assert!(step.contains("20.000000"));
        assert!(step.trim_end().ends_with("END-ISO-10303-21;"));

        // Scaled meters -> mm (box + analytic cylinder check)
        let meter_box = make_box(0.04, 0.03, 0.02, 1);
        let scaled_step =
            String::from_utf8(export_step_scaled_mm_bytes(&meter_box, 1000.0).unwrap()).unwrap();
        assert!(scaled_step.contains("20.000000"));
        assert!(scaled_step.contains("15.000000"));

        let meter_cyl = alchemesh_core::primitives::make_cylinder(0.01, 0.02, 32, 1);
        let cyl_step =
            String::from_utf8(export_step_scaled_mm_bytes(&meter_cyl, 1000.0).unwrap()).unwrap();
        assert!(cyl_step.contains("CYLINDRICAL_SURFACE"));
        assert!(cyl_step.contains("CIRCLE"));
        assert!(cyl_step.contains("10.00000000"));

        // Empty / NaN / OOB / invalid scale guards
        assert!(matches!(
            export_step_mm_bytes(&PolyMesh::new()),
            Err(PrintError::InvalidMesh(_))
        ));
        let mut nan_mesh = m.clone();
        nan_mesh.verts[0].x = f64::NAN;
        assert!(matches!(
            export_step_mm_bytes(&nan_mesh),
            Err(PrintError::InvalidMesh(_))
        ));
        let mut oob_mesh = m.clone();
        oob_mesh.add_face(vec![0, 1, 999], 2, None);
        assert!(matches!(
            export_step_mm_bytes(&oob_mesh),
            Err(PrintError::InvalidMesh(_))
        ));
        assert!(matches!(
            export_step_scaled_mm_bytes(&m, 0.0),
            Err(PrintError::InvalidUnit(_))
        ));

        let mut overflow_mesh = m.clone();
        overflow_mesh.verts[0].x = 1e306;
        assert!(matches!(
            export_step_scaled_mm_bytes(&overflow_mesh, 1000.0),
            Err(PrintError::InvalidMesh(_))
        ));
    }

    #[test]
    fn test_3mf_no_thumbnail_and_step_zero_length_edge() {
        let mut m = make_box(20.0, 20.0, 10.0, 1);
        m.translate(Vec3::new(0.0, 0.0, 5.0));
        let printer = get_printer("bambu_p1s").unwrap();
        let mat = get_material("PLA").unwrap();
        let opts = Export3mfOptions {
            include_thumbnail: false,
            ..Default::default()
        };
        let bytes = export_3mf_bytes(&m, printer, mat, &opts).unwrap();
        let entries = parse_and_verify_zip(&bytes);
        assert_eq!(entries.len(), 7);
        assert!(!entries.contains_key("Metadata/plate_1.png"));
        let rels = std::str::from_utf8(&entries["_rels/.rels"].data).unwrap();
        assert!(!rels.contains("plate_1.png"));

        // Mesh with two distinct vertex indices sharing identical coordinates (zero-length edge)
        let mut deg = make_box(10.0, 10.0, 10.0, 1);
        let v0 = deg.faces[0].verts[0];
        let duplicate = deg.add_vert(deg.verts[v0]);
        deg.faces[0].verts.insert(1, duplicate);
        let step = String::from_utf8(export_step_mm_bytes(&deg).unwrap()).unwrap();
        assert!(!step.contains("DIRECTION('',(0.00000000,0.00000000,0.00000000))"));
        assert_eq!(step.matches("=EDGE_CURVE(").count(), 12);
        assert_eq!(step.matches("=ADVANCED_FACE(").count(), 6);

        // A single planar polygon, even with valid edges, cannot form a STEP solid.
        deg.faces.truncate(1);
        assert!(export_step_mm_bytes(&deg).is_err());
    }

    #[test]
    fn test_3mf_rejects_huge_nonfinite_area_and_collinear_degenerate_meshes() {
        let printer = get_printer("bambu_p1s").unwrap();
        let mat = get_material("PLA").unwrap();
        let opts = Export3mfOptions::default();

        // 1. Huge triangle (1e308) -> face_area overflows to Inf -> InvalidMesh
        let mut huge = PolyMesh::new();
        let h0 = huge.add_vert(Vec3::new(0.0, 0.0, 0.0));
        let h1 = huge.add_vert(Vec3::new(1e308, 0.0, 0.0));
        let h2 = huge.add_vert(Vec3::new(0.0, 1e308, 0.0));
        huge.add_face(vec![h0, h1, h2], 0, None);
        assert!(matches!(
            export_3mf_bytes(&huge, printer, mat, &opts),
            Err(PrintError::InvalidMesh(_))
        ));

        // 2. All-zero-area collinear triangle -> InvalidMesh
        let mut col = PolyMesh::new();
        let c0 = col.add_vert(Vec3::new(0.0, 0.0, 0.0));
        let c1 = col.add_vert(Vec3::new(10.0, 0.0, 0.0));
        let c2 = col.add_vert(Vec3::new(20.0, 0.0, 0.0));
        col.add_face(vec![c0, c1, c2], 0, None);
        assert!(matches!(
            export_3mf_bytes(&col, printer, mat, &opts),
            Err(PrintError::InvalidMesh(_))
        ));

        // 3. Scene with 1 valid box + 1 empty part still exports valid part safely
        let mut sc = Scene::new();
        sc.strict_manifold = false;
        let mut valid = make_box(20.0, 20.0, 20.0, 1);
        valid.translate(Vec3::new(0.0, 0.0, 10.0));
        sc.set_part("valid", valid).unwrap();
        sc.set_part("empty", PolyMesh::new()).unwrap();
        let bytes = export_3mf_scene_bytes(&sc, printer, mat, &opts).unwrap();
        let entries = parse_and_verify_zip(&bytes);
        assert_eq!(entries.len(), 8);
    }
}
