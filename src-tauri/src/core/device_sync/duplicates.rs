use super::*;
use crate::core::skill_store::SkillRecord;
use serde::{Deserialize, Serialize};

// Kept until publication and library application finish, so an interruption
// between archiving the imported row and adopting its ID can be resumed.
#[derive(Clone, Serialize, Deserialize)]
struct Pair {
    installed: String,
    imported: String,
    retired_remote_hash: Option<String>,
    previous_installed_hash: Option<String>,
}

pub(super) struct Repairs {
    key: String,
    active: Vec<Pair>,
    deferred: Vec<Pair>,
}

impl Repairs {
    pub fn load(
        store: &SkillStore,
        config: &DeviceSyncConfig,
        records: &[SkillRecord],
        remote: &SyncManifest,
        base: &SyncManifest,
    ) -> Result<Self> {
        let key = format!(
            "device_sync.duplicate_repairs.{}",
            serde_json::to_string(&(&config.remote_url, &config.branch))?
        );
        let mut pairs: Vec<Pair> = store
            .get_setting(&key)?
            .map(|v| serde_json::from_str(&v))
            .transpose()?
            .unwrap_or_default();
        // A second device may finish consolidation while this device is waiting
        // for a choice. Follow the ID that actually survived publication.
        pairs.retain(|p| remote.skills.contains_key(&p.imported));
        let mut by_name: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for skill in records {
            by_name.entry(&skill.name).or_default().push(skill);
        }
        for (name, group) in by_name {
            let [first, second] = group.as_slice() else {
                continue;
            };
            let (installed, imported) = if first.has_unbound_local_source() {
                (second, first)
            } else {
                (first, second)
            };
            if installed.source_type != "local"
                || installed.has_unbound_local_source()
                || !imported.has_unbound_local_source()
                || !config.scope.includes(&installed.id)
                || !config.scope.includes(&imported.id)
                || pairs
                    .iter()
                    .any(|p| p.installed == installed.id || p.imported == imported.id)
                || !store.list_skill_targets(&imported.id)?.is_empty()
                || !store.was_skill_imported_by_device_sync(&imported.id, imported.created_at)?
            {
                continue;
            }
            let Some(other) = remote.skills.get(&imported.id) else {
                continue;
            };
            let retired = remote.skills.get(&installed.id);
            if other.name != *name
                || other.source_type != "local"
                || retired.is_some_and(|s| s.name != *name || s.source_type != "local")
                || remote
                    .skills
                    .values()
                    .any(|s| s.name == *name && s.id != installed.id && s.id != imported.id)
            {
                continue;
            }
            let staging = tempfile::tempdir()?;
            let copy = manifest::export_skill(store, (*imported).clone(), staging.path())?;
            let base_hash = |id: &str| base.skills.get(id).map(|s| &s.content_hash);
            let matches_copy = |snapshot: &manifest::PortableSkill| {
                if snapshot.content_hash == copy.content_hash {
                    return true;
                }
                // Startup can fill a missing description from the unchanged SKILL.md.
                // That derived field alone does not constitute a third version.
                if snapshot.description.is_some()
                    || copy.description.is_none()
                    || snapshot.files != copy.files
                {
                    return false;
                }
                let derived =
                    crate::core::installer::parse_skill_md(&staging.path().join("SKILL.md"))
                        .and_then(|(_, description)| description);
                if derived != copy.description {
                    return false;
                }
                let mut normalized = snapshot.clone();
                normalized.description = derived;
                portable_hash(&normalized) == copy.content_hash
            };
            if !matches_copy(other) && !base.skills.get(&imported.id).is_some_and(matches_copy) {
                continue; // An independently edited third version must remain available.
            }
            if let Some(retired) = retired {
                if base_hash(&installed.id) != Some(&retired.content_hash)
                    && manifest::export_skill(store, (*installed).clone(), staging.path())?
                        .content_hash
                        != retired.content_hash
                {
                    continue; // Reconcile the concurrent edit on the original ID first.
                }
            }
            pairs.push(Pair {
                installed: installed.id.clone(),
                imported: imported.id.clone(),
                retired_remote_hash: retired.map(|s| s.content_hash.clone()),
                previous_installed_hash: base_hash(&installed.id).cloned(),
            });
        }
        let aliases = store.scope_aliases()?;
        let (active, deferred) = pairs.into_iter().partition(|p| {
            config.scope.includes(&p.imported)
                && (config.scope.includes(&p.installed)
                    || aliases.get(&p.installed) == Some(&p.imported))
        });
        Ok(Self {
            key,
            active,
            deferred,
        })
    }

    pub fn project(
        &self,
        records: &mut Vec<SkillRecord>,
        mappings: &mut BTreeMap<String, String>,
        scope: &mut types::SyncScope,
    ) {
        // While a repair is paused, both repository IDs represent the excluded Skill.
        for pair in &self.deferred {
            match scope.mode {
                types::SyncScopeMode::Include => {
                    scope.include.remove(&pair.installed);
                    scope.include.remove(&pair.imported);
                }
                types::SyncScopeMode::Exclude => {
                    scope
                        .exclude
                        .extend([pair.installed.clone(), pair.imported.clone()]);
                }
                types::SyncScopeMode::All => {}
            }
        }
        for pair in &self.active {
            if records.iter().any(|s| s.id == pair.installed) {
                records.retain(|s| s.id != pair.imported);
                mappings.insert(pair.installed.clone(), pair.imported.clone());
            }
            if scope.mode == types::SyncScopeMode::Include {
                scope.include.insert(pair.installed.clone());
            }
        }
    }

    pub fn adjust_bases(
        &self,
        base: &mut SyncManifest,
        remote: &SyncManifest,
        local: &SyncManifest,
    ) {
        for pair in &self.active {
            if let (Some(old), Some(hash)) = (
                remote.skills.get(&pair.installed),
                &pair.retired_remote_hash,
            ) {
                let mut original = old.clone();
                original.content_hash.clone_from(hash);
                base.skills.insert(pair.installed.clone(), original);
            }
            if remote.skills.contains_key(&pair.imported) {
                base.skills.remove(&pair.imported);
                // Another device has already chosen the surviving version. An
                // unchanged installation should follow that decision.
                if pair.retired_remote_hash.is_none() {
                    if let Some(current) = local
                        .skills
                        .get(&pair.imported)
                        .filter(|s| Some(&s.content_hash) == pair.previous_installed_hash.as_ref())
                    {
                        base.skills.insert(pair.imported.clone(), current.clone());
                    }
                }
            }
        }
    }

    pub fn stage(&self, service: &DeviceSyncService<'_>) -> Result<()> {
        if self.active.is_empty() {
            return Ok(());
        }
        let pending: Vec<_> = self.active.iter().chain(&self.deferred).collect();
        service
            .store
            .set_setting(&self.key, &serde_json::to_string(&pending)?)?;
        for pair in &self.active {
            if service.store.get_skill_by_id(&pair.installed)?.is_none() {
                continue;
            }
            if let Some(copy) = service.store.get_skill_by_id(&pair.imported)? {
                anyhow::ensure!(
                    copy.has_unbound_local_source()
                        && service.store.list_skill_targets(&copy.id)?.is_empty(),
                    "device sync duplicate now has a local binding"
                );
                crate::core::recycle_bin::RecycleBinService::new(
                    service.store,
                    service.workspace_root.join("trash"),
                )
                .archive(
                    &copy.id,
                    crate::core::recycle_bin::DeletionSource::Sync,
                    now_ms(),
                )?;
            }
        }
        Ok(())
    }

    pub fn remaining_setting(&self) -> Result<(String, String)> {
        Ok((self.key.clone(), serde_json::to_string(&self.deferred)?))
    }
}
