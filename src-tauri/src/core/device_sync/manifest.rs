use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use walkdir::{DirEntry, WalkDir};

use crate::core::skill_store::{SkillRecord, SkillStore};

pub const MANIFEST_PATH: &str = ".skills-hub/manifest.json";
const FORMAT_PATH: &str = ".skills-hub/format.json";

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct SyncManifest {
    pub format_version: u32,
    pub skills: BTreeMap<String, PortableSkill>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct PortableSkill {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub source_type: String,
    pub source_ref: Option<String>,
    pub source_subpath: Option<String>,
    pub source_revision: Option<String>,
    pub tags: Vec<String>,
    pub content_hash: String,
    pub files: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct SharedSource {
    source_type: String,
    source_ref: Option<String>,
    source_subpath: Option<String>,
    source_revision: Option<String>,
}

impl SharedSource {
    pub(crate) fn from_skill(skill: &PortableSkill) -> Self {
        let mut portable = skill.clone();
        strip_local_source(&mut portable);
        Self {
            source_type: portable.source_type,
            source_ref: portable.source_ref,
            source_subpath: portable.source_subpath,
            source_revision: portable.source_revision,
        }
    }
}

impl SyncManifest {
    pub fn empty() -> Self {
        Self {
            format_version: 1,
            skills: BTreeMap::new(),
        }
    }

    pub fn read(root: &Path) -> Result<Self> {
        let path = root.join(MANIFEST_PATH);
        if !path.exists() {
            return Ok(Self::empty());
        }
        let bytes = fs::read(&path).with_context(|| format!("read {:?}", path))?;
        Self::decode(&bytes)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        let mut manifest: Self =
            serde_json::from_slice(bytes).context("decode device sync manifest")?;
        for (id, skill) in &mut manifest.skills {
            validate_skill_id(id)?;
            anyhow::ensure!(*id == skill.id, "inconsistent sync skill id");
            let file_count = skill.files.len();
            skill
                .files
                .retain(|path, _| path.rsplit('/').next() != Some(".skills-hub-cache.json"));
            if file_count != skill.files.len() {
                skill.content_hash = portable_hash(skill);
            }
            strip_local_source(skill);
        }
        Ok(manifest)
    }

    pub fn write(&self, root: &Path) -> Result<()> {
        self.write_scoped(root, &super::types::SyncScope::default())
    }

    pub(super) fn write_scoped(&self, root: &Path, scope: &super::types::SyncScope) -> Result<()> {
        let path = root.join(MANIFEST_PATH);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let bytes = if scope.mode == super::types::SyncScopeMode::All || !path.exists() {
            serde_json::to_vec_pretty(self)?
        } else {
            // Decoding normalizes legacy records. Preserve excluded entries in their original format.
            let mut previous: serde_json::Value = serde_json::from_slice(&fs::read(&path)?)?;
            let skills = previous["skills"]
                .as_object_mut()
                .context("invalid device sync manifest skills")?;
            skills.retain(|id, _| !scope.includes(id));
            for (id, skill) in self.skills.iter().filter(|(id, _)| scope.includes(id)) {
                skills.insert(id.clone(), serde_json::to_value(skill)?);
            }
            serde_json::to_vec_pretty(&previous)?
        };
        fs::write(&path, bytes).with_context(|| format!("write {:?}", path))?;
        fs::write(root.join(FORMAT_PATH), b"{\n  \"formatVersion\": 1\n}\n")?;
        for (id, skill) in &self.skills {
            if !scope.includes(id) {
                continue;
            }
            let metadata_path = root.join("skills").join(&skill.id).join("skill.json");
            if let Some(parent) = metadata_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(metadata_path, serde_json::to_vec_pretty(skill)?)?;
        }
        let gitignore = root.join(".gitignore");
        let previous = if gitignore.exists() {
            fs::read_to_string(&gitignore)?
        } else {
            String::new()
        };
        let mut rules: Vec<&str> = previous
            .lines()
            .filter(|line| !matches!(*line, "dist/" | "build/"))
            .collect();
        for rule in [
            ".DS_Store",
            ".env",
            ".env.*",
            "node_modules/",
            "target/",
            "__pycache__/",
            "*.pem",
            "*.key",
        ] {
            if !rules.contains(&rule) {
                rules.push(rule);
            }
        }
        fs::write(gitignore, format!("{}\n", rules.join("\n")))?;
        Ok(())
    }
}

pub(super) fn ensure_library_content(
    store: &SkillStore,
    scope: &super::types::SyncScope,
) -> Result<()> {
    for skill in store
        .list_skills()?
        .into_iter()
        .filter(|s| scope.includes(&s.id))
    {
        ensure_skill_content(&skill)?;
    }
    Ok(())
}

fn ensure_skill_content(skill: &SkillRecord) -> Result<()> {
    if let Some(code) =
        crate::core::skill_issues::central_content_issue(Path::new(&skill.central_path))
    {
        bail!("DEVICE_SYNC_FAILURE_{code}");
    }
    Ok(())
}

pub fn export_library(store: &SkillStore, destination: &Path) -> Result<SyncManifest> {
    ensure_library_content(store, &super::types::SyncScope::default())?;
    export_scoped_library(
        store,
        store.list_skills()?,
        destination,
        &super::types::SyncScope::default(),
        &BTreeMap::new(),
    )
}

pub(super) fn export_scoped_library(
    store: &SkillStore,
    records: Vec<SkillRecord>,
    destination: &Path,
    scope: &super::types::SyncScope,
    mappings: &BTreeMap<String, String>,
) -> Result<SyncManifest> {
    fs::create_dir_all(destination)?;
    let mut manifest = SyncManifest::empty();
    for skill in records {
        let id = mappings.get(&skill.id).unwrap_or(&skill.id).clone();
        if !scope.includes(&id) {
            continue;
        }
        ensure_skill_content(&skill)?;
        let mut portable = export_skill(store, skill, &skill_dir(destination, &id))?;
        portable.id = id.clone();
        manifest.skills.insert(id, portable);
    }
    manifest.write(destination)?;
    Ok(manifest)
}

pub(super) fn export_skill(
    store: &SkillStore,
    skill: SkillRecord,
    target: &Path,
) -> Result<PortableSkill> {
    if target.exists() {
        fs::remove_dir_all(target)?;
    }
    fs::create_dir_all(target)?;
    copy_skill_files(Path::new(&skill.central_path), target)?;
    let files = hash_files(target)?;
    let tags = store
        .get_skill_tags(&skill.id)?
        .into_iter()
        .map(|tag| tag.name)
        .collect();
    let mut portable = PortableSkill {
        id: skill.id,
        name: skill.name,
        description: skill.description,
        source_type: skill.source_type,
        source_ref: skill.source_ref,
        source_subpath: skill.source_subpath,
        source_revision: skill.source_revision,
        tags,
        content_hash: aggregate_hash(&files),
        files,
    };
    if let Some(value) = store.get_setting(&format!("device_sync.shared_source.{}", portable.id))? {
        let shared: SharedSource =
            serde_json::from_str(&value).context("read shared Skill source")?;
        portable.source_type = shared.source_type;
        portable.source_ref = shared.source_ref;
        portable.source_subpath = shared.source_subpath;
        portable.source_revision = shared.source_revision;
    }
    strip_local_source(&mut portable);
    portable.content_hash = portable_hash(&portable);
    Ok(portable)
}

pub(super) fn validate_skill_id(id: &str) -> Result<()> {
    anyhow::ensure!(
        !id.is_empty() && id != "." && id != ".." && !id.contains(['/', '\\', ':']),
        "unsafe sync skill id"
    );
    Ok(())
}

pub fn skill_dir(root: &Path, skill_id: &str) -> PathBuf {
    root.join("skills").join(skill_id).join("content")
}

pub fn copy_skill_files(source: &Path, destination: &Path) -> Result<()> {
    reject_private_keys(source)?;
    for entry in WalkDir::new(source)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !is_ignored(entry))
    {
        let entry = entry?;
        if entry.path() == source || is_ignored(&entry) {
            continue;
        }
        let relative = entry.path().strip_prefix(source)?;
        validate_relative_path(relative)?;
        let target = destination.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(entry.path(), &target)
                .with_context(|| format!("copy {:?} -> {:?}", entry.path(), target))?;
        }
    }
    Ok(())
}

pub(super) fn reject_private_keys(root: &Path) -> Result<()> {
    for entry in WalkDir::new(root).follow_links(false) {
        let entry = entry?;
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if name.ends_with(".pem")
            || name.ends_with(".key")
            || name == "id_rsa"
            || name == "id_ed25519"
        {
            bail!("refusing to sync potential private key: {}", name);
        }
        let bytes = fs::read(entry.path())?;
        let contents = String::from_utf8_lossy(&bytes);
        if [
            "BEGIN PRIVATE KEY",
            "BEGIN OPENSSH PRIVATE KEY",
            "BEGIN RSA PRIVATE KEY",
            "BEGIN EC PRIVATE KEY",
            "BEGIN DSA PRIVATE KEY",
            "BEGIN ENCRYPTED PRIVATE KEY",
        ]
        .iter()
        .any(|marker| contents.contains(marker))
        {
            bail!("refusing to sync file containing a private key: {}", name);
        }
    }
    Ok(())
}

pub fn replace_directory(source: &Path, destination: &Path) -> Result<()> {
    let parent = destination.parent().context("destination has no parent")?;
    fs::create_dir_all(parent)?;
    let staging = parent.join(format!(".sync-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging)?;
    copy_skill_files(source, &staging)?;
    let mut replacement = crate::core::sync_engine::PreparedDirReplacement::from_staging(
        staging,
        destination.to_path_buf(),
        None,
        true,
    )?;
    replacement.activate()?;
    replacement.commit();
    Ok(())
}

pub(super) fn copy_local_files(source: &Path, destination: &Path) -> Result<()> {
    for entry in WalkDir::new(source).follow_links(false) {
        let entry = entry?;
        let target = destination.join(entry.path().strip_prefix(source)?);
        if entry.file_type().is_dir() {
            fs::create_dir_all(target)?;
        } else if entry.file_type().is_file() {
            fs::copy(entry.path(), target)?;
        } else if entry.file_type().is_symlink() {
            copy_local_link(entry.path(), &target)?;
        } else {
            bail!("unsafe local sync path");
        }
    }
    Ok(())
}

fn copy_local_link(source: &Path, target: &Path) -> Result<()> {
    let link = fs::read_link(source)?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(link, target)?;
    #[cfg(windows)]
    if source.is_dir() {
        std::os::windows::fs::symlink_dir(link, target)?;
    } else {
        std::os::windows::fs::symlink_file(link, target)?;
    }
    #[cfg(not(any(unix, windows)))]
    bail!("local symlink preservation is unsupported");
    Ok(())
}

pub(crate) fn prepare_library_directory(
    source: &Path,
    destination: &Path,
) -> Result<(tempfile::TempDir, Option<String>)> {
    let parent = destination.parent().context("missing library parent")?;
    fs::create_dir_all(parent)?;
    let staging = tempfile::Builder::new()
        .prefix(".sync-library-")
        .tempdir_in(parent)?;
    copy_skill_files(source, staging.path())?;
    let expected = if destination.exists() {
        let hash = crate::core::content_hash::hash_dir_strict(destination)?;
        let mut retained = Vec::<PathBuf>::new();
        for entry in WalkDir::new(destination).follow_links(false) {
            let entry = entry?;
            if entry.path() == destination
                || retained.iter().any(|path| entry.path().starts_with(path))
            {
                continue;
            }
            if is_ignored(&entry) || entry.file_type().is_symlink() {
                let target = staging.path().join(entry.path().strip_prefix(destination)?);
                if entry.file_type().is_dir() {
                    copy_local_files(entry.path(), &target)?;
                    retained.push(entry.path().to_path_buf());
                } else {
                    fs::create_dir_all(target.parent().unwrap())?;
                    anyhow::ensure!(
                        fs::symlink_metadata(&target).is_err(),
                        "unsafe local sync path collision"
                    );
                    if entry.file_type().is_symlink() {
                        copy_local_link(entry.path(), &target)?;
                    } else if entry.file_type().is_file() {
                        fs::copy(entry.path(), target)?;
                    } else {
                        bail!("unsafe local sync path");
                    }
                }
            }
        }
        Some(hash)
    } else {
        None
    };
    Ok((staging, expected))
}

pub fn hash_files(root: &Path) -> Result<BTreeMap<String, String>> {
    hash_files_filtered(root, |_| true)
}

pub(super) fn identity_files(root: &Path) -> Result<BTreeMap<String, String>> {
    hash_files_filtered(root, |entry| entry.depth() == 0 || !is_ignored(entry))
}

fn hash_files_filtered(
    root: &Path,
    include: impl FnMut(&DirEntry) -> bool,
) -> Result<BTreeMap<String, String>> {
    let mut files = BTreeMap::new();
    if !root.exists() {
        return Ok(files);
    }
    for entry in WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(include)
    {
        let entry = entry?;
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = entry.path().strip_prefix(root)?;
        validate_relative_path(relative)?;
        let bytes = fs::read(entry.path())?;
        files.insert(
            relative.to_string_lossy().replace('\\', "/"),
            hex::encode(Sha256::digest(bytes)),
        );
    }
    Ok(files)
}

pub fn aggregate_hash(files: &BTreeMap<String, String>) -> String {
    let mut hasher = Sha256::new();
    for (path, hash) in files {
        hasher.update(path.as_bytes());
        hasher.update([0]);
        hasher.update(hash.as_bytes());
    }
    hex::encode(hasher.finalize())
}

fn strip_local_source(skill: &mut PortableSkill) {
    if skill.source_type == "local" {
        skill.source_ref = None;
        skill.source_subpath = None;
        skill.source_revision = None;
        skill.content_hash = portable_hash(skill);
    }
}

pub fn portable_hash(skill: &PortableSkill) -> String {
    let mut hasher = Sha256::new();
    hasher.update(metadata_hash(skill).as_bytes());
    hasher.update(aggregate_hash(&skill.files).as_bytes());
    hex::encode(hasher.finalize())
}

pub fn metadata_hash(skill: &PortableSkill) -> String {
    let mut hasher = Sha256::new();
    hasher.update(skill.name.as_bytes());
    hasher.update([0]);
    hasher.update(skill.description.as_deref().unwrap_or_default().as_bytes());
    hasher.update([0]);
    hasher.update(skill.source_type.as_bytes());
    hasher.update([0]);
    hasher.update(skill.source_ref.as_deref().unwrap_or_default().as_bytes());
    hasher.update([0]);
    for tag in &skill.tags {
        hasher.update(tag.as_bytes());
        hasher.update([0]);
    }
    hex::encode(hasher.finalize())
}

pub(crate) fn recover_bundled_sync_hash(
    store: &SkillStore,
    record: &mut SkillRecord,
) -> Result<bool> {
    use crate::core::content_hash::hash_dir_strict;
    if record.source_type != "bundled"
        || record.name != "manage-skills-hub"
        || record.source_ref.is_some()
        || record.source_subpath.is_some()
        || record.content_hash.is_none()
    {
        return Ok(false);
    }
    let root = Path::new(&record.central_path);
    let metadata = fs::symlink_metadata(root)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Ok(false);
    }
    let local_hash = hash_dir_strict(root)?;
    if record.content_hash.as_ref() == Some(&local_hash) {
        return Ok(false);
    }
    // The official bundle has exactly one regular, non-executable document.
    // Legacy portable hashes cannot prove ownership of extra entries or file modes.
    let entries = fs::read_dir(root)?.collect::<std::io::Result<Vec<_>>>()?;
    if entries.len() != 1 || entries[0].file_name() != "SKILL.md" {
        return Ok(false);
    }
    let metadata = fs::symlink_metadata(entries[0].path())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Ok(false);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o7777 != 0o644 {
            return Ok(false);
        }
    }
    #[cfg(not(unix))]
    if metadata.permissions().readonly() {
        return Ok(false);
    }
    let portable = PortableSkill {
        id: record.id.clone(),
        name: record.name.clone(),
        description: record.description.clone(),
        source_type: record.source_type.clone(),
        source_ref: record.source_ref.clone(),
        source_subpath: record.source_subpath.clone(),
        source_revision: record.source_revision.clone(),
        tags: store
            .get_skill_tags(&record.id)?
            .into_iter()
            .map(|tag| tag.name)
            .collect(),
        content_hash: String::new(),
        files: hash_files(root)?,
    };
    if record.content_hash.as_ref() != Some(&portable_hash(&portable))
        || hash_dir_strict(root)? != local_hash
    {
        return Ok(false);
    }
    record.content_hash = Some(local_hash);
    Ok(true)
}

pub fn record_from_portable(
    skill: &PortableSkill,
    central_path: &Path,
    local_content_hash: String,
    now: i64,
) -> SkillRecord {
    SkillRecord {
        id: skill.id.clone(),
        name: skill.name.clone(),
        description: skill.description.clone(),
        source_type: skill.source_type.clone(),
        source_ref: if skill.source_type == "local" {
            None
        } else {
            skill.source_ref.clone()
        },
        source_subpath: if skill.source_type == "local" {
            None
        } else {
            skill.source_subpath.clone()
        },
        source_revision: if skill.source_type == "local" {
            None
        } else {
            skill.source_revision.clone()
        },
        central_path: central_path.to_string_lossy().to_string(),
        content_hash: Some(local_content_hash),
        created_at: now,
        updated_at: now,
        last_sync_at: Some(now),
        last_seen_at: now,
        enabled: true,
        status: "ok".to_string(),
    }
}

fn is_ignored(entry: &DirEntry) -> bool {
    let name = entry.file_name().to_string_lossy();
    matches!(
        name.as_ref(),
        ".git"
            | ".skills-hub-cache.json"
            | ".env"
            | ".env.local"
            | "node_modules"
            | "target"
            | "__pycache__"
            | ".DS_Store"
            | "Thumbs.db"
    ) || name.starts_with(".env.")
        || name.ends_with(".pem")
        || name.ends_with(".key")
        || name == "id_rsa"
        || name == "id_ed25519"
}

pub(super) fn validate_relative_path(path: &Path) -> Result<()> {
    if path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir | Component::RootDir))
    {
        bail!("unsafe sync path: {:?}", path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repository_identity_must_agree_with_the_manifest_key_and_fit_one_directory() {
        for (key, id) in [("saved", "different"), ("a/b", "a/b")] {
            let raw = serde_json::json!({"format_version": 1, "skills": {key: {
                "id": id, "name": "notes", "source_type": "local", "tags": [],
                "content_hash": "", "files": {}
            }}});
            assert!(SyncManifest::decode(&serde_json::to_vec(&raw).unwrap()).is_err());
        }
    }

    #[test]
    fn decoding_legacy_local_sources_removes_machine_paths_and_normalizes_hashes() {
        let raw = serde_json::json!({"format_version": 1, "skills": {"one": {
            "id": "one", "name": "one", "description": null,
            "source_type": "local", "source_ref": "C:\\Users\\alice\\project",
            "source_subpath": "/Users/alice/project", "source_revision": "local-only",
            "tags": [], "content_hash": "legacy-hash", "files": {"SKILL.md":"hash"}
        }}});
        let normalized = SyncManifest::decode(&serde_json::to_vec(&raw).unwrap()).unwrap();
        let skill = &normalized.skills["one"];
        assert!(skill.source_ref.is_none());
        assert!(skill.source_subpath.is_none());
        assert!(skill.source_revision.is_none());
        assert_eq!(skill.content_hash, portable_hash(skill));
        let serialized = serde_json::to_string(&normalized).unwrap();
        assert!(!serialized.contains("alice"));
        let imported = record_from_portable(
            skill,
            Path::new("/device-b/central/one"),
            "local-hash".into(),
            1,
        );
        assert_eq!(imported.source_ref.as_deref(), None);
    }

    #[test]
    fn legacy_cache_files_are_ignored_without_ignoring_skill_documents() {
        let raw = serde_json::json!({"format_version": 1, "skills": {"one": {
            "id": "one", "name": "one", "description": null,
            "source_type": "git", "source_ref": "https://example.com/repo.git",
            "source_subpath": null, "source_revision": null,
            "tags": [], "content_hash": "old-cache-hash",
            "files": {"SKILL.md":"content", ".skills-hub-cache.json":"old-time", "nested/.skills-hub-cache.json":"old-time", "dist/guide.md":"document"}
        }}});
        let snapshot = SyncManifest::decode(&serde_json::to_vec(&raw).unwrap()).unwrap();
        let skill = &snapshot.skills["one"];
        assert_eq!(skill.files.len(), 2);
        assert!(skill.files.contains_key("dist/guide.md"));
        assert_eq!(skill.content_hash, portable_hash(skill));
    }

    #[test]
    fn aggregate_hash_is_stable() {
        let files = BTreeMap::from([
            ("b.txt".to_string(), "2".to_string()),
            ("a.txt".to_string(), "1".to_string()),
        ]);
        assert_eq!(aggregate_hash(&files), aggregate_hash(&files));
    }

    #[test]
    fn copy_omits_credentials_and_build_outputs() {
        let source = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        fs::write(source.path().join("SKILL.md"), "ok").unwrap();
        fs::write(source.path().join(".env"), "TOKEN=secret").unwrap();
        fs::create_dir(source.path().join("node_modules")).unwrap();
        fs::write(source.path().join("node_modules/a"), "ignored").unwrap();
        copy_skill_files(source.path(), target.path()).unwrap();
        assert!(target.path().join("SKILL.md").exists());
        assert!(!target.path().join(".env").exists());
        assert!(!target.path().join("node_modules").exists());
    }

    #[test]
    fn copy_rejects_private_key_headers_beyond_prefix_without_copying_contents() {
        for label in [
            "PRIVATE KEY",
            "OPENSSH PRIVATE KEY",
            "RSA PRIVATE KEY",
            "EC PRIVATE KEY",
            "DSA PRIVATE KEY",
            "ENCRYPTED PRIVATE KEY",
        ] {
            let source = tempfile::tempdir().unwrap();
            let target = tempfile::tempdir().unwrap();
            let content = format!(
                "{}\n-----BEGIN {label}-----\nnot-a-real-secret\n",
                "documentation\n".repeat(400)
            );
            fs::write(source.path().join("notes.md"), content).unwrap();
            let error = copy_skill_files(source.path(), target.path()).unwrap_err();
            assert!(!error.to_string().contains("not-a-real-secret"));
            assert!(!target.path().join("notes.md").exists());
        }
    }

    #[test]
    fn copy_rejects_private_keys() {
        let source = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        fs::write(source.path().join("deploy.pem"), "private").unwrap();
        assert!(copy_skill_files(source.path(), target.path()).is_err());
    }
}
#[test]
fn legacy_ignore_rules_allow_real_documents_after_migration() {
    let root = tempfile::tempdir().unwrap();
    let repo = git2::Repository::init(root.path()).unwrap();
    fs::write(
        root.path().join(".gitignore"),
        "dist/\nbuild/\ncustom-cache/\n",
    )
    .unwrap();
    SyncManifest::empty().write(root.path()).unwrap();
    assert!(!repo
        .status_should_ignore(Path::new("skills/one/content/dist/guide.md"))
        .unwrap());
    assert!(!repo
        .status_should_ignore(Path::new("skills/one/content/build/manual.md"))
        .unwrap());
    assert!(repo
        .status_should_ignore(Path::new("skills/one/content/.env.production"))
        .unwrap());
    assert!(repo
        .status_should_ignore(Path::new("custom-cache/item"))
        .unwrap());
}

#[test]
#[cfg(unix)]
fn local_dependency_links_survive_without_being_followed_or_uploaded() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("remote");
    let local = root.path().join("local");
    fs::create_dir_all(&source).unwrap();
    fs::write(source.join("SKILL.md"), "remote").unwrap();
    fs::create_dir_all(local.join("node_modules/.bin")).unwrap();
    std::os::unix::fs::symlink("../../outside", local.join("node_modules/.bin/tool")).unwrap();
    let (staging, _) = prepare_library_directory(&source, &local).unwrap();
    assert_eq!(
        fs::read_link(staging.path().join("node_modules/.bin/tool")).unwrap(),
        PathBuf::from("../../outside")
    );
    let exported = root.path().join("export");
    fs::create_dir_all(&exported).unwrap();
    copy_skill_files(staging.path(), &exported).unwrap();
    assert!(!exported.join("node_modules").exists());
}
