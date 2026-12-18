use anyhow::{Context, Result};

use crate::services::operation_lock::{OperationKind, OperationLock, OperationLockError};
use serde::{Deserialize, Serialize};

use super::installer::{
    acquire_skill_update_lock, update_managed_skill_from_source_with_lock_held,
};
use super::skill_store::SkillStore;

pub const AUTO_UPDATE_ENABLED_KEY: &str = "skill_auto_update_enabled";
pub const AUTO_UPDATE_INTERVAL_HOURS_KEY: &str = "skill_auto_update_interval_hours";
pub const AUTO_UPDATE_SCHEDULE_TYPE_KEY: &str = "skill_auto_update_schedule_type";
pub const AUTO_UPDATE_INTERVAL_VALUE_KEY: &str = "skill_auto_update_interval_value";
pub const AUTO_UPDATE_INTERVAL_UNIT_KEY: &str = "skill_auto_update_interval_unit";
pub const AUTO_UPDATE_DAILY_TIME_KEY: &str = "skill_auto_update_daily_time";
pub const AUTO_UPDATE_LAST_RUN_AT_KEY: &str = "skill_auto_update_last_run_at";
pub const AUTO_UPDATE_LAST_STARTED_AT_KEY: &str = "skill_auto_update_last_started_at";
pub const AUTO_UPDATE_LAST_FINISHED_AT_KEY: &str = "skill_auto_update_last_finished_at";
pub const AUTO_UPDATE_LAST_STATUS_KEY: &str = "skill_auto_update_last_status";
pub const AUTO_UPDATE_LAST_ERROR_KEY: &str = "skill_auto_update_last_error";
pub const AUTO_UPDATE_LAST_CHECKED_KEY: &str = "skill_auto_update_last_checked";
pub const AUTO_UPDATE_LAST_UNCHANGED_KEY: &str = "skill_auto_update_last_unchanged";
pub const AUTO_UPDATE_LAST_UPDATED_KEY: &str = "skill_auto_update_last_updated";
pub const AUTO_UPDATE_LAST_FAILED_KEY: &str = "skill_auto_update_last_failed";
pub const AUTO_UPDATE_PROGRESS_KEY: &str = "skill_auto_update_progress";

pub const DEFAULT_AUTO_UPDATE_INTERVAL_HOURS: i64 = 24;
pub const DEFAULT_AUTO_UPDATE_DAILY_TIME: &str = "03:00";
const AUTO_UPDATE_STARTUP_GRACE_MS: i64 = 60_000;
const MIN_AUTO_UPDATE_INTERVAL_HOURS: i64 = 1;
const MAX_AUTO_UPDATE_INTERVAL_HOURS: i64 = 24 * 30;
const MIN_AUTO_UPDATE_INTERVAL_MINUTES: i64 = 15;
const MAX_AUTO_UPDATE_INTERVAL_MINUTES: i64 = 24 * 30 * 60;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutoUpdateScheduleType {
    Interval,
    Daily,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutoUpdateIntervalUnit {
    Minutes,
    Hours,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AutoUpdateSchedule {
    pub schedule_type: AutoUpdateScheduleType,
    pub interval_value: i64,
    pub interval_unit: AutoUpdateIntervalUnit,
    pub daily_time: String,
}

impl AutoUpdateSchedule {
    pub fn interval_minutes(&self) -> i64 {
        match self.interval_unit {
            AutoUpdateIntervalUnit::Minutes => self.interval_value,
            AutoUpdateIntervalUnit::Hours => self.interval_value.saturating_mul(60),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoUpdateConfig {
    pub enabled: bool,
    pub interval_hours: i64,
    pub schedule: AutoUpdateSchedule,
    pub local_skill_count: usize,
    pub protected_local_skill_count: usize,
    pub last_run_at: Option<i64>,
    pub last_started_at: Option<i64>,
    pub last_finished_at: Option<i64>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub last_checked: usize,
    pub last_unchanged: usize,
    pub last_updated: usize,
    pub last_failed: usize,
    pub progress: AutoUpdateProgressSnapshot,
}

#[derive(Clone, Debug, Serialize)]
pub struct AutoUpdateRunResult {
    pub checked: usize,
    pub unchanged: usize,
    pub updated: usize,
    pub failed: usize,
    pub errors: Vec<String>,
    pub progress: AutoUpdateProgressSnapshot,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct AutoUpdateProgressSnapshot {
    pub total: usize,
    pub succeeded: Vec<AutoUpdateSkillProgress>,
    pub failed: Vec<AutoUpdateSkillProgress>,
    pub running: Option<AutoUpdateSkillProgress>,
    pub pending: Vec<AutoUpdateSkillProgress>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AutoUpdateSkillProgress {
    pub skill_id: String,
    pub name: String,
    pub reason: Option<String>,
}

pub fn get_auto_update_config(store: &SkillStore) -> Result<AutoUpdateConfig> {
    let config = read_auto_update_config(store)?;
    if !may_have_interrupted_auto_update(&config) {
        return Ok(config);
    }
    let data_dir = store
        .db_path()
        .parent()
        .context("database has no parent directory")?;
    let _lock = match OperationLock::acquire_in(data_dir, OperationKind::AutoUpdate) {
        Ok(lock) => lock,
        Err(OperationLockError::Busy(_)) => return Ok(config),
        Err(error) => return Err(error.into()),
    };
    let mut config = read_auto_update_config(store)?;
    if may_have_interrupted_auto_update(&config) {
        record_auto_update_stopped(store, &mut config)?;
    }
    Ok(config)
}

fn may_have_interrupted_auto_update(config: &AutoUpdateConfig) -> bool {
    config.last_status.as_deref() == Some("running")
        && config.last_started_at.map_or(true, |started_at| {
            now_ms().saturating_sub(started_at) >= AUTO_UPDATE_STARTUP_GRACE_MS
        })
}

fn record_auto_update_stopped(store: &SkillStore, config: &mut AutoUpdateConfig) -> Result<()> {
    if let Some(interrupted) = config.progress.running.take() {
        config.progress.pending.insert(0, interrupted);
    }
    let finished_at = now_ms();
    store.set_settings(&[
        (AUTO_UPDATE_LAST_FINISHED_AT_KEY, &finished_at.to_string()),
        (
            AUTO_UPDATE_LAST_CHECKED_KEY,
            &config.last_checked.to_string(),
        ),
        (
            AUTO_UPDATE_LAST_UNCHANGED_KEY,
            &config.last_unchanged.to_string(),
        ),
        (
            AUTO_UPDATE_PROGRESS_KEY,
            &serde_json::to_string(&config.progress)?,
        ),
        (AUTO_UPDATE_LAST_STATUS_KEY, "stopped"),
    ])?;
    config.last_finished_at = Some(finished_at);
    config.last_status = Some("stopped".to_string());
    Ok(())
}

fn auto_update_enabled(store: &SkillStore) -> Result<bool> {
    Ok(store.get_setting(AUTO_UPDATE_ENABLED_KEY)?.as_deref() == Some("true"))
}

fn read_auto_update_config(store: &SkillStore) -> Result<AutoUpdateConfig> {
    let enabled = auto_update_enabled(store)?;
    let interval_hours = store
        .get_setting(AUTO_UPDATE_INTERVAL_HOURS_KEY)?
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| (MIN_AUTO_UPDATE_INTERVAL_HOURS..=MAX_AUTO_UPDATE_INTERVAL_HOURS).contains(v))
        .unwrap_or(DEFAULT_AUTO_UPDATE_INTERVAL_HOURS);
    let schedule = get_auto_update_schedule(store, interval_hours)?;
    let last_run_at = store
        .get_setting(AUTO_UPDATE_LAST_RUN_AT_KEY)?
        .and_then(|v| v.parse::<i64>().ok());
    let last_started_at = store
        .get_setting(AUTO_UPDATE_LAST_STARTED_AT_KEY)?
        .and_then(|v| v.parse::<i64>().ok())
        .or(last_run_at);
    let last_status = store.get_setting(AUTO_UPDATE_LAST_STATUS_KEY)?;
    let mut last_finished_at = store
        .get_setting(AUTO_UPDATE_LAST_FINISHED_AT_KEY)?
        .and_then(|v| v.parse::<i64>().ok());
    if last_finished_at.is_none() && last_status.as_deref() != Some("running") {
        last_finished_at = last_run_at;
    }
    let last_error = store.get_setting(AUTO_UPDATE_LAST_ERROR_KEY)?;
    let last_checked = parse_usize_setting(store, AUTO_UPDATE_LAST_CHECKED_KEY)?;
    let last_updated = parse_usize_setting(store, AUTO_UPDATE_LAST_UPDATED_KEY)?;
    let last_failed = parse_usize_setting(store, AUTO_UPDATE_LAST_FAILED_KEY)?;
    let last_unchanged = match store.get_setting(AUTO_UPDATE_LAST_UNCHANGED_KEY)? {
        Some(value) => value.parse::<usize>().unwrap_or(0),
        None if last_status.as_deref() != Some("running") => {
            last_checked.saturating_sub(last_updated.saturating_add(last_failed))
        }
        None => 0,
    };
    let mut progress = parse_progress_setting(store)?;
    let last_checked =
        if matches!(last_status.as_deref(), Some("running" | "stopped")) && progress.total > 0 {
            progress.succeeded.len() + progress.failed.len()
        } else {
            last_checked
        };
    if progress_is_empty(&progress) {
        progress = legacy_error_progress(store, last_checked, last_error.as_deref())?;
    }
    let (local_skill_count, protected_local_skill_count) = count_local_auto_update_skills(store)?;

    Ok(AutoUpdateConfig {
        enabled,
        interval_hours,
        schedule,
        local_skill_count,
        protected_local_skill_count,
        last_run_at,
        last_started_at,
        last_finished_at,
        last_status,
        last_error,
        last_checked,
        last_unchanged,
        last_updated,
        last_failed,
        progress,
    })
}

pub fn set_auto_update_config(
    store: &SkillStore,
    config: AutoUpdateConfig,
) -> Result<AutoUpdateConfig> {
    validate_schedule(&config.schedule)?;
    let interval_hours = schedule_to_legacy_interval_hours(&config.schedule);
    store.set_settings(&[
        (
            AUTO_UPDATE_ENABLED_KEY,
            if config.enabled { "true" } else { "false" },
        ),
        (AUTO_UPDATE_INTERVAL_HOURS_KEY, &interval_hours.to_string()),
        (
            AUTO_UPDATE_SCHEDULE_TYPE_KEY,
            match config.schedule.schedule_type {
                AutoUpdateScheduleType::Interval => "interval",
                AutoUpdateScheduleType::Daily => "daily",
            },
        ),
        (
            AUTO_UPDATE_INTERVAL_VALUE_KEY,
            &config.schedule.interval_value.to_string(),
        ),
        (
            AUTO_UPDATE_INTERVAL_UNIT_KEY,
            match config.schedule.interval_unit {
                AutoUpdateIntervalUnit::Minutes => "minutes",
                AutoUpdateIntervalUnit::Hours => "hours",
            },
        ),
        (AUTO_UPDATE_DAILY_TIME_KEY, &config.schedule.daily_time),
    ])?;
    get_auto_update_config(store)
}

pub fn is_auto_update_due(config: &AutoUpdateConfig, now_ms: i64) -> bool {
    if !config.enabled {
        return false;
    }
    let Some(last_run_at) = config.last_run_at else {
        return true;
    };
    let interval_ms = config
        .schedule
        .interval_minutes()
        .saturating_mul(60)
        .saturating_mul(1000);
    now_ms.saturating_sub(last_run_at) >= interval_ms
}

#[allow(dead_code)]
pub fn list_auto_update_skill_ids(store: &SkillStore) -> Result<Vec<String>> {
    Ok(list_auto_update_skill_entries(store)?
        .into_iter()
        .map(|skill| skill.skill_id)
        .collect())
}

pub fn run_auto_update_now<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    store: &SkillStore,
) -> Result<AutoUpdateRunResult> {
    let paths = crate::runtime_paths_for_tauri(app)?;
    let _update_lock = acquire_skill_update_lock(&paths, store)?;
    let entries = list_auto_update_skill_entries(store)?;
    let mut progress = AutoUpdateProgressSnapshot {
        total: entries.len(),
        pending: entries.clone(),
        ..AutoUpdateProgressSnapshot::default()
    };
    record_auto_update_started(store, entries.len())?;
    record_auto_update_progress_snapshot(store, &progress)?;
    let mut result = AutoUpdateRunResult {
        checked: 0,
        unchanged: 0,
        updated: 0,
        failed: 0,
        errors: Vec::new(),
        progress: progress.clone(),
    };

    for entry in entries {
        let skill_id = entry.skill_id.clone();
        progress.running = Some(entry.clone());
        progress
            .pending
            .retain(|pending| pending.skill_id != skill_id);
        record_auto_update_progress_snapshot(store, &progress)?;

        match update_managed_skill_from_source_with_lock_held(&paths, store, &skill_id, true) {
            Ok(update) => {
                if update.changed {
                    result.updated += 1;
                } else {
                    result.unchanged += 1;
                }
                progress.succeeded.push(AutoUpdateSkillProgress {
                    skill_id,
                    name: update.name,
                    reason: if update.pending_targets.is_empty() {
                        None
                    } else {
                        Some(format!("TOOLS_PENDING|{}", update.pending_targets.len()))
                    },
                });
            }
            Err(err) => {
                result.failed += 1;
                let reason = format!("{:#}", err);
                result.errors.push(format!("{}: {}", skill_id, reason));
                progress.failed.push(AutoUpdateSkillProgress {
                    skill_id,
                    name: entry.name,
                    reason: Some(reason),
                });
            }
        }
        result.checked += 1;
        progress.running = None;
        result.progress = progress.clone();
        record_auto_update_progress(store, &result)?;
    }

    record_auto_update_result(store, &result)?;
    Ok(result)
}

pub fn trigger_auto_update(store: &SkillStore) -> Result<()> {
    trigger_auto_update_with(store, super::system_scheduler::trigger_auto_update_task_now)
}

fn trigger_auto_update_with(
    store: &SkillStore,
    trigger: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let data_dir = store
        .db_path()
        .parent()
        .context("database has no parent directory")?;
    let lock = OperationLock::acquire_in(data_dir, OperationKind::AutoUpdate)?;
    let existing = read_auto_update_config(store)?;
    if existing.last_status.as_deref() == Some("running")
        && !may_have_interrupted_auto_update(&existing)
    {
        anyhow::bail!("UPDATE_IN_PROGRESS|auto-update starting");
    }
    record_auto_update_triggered(store)?;
    let started_at = read_auto_update_config(store)?.last_started_at;
    drop(lock);
    if let Err(error) = trigger() {
        match OperationLock::acquire_in(data_dir, OperationKind::AutoUpdate) {
            Ok(_lock) => {
                let mut config = read_auto_update_config(store)?;
                if config.last_status.as_deref() == Some("running")
                    && config.last_started_at == started_at
                {
                    record_auto_update_stopped(store, &mut config)?;
                }
            }
            Err(OperationLockError::Busy(_)) => {}
            Err(lock_error) => return Err(error.context(lock_error)),
        }
        return Err(error);
    }
    Ok(())
}

pub fn record_auto_update_triggered(store: &SkillStore) -> Result<()> {
    let entries = list_auto_update_skill_entries(store)?;
    record_auto_update_started(store, entries.len())?;
    record_auto_update_progress_snapshot(
        store,
        &AutoUpdateProgressSnapshot {
            total: entries.len(),
            pending: entries,
            ..AutoUpdateProgressSnapshot::default()
        },
    )
}

fn record_auto_update_started(store: &SkillStore, total: usize) -> Result<()> {
    let started_at = now_ms().to_string();
    let progress = AutoUpdateProgressSnapshot {
        total,
        ..Default::default()
    };
    store.set_settings(&[
        (AUTO_UPDATE_LAST_RUN_AT_KEY, &started_at),
        (AUTO_UPDATE_LAST_STARTED_AT_KEY, &started_at),
        (AUTO_UPDATE_LAST_FINISHED_AT_KEY, ""),
        (AUTO_UPDATE_LAST_STATUS_KEY, "running"),
        (AUTO_UPDATE_LAST_CHECKED_KEY, "0"),
        (AUTO_UPDATE_LAST_UNCHANGED_KEY, "0"),
        (AUTO_UPDATE_LAST_UPDATED_KEY, "0"),
        (AUTO_UPDATE_LAST_FAILED_KEY, "0"),
        (AUTO_UPDATE_LAST_ERROR_KEY, ""),
        (AUTO_UPDATE_PROGRESS_KEY, &serde_json::to_string(&progress)?),
    ])
}

fn record_auto_update_progress(store: &SkillStore, result: &AutoUpdateRunResult) -> Result<()> {
    store.set_settings(&[
        (AUTO_UPDATE_LAST_STATUS_KEY, "running"),
        (AUTO_UPDATE_LAST_CHECKED_KEY, &result.checked.to_string()),
        (
            AUTO_UPDATE_LAST_UNCHANGED_KEY,
            &result.unchanged.to_string(),
        ),
        (AUTO_UPDATE_LAST_UPDATED_KEY, &result.updated.to_string()),
        (AUTO_UPDATE_LAST_FAILED_KEY, &result.failed.to_string()),
        (AUTO_UPDATE_LAST_ERROR_KEY, &result.errors.join("\n")),
        (
            AUTO_UPDATE_PROGRESS_KEY,
            &serde_json::to_string(&result.progress)?,
        ),
    ])
}

fn record_auto_update_progress_snapshot(
    store: &SkillStore,
    progress: &AutoUpdateProgressSnapshot,
) -> Result<()> {
    store.set_setting(
        AUTO_UPDATE_PROGRESS_KEY,
        &serde_json::to_string(progress).unwrap_or_else(|_| "{}".to_string()),
    )?;
    Ok(())
}

pub(crate) fn should_run_background_update(
    store: &SkillStore,
    args: impl IntoIterator<Item = String>,
) -> Result<bool> {
    let mut scheduled = false;
    for arg in args {
        match arg.as_str() {
            "--run-once" => return Ok(true),
            "--scheduled" | "--force" => scheduled = true,
            _ => {}
        }
    }
    if scheduled {
        return auto_update_enabled(store);
    }
    Ok(is_auto_update_due(
        &read_auto_update_config(store)?,
        now_ms(),
    ))
}

fn record_auto_update_result(store: &SkillStore, result: &AutoUpdateRunResult) -> Result<()> {
    let pending = result.progress.succeeded.iter().any(|item| {
        item.reason
            .as_deref()
            .is_some_and(|reason| reason.starts_with("TOOLS_PENDING|"))
    });
    let status = if result.failed > 0 {
        "error"
    } else if pending {
        "partial"
    } else {
        "ok"
    };
    let finished_at = now_ms();
    store.set_setting(AUTO_UPDATE_LAST_RUN_AT_KEY, &finished_at.to_string())?;
    store.set_setting(AUTO_UPDATE_LAST_FINISHED_AT_KEY, &finished_at.to_string())?;
    store.set_setting(AUTO_UPDATE_LAST_STATUS_KEY, status)?;
    store.set_setting(AUTO_UPDATE_LAST_CHECKED_KEY, &result.checked.to_string())?;
    store.set_setting(
        AUTO_UPDATE_LAST_UNCHANGED_KEY,
        &result.unchanged.to_string(),
    )?;
    store.set_setting(AUTO_UPDATE_LAST_UPDATED_KEY, &result.updated.to_string())?;
    store.set_setting(AUTO_UPDATE_LAST_FAILED_KEY, &result.failed.to_string())?;
    store.set_setting(AUTO_UPDATE_LAST_ERROR_KEY, &result.errors.join("\n"))?;
    record_auto_update_progress_snapshot(store, &result.progress)?;
    Ok(())
}

fn list_auto_update_skill_entries(store: &SkillStore) -> Result<Vec<AutoUpdateSkillProgress>> {
    let mut skills = store
        .list_skills()?
        .into_iter()
        .filter(|skill| {
            skill.source_type == "git"
                || (skill.source_type == "local" && !skill.has_unbound_local_source())
        })
        .map(|skill| AutoUpdateSkillProgress {
            skill_id: skill.id,
            name: skill.name,
            reason: None,
        })
        .collect::<Vec<_>>();
    skills.sort_by(|a, b| a.skill_id.cmp(&b.skill_id));
    Ok(skills)
}

fn count_local_auto_update_skills(store: &SkillStore) -> Result<(usize, usize)> {
    let mut local_count = 0;
    let mut protected_count = 0;
    for skill in store.list_skills()? {
        if skill.source_type != "local" || skill.has_unbound_local_source() {
            continue;
        }
        local_count += 1;
        if skill
            .source_ref
            .as_deref()
            .map(is_macos_protected_user_path)
            .unwrap_or(false)
        {
            protected_count += 1;
        }
    }
    Ok((local_count, protected_count))
}

fn is_macos_protected_user_path(path: &str) -> bool {
    let Some(home) = dirs::home_dir() else {
        return false;
    };
    let path = std::path::Path::new(path);
    ["Desktop", "Documents", "Downloads"]
        .iter()
        .map(|dir| home.join(dir))
        .any(|protected_dir| path.starts_with(protected_dir))
}

fn parse_usize_setting(store: &SkillStore, key: &str) -> Result<usize> {
    Ok(store
        .get_setting(key)?
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0))
}

fn parse_progress_setting(store: &SkillStore) -> Result<AutoUpdateProgressSnapshot> {
    Ok(store
        .get_setting(AUTO_UPDATE_PROGRESS_KEY)?
        .and_then(|value| serde_json::from_str::<AutoUpdateProgressSnapshot>(&value).ok())
        .unwrap_or_default())
}

fn progress_is_empty(progress: &AutoUpdateProgressSnapshot) -> bool {
    progress.total == 0
        && progress.succeeded.is_empty()
        && progress.failed.is_empty()
        && progress.running.is_none()
        && progress.pending.is_empty()
}

fn legacy_error_progress(
    store: &SkillStore,
    total: usize,
    raw_error: Option<&str>,
) -> Result<AutoUpdateProgressSnapshot> {
    let Some(raw_error) = raw_error else {
        return Ok(AutoUpdateProgressSnapshot::default());
    };

    let mut failed = Vec::new();
    for line in raw_error
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
    {
        let Some((skill_id, reason)) = line.split_once(':') else {
            failed.push(AutoUpdateSkillProgress {
                skill_id: line.to_string(),
                name: line.to_string(),
                reason: Some(line.to_string()),
            });
            continue;
        };
        let skill_id = skill_id.trim();
        let name = store
            .get_skill_by_id(skill_id)?
            .map(|skill| skill.name)
            .unwrap_or_else(|| skill_id.to_string());
        failed.push(AutoUpdateSkillProgress {
            skill_id: skill_id.to_string(),
            name,
            reason: Some(reason.trim().to_string()),
        });
    }

    Ok(AutoUpdateProgressSnapshot {
        total,
        failed,
        ..AutoUpdateProgressSnapshot::default()
    })
}

fn get_auto_update_schedule(
    store: &SkillStore,
    legacy_interval_hours: i64,
) -> Result<AutoUpdateSchedule> {
    let schedule_type = match store
        .get_setting(AUTO_UPDATE_SCHEDULE_TYPE_KEY)?
        .as_deref()
        .unwrap_or("interval")
    {
        "daily" => AutoUpdateScheduleType::Daily,
        _ => AutoUpdateScheduleType::Interval,
    };
    let interval_unit = match store
        .get_setting(AUTO_UPDATE_INTERVAL_UNIT_KEY)?
        .as_deref()
        .unwrap_or("hours")
    {
        "minutes" => AutoUpdateIntervalUnit::Minutes,
        _ => AutoUpdateIntervalUnit::Hours,
    };
    let interval_value = store
        .get_setting(AUTO_UPDATE_INTERVAL_VALUE_KEY)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(legacy_interval_hours);
    let daily_time = store
        .get_setting(AUTO_UPDATE_DAILY_TIME_KEY)?
        .filter(|time| is_valid_daily_time(time))
        .unwrap_or_else(|| DEFAULT_AUTO_UPDATE_DAILY_TIME.to_string());
    let schedule = AutoUpdateSchedule {
        schedule_type,
        interval_value,
        interval_unit,
        daily_time,
    };
    Ok(if validate_schedule(&schedule).is_ok() {
        schedule
    } else {
        default_schedule()
    })
}

fn schedule_to_legacy_interval_hours(schedule: &AutoUpdateSchedule) -> i64 {
    match schedule.schedule_type {
        AutoUpdateScheduleType::Daily => DEFAULT_AUTO_UPDATE_INTERVAL_HOURS,
        AutoUpdateScheduleType::Interval => {
            let minutes = schedule.interval_minutes();
            minutes.saturating_add(59).saturating_div(60).clamp(
                MIN_AUTO_UPDATE_INTERVAL_HOURS,
                MAX_AUTO_UPDATE_INTERVAL_HOURS,
            )
        }
    }
}

fn validate_schedule(schedule: &AutoUpdateSchedule) -> Result<()> {
    match schedule.schedule_type {
        AutoUpdateScheduleType::Interval => validate_interval_minutes(schedule.interval_minutes()),
        AutoUpdateScheduleType::Daily => {
            if !is_valid_daily_time(&schedule.daily_time) {
                anyhow::bail!("daily time must use HH:mm format");
            }
            Ok(())
        }
    }
}

fn validate_interval_minutes(interval_minutes: i64) -> Result<()> {
    if !(MIN_AUTO_UPDATE_INTERVAL_MINUTES..=MAX_AUTO_UPDATE_INTERVAL_MINUTES)
        .contains(&interval_minutes)
    {
        anyhow::bail!(
            "interval minutes must be between {} and {}",
            MIN_AUTO_UPDATE_INTERVAL_MINUTES,
            MAX_AUTO_UPDATE_INTERVAL_MINUTES
        );
    }
    Ok(())
}

fn is_valid_daily_time(time: &str) -> bool {
    let Some((hour, minute)) = time.split_once(':') else {
        return false;
    };
    if hour.len() != 2 || minute.len() != 2 {
        return false;
    }
    let Ok(hour) = hour.parse::<u8>() else {
        return false;
    };
    let Ok(minute) = minute.parse::<u8>() else {
        return false;
    };
    hour <= 23 && minute <= 59
}

fn default_schedule() -> AutoUpdateSchedule {
    AutoUpdateSchedule {
        schedule_type: AutoUpdateScheduleType::Interval,
        interval_value: DEFAULT_AUTO_UPDATE_INTERVAL_HOURS,
        interval_unit: AutoUpdateIntervalUnit::Hours,
        daily_time: DEFAULT_AUTO_UPDATE_DAILY_TIME.to_string(),
    }
}

fn now_ms() -> i64 {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    now.as_millis() as i64
}

#[cfg(test)]
#[path = "tests/auto_update.rs"]
mod tests;
