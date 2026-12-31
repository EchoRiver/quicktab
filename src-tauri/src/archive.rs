use crate::models::ArchiveEntry;
use regex::Regex;
use std::fs::{self, File};
use std::io::{Read, Seek, Write};
use std::path::{Component, Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_LIST_ENTRIES: usize = 5000;
const MAX_TEXT_ENTRY: u64 = 12 * 1024 * 1024;

fn open_zip(path: &str) -> Result<ZipArchive<File>, String> {
    let file = File::open(path).map_err(|e| format!("无法打开压缩包: {e}"))?;
    ZipArchive::new(file).map_err(|e| format!("不是有效的 ZIP 压缩包（其它格式请用系统菜单）: {e}"))
}

#[tauri::command]
pub fn archive_list(path: String) -> Result<Vec<ArchiveEntry>, String> {
    let mut archive = open_zip(&path)?;
    let len = archive.len();
    let mut entries = Vec::with_capacity(len.min(MAX_LIST_ENTRIES));
    for i in 0..len.min(MAX_LIST_ENTRIES) {
        let file = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩包目录失败: {e}"))?;
        let name = file
            .name()
            .map(|n| n.into_owned())
            .unwrap_or_default();
        entries.push(ArchiveEntry {
            name,
            size: file.size(),
            compressed_size: file.compressed_size(),
            is_dir: file.is_dir(),
        });
    }
    Ok(entries)
}

/// Rejects absolute paths and `..` components so archives cannot escape the target folder.
fn safe_join(dest: &Path, name: &str) -> Option<PathBuf> {
    let normalized = name.replace('\\', "/");
    let mut out = dest.to_path_buf();
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return None;
        }
        let comp = Path::new(part);
        if comp.components().any(|c| !matches!(c, Component::Normal(_))) {
            return None;
        }
        out.push(part);
    }
    if out == dest {
        None
    } else {
        Some(out)
    }
}

#[tauri::command]
pub fn archive_extract(path: String, dest_dir: String) -> Result<usize, String> {
    let mut archive = open_zip(&path)?;
    let dest = Path::new(&dest_dir);
    if !dest.is_dir() {
        return Err("解压目标文件夹不存在".to_string());
    }
    let len = archive.len();
    let mut count = 0usize;
    for i in 0..len {
        let mut file = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩项失败: {e}"))?;
        let raw_name = file.name().map(|n| n.into_owned()).unwrap_or_default();
        let Some(target) = safe_join(dest, &raw_name) else {
            return Err(format!("压缩包含有不安全的路径，已中止: {raw_name}"));
        };
        if file.is_dir() {
            fs::create_dir_all(&target).map_err(|e| format!("创建目录失败: {e}"))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
        let mut out = File::create(&target).map_err(|e| format!("写入失败 {}: {e}", target.display()))?;
        std::io::copy(&mut file, &mut out).map_err(|e| format!("解压失败 {}: {e}", target.display()))?;
        count += 1;
    }
    Ok(count)
}

fn add_path<W: Write + Seek>(
    writer: &mut ZipWriter<W>,
    base: &Path,
    current: &Path,
    options: SimpleFileOptions,
    total: &mut u64,
) -> Result<(), String> {
    let meta = fs::symlink_metadata(current).map_err(|e| format!("{}：{e}", current.display()))?;
    if meta.file_attributes_reparse() {
        return Err(format!("压缩包不支持链接或云占位文件：{}", current.display()));
    }
    let rel = current
        .strip_prefix(base)
        .map_err(|_| "路径不在基准目录内".to_string())?;
    let name = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/");
    if name.is_empty() {
        return Ok(());
    }
    if meta.is_dir() {
        writer
            .add_directory(format!("{name}/"), options)
            .map_err(|e| format!("写入目录失败: {e}"))?;
        let mut children: Vec<PathBuf> = fs::read_dir(current)
            .map_err(|e| format!("{}：{e}", current.display()))?
            .flatten()
            .map(|c| c.path())
            .collect();
        children.sort();
        for child in children {
            add_path(writer, base, &child, options, total)?;
        }
    } else {
        writer
            .start_file(name, options)
            .map_err(|e| format!("写入文件头失败: {e}"))?;
        let mut file = File::open(current).map_err(|e| format!("打开失败 {}: {e}", current.display()))?;
        let copied = std::io::copy(&mut file, writer).map_err(|e| format!("写入失败 {}: {e}", current.display()))?;
        *total = total.saturating_add(copied);
    }
    Ok(())
}

#[tauri::command]
pub fn archive_create(dest_zip: String, sources: Vec<String>) -> Result<u64, String> {
    if sources.is_empty() {
        return Err("没有可压缩的项目".to_string());
    }
    let dest = Path::new(&dest_zip);
    let parent = dest.parent().ok_or_else(|| "无效的目标路径".to_string())?;
    // Write into a temporary file first so a failed archive never leaves a half-written zip.
    let mut tmp = tempfile::Builder::new()
        .prefix(".quicktab-zip-")
        .tempfile_in(parent)
        .map_err(|e| format!("创建临时文件失败: {e}"))?;
    let mut total = 0u64;
    {
        let mut writer = ZipWriter::new(tmp.as_file_mut());
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o644);
        for source in &sources {
            let p = Path::new(source);
            let base = p.parent().ok_or_else(|| format!("无法压缩根目录: {source}"))?;
            add_path(&mut writer, base, p, options, &mut total)?;
        }
        let finished = writer.finish().map_err(|e| format!("完成压缩包失败: {e}"))?;
        finished.flush().map_err(|e| format!("写入压缩包失败: {e}"))?;
    }
    let _ = tmp.as_file().sync_all();
    tmp.persist(dest)
        .map_err(|e| format!("保存压缩包失败: {}", e.error))?;
    Ok(total)
}

fn read_entry(archive: &mut ZipArchive<File>, name: &str) -> Option<String> {
    let file = archive.by_name(name).ok()?;
    if file.size() > MAX_TEXT_ENTRY {
        return None;
    }
    let mut raw = Vec::new();
    let mut limited = file.take(MAX_TEXT_ENTRY + 1);
    limited.read_to_end(&mut raw).ok()?;
    Some(String::from_utf8_lossy(&raw).to_string())
}

fn decode_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        if let Some(end) = rest[..rest.len().min(12)].find(';') {
            let entity = &rest[1..end];
            let decoded = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                    u32::from_str_radix(&entity[2..], 16).ok().and_then(char::from_u32)
                }
                _ if entity.starts_with('#') => {
                    entity[1..].parse::<u32>().ok().and_then(char::from_u32)
                }
                _ => None,
            };
            if let Some(c) = decoded {
                out.push(c);
                rest = &rest[end + 1..];
                continue;
            }
        }
        out.push('&');
        rest = &rest[1..];
    }
    out.push_str(rest);
    out
}

/// Drops XML tags and decodes entities, keeping text content order.
fn strip_tags(xml: &str) -> String {
    let mut text = String::with_capacity(xml.len() / 2);
    let mut in_tag = false;
    for ch in xml.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => text.push(ch),
            _ => {}
        }
    }
    decode_entities(&text)
}

fn normalize_paragraphs(xml: &str, para_close: &[&str], cell_close: &[&str]) -> String {
    let mut s = xml.to_string();
    for p in para_close {
        s = s.replace(p, "</p>\n");
    }
    for c in cell_close {
        s = s.replace(c, "</c>\t");
    }
    let text = strip_tags(&s);
    let mut lines: Vec<String> = Vec::new();
    let mut blank = 0;
    for line in text.lines() {
        let trimmed = line.trim_end();
        if trimmed.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
            lines.push(String::new());
        } else {
            blank = 0;
            lines.push(trimmed.to_string());
        }
    }
    lines.join("\n").trim().to_string()
}

fn docx_text(archive: &mut ZipArchive<File>) -> Result<String, String> {
    let xml = read_entry(archive, "word/document.xml").ok_or("无法读取 Word 文档正文")?;
    let text = normalize_paragraphs(&xml, &["</w:p>"], &["</w:tc>"]);
    Ok(text)
}

fn pptx_text(archive: &mut ZipArchive<File>) -> Result<String, String> {
    let mut slides: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        let name = {
            let f = archive.by_index(i).map_err(|e| e.to_string())?;
            f.name().map(|n| n.into_owned()).unwrap_or_default()
        };
        if name.starts_with("ppt/slides/slide") && name.ends_with(".xml") {
            let num: u32 = name
                .trim_start_matches("ppt/slides/slide")
                .trim_end_matches(".xml")
                .parse()
                .unwrap_or(0);
            slides.push((num, name));
        }
    }
    slides.sort_by_key(|(n, _)| *n);
    let mut out = String::new();
    for (num, name) in slides {
        if let Some(xml) = read_entry(archive, &name) {
            let text = normalize_paragraphs(&xml, &["</a:p>"], &[]);
            if !text.is_empty() {
                out.push_str(&format!("── 幻灯片 {num} ──\n{text}\n\n"));
            }
        }
    }
    if out.trim().is_empty() {
        return Err("演示文稿中没有可提取的文字".to_string());
    }
    Ok(out.trim().to_string())
}

fn xlsx_text(archive: &mut ZipArchive<File>) -> Result<String, String> {
    // Shared strings table
    let mut shared: Vec<String> = Vec::new();
    if let Some(xml) = read_entry(archive, "xl/sharedStrings.xml") {
        let re = Regex::new(r"(?s)<si[^>]*>(.*?)</si>").map_err(|e| e.to_string())?;
        for cap in re.captures_iter(&xml) {
            shared.push(strip_tags(&cap[1]).trim().to_string());
        }
    }
    // Sheet names in workbook order
    let mut sheet_names: Vec<String> = Vec::new();
    if let Some(xml) = read_entry(archive, "xl/workbook.xml") {
        if let Ok(re) = Regex::new(r#"<sheet[^>]*name="([^"]*)""#) {
            for cap in re.captures_iter(&xml) {
                sheet_names.push(decode_entities(&cap[1]));
            }
        }
    }
    let mut sheets: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        let name = {
            let f = archive.by_index(i).map_err(|e| e.to_string())?;
            f.name().map(|n| n.into_owned()).unwrap_or_default()
        };
        if name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml") {
            let num: u32 = name
                .trim_start_matches("xl/worksheets/sheet")
                .trim_end_matches(".xml")
                .parse()
                .unwrap_or(0);
            sheets.push((num, name));
        }
    }
    sheets.sort_by_key(|(n, _)| *n);
    let row_re = Regex::new(r"(?s)<row[^>]*>(.*?)</row>").map_err(|e| e.to_string())?;
    let cell_re = Regex::new(r#"(?s)<c([^>]*)>(.*?)</c>"#).map_err(|e| e.to_string())?;
    let value_re = Regex::new(r"(?s)<v[^>]*>(.*?)</v>").map_err(|e| e.to_string())?;
    let inline_re = Regex::new(r"(?s)<is>(.*?)</is>").map_err(|e| e.to_string())?;
    let mut out = String::new();
    for (idx, (num, name)) in sheets.iter().enumerate() {
        let Some(xml) = read_entry(archive, name) else { continue };
        let sheet_label = sheet_names
            .get(idx)
            .cloned()
            .unwrap_or_else(|| format!("Sheet{num}"));
        out.push_str(&format!("── 工作表：{sheet_label} ──\n"));
        let mut rows_out = 0usize;
        for row in row_re.captures_iter(&xml) {
            if rows_out >= 200 {
                out.push_str("…（仅预览前 200 行）\n");
                break;
            }
            let mut cells: Vec<String> = Vec::new();
            for cell in cell_re.captures_iter(&row[1]) {
                let attrs = &cell[1];
                let inner = &cell[2];
                let is_shared = attrs.contains("t=\"s\"");
                let is_inline = attrs.contains("t=\"inlineStr\"") || attrs.contains("t=\"str\"");
                let value = if is_inline {
                    inline_re
                        .captures(inner)
                        .map(|c| strip_tags(&c[1]).trim().to_string())
                        .unwrap_or_default()
                } else if let Some(v) = value_re.captures(inner) {
                    let raw = strip_tags(&v[1]).trim().to_string();
                    if is_shared {
                        raw.parse::<usize>()
                            .ok()
                            .and_then(|i| shared.get(i).cloned())
                            .unwrap_or(raw)
                    } else {
                        raw
                    }
                } else {
                    String::new()
                };
                cells.push(value.replace(['\n', '\r', '\t'], " "));
            }
            out.push_str(&cells.join("\t"));
            out.push('\n');
            rows_out += 1;
        }
        out.push('\n');
    }
    let trimmed = out.trim().to_string();
    if trimmed.is_empty() {
        return Err("工作表中没有可提取的数据".to_string());
    }
    Ok(trimmed)
}

#[tauri::command]
pub fn office_preview(path: String) -> Result<String, String> {
    let ext = Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mut archive = open_zip(&path).map_err(|_| "无法解析该 Office 文档（仅支持 docx / xlsx / pptx）".to_string())?;
    match ext.as_str() {
        "docx" => docx_text(&mut archive),
        "pptx" => pptx_text(&mut archive),
        "xlsx" => xlsx_text(&mut archive),
        _ => Err("仅支持 docx / xlsx / pptx 的文本摘要预览".to_string()),
    }
}

trait ReparseExt {
    fn file_attributes_reparse(&self) -> bool;
}
impl ReparseExt for fs::Metadata {
    fn file_attributes_reparse(&self) -> bool {
        use std::os::windows::fs::MetadataExt;
        self.file_attributes() & 0x400 != 0
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    fn write_zip(path: &Path, entries: &[(&str, &str)]) {
        let file = File::create(path).unwrap();
        let mut writer = ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        for (name, body) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(body.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn zip_roundtrip_list_extract_and_slip_guard() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("folder");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::write(src.join("a.txt"), b"hello").unwrap();
        fs::write(src.join("sub").join("b.txt"), b"world").unwrap();
        let zip_path = dir.path().join("out.zip");
        let total = archive_create(
            zip_path.to_string_lossy().to_string(),
            vec![src.to_string_lossy().to_string()],
        )
        .unwrap();
        assert_eq!(total, 10);
        let entries = archive_list(zip_path.to_string_lossy().to_string()).unwrap();
        assert!(entries.iter().any(|e| e.name == "folder/a.txt" && e.size == 5));
        assert!(entries.iter().any(|e| e.is_dir));

        let out = dir.path().join("out");
        fs::create_dir(&out).unwrap();
        let count = archive_extract(
            zip_path.to_string_lossy().to_string(),
            out.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(count, 2);
        assert_eq!(
            fs::read(out.join("folder").join("sub").join("b.txt")).unwrap(),
            b"world"
        );

        let bad = dir.path().join("bad.zip");
        write_zip(&bad, &[("../evil.txt", "x")]);
        let out2 = dir.path().join("out2");
        fs::create_dir(&out2).unwrap();
        assert!(archive_extract(
            bad.to_string_lossy().to_string(),
            out2.to_string_lossy().to_string()
        )
        .is_err());
        assert!(!dir.path().join("evil.txt").exists());
    }

    #[test]
    fn office_docx_and_xlsx_text_is_extracted() {
        let dir = tempfile::tempdir().unwrap();
        let docx = dir.path().join("demo.docx");
        write_zip(
            &docx,
            &[(
                "word/document.xml",
                r#"<w:document><w:body><w:p><w:r><w:t>你好</w:t></w:r></w:p><w:p><w:r><w:t>World &amp; Co</w:t></w:r></w:p></w:body></w:document>"#,
            )],
        );
        let text = office_preview(docx.to_string_lossy().to_string()).unwrap();
        assert!(text.contains("你好"));
        assert!(text.contains("World & Co"));

        let xlsx = dir.path().join("book.xlsx");
        write_zip(
            &xlsx,
            &[
                (
                    "xl/sharedStrings.xml",
                    r#"<sst><si><t>名称</t></si><si><t>值</t></si></sst>"#,
                ),
                (
                    "xl/workbook.xml",
                    r#"<workbook><sheets><sheet name="数据" sheetId="1"/></sheets></workbook>"#,
                ),
                (
                    "xl/worksheets/sheet1.xml",
                    r#"<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>42</v></c></row></sheetData></worksheet>"#,
                ),
            ],
        );
        let text = office_preview(xlsx.to_string_lossy().to_string()).unwrap();
        assert!(text.contains("数据"));
        assert!(text.contains("名称\t值"));
        assert!(text.contains("42"));
    }
}
