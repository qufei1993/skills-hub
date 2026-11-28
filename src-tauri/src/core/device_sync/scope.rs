use super::*;
use crate::core::skill_store::SkillRecord;
use types::{ScopeSkill, SyncScope};

// None means this device had never synchronized the Skill when it skipped it.
type PausedBases = BTreeMap<String, Option<String>>;

pub(super) fn paused_bases_key(config: &DeviceSyncConfig) -> Result<String> {
    Ok(format!(
        "device_sync.paused_bases.{}",
        serde_json::to_string(&(&config.remote_url, &config.branch))?
    ))
}

pub(super) struct PreparedMerge {
    pub local: SyncManifest,
    pub export: tempfile::TempDir,
    pub plan: MergePlan,
    pub base_commit: Option<git2::Oid>,
    pub paused_bases: PausedBases,
    pub mappings: BTreeMap<String, String>,
    pub scope: SyncScope,
    pub repairs: duplicates::Repairs,
}

// Match against both complete inventories. Filtering either side first can turn
// two installations of one Skill into an apparent upload or download.
fn identity_mappings(
    local: &[SkillRecord],
    repository: &SyncManifest,
    known: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>> {
    let mut local_names = BTreeMap::new();
    let mut remote_names = BTreeMap::new();
    for skill in local {
        *local_names.entry(&skill.name).or_insert(0) += 1;
    }
    for skill in repository.skills.values() {
        *remote_names.entry(&skill.name).or_insert(0) += 1;
    }
    let by_id: BTreeMap<_, _> = local.iter().map(|s| (&s.id, s)).collect();
    let mut matches: BTreeMap<_, _> = known
        .iter()
        .filter(|(old, new)| {
            !repository.skills.contains_key(*old)
                && !by_id.contains_key(new)
                && by_id
                    .get(old)
                    .zip(repository.skills.get(*new))
                    .is_some_and(|(local, remote)| !distinct_git_sources(local, remote))
        })
        .map(|(old, new)| (old.clone(), new.clone()))
        .collect();
    let claimed: BTreeSet<_> = matches.values().collect();
    let remote: Vec<_> = repository
        .skills
        .values()
        .filter(|s| !by_id.contains_key(&s.id) && !claimed.contains(&s.id))
        .collect();
    let local: Vec<_> = local
        .iter()
        .filter(|s| !repository.skills.contains_key(&s.id) && !matches.contains_key(&s.id))
        .collect();
    if remote.is_empty() || local.is_empty() {
        return Ok(matches);
    }
    let mut candidates = Vec::new();
    for skill in &local {
        for other in &remote {
            if same_source(skill, other) {
                candidates.push((&skill.id, &other.id));
            }
        }
    }
    unique_matches(&candidates, &mut matches);
    // Preserve content-based reconciliation for installations from different
    // locations, after stronger source matches have claimed their counterparts.
    let claimed: BTreeSet<_> = matches.values().collect();
    let remaining: Vec<_> = remote
        .into_iter()
        .filter(|s| !claimed.contains(&s.id))
        .collect();
    if !remaining.is_empty() {
        candidates.clear();
        for skill in local.iter().filter(|s| !matches.contains_key(&s.id)) {
            let files = manifest::identity_files(Path::new(&skill.central_path))?;
            if files.is_empty() {
                continue;
            }
            for other in &remaining {
                if files == other.files && !distinct_git_sources(skill, other) {
                    candidates.push((&skill.id, &other.id));
                }
            }
        }
        unique_matches(&candidates, &mut matches);
        // Local directory sources have no portable URL and independent edits
        // change their hashes. Only pair names unique in both full inventories.
        for skill in local {
            if skill.source_type != "local"
                || local_names[&skill.name] != 1
                || matches.contains_key(&skill.id)
            {
                continue;
            }
            if let Some(other) = remaining.iter().find(|r| {
                r.source_type == "local"
                    && r.name == skill.name
                    && remote_names[&r.name] == 1
                    && !matches.values().any(|id| id == &r.id)
            }) {
                matches.insert(skill.id.clone(), other.id.clone());
            }
        }
    }
    Ok(matches)
}

fn same_source(local: &SkillRecord, remote: &manifest::PortableSkill) -> bool {
    if local.source_type == "local" || local.source_type != remote.source_type {
        return false;
    }
    let (Some(source), Some(reference)) = (&local.source_ref, &remote.source_ref) else {
        return false;
    };
    if local.source_type == "git" {
        crate::core::installer::same_sync_skill_source(
            source,
            local.source_subpath.as_deref(),
            reference,
            remote.source_subpath.as_deref(),
        )
    } else {
        source == reference && local.source_subpath == remote.source_subpath
    }
}

// A shared template can produce identical files in unrelated repositories or subpaths.
fn distinct_git_sources(local: &SkillRecord, remote: &manifest::PortableSkill) -> bool {
    local.source_type == "git"
        && remote.source_type == "git"
        && local.source_ref.is_some()
        && remote.source_ref.is_some()
        && !same_source(local, remote)
}

fn unique_matches(pairs: &[(&String, &String)], matches: &mut BTreeMap<String, String>) {
    let mut local_counts = BTreeMap::new();
    let mut remote_counts = BTreeMap::new();
    for &(local, remote) in pairs {
        *local_counts.entry(local).or_insert(0) += 1;
        *remote_counts.entry(remote).or_insert(0) += 1;
    }
    for &(local, remote) in pairs {
        if local_counts[local] == 1 && remote_counts[remote] == 1 {
            matches.insert(local.clone(), remote.clone());
        }
    }
}

impl DeviceSyncService<'_> {
    fn match_scope_skills(
        &self,
        config: &DeviceSyncConfig,
        local: &[SkillRecord],
        remote: &SyncManifest,
        remember: bool,
    ) -> Result<BTreeMap<String, String>> {
        let key = format!(
            "device_sync.scope_matches.{}",
            serde_json::to_string(&(&config.remote_url, &config.branch))?
        );
        let known = self
            .store
            .get_setting(&key)?
            .map(|raw| serde_json::from_str(&raw))
            .transpose()?
            .unwrap_or_default();
        let matches = identity_mappings(local, remote, &known)?;
        // Local-directory installs have no portable source. Keep a verified match
        // from the picker so independent edits before the first sync cannot split it.
        if remember && matches != known {
            self.store
                .set_setting(&key, &serde_json::to_string(&matches)?)?;
        }
        Ok(matches)
    }

    pub(super) fn paused_bases(&self, config: &DeviceSyncConfig) -> Result<PausedBases> {
        self.store
            .get_setting(&paused_bases_key(config)?)?
            .map(|raw| serde_json::from_str(&raw).context("decode paused Skill baselines"))
            .transpose()
            .map(Option::unwrap_or_default)
    }

    pub(super) fn prepare_scoped_merge(
        &self,
        repo: &git2::Repository,
        config: &DeviceSyncConfig,
        head: Option<git2::Oid>,
        device_id: &str,
        repository: &SyncManifest,
    ) -> Result<PreparedMerge> {
        let records = self.store.list_skills()?;
        let (mut base, base_commit) = self.base_manifest(repo, config, head, device_id)?;
        let repairs = duplicates::Repairs::load(self.store, config, &records, repository, &base)?;
        let mut mappings = self.match_scope_skills(config, &records, repository, false)?;
        let mut scope = config.scope.clone();
        scope.remap_ids(&mappings);
        let mut records = records;
        repairs.project(&mut records, &mut mappings, &mut scope);
        let mut paused = self.paused_bases(config)?;
        for id in base
            .skills
            .keys()
            .chain(repository.skills.keys())
            .filter(|id| !scope.includes(id))
        {
            paused.entry(id.clone()).or_insert_with(|| {
                base_commit
                    .filter(|_| base.skills.contains_key(id))
                    .map(|oid| oid.to_string())
            });
        }
        let mut historical_manifests = BTreeMap::new();
        let mut skill_commits = BTreeMap::new();
        for (id, commit) in paused.iter().filter(|(id, _)| scope.includes(id)) {
            base.skills.remove(id);
            if let Some(commit) = commit {
                let oid = git2::Oid::from_str(commit)?;
                let snapshot = match historical_manifests.entry(oid) {
                    std::collections::btree_map::Entry::Vacant(entry) => {
                        entry.insert(git_repo::manifest_at(repo, oid)?)
                    }
                    std::collections::btree_map::Entry::Occupied(entry) => entry.into_mut(),
                };
                if let Some(skill) = snapshot.skills.remove(id) {
                    base.skills.insert(id.clone(), skill);
                }
                skill_commits.insert(id.clone(), oid);
            }
        }
        paused.retain(|id, _| !scope.includes(id));
        let mut remote = repository.clone();
        remote.skills.retain(|id, _| scope.includes(id));
        let export = tempfile::Builder::new()
            .prefix("export-")
            .tempdir_in(&self.workspace_root)?;
        let local =
            manifest::export_scoped_library(self.store, records, export.path(), &scope, &mappings)?;
        // When another device retired an old ID, compare the installation with
        // its own previous version before following the surviving repository ID.
        for (old, new) in &mappings {
            if repository.skills.contains_key(old) {
                continue;
            }
            if let (Some(previous), Some(current)) = (base.skills.get(old), local.skills.get(new)) {
                if previous.content_hash == current.content_hash {
                    base.skills.insert(new.clone(), current.clone());
                } else {
                    base.skills.remove(new);
                }
            }
        }
        repairs.adjust_bases(&mut base, repository, &local);
        // A user's explicit resolution takes precedence over the historical baseline.
        skill_commits.extend(self.apply_resolved_bases(repo, config, base_commit, &mut base)?);
        base.skills.retain(|id, _| scope.includes(id));
        let plan = plan_merge_with_text(&base, &local, &remote, |id, path| {
            merge_snapshot_file(
                repo,
                skill_commits.get(id).copied().or(base_commit),
                head,
                export.path(),
                [&base, &local, &remote],
                id,
                path,
            )
        })?;
        Ok(PreparedMerge {
            local,
            export,
            plan,
            base_commit,
            paused_bases: paused,
            repairs,
            mappings,
            scope,
        })
    }

    pub fn scope_skills(&self, refresh_remote: bool) -> Result<Vec<ScopeSkill>> {
        let _guard = try_lock_device_sync()?;
        let config = self.require_config()?;
        let path = self.workspace_root.join("repository");
        let remote = if refresh_remote {
            let proxy = get_github_proxy_url(self.store)?;
            let token = self.read_token(&config, &proxy)?;
            let repo = git_repo::open_or_clone(&path, &config, token.as_deref(), &proxy)
                .context(read_failure_context(&config))?;
            git_repo::fetch_and_checkout(&repo, &config, token.as_deref(), &proxy)
                .context(read_failure_context(&config))?
                .map(|oid| git_repo::manifest_at(&repo, oid))
                .transpose()?
        } else if path.join(".git").exists() {
            let repo = git2::Repository::open(&path)?;
            git_repo::remote_head(&repo, &config)
                .filter(|_| git_repo::origin_matches(&repo, &config))
                .map(|oid| git_repo::manifest_at(&repo, oid))
                .transpose()?
        } else {
            None
        };
        let has_snapshot = remote.is_some();
        let remote = remote.unwrap_or_default();
        let local = self.store.list_skills()?;
        let mappings = self.match_scope_skills(&config, &local, &remote, has_snapshot)?;
        let mut skills = BTreeMap::new();
        let mut local_tags = self.store.tag_names_by_skill()?;
        for skill in local {
            let tags = local_tags.remove(&skill.id).unwrap_or_default();
            let id = mappings.get(&skill.id).unwrap_or(&skill.id).clone();
            let aliases = if id == skill.id {
                vec![]
            } else {
                vec![skill.id]
            };
            skills.insert(
                id.clone(),
                ScopeSkill {
                    id,
                    name: skill.name,
                    local: true,
                    remote: false,
                    aliases,
                    tags,
                },
            );
        }
        for (id, skill) in remote.skills {
            skills
                .entry(id.clone())
                .or_insert_with(|| ScopeSkill {
                    id,
                    name: skill.name,
                    local: false,
                    remote: true,
                    aliases: vec![],
                    tags: skill.tags,
                })
                .remote = true;
        }
        // A settings drawer can be open while a scheduled sync adopts an ID.
        for (old, local_id) in self.store.scope_aliases()? {
            let id = mappings.get(&local_id).unwrap_or(&local_id);
            if !skills.contains_key(&old) {
                if let Some(skill) = skills.get_mut(id) {
                    skill.aliases.push(old);
                }
            }
        }
        let mut skills: Vec<_> = skills.into_values().collect();
        skills.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(skills)
    }
}
