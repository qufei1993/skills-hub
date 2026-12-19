pub mod cli;
mod commands;
pub mod core;
#[cfg(target_os = "macos")]
mod macos_instance;
pub mod services;
mod window_lifecycle;

const _: () = assert!(
    cfg!(debug_assertions) == (env!("SKILLS_HUB_EXPECT_DEBUG_ASSERTIONS").as_bytes()[0] == b'1'),
    "CLI_BRIDGE_PROFILE_MISMATCH"
);

#[cfg(test)]
#[path = "../cli_sidecar_profile.rs"]
mod cli_bridge_profile;

use std::sync::Arc;

use core::cancel_token::CancelToken;
use core::runtime_paths::open_store;
pub use core::runtime_paths::{RuntimePaths, RuntimeProfile};
use services::operation_lock::{OperationKind, OperationLock};
use services::skills_hub::SkillsHubService;
use tauri::Manager;
use tauri_plugin_log::{Target, TargetKind};

fn is_background_update_args(args: impl IntoIterator<Item = String>) -> bool {
    args.into_iter()
        .collect::<Vec<_>>()
        .windows(2)
        .any(|pair| pair[0] == "--background-task" && pair[1] == "update-skills")
}

fn runtime_context(is_background_update: bool) -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    if is_background_update {
        for window in &mut context.config_mut().app.windows {
            window.create = false;
        }
    }
    context
}

fn runtime_paths<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> anyhow::Result<RuntimePaths> {
    #[cfg(debug_assertions)]
    if let Some(root) = std::env::var_os("SKILLSHUB_DESKTOP_TEST_ROOT") {
        return RuntimePaths::from_desktop_test_root(std::path::PathBuf::from(root));
    }
    if cfg!(feature = "local-test") {
        return RuntimePaths::for_cli(RuntimeProfile::Development);
    }
    let app_data_dir = app.path().app_data_dir()?;
    let home_root = dirs::home_dir().unwrap_or_else(|| app_data_dir.clone());
    Ok(RuntimePaths::from_tauri(
        RuntimeProfile::current(),
        home_root,
        app_data_dir,
        app.path().app_cache_dir()?,
    ))
}

pub(crate) fn runtime_paths_for_tauri<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> anyhow::Result<RuntimePaths> {
    if let Some(paths) = app.try_state::<RuntimePaths>() {
        return Ok(paths.inner().clone());
    }
    runtime_paths(app)
}

#[cfg(any(target_os = "macos", test))]
fn activate_collection_link(links: &[String], activate: impl FnOnce()) {
    if links
        .iter()
        .any(|link| commands::collection_link::parse_link(link).is_ok())
    {
        activate();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(debug_assertions)]
    let _ = dotenvy::dotenv();
    let is_background_update = is_background_update_args(std::env::args());
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = if std::env::args().any(|arg| arg == "--background-task") {
        builder
    } else {
        builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Err(error) = window_lifecycle::show_main_window(app) {
                log::warn!("second launch could not restore window: {error:#}");
            }
        }))
    };
    let app = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(core::app_updater::builder().build())
        .setup(move |app| {
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            if !cfg!(debug_assertions) {
                use tauri_plugin_deep_link::DeepLinkExt;
                if app.deep_link().register_all().is_err() {
                    eprintln!("Could not register the Skills Hub collection link protocol.");
                }
            }
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .targets([
                        Target::new(TargetKind::LogDir { file_name: None }),
                        #[cfg(desktop)]
                        Target::new(TargetKind::Stdout),
                    ])
                    .build(),
            )?;

            let paths = runtime_paths(app.handle()).map_err(tauri::Error::from)?;
            let store = open_store(&paths).map_err(tauri::Error::from)?;
            app.manage(paths.clone());
            app.manage(store.clone());
            let service = SkillsHubService::from_store(paths.clone(), store.clone());
            app.manage(service.clone());

            if is_background_update {
                let run_result = (|| -> anyhow::Result<_> {
                    if !core::auto_update::should_run_background_update(&store, std::env::args())? {
                        return Ok(None);
                    }
                    let _operation_lock =
                        OperationLock::acquire(&paths, OperationKind::AutoUpdate)?;
                    core::auto_update::run_auto_update_now(app.handle(), &store).map(Some)
                })();
                match run_result {
                    Ok(Some(result)) => {
                        log::info!(
                            "auto update finished: checked={}, updated={}, failed={}",
                            result.checked,
                            result.updated,
                            result.failed
                        );
                        app.handle().exit(if result.failed == 0 { 0 } else { 2 });
                    }
                    Ok(None) => {
                        app.handle().exit(0);
                    }
                    Err(err) => {
                        eprintln!("auto update failed: {err:#}");
                        app.handle().exit(1);
                    }
                }
                return Ok(());
            }

            if core::window_behavior::uses_desktop_lifecycle(is_background_update) {
                window_lifecycle::setup(app.handle(), &store);
            }
            app.manage(Arc::new(CancelToken::new()));
            app.manage(commands::content_check::ContentCheckRegistry::default());

            let sync_workspace = paths.app_data_dir.join("device-sync");
            let sync_central = core::central_repo::resolve_central_repo_path(&paths, &store)?;
            let sync_credentials = core::device_sync::credentials::SystemCredentialStore;
            let repair_result = (|| -> anyhow::Result<bool> {
                let _operation_lock = OperationLock::acquire(&paths, OperationKind::DeviceSync)?;
                core::device_sync::DeviceSyncService::new(
                    &store,
                    &sync_credentials,
                    sync_workspace,
                    sync_central,
                )
                .repair_legacy_same_device_conflicts()
            })();
            match repair_result {
                Ok(true) => {
                    log::info!("recovered same-device sync baseline from repository history")
                }
                Ok(false) => {}
                Err(err) => log::warn!("same-device sync baseline recovery skipped: {err:#}"),
            }

            if let Ok(Some(config)) = store.get_device_sync_config() {
                if config.auto_check
                    && !config.needs_visibility_confirmation()
                    && !(config.auto_sync && config.auto_sync_schedule.is_some())
                {
                    let handle = app.handle().clone();
                    let store_for_device_sync = store.clone();
                    tauri::async_runtime::spawn(async move {
                        let result = tauri::async_runtime::spawn_blocking(move || {
                            let paths = handle.state::<RuntimePaths>();
                            let _operation_lock =
                                OperationLock::acquire(paths.inner(), OperationKind::DeviceSync)?;
                            let workspace = paths.app_data_dir.join("device-sync");
                            let central = core::central_repo::resolve_central_repo_path(
                                paths.inner(),
                                &store_for_device_sync,
                            )?;
                            let credentials = core::device_sync::credentials::SystemCredentialStore;
                            let service = core::device_sync::DeviceSyncService::new(
                                &store_for_device_sync,
                                &credentials,
                                workspace,
                                central,
                            );
                            service.check().map(|_| ())
                        })
                        .await;
                        if let Err(err) = result.and_then(|inner| inner.map_err(Into::into)) {
                            log::warn!("automatic device sync check failed: {err:#}");
                        }
                    });
                }
            }

            core::device_sync::scheduler::start(app.handle().clone(), store.clone());

            // Backfill description for skills that were installed before V2 schema.
            core::installer::backfill_skill_descriptions(&store);

            // Best-effort cleanup of our own old git temp directories.
            // Safety:
            // - Only deletes directories that match prefix `skills-hub-git-*`
            // - And contain our marker file `.skills-hub-git-temp`
            // - And are older than the max age.
            let cleanup_paths = app.state::<RuntimePaths>().inner().clone();
            let store_for_cleanup = store.clone();
            tauri::async_runtime::spawn(async move {
                let removed = core::temp_cleanup::cleanup_old_git_temp_dirs(
                    &cleanup_paths,
                    std::time::Duration::from_secs(24 * 60 * 60),
                )
                .unwrap_or(0);
                if removed > 0 {
                    log::info!("cleaned up {} old git temp dirs", removed);
                }

                let cleanup_days =
                    core::cache_cleanup::get_git_cache_cleanup_days(&store_for_cleanup);
                if cleanup_days > 0 {
                    let max_age =
                        std::time::Duration::from_secs(cleanup_days as u64 * 24 * 60 * 60);
                    let removed =
                        core::cache_cleanup::cleanup_git_cache_dirs(&cleanup_paths, max_age)
                            .unwrap_or(0);
                    if removed > 0 {
                        log::info!("cleaned up {} git cache dirs", removed);
                    }
                }
            });

            let recycle_handle = app.handle().clone();
            let recycle_store = store.clone();
            std::thread::spawn(move || loop {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as i64;
                let cleanup_result = (|| -> anyhow::Result<usize> {
                    let paths = recycle_handle.state::<RuntimePaths>();
                    let _operation_lock =
                        OperationLock::acquire(paths.inner(), OperationKind::Delete)?;
                    core::recycle_bin::RecycleBinService::new(
                        &recycle_store,
                        paths.recycle_bin_dir.clone(),
                    )
                    .cleanup_expired(now)
                })();
                match cleanup_result {
                    Ok(removed) if removed > 0 => {
                        log::info!("cleaned up {removed} expired recycle bin items");
                    }
                    Ok(_) => {}
                    Err(error) => log::warn!("recycle bin cleanup failed: {error:#}"),
                }
                std::thread::sleep(std::time::Duration::from_secs(24 * 60 * 60));
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::workspace::workspace_recheck,
            commands::workspace::workspace_content_preview,
            commands::source_conflict::source_conflict_preview,
            commands::source_conflict::source_conflict_execute,
            commands::content_check::workspace_content_check,
            commands::content_check::workspace_content_check_cached,
            commands::content_check::workspace_content_check_cancel,
            commands::workspace::workspace_content_execute,
            commands::workspace::workspace_recoveries,
            commands::workspace::workspace_source_preview,
            commands::workspace::workspace_source_execute,
            commands::workspace::workspace_presets,
            commands::workspace::workspace_save_preset,
            commands::workspace::workspace_delete_preset,
            commands::workspace::workspace_preview,
            commands::workspace::workspace_execute,
            commands::workspace::workspace_discard,
            commands::workspace::workspace_history,
            commands::workspace::workspace_preview_undo,
            commands::workspace::workspace_undo,
            commands::collection_link::parse_collection_link,
            commands::collection_link::validate_collection_manifest,
            commands::get_central_repo_path,
            commands::preview_central_repo_path_change,
            commands::set_central_repo_path,
            commands::get_recent_projects,
            commands::save_recent_project,
            commands::get_tool_config,
            commands::set_tool_config,
            commands::get_tool_status,
            commands::get_agent_access_status,
            commands::set_agent_access,
            commands::enable_ai_management,
            commands::get_git_cache_cleanup_days,
            commands::get_git_cache_ttl_secs,
            commands::set_git_cache_cleanup_days,
            commands::set_git_cache_ttl_secs,
            commands::clear_git_cache_now,
            commands::get_auto_update_config,
            commands::get_auto_update_runtime,
            commands::set_auto_update_config,
            commands::run_auto_update_now,
            commands::trigger_auto_update_task_now_cmd,
            commands::get_onboarding_plan,
            commands::get_discovery_scan_settings,
            commands::set_discovery_scan_config,
            commands::install_local,
            commands::list_local_skills_cmd,
            commands::install_local_selection,
            commands::install_git,
            commands::list_git_skills_cmd,
            commands::preview_git_skills_local,
            commands::install_git_selection,
            commands::resolve_collection_revision,
            commands::preview_collection_skills_local,
            commands::list_collection_skills,
            commands::install_collection_selection,
            commands::sync_skill_dir,
            commands::sync_skill_to_tool,
            commands::unsync_skill_from_tool,
            commands::set_skill_enabled,
            commands::update_managed_skill,
            commands::search_github,
            commands::get_github_release_notes,
            commands::get_github_token_status,
            commands::set_github_token,
            commands::get_github_proxy_config,
            commands::set_github_proxy_config,
            commands::get_github_proxy_url,
            commands::set_github_proxy_url,
            commands::import_existing_skill,
            commands::get_managed_skills,
            commands::get_tags,
            commands::create_tag,
            commands::rename_tag,
            commands::delete_tag,
            commands::get_skill_tags,
            commands::set_skill_tags,
            commands::get_untagged_skill_ids,
            commands::delete_managed_skill,
            commands::get_website_collections,
            commands::cache_website_collections,
            commands::search_skills_online,
            commands::list_skill_files,
            commands::read_skill_file,
            commands::get_device_sync_config,
            commands::save_device_sync_config,
            commands::get_device_sync_oauth_availability,
            commands::get_device_sync_pending_oauth,
            commands::start_device_sync_oauth,
            commands::poll_device_sync_oauth,
            commands::cancel_device_sync_oauth,
            commands::clear_device_sync_pending_oauth,
            commands::validate_device_sync_account,
            commands::create_device_sync_repository,
            commands::list_device_sync_repositories,
            commands::get_device_sync_status,
            commands::list_device_sync_scope_skills,
            commands::check_device_sync,
            commands::run_device_sync,
            commands::get_device_sync_history,
            commands::get_device_sync_devices,
            commands::set_device_sync_device_alias,
            commands::get_device_sync_conflicts,
            commands::get_device_sync_trash,
            commands::get_recycle_bin_items,
            commands::get_recycle_bin_locations,
            commands::restore_recycle_bin_item,
            commands::delete_recycle_bin_item,
            commands::clear_recycle_bin,
            commands::resolve_device_sync_conflict,
            commands::resolve_device_sync_conflicts,
            commands::restore_device_sync_trash,
            commands::disconnect_device_sync,
            commands::cancel_current_operation,
            commands::tray::set_tray_language
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let app = window.app_handle();
                    let hide = app
                        .try_state::<window_lifecycle::WindowLifecycle>()
                        .is_some_and(|state| state.should_hide(app));
                    if hide && window.hide().is_ok() {
                        api.prevent_close();
                    } else {
                        app.exit(0);
                    }
                }
            }
        })
        .build(runtime_context(is_background_update))
        .expect("error while running tauri application");
    #[cfg(target_os = "macos")]
    let (app, mut instance) = {
        let mut app = app;
        if is_background_update {
            // Configure the runtime before run(): setup executes after macOS activates the app.
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            (app, None)
        } else {
            match macos_instance::launch(app.handle()) {
                macos_instance::Launch::Restored => return,
                macos_instance::Launch::Start(listener) => (app, listener),
            }
        }
    };
    app.run(move |_app, _event| {
        #[cfg(target_os = "macos")]
        if matches!(_event, tauri::RunEvent::Ready) {
            if let Some(listener) = &instance {
                listener.listen();
            }
        }
        if matches!(_event, tauri::RunEvent::Exit) {
            #[cfg(target_os = "macos")]
            drop(instance.take());
            if let Some(state) = _app.try_state::<window_lifecycle::WindowLifecycle>() {
                state.stop();
            }
        }
        #[cfg(target_os = "macos")]
        if matches!(_event, tauri::RunEvent::Reopen { .. }) && !is_background_update {
            if let Err(error) = window_lifecycle::show_main_window(_app) {
                log::warn!("Dock reopen could not restore window: {error:#}");
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let links: Vec<String> = urls.iter().map(ToString::to_string).collect();
            activate_collection_link(&links, || {
                let _ = _app.show();
                if let Some(window) = _app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            });
        }
    });
}

#[cfg(test)]
mod environment_tests {
    #[test]
    fn collection_open_activates_only_for_valid_install_links() {
        let manifest = serde_json::json!({"v":1,"title":"Collection","sources":[{"repo":"owner/repo","ref":"a".repeat(40)}],"skills":[{"name":"design","path":"skills/design","source":0}]});
        let valid = format!(
            "skills-hub://install?manifest={}",
            urlencoding::encode(&manifest.to_string())
        );
        let activated = std::cell::Cell::new(false);
        super::activate_collection_link(&[valid], || activated.set(true));
        assert!(activated.get());
        activated.set(false);
        super::activate_collection_link(&["skills-hub://install?manifest=invalid".into()], || {
            activated.set(true)
        });
        assert!(!activated.get());
    }

    #[test]
    fn desktop_identity_keeps_the_shared_cli_data_identifier() {
        let packaged: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let identifier = packaged["identifier"].as_str().unwrap();
        let runtime = super::runtime_context(false);
        let expected_identity = if cfg!(skills_hub_local_bundle) {
            "com.qufei1993.skillshub.local-test"
        } else {
            identifier
        };
        assert_eq!(runtime.config().identifier, expected_identity);
        assert_eq!(identifier, super::core::runtime_paths::PRODUCT_IDENTIFIER);
    }
}

#[cfg(test)]
mod background_startup_tests {
    #[test]
    fn background_update_does_not_create_any_configured_window() {
        let context = super::runtime_context(true);
        assert!(!context.config().app.windows.is_empty());
        assert!(context
            .config()
            .app
            .windows
            .iter()
            .all(|window| !window.create));
    }

    #[test]
    fn normal_startup_preserves_packaged_windows() {
        let packaged: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let context = super::runtime_context(false);
        assert_eq!(context.config().app.windows, packaged.app.windows);
        assert!(context
            .config()
            .app
            .windows
            .iter()
            .any(|window| window.create && window.visible));
    }

    #[test]
    fn only_the_complete_update_task_marker_selects_background_startup() {
        for (args, expected) in [
            (vec!["app", "--background-task", "update-skills"], true),
            (
                vec!["app", "--background-task", "update-skills", "--force"],
                true,
            ),
            (
                vec!["app", "--force", "--background-task", "update-skills"],
                true,
            ),
            (vec!["app"], false),
            (vec!["app", "--force"], false),
            (vec!["app", "--background-task"], false),
            (vec!["app", "--background-task", "other"], false),
            (vec!["app", "update-skills", "--background-task"], false),
            (
                vec![
                    "app",
                    "skillshub://install-collection?url=https://example.com",
                ],
                false,
            ),
        ] {
            assert_eq!(
                super::is_background_update_args(args.iter().map(|arg| arg.to_string())),
                expected,
                "{args:?}"
            );
        }
    }
}
