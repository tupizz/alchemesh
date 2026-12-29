//! A small file that opens into a large one is refused before it fills the memory. The limits belong to the whole
//! program, so this file has one test: a file of 1,000,000 bytes, and twice that for what comes out of it.

use alchemesh_core::import::{max_import_bytes, set_import_limits};
use alchemesh_core::Scene;
use alchemesh_raster::{crc32, deflate_raw};

fn refusal(name: &str, bytes: Vec<u8>) -> String {
    let mut scene = Scene::new();
    scene.insert_asset(name, bytes);
    scene.load_asset_mesh(name).map(|mesh| mesh.faces.len()).expect_err(name)
}

/// A ZIP with one file, which says that it opens into `says` bytes.
fn zip(name: &str, content: &[u8], says: usize) -> Vec<u8> {
    let packed = deflate_raw(content);
    let mut both = Vec::new();
    both.extend(8u16.to_le_bytes());
    both.extend([0; 4]);
    for number in [crc32(&[content]), packed.len() as u32, says as u32] {
        both.extend(number.to_le_bytes());
    }
    both.extend((name.len() as u16).to_le_bytes());
    both.extend([0; 2]);
    let mut file = b"PK\x03\x04\x14\0\0\0".to_vec();
    file.extend(&both);
    file.extend(name.as_bytes());
    file.extend(&packed);
    let start = file.len() as u32;
    file.extend(b"PK\x01\x02\x14\0\x14\0\0\0");
    file.extend(&both);
    file.extend([0; 14]);
    file.extend(name.as_bytes());
    let size = file.len() as u32 - start;
    file.extend(b"PK\x05\x06\0\0\0\0\x01\0\x01\0");
    file.extend(size.to_le_bytes());
    file.extend(start.to_le_bytes());
    file.extend([0; 2]);
    file
}

/// A binary FBX with `lists` lists of corners, each of `count` zeros and packed.
fn fbx(lists: usize, count: usize) -> Vec<u8> {
    let zeros = vec![0; 8 * count];
    let mut packed = vec![0x78, 0x01];
    packed.extend(deflate_raw(&zeros));
    // Zeros leave the first sum at 1, and add it once for each of them to the second.
    packed.extend((((zeros.len() % 65521) as u32) << 16 | 1).to_be_bytes());
    let mut file = b"Kaydara FBX Binary  \0\x1a\0".to_vec();
    file.extend(7400u32.to_le_bytes());
    for _ in 0..lists {
        let list = 1 + 12 + packed.len();
        let end = file.len() + 13 + "Vertices".len() + list;
        for number in [end, 1, list] {
            file.extend((number as u32).to_le_bytes());
        }
        file.push(8);
        file.extend(b"Vertices");
        file.push(b'd');
        for number in [count, 1, packed.len()] {
            file.extend((number as u32).to_le_bytes());
        }
        file.extend(&packed);
    }
    file.extend([0; 13]);
    file
}

#[test]
fn what_comes_out_of_a_small_file_has_a_limit() {
    assert_eq!(max_import_bytes(), 200 << 20, "an STL of 4,000,000 triangles has 200,000,084 bytes");
    set_import_limits(Some(1_000_000), None);
    let most = 2_000_000;

    let bomb = zip("3D/3dmodel.model", &vec![b' '; most + 1], most + 1);
    assert!(bomb.len() < 10_000);
    assert!(refusal("bomb.3mf", bomb).contains("2000000"));
    let small_lie = refusal("lie.3mf", zip("3D/3dmodel.model", &vec![b' '; most], 100));
    assert!(small_lie.contains("100 bytes"), "it stops at what the file says: {small_lie}");
    let fits = refusal("fits.3mf", zip("3D/3dmodel.model", &vec![b' '; most], most));
    assert!(!fits.contains("bytes"), "only the model is missing: {fits}");

    let one = refusal("one.fbx", fbx(1, 200_000));
    assert!(!one.contains("budget"), "1.6 MB fit: {one}");
    let many = fbx(40, 200_000);
    assert!(many.len() < 500_000);
    let many = refusal("many.fbx", many);
    assert!(many.contains("2000000 bytes"), "each list fits, and all of them have 64 MB: {many}");
}
