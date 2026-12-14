use tauri::utils::assets::AssetKey;

/// Extracts asset paths referenced via `src="/assets/..."` or `href="/assets/..."` in HTML.
fn extract_referenced_assets(html: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for prefix in ["src=\"/assets/", "href=\"/assets/"] {
        let mut remainder = html;
        while let Some(start) = remainder.find(prefix) {
            let after_quote = &remainder[start + prefix.len() - "/assets/".len()..];
            let Some(end) = after_quote.find('"') else {
                break;
            };
            let asset_path = after_quote[..end].trim_start_matches('/').to_string();
            if !asset_path.is_empty() && !paths.contains(&asset_path) {
                paths.push(asset_path);
            }
            remainder = &after_quote[end + 1..];
        }
    }
    paths
}

#[test]
fn embedded_frontend_assets_decompress_and_match_index_html() {
    let context = ptyloom_desktop_lib::build_context();
    let assets = context.assets();

    let index_bytes = assets
        .get(&AssetKey::from("index.html"))
        .expect("embedded index.html should exist and decompress cleanly");
    let index_html =
        std::str::from_utf8(&index_bytes).expect("embedded index.html should be valid UTF-8");
    assert!(!index_html.trim().is_empty(), "index.html should not be empty");

    let mut embedded_count = 0usize;
    for (key, _) in assets.iter() {
        let decompressed = assets
            .get(&AssetKey::from(key.as_ref()))
            .unwrap_or_else(|| panic!("embedded asset `{key}` failed to decompress"));
        assert!(
            !decompressed.is_empty(),
            "embedded asset `{key}` should not be empty"
        );
        embedded_count += 1;
    }
    assert!(
        embedded_count >= 3,
        "expected at least index.html + JS + CSS embedded assets, got {embedded_count}"
    );

    let referenced = extract_referenced_assets(index_html);
    assert!(
        referenced.iter().any(|path| path.ends_with(".js")),
        "index.html should reference at least one JS asset: {index_html}"
    );
    assert!(
        referenced.iter().any(|path| path.ends_with(".css")),
        "index.html should reference at least one CSS asset: {index_html}"
    );

    for asset_path in referenced {
        let data = assets
            .get(&AssetKey::from(asset_path.as_str()))
            .unwrap_or_else(|| panic!("referenced asset `{asset_path}` missing or corrupt"));
        assert!(
            !data.is_empty(),
            "referenced asset `{asset_path}` should not be empty"
        );
    }
}
