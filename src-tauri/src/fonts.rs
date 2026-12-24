//! Installed font families (the webview can use any installed family by name).

use std::collections::BTreeMap;

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct FontFamily {
    pub family: String,
    pub weights: Vec<u16>,
    pub italic: bool,
}

pub fn list() -> Vec<FontFamily> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    // per-user fonts (Windows installs them here without admin)
    if let Some(local) = dirs::data_local_dir() {
        db.load_fonts_dir(local.join("Microsoft").join("Windows").join("Fonts"));
    }
    let mut map: BTreeMap<String, (Vec<u16>, bool)> = BTreeMap::new();
    for face in db.faces() {
        let Some((name, _)) = face.families.first() else { continue };
        if name.starts_with('@') {
            continue;
        }
        let e = map.entry(name.clone()).or_default();
        let w = face.weight.0;
        if !e.0.contains(&w) {
            e.0.push(w);
        }
        if face.style != fontdb::Style::Normal {
            e.1 = true;
        }
    }
    map.into_iter()
        .map(|(family, (mut weights, italic))| {
            weights.sort();
            FontFamily { family, weights, italic }
        })
        .collect()
}
