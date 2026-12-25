#![cfg(debug_assertions)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use app_lib::core::runtime_paths::{RuntimePaths, RuntimeProfile};
use app_lib::core::skill_store::SkillStore;
use app_lib::services::install::InstallRequest;
use app_lib::services::operation_lock::{OperationKind, OperationLock};
use app_lib::services::skills_hub::SkillsHubService;
use serde_json::Value;
use tempfile::TempDir;

struct Fixture {
    root: TempDir,
    paths: RuntimePaths,
}

#[test]
fn cli_setup_installs_previews_and_removes_only_requested_agent() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.path().join("home/.cursor")).unwrap();
    let preview = f.json(&["setup", "--agent", "codex", "--dry-run"], None);
    assert_eq!(preview["data"]["installed"], false);
    assert!(preview["data"]["plan"].is_object());
    assert!(f.service().list_skills().unwrap().is_empty());
    let installed = f.json(&["setup", "--agent", "codex"], None);
    assert_eq!(installed["data"]["skill"]["source"]["kind"], "bundled");
    assert!(!f
        .root
        .path()
        .join("home/.cursor/skills/manage-skills-hub")
        .exists());
    let confirmation = f.json(
        &["setup", "--agent", "codex", "--remove"],
        Some(("CONFIRMATION_REQUIRED", 4)),
    );
    assert!(confirmation["details"]["plan"].is_object());
    f.json(&["setup", "--agent", "codex", "--remove", "--yes"], None);
    assert!(!f
        .root
        .path()
        .join("home/.codex/skills/manage-skills-hub")
        .exists());
    assert_eq!(f.service().list_skills().unwrap().len(), 1);
}

#[test]
fn cli_setup_multiple_agents_requires_explicit_scope() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.path().join("home/.cursor")).unwrap();
    f.json(&["setup"], Some(("INVALID_ARGUMENT", 2)));
    f.json(&["setup", "--agent", "codex", "--agent", "cursor"], None);
    assert!(f
        .root
        .path()
        .join("home/.codex/skills/manage-skills-hub/SKILL.md")
        .exists());
    assert!(f
        .root
        .path()
        .join("home/.cursor/skills/manage-skills-hub/SKILL.md")
        .exists());
}

#[test]
fn rovo_cli_deploys_globally_without_touching_rovo_dev() {
    let fixture = Fixture::new();
    let home = fixture.root.path().join("home");
    fs::create_dir_all(home.join(".rovo")).unwrap();
    let agents = fixture.service().list_agents().unwrap().agents;
    let rovo = agents.iter().find(|a| a.key == "rovo").unwrap();
    let legacy = agents.iter().find(|a| a.key == "rovo_dev").unwrap();
    assert!(rovo.detected);
    assert!(!rovo.supports_project_scope);
    assert!(!legacy.detected);
    assert_eq!(
        legacy.supports_project_scope,
        cfg!(any(target_os = "macos", target_os = "linux"))
    );

    fixture.install("example");
    fixture.json(&["skills", "deploy", "example", "--agent", "rovo"], None);
    assert!(home.join(".rovo/skills/example/SKILL.md").is_file());
    assert!(!home.join(".rovodev").exists());
}

#[test]
fn expanded_catalog_deploys_to_documented_global_and_project_paths() {
    let fixture = Fixture::new();
    let home = fixture.root.path().join("home");
    let project = fixture.root.path().join("example-project");
    fs::create_dir_all(&project).unwrap();
    let zed_config = if cfg!(windows) {
        "AppData/Roaming/Zed"
    } else {
        ".config/zed"
    };
    let duo_config = if cfg!(windows) {
        "AppData/Roaming/GitLab/duo"
    } else {
        ".gitlab/duo"
    };
    let targets = [
        (
            "aider_desk",
            ".aider-desk",
            ".aider-desk/skills",
            ".aider-desk/skills",
        ),
        (
            "autohand",
            ".autohand",
            ".autohand/skills",
            ".autohand/skills",
        ),
        (
            "codearts_agent",
            ".codeartsdoer",
            ".codeartsdoer/skills",
            ".codeartsdoer/skills",
        ),
        (
            "cortex_code",
            ".snowflake/cortex",
            ".snowflake/cortex/skills",
            ".cortex/skills",
        ),
        (
            "deep_agents",
            ".deepagents",
            ".deepagents/agent/skills",
            ".deepagents/skills",
        ),
        (
            "firebender",
            ".firebender",
            ".firebender/skills",
            ".firebender/skills",
        ),
        ("forgecode", "forge/skills", "forge/skills", ".forge/skills"),
        ("gitlab_duo", duo_config, ".agents/skills", ".agents/skills"),
        ("grok_build", ".grok", ".grok/skills", ".grok/skills"),
        ("ibm_bob", ".bob", ".bob/skills", ".bob/skills"),
        ("lingma", ".lingma", ".lingma/skills", ".lingma/skills"),
        (
            "minimax_code",
            ".minimax",
            ".agents/skills",
            ".minimax/skills",
        ),
        ("oh_my_pi", ".omp/agent", ".omp/agent/skills", ".omp/skills"),
        (
            "posit_assistant",
            ".posit/assistant",
            ".posit/assistant/skills",
            ".posit/assistant/skills",
        ),
        ("qoder_cn", ".qoder-cn", ".qoder-cn/skills", ".qoder/skills"),
        ("rovo_dev", ".rovodev", ".rovodev/skills", ".rovodev/skills"),
        ("warp", ".warp", ".warp/skills", ".warp/skills"),
        ("zed", zed_config, ".agents/skills", ".agents/skills"),
    ];
    fs::create_dir_all(home.join(".agents/skills")).unwrap();
    let initial = fixture.service().list_agents().unwrap();
    let mut deploy = vec!["skills", "deploy", "example"];
    for (key, marker, _, _) in targets {
        let agent = initial.agents.iter().find(|a| a.key == key).unwrap();
        assert!(
            !agent.detected,
            "{key} incorrectly detected from a shared directory"
        );
        fs::create_dir_all(home.join(marker)).unwrap();
        deploy.extend(["--agent", key]);
    }
    fixture.install("example");
    fixture.json(&deploy, None);
    if cfg!(any(target_os = "macos", target_os = "linux")) {
        deploy.extend(["--project", project.to_str().unwrap()]);
        fixture.json(&deploy, None);
    }
    for (key, _, global, local) in targets {
        assert!(
            home.join(global).join("example/SKILL.md").is_file(),
            "{key} global"
        );
        if cfg!(any(target_os = "macos", target_os = "linux")) {
            assert!(
                project.join(local).join("example/SKILL.md").is_file(),
                "{key} project"
            );
        }
    }
}

impl Fixture {
    fn new() -> Self {
        let root = TempDir::new().unwrap();
        let paths = RuntimePaths::from_roots(
            RuntimeProfile::Test,
            root.path().join("home"),
            root.path().join("data"),
        );
        fs::create_dir_all(root.path().join("home/.codex")).unwrap();
        Self { root, paths }
    }

    fn service(&self) -> SkillsHubService {
        SkillsHubService::open(self.paths.clone()).unwrap()
    }

    fn store(&self) -> SkillStore {
        self.service();
        SkillStore::new(self.paths.database_path.clone())
    }

    fn source(&self, name: &str) -> PathBuf {
        let path = self.root.path().join("sources").join(name);
        write_skill(&path, name);
        path
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_skillshub-cli"))
            .env("SKILLSHUB_CLI_TEST_ROOT", self.root.path())
            .env("LANG", "en_US.UTF-8")
            .env_remove("LC_ALL")
            .env_remove("LC_MESSAGES")
            .args(args)
            .output()
            .unwrap()
    }

    fn json(&self, args: &[&str], code: Option<(&str, i32)>) -> Value {
        let mut arguments = vec!["--json"];
        arguments.extend_from_slice(args);
        let output = self.run(&arguments);
        let (payload, expected_exit) = if let Some((_, exit)) = code {
            assert!(output.stdout.is_empty(), "unexpected stdout: {:?}", output);
            (&output.stderr, exit)
        } else {
            assert!(output.stderr.is_empty(), "unexpected stderr: {:?}", output);
            (&output.stdout, 0)
        };
        assert_eq!(output.status.code(), Some(expected_exit), "{:?}", output);
        let value: Value = serde_json::from_slice(payload).unwrap();
        assert_eq!(value["ok"], code.is_none());
        let command_length = match args.first().copied() {
            Some("skills") if args.get(1) == Some(&"tag") => 3,
            Some("skills" | "agents") => 2,
            _ => 1,
        };
        assert_eq!(value["command"], args[..command_length].join("."));
        if let Some((code, _)) = code {
            assert_eq!(value.as_object().unwrap().len(), 5);
            assert_eq!(value["code"], code);
            assert!(value["message"].is_string());
            assert!(value["details"].is_object());
        } else {
            assert_eq!(value.as_object().unwrap().len(), 3);
            assert!(value.get("data").is_some());
        }
        value
    }

    fn install(&self, name: &str) -> Value {
        let source = self.source(name);
        self.json(&["skills", "install", source.to_str().unwrap()], None)["data"].clone()
    }

    fn copy_target(&self, skill: &app_lib::core::skill_store::SkillRecord) -> PathBuf {
        let target = self.root.path().join("copies").join(&skill.name);
        app_lib::core::sync_engine::copy_dir_recursive(Path::new(&skill.central_path), &target)
            .unwrap();
        let baseline = app_lib::core::content_hash::hash_dir_for_sync_conflict(&target).unwrap();
        let record = app_lib::core::skill_store::SkillTargetRecord {
            id: format!("copy-{}", skill.id),
            skill_id: skill.id.clone(),
            tool: "custom-copy".into(),
            scope: "global".into(),
            project_path: None,
            target_path: target.to_string_lossy().into_owned(),
            mode: "copy".into(),
            status: "ok".into(),
            last_error: None,
            synced_at: Some(1),
        };
        let store = self.store();
        store.upsert_skill_target(&record).unwrap();
        store
            .set_setting(
                &format!("device_sync.target_baseline.{}", record.id),
                &serde_json::to_string(&(record.target_path, baseline)).unwrap(),
            )
            .unwrap();
        target
    }
}

fn write_skill(path: &Path, name: &str) {
    fs::create_dir_all(path).unwrap();
    fs::write(
        path.join("SKILL.md"),
        format!("---\nname: {name}\ndescription: Integration test\n---\nBody\n"),
    )
    .unwrap();
}

#[test]
fn legacy_multi_skill_zero_match_preserves_json_check_and_update_errors() {
    let fixture = Fixture::new();
    let source = fixture.root.path().join("multi-source");
    write_skill(&source.join("alpha"), "alpha");
    write_skill(&source.join("beta"), "beta");
    let repo = git2::Repository::init(&source).unwrap();
    let signature = git2::Signature::now("Test", "test@example.com").unwrap();
    let mut index = repo.index().unwrap();
    index
        .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
        .unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    repo.commit(Some("HEAD"), &signature, &signature, "fixture", &tree, &[])
        .unwrap();
    let installed = fixture
        .service()
        .install(InstallRequest::local(source.join("alpha")))
        .unwrap();
    let store = fixture.store();
    let mut record = store.get_skill_by_id(&installed.id).unwrap().unwrap();
    record.name = "retired-unmatched".into();
    record.source_type = "git".into();
    record.source_ref = Some(source.to_string_lossy().into_owned());
    record.source_subpath = None;
    store.upsert_skill(&record).unwrap();
    let central = Path::new(&installed.central_path);
    let before = app_lib::core::content_hash::hash_dir(central).unwrap();
    for operation in ["check", "update"] {
        let error = fixture.json(
            &["skills", operation, &installed.id],
            Some(("INVALID_SOURCE", 2)),
        );
        assert_eq!(error["details"]["reason"], "source_selection_required");
        assert_eq!(
            app_lib::core::content_hash::hash_dir(central).unwrap(),
            before
        );
    }
}

#[test]
fn cli_local_source_paths_are_preserved_in_json_output() {
    let f = Fixture::new();
    let installed = f.install("local-path");
    let id = installed["id"].as_str().unwrap();
    let store = f.store();
    let mut record = store.get_skill_by_id(id).unwrap().unwrap();
    for reference in [
        r"\\?\C:\Users\测试\skills\local-path",
        r"\\?\UNC\server\share\local-path",
        r"C:\Users\test\skills\local-path#draft",
        "C:/Users/test/skills/local-path#draft",
        "/Users/test/skills/local-path?draft#one",
    ] {
        record.source_ref = Some(reference.into());
        store.upsert_skill(&record).unwrap();
        let shown = f.json(&["skills", "show", id], None);
        assert_eq!(shown["data"]["source"]["reference"], reference);
    }
}

#[test]
fn cli_first_deployment_uses_central_content_even_without_a_source_reference() {
    for reference in [None, Some("")] {
        let f = Fixture::new();
        f.install("local-only");
        let store = f.store();
        let mut record = store.list_skills().unwrap().remove(0);
        record.source_ref = reference.map(str::to_owned);
        store.upsert_skill(&record).unwrap();
        let args = ["skills", "deploy", &record.id, "--agent", "codex"];
        let mut preview_args = args.to_vec();
        preview_args.push("--dry-run");
        let preview = f.json(&preview_args, None);
        assert_eq!(preview["data"]["targets"][0]["exists"], false);
        let target = f.root.path().join("home/.codex/skills/local-only");
        assert!(!target.exists());
        assert!(store.list_skill_targets(&record.id).unwrap().is_empty());
        f.json(&args, None);
        assert_eq!(
            fs::read(target.join("SKILL.md")).unwrap(),
            fs::read(Path::new(&record.central_path).join("SKILL.md")).unwrap(),
        );
        let status = f.json(&["skills", "status", &record.id], None);
        assert_eq!(status["data"]["targets"][0]["status"], "ok");
        f.json(&args, None);
        assert_eq!(store.list_skill_targets(&record.id).unwrap().len(), 1);
        assert_eq!(
            store
                .get_skill_by_id(&record.id)
                .unwrap()
                .unwrap()
                .source_ref,
            record.source_ref
        );
    }
}

#[test]
fn cli_deployment_failure_reports_safe_stage_and_rolls_back() {
    let f = Fixture::new();
    let installed = f.install("failure");
    let id = installed["id"].as_str().unwrap();
    let connection = rusqlite::Connection::open(&f.paths.database_path).unwrap();
    connection.execute_batch("CREATE TRIGGER reject_deploy BEFORE INSERT ON skill_targets BEGIN SELECT RAISE(FAIL, 'https://user:database-secret@example.com/?token=private'); END;").unwrap();
    let failure = f.json(
        &["skills", "deploy", id, "--agent", "codex"],
        Some(("INTERNAL_ERROR", 10)),
    );
    assert_eq!(failure["details"]["stage"], "commit_records");
    assert_eq!(failure["details"]["reason"], "database_error");
    assert_eq!(failure["details"]["recovery"], serde_json::json!([]));
    let serialized = failure.to_string();
    assert!(!serialized.contains("database-secret"));
    assert!(!serialized.contains("private"));
    assert!(!f.root.path().join("home/.codex/skills/failure").exists());
    assert!(f.store().list_skill_targets(id).unwrap().is_empty());
}

#[test]
fn cli_first_link_deployment_accepts_canonical_central_storage() {
    use app_lib::core::sync_engine::SyncMode;
    use app_lib::core::tool_adapters::{save_tool_config, CustomToolConfig, ToolConfig};

    let f = Fixture::new();
    let store = f.store();
    let central = f.root.path().join("中央技能库");
    let agent = f.root.path().join("工具/skills");
    fs::create_dir_all(&central).unwrap();
    fs::create_dir_all(&agent).unwrap();
    let central = fs::canonicalize(central).unwrap();
    store
        .set_setting("central_repo_path", central.to_str().unwrap())
        .unwrap();
    save_tool_config(
        &store,
        ToolConfig {
            disabled_builtin_tools: Vec::new(),
            custom_tools: vec![CustomToolConfig {
                key: "link_agent".into(),
                label: "Link Agent".into(),
                avatar: None,
                skills_dir: agent.to_string_lossy().into_owned(),
                project_skills_dir: None,
                sync_mode: if cfg!(windows) {
                    SyncMode::Junction
                } else {
                    SyncMode::Symlink
                },
                enabled: true,
            }],
        },
    )
    .unwrap();
    let installed = f.install("canonical-local");
    let id = installed["id"].as_str().unwrap();
    let preview = f.json(
        &["skills", "deploy", id, "--agent", "link_agent", "--dry-run"],
        None,
    );
    assert_eq!(preview["data"]["targets"][0]["exists"], false);
    for _ in 0..2 {
        let deployed = f.json(&["skills", "deploy", id, "--agent", "link_agent"], None);
        assert_eq!(
            deployed["data"]["targets"][0]["mode"],
            if cfg!(windows) { "junction" } else { "symlink" }
        );
        assert_eq!(
            fs::read(agent.join("canonical-local/SKILL.md")).unwrap(),
            fs::read(central.join("canonical-local/SKILL.md")).unwrap()
        );
        assert_eq!(f.store().list_skill_targets(id).unwrap().len(), 1);
    }
    f.json(&["skills", "undeploy", id, "--agent", "link_agent"], None);
    assert!(!agent.join("canonical-local").exists());
    assert!(central.join("canonical-local/SKILL.md").is_file());
}

#[test]
fn cli_install_tag_deploy_reopens_the_same_desktop_service_state() {
    let fixture = Fixture::new();
    let installed = fixture.install("demo");
    assert_eq!(installed["targets"], serde_json::json!([]));
    assert!(!fixture.root.path().join("home/.codex/skills/demo").exists());
    fixture.json(&["skills", "tag", "add", "demo", "frontend"], None);
    let plan = fixture.json(
        &["skills", "deploy", "demo", "--agent", "codex", "--dry-run"],
        None,
    );
    assert_eq!(plan["data"]["targets"].as_array().unwrap().len(), 1);
    assert!(fixture
        .service()
        .show_skill("demo".into())
        .unwrap()
        .targets
        .is_empty());
    fixture.json(&["skills", "deploy", "demo", "--agent", "codex"], None);
    let shown = fixture.service().show_skill("demo".into()).unwrap();
    assert_eq!(shown.tags[0].name, "frontend");
    assert_eq!(shown.targets[0].tool, "codex");
    assert_eq!(shown.targets[0].scope, "global");
    assert_eq!(shown.source.kind, "local");
    assert!(shown.content_hash.is_some());
    assert!(Path::new(&shown.targets[0].target_path)
        .join("SKILL.md")
        .is_file());
    assert_eq!(
        fixture.json(&["skills", "show", &shown.id], None)["data"]["id"],
        shown.id
    );
    assert_eq!(
        fixture.json(&["skills", "status", "demo"], None)["data"]["targets"][0]["tool"],
        "codex"
    );
    assert_eq!(
        fixture.json(
            &["skills", "list", "--agent", "codex", "--status", "ok"],
            None
        )["data"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(
        fixture.json(&["skills", "list", "--agent", "cursor"], None)["data"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    fixture.json(
        &[
            "skills",
            "undeploy",
            "demo",
            "--agent",
            "codex",
            "--dry-run",
        ],
        None,
    );
    assert_eq!(
        fixture
            .service()
            .show_skill("demo".into())
            .unwrap()
            .targets
            .len(),
        1
    );
    fixture.json(&["skills", "undeploy", "demo", "--agent", "codex"], None);
    assert!(fixture
        .service()
        .show_skill("demo".into())
        .unwrap()
        .targets
        .is_empty());
    assert!(Path::new(&shown.central_path).is_dir());
}

#[test]
fn preview_and_confirmation_protect_remove_adopt_and_tag_delete() {
    let fixture = Fixture::new();
    fixture.install("demo");
    fixture.json(&["skills", "tag", "add", "demo", "frontend"], None);
    for arguments in [
        vec!["skills", "remove", "demo"],
        vec!["skills", "tag", "delete", "frontend"],
    ] {
        let error = fixture.json(&arguments, Some(("CONFIRMATION_REQUIRED", 4)));
        assert!(error["details"]["plan"].is_object());
        let mut preview = arguments.clone();
        preview.push("--dry-run");
        fixture.json(&preview, None);
    }
    assert_eq!(
        fixture
            .service()
            .show_skill("demo".into())
            .unwrap()
            .tags
            .len(),
        1
    );
    fixture.json(&["skills", "tag", "delete", "frontend", "--yes"], None);
    assert!(fixture
        .service()
        .show_skill("demo".into())
        .unwrap()
        .tags
        .is_empty());
    let removed = fixture.json(&["skills", "remove", "demo", "--yes"], None);
    assert!(
        Path::new(removed["data"]["item"]["trash_path"].as_str().unwrap())
            .join("SKILL.md")
            .is_file()
    );
    fixture.json(&["skills", "show", "demo"], Some(("SKILL_NOT_FOUND", 3)));

    let source = fixture.root.path().join("external");
    write_skill(&source.join("adopted"), "adopted");
    let args = ["skills", "adopt", source.to_str().unwrap()];
    let error = fixture.json(&args, Some(("CONFIRMATION_REQUIRED", 4)));
    assert_eq!(
        error["details"]["plan"]["candidates"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    fixture.json(&[args[0], args[1], args[2], "--dry-run"], None);
    assert!(fixture.service().list_skills().unwrap().is_empty());
    fixture.json(&[args[0], args[1], args[2], "--yes"], None);
    assert_eq!(
        fixture
            .service()
            .show_skill("adopted".into())
            .unwrap()
            .source
            .kind,
        "local"
    );
}

#[test]
fn adopt_relative_source_with_exclusions_succeeds() {
    let fixture = Fixture::new();
    let source = fixture.root.path().join("external");
    write_skill(&source.join("adopted"), "adopted");
    fs::create_dir_all(source.join("empty-dir")).unwrap();

    for flag in ["--dry-run", "--yes"] {
        let output = Command::new(env!("CARGO_BIN_EXE_skillshub-cli"))
            .env("SKILLSHUB_CLI_TEST_ROOT", fixture.root.path())
            .current_dir(fixture.root.path())
            .args(["--json", "skills", "adopt", "external", flag])
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        let payload: Value = serde_json::from_slice(&output.stdout).unwrap();
        if flag == "--dry-run" {
            assert_eq!(payload["data"]["candidates"].as_array().unwrap().len(), 1);
            assert_eq!(payload["data"]["excluded"].as_array().unwrap().len(), 1);
            assert_eq!(payload["data"]["excluded"][0]["reason"], "missing_skill_md");
            assert!(fixture.service().list_skills().unwrap().is_empty());
        } else {
            assert_eq!(payload["data"]["adopted"].as_array().unwrap().len(), 1);
        }
    }
    assert!(source.join("empty-dir").is_dir());
    assert!(source.join("adopted/SKILL.md").is_file());
    assert_eq!(fixture.service().list_skills().unwrap().len(), 1);
}

#[test]
fn multi_skill_conflict_and_scope_errors_have_stable_protocols() {
    let fixture = Fixture::new();
    fixture.source("alpha");
    fixture.source("beta");
    let container = fixture.root.path().join("sources");
    let error = fixture.json(
        &["skills", "install", container.to_str().unwrap()],
        Some(("MULTI_SKILLS", 3)),
    );
    assert_eq!(error["details"]["candidates"].as_array().unwrap().len(), 2);
    fixture.json(
        &[
            "skills",
            "install",
            container.to_str().unwrap(),
            "--subpath",
            "alpha",
        ],
        None,
    );
    let target = fixture.root.path().join("home/.codex/skills/alpha");
    write_skill(&target, "unmanaged");
    fixture.json(
        &["skills", "deploy", "alpha", "--agent", "codex"],
        Some(("TARGET_CONFLICT", 4)),
    );
    assert!(fs::read_to_string(target.join("SKILL.md"))
        .unwrap()
        .contains("unmanaged"));
    fixture.json(
        &["skills", "deploy", "alpha"],
        Some(("INVALID_ARGUMENT", 2)),
    );
    fixture.json(
        &["skills", "deploy", "alpha", "--agent", "unknown"],
        Some(("AGENT_NOT_FOUND", 3)),
    );
    let agents = fixture.service().list_agents().unwrap();
    let unsupported = agents
        .agents
        .iter()
        .find(|agent| !agent.supports_project_scope)
        .unwrap();
    fixture.json(
        &[
            "skills",
            "deploy",
            "alpha",
            "--agent",
            &unsupported.key,
            "--project",
            fixture.root.path().to_str().unwrap(),
        ],
        Some(("PROJECT_SCOPE_UNSUPPORTED", 4)),
    );
}

#[test]
fn ambiguous_names_require_ids_and_redact_stored_secrets() {
    let fixture = Fixture::new();
    let installed = fixture.install("demo");
    let store = fixture.store();
    let mut record = store
        .get_skill_by_id(installed["id"].as_str().unwrap())
        .unwrap()
        .unwrap();
    record.description = Some("Authorization: Bearer demo-secret-value".into());
    record.source_ref =
        Some("https://user:secret-password@example.com/repo?token=query-secret".into());
    store.upsert_skill(&record).unwrap();
    record.id = "duplicate-id".into();
    record.central_path = fixture
        .paths
        .default_central_repo
        .join("duplicate")
        .to_string_lossy()
        .into_owned();
    store.upsert_skill(&record).unwrap();
    fixture.json(&["skills", "show", "demo"], Some(("AMBIGUOUS_SKILL", 3)));
    let result = fixture.json(&["skills", "show", "duplicate-id"], None);
    let text = result.to_string();
    for secret in ["demo-secret-value", "secret-password", "query-secret"] {
        assert!(!text.contains(secret), "leaked {secret}");
    }
}

#[test]
fn writes_respect_desktop_lock_and_unknown_schema_while_diagnostics_work() {
    let fixture = Fixture::new();
    fixture.install("demo");
    let lock = OperationLock::acquire(&fixture.paths, OperationKind::DeviceSync).unwrap();
    fixture.json(
        &["skills", "tag", "add", "demo", "blocked"],
        Some(("OPERATION_BUSY", 5)),
    );
    drop(lock);
    fixture.json(&["skills", "tag", "add", "demo", "allowed"], None);
    rusqlite::Connection::open(&fixture.paths.database_path)
        .unwrap()
        .execute_batch("PRAGMA user_version=99;")
        .unwrap();
    fixture.json(
        &["skills", "tag", "add", "demo", "blocked"],
        Some(("INCOMPATIBLE_DATABASE", 6)),
    );
    assert_eq!(
        fixture.json(&["doctor"], None)["data"]["database_status"],
        "incompatible"
    );
    assert!(fixture.json(&["version"], None)["data"]["version"].is_string());
}

#[test]
fn source_mirror_update_removes_extra_files_and_batch_update_reopens() {
    let fixture = Fixture::new();
    let installed = fixture.install("demo");
    let central = Path::new(installed["central_path"].as_str().unwrap());
    fs::write(central.join("user-file.txt"), "keep").unwrap();
    let check = fixture.json(&["skills", "check", "--all"], None);
    assert_eq!(check["data"][0]["held_back"], false);
    assert_eq!(check["data"][0]["removal_count"], 1);
    fixture.json(&["skills", "update", "demo"], None);
    assert!(!central.join("user-file.txt").exists());
    let source = fixture.root.path().join("sources/demo/SKILL.md");
    fs::write(
        &source,
        "---\nname: demo\ndescription: Updated\n---\nUpdated body\n",
    )
    .unwrap();
    fixture.json(&["skills", "update", "--all"], None);
    assert!(fs::read_to_string(central.join("SKILL.md"))
        .unwrap()
        .contains("Updated body"));
}

#[test]
fn desktop_installs_are_visible_to_cli_filters_and_tag_workflows() {
    let fixture = Fixture::new();
    fixture
        .service()
        .install(InstallRequest::local(fixture.source("desktop")))
        .unwrap();
    fixture.install("other");
    fixture.json(
        &["skills", "tag", "set", "desktop", "First", "Second"],
        None,
    );
    fixture.json(&["skills", "tag", "remove", "desktop", "second"], None);
    fixture.json(&["skills", "tag", "rename", "first", "Renamed"], None);
    let tags = fixture.json(&["skills", "tag", "list", "desktop"], None);
    assert_eq!(tags["data"][0]["name"], "Renamed");
    let all_tags = fixture.json(&["skills", "tag", "list"], None);
    assert!(all_tags["data"]
        .as_array()
        .unwrap()
        .iter()
        .any(|tag| tag["name"] == "Renamed"));
    assert_eq!(
        fixture.json(
            &["skills", "list", "--tag", "renamed", "--source", "local"],
            None
        )["data"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        fixture.json(&["skills", "list", "--untagged"], None)["data"][0]["name"],
        "other"
    );
    fixture.json(&["agents", "list"], None);
    fixture.json(&["skills", "check", "desktop"], None);
    fixture.json(&["skills", "search", " "], Some(("INVALID_ARGUMENT", 2)));
}

#[test]
fn human_output_includes_results_and_localized_help_without_stream_noise() {
    let fixture = Fixture::new();
    fixture.install("demo");
    for (language, phrase) in [
        ("en", "Command completed"),
        ("zh-CN", "命令执行成功"),
        ("ko", "명령이 완료"),
    ] {
        let output = fixture.run(&["--lang", language, "skills", "show", "demo"]);
        assert!(output.status.success());
        assert!(output.stderr.is_empty());
        let text = String::from_utf8(output.stdout).unwrap();
        assert!(!text.contains('\u{1b}'));
        assert!(text.contains(phrase));
        assert!(text.contains("demo"));
        let help = fixture.run(&["--lang", language, "skills", "--help"]);
        assert!(help.status.success());
        assert!(help.stderr.is_empty());
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[test]
fn project_deployment_uses_the_requested_project_without_global_side_effects() {
    let fixture = Fixture::new();
    fixture.install("demo");
    let project = fixture.root.path().join("project");
    fs::create_dir(&project).unwrap();
    fixture.json(
        &[
            "skills",
            "deploy",
            "demo",
            "--agent",
            "codex",
            "--project",
            project.to_str().unwrap(),
        ],
        None,
    );
    let skill = fixture.service().show_skill("demo".into()).unwrap();
    assert_eq!(skill.targets[0].scope, "project");
    assert!(Path::new(&skill.targets[0].target_path).starts_with(project.canonicalize().unwrap()));
    assert!(!fixture.root.path().join("home/.codex/skills/demo").exists());
    fixture.json(
        &[
            "skills",
            "undeploy",
            "demo",
            "--agent",
            "codex",
            "--project",
            project.to_str().unwrap(),
        ],
        None,
    );
    assert!(fixture
        .service()
        .show_skill("demo".into())
        .unwrap()
        .targets
        .is_empty());
}

#[cfg(target_os = "windows")]
#[test]
fn windows_project_scope_reports_unsupported_without_database_or_filesystem_mutation() {
    use app_lib::core::tool_adapters::{save_tool_config, CustomToolConfig, ToolConfig};
    let fixture = Fixture::new();
    fixture.install("demo");
    let custom = fixture.root.path().join("home/custom/skills");
    save_tool_config(
        &fixture.store(),
        ToolConfig {
            disabled_builtin_tools: vec![],
            custom_tools: vec![CustomToolConfig {
                key: "custom_test".into(),
                label: "Custom".into(),
                avatar: None,
                skills_dir: custom.to_string_lossy().into_owned(),
                project_skills_dir: Some(".custom/skills".into()),
                sync_mode: Default::default(),
                enabled: true,
            }],
        },
    )
    .unwrap();
    let project = fixture.root.path().join("project");
    fs::create_dir(&project).unwrap();
    let snapshot = || -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
        walkdir::WalkDir::new(fixture.root.path())
            .into_iter()
            .map(|entry| {
                let entry = entry.unwrap();
                let bytes = if entry.file_type().is_file() {
                    fs::read(entry.path()).unwrap()
                } else {
                    Vec::new()
                };
                (entry.path().to_path_buf(), bytes)
            })
            .collect()
    };
    let before = snapshot();
    let agents = fixture.json(&["agents", "list"], None);
    assert!(agents["data"]["agents"]
        .as_array()
        .unwrap()
        .iter()
        .all(|agent| agent["supports_project_scope"] == false));
    for agent in ["codex", "custom_test"] {
        for operation in ["deploy", "undeploy"] {
            for preview in [false, true] {
                let mut args = vec![
                    "skills",
                    operation,
                    "demo",
                    "--agent",
                    agent,
                    "--project",
                    project.to_str().unwrap(),
                ];
                if preview {
                    args.push("--dry-run");
                }
                fixture.json(&args, Some(("PROJECT_SCOPE_UNSUPPORTED", 4)));
                assert_eq!(snapshot(), before);
            }
        }
    }
    assert!(fixture
        .service()
        .show_skill("demo".into())
        .unwrap()
        .targets
        .is_empty());
}

#[test]
fn batch_update_checks_every_skill_before_changing_any_skill() {
    let fixture = Fixture::new();
    let safe = fixture.install("safe");
    let held = fixture.install("held");
    let safe_central = Path::new(safe["central_path"].as_str().unwrap()).join("SKILL.md");
    let original = fs::read(&safe_central).unwrap();
    let before_skills = fixture.store().list_skills().unwrap();
    let targets = before_skills
        .iter()
        .map(|skill| fixture.copy_target(skill))
        .collect::<Vec<_>>();
    let before_targets = targets
        .iter()
        .map(|path| app_lib::core::content_hash::hash_dir_strict(path).unwrap())
        .collect::<Vec<_>>();
    fs::write(
        fixture.root.path().join("sources/safe/new.txt"),
        "new content",
    )
    .unwrap();
    fs::remove_file(fixture.root.path().join("sources/held/SKILL.md")).unwrap();
    let before = fixture.service().list_skills().unwrap();
    fixture.json(&["skills", "update", "--all"], Some(("INVALID_SOURCE", 2)));
    assert_eq!(fs::read(&safe_central).unwrap(), original);
    assert!(!safe_central.parent().unwrap().join("new.txt").exists());
    assert_eq!(fixture.store().list_skills().unwrap(), before_skills);
    assert_eq!(fixture.service().list_skills().unwrap(), before);
    for (path, hash) in targets.iter().zip(before_targets) {
        assert_eq!(
            app_lib::core::content_hash::hash_dir_strict(path).unwrap(),
            hash
        );
    }
    assert_eq!(
        fs::read(Path::new(held["central_path"].as_str().unwrap()).join("SKILL.md")).unwrap(),
        b"---\nname: held\ndescription: Integration test\n---\nBody\n"
    );
}

#[test]
fn tag_filter_uses_the_same_unicode_case_folding_as_tag_mutations() {
    let fixture = Fixture::new();
    fixture.install("demo");
    fixture.json(&["skills", "tag", "add", "demo", "Äpfel"], None);
    let filtered = fixture.json(&["skills", "list", "--tag", "äpfel"], None);
    assert_eq!(filtered["data"].as_array().unwrap().len(), 1);
}

#[test]
fn batch_update_rejects_a_modified_copy_before_any_skill_or_metadata_changes() {
    let fixture = Fixture::new();
    fixture.install("first");
    fixture.install("second");
    let store = fixture.store();
    let mut skills = store.list_skills().unwrap();
    // Match the actual update traversal so a safe candidate precedes the conflict.
    let first = skills.remove(0);
    let second = skills.remove(0);
    for skill in [&first, &second] {
        fixture.copy_target(skill);
        fs::write(
            fixture
                .root
                .path()
                .join("sources")
                .join(&skill.name)
                .join("SKILL.md"),
            format!(
                "---\nname: {}\ndescription: Updated\n---\nUpdated content\n",
                skill.name
            ),
        )
        .unwrap();
    }
    let conflict_path = fixture.root.path().join("copies").join(&second.name);
    fs::write(
        conflict_path.join("SKILL.md"),
        "Personal edit, same filename",
    )
    .unwrap();
    let before_skills = store.list_skills().unwrap();
    let before_targets =
        [&first, &second].map(|skill| store.list_skill_targets(&skill.id).unwrap());
    let before_files = [&first, &second].map(|skill| {
        (
            fs::read(Path::new(&skill.central_path).join("SKILL.md")).unwrap(),
            fs::read(
                fixture
                    .root
                    .path()
                    .join("copies")
                    .join(&skill.name)
                    .join("SKILL.md"),
            )
            .unwrap(),
        )
    });
    let before_checks = serde_json::to_value(fixture.service().list_skills().unwrap()).unwrap();
    let result = fixture.json(&["skills", "update", "--all"], Some(("TARGET_CONFLICT", 4)));
    assert_eq!(result["details"]["skill_id"], second.id);
    assert_eq!(result["details"]["agent"], "custom-copy");
    assert_eq!(
        result["details"]["path"],
        conflict_path.to_string_lossy().as_ref()
    );
    assert_eq!(result["details"]["reason"], "modified_target");
    let reopened = fixture.store();
    assert_eq!(reopened.list_skills().unwrap(), before_skills);
    assert_eq!(
        serde_json::to_value(fixture.service().list_skills().unwrap()).unwrap(),
        before_checks
    );
    for (index, skill) in [&first, &second].iter().enumerate() {
        assert_eq!(
            reopened.list_skill_targets(&skill.id).unwrap(),
            before_targets[index]
        );
        assert_eq!(
            fs::read(Path::new(&skill.central_path).join("SKILL.md")).unwrap(),
            before_files[index].0
        );
        assert_eq!(
            fs::read(
                fixture
                    .root
                    .path()
                    .join("copies")
                    .join(&skill.name)
                    .join("SKILL.md")
            )
            .unwrap(),
            before_files[index].1
        );
    }
}

#[test]
fn batch_update_accepts_a_saved_copy_baseline_when_central_content_has_changed() {
    let fixture = Fixture::new();
    fixture.install("demo");
    let skill = fixture.store().list_skills().unwrap().remove(0);
    let target = fixture.copy_target(&skill);
    fs::write(
        Path::new(&skill.central_path).join("SKILL.md"),
        "Central changed since deployment",
    )
    .unwrap();
    fs::write(
        fixture.root.path().join("sources/demo/SKILL.md"),
        "---\nname: demo\ndescription: New\n---\nNew source\n",
    )
    .unwrap();
    let result = fixture.json(&["skills", "update", "--all"], None);
    assert_eq!(result["data"][0]["pending_targets"], serde_json::json!([]));
    assert!(fs::read_to_string(target.join("SKILL.md"))
        .unwrap()
        .contains("New source"));
}

#[cfg(unix)]
#[test]
fn batch_update_rejects_a_redirected_managed_link_before_mutation() {
    let fixture = Fixture::new();
    fixture.install("demo");
    fixture.json(&["skills", "deploy", "demo", "--agent", "codex"], None);
    let skill = fixture.service().show_skill("demo".into()).unwrap();
    let target = Path::new(&skill.targets[0].target_path);
    let unrelated = fixture.root.path().join("unrelated");
    write_skill(&unrelated, "unrelated");
    fs::remove_file(target).unwrap();
    std::os::unix::fs::symlink(&unrelated, target).unwrap();
    fs::write(
        fixture.root.path().join("sources/demo/new.txt"),
        "New source content",
    )
    .unwrap();
    let before = fixture.service().list_skills().unwrap();
    fixture.json(&["skills", "update", "--all"], Some(("TARGET_CONFLICT", 4)));
    assert_eq!(fixture.service().list_skills().unwrap(), before);
    assert!(!Path::new(&skill.central_path).join("new.txt").exists());
    assert!(!unrelated.join("new.txt").exists());
    assert_eq!(fs::read_link(target).unwrap(), unrelated);
}

#[test]
fn search_uses_saved_proxy_and_returns_network_error_on_stderr() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    let fixture = Fixture::new();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    app_lib::core::network_proxy::set_github_proxy_url(
        &fixture.store(),
        &format!("http://{}", listener.local_addr().unwrap()),
    )
    .unwrap();
    listener.set_nonblocking(true).unwrap();
    let server = std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    stream.set_nonblocking(false).unwrap();
                    stream
                        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                        .unwrap();
                    let mut request = [0_u8; 2048];
                    let count = stream.read(&mut request).unwrap();
                    stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                    return String::from_utf8_lossy(&request[..count]).into_owned();
                }
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        && std::time::Instant::now() < deadline =>
                {
                    std::thread::sleep(std::time::Duration::from_millis(10))
                }
                Err(error) => panic!("proxy was not used: {error}"),
            }
        }
    });
    fixture.json(
        &["skills", "search", "demo", "--limit", "3"],
        Some(("NETWORK_ERROR", 7)),
    );
    assert!(server.join().unwrap().starts_with("CONNECT skills.sh:443"));
}

#[test]
fn argument_and_service_errors_do_not_echo_secret_input() {
    let fixture = Fixture::new();
    for (args, expected) in [
        (
            vec!["skills", "install", "bare-name"],
            ("INVALID_SOURCE", 2),
        ),
        (
            vec!["skills", "show", "Authorization: Bearer super-secret"],
            ("SKILL_NOT_FOUND", 3),
        ),
        (
            vec!["skills", "deploy", "demo", "--token", "super-secret"],
            ("INVALID_ARGUMENT", 2),
        ),
        (
            vec![
                "skills",
                "install",
                "https://user:super-secret@example.com/repo.git",
            ],
            ("INVALID_SOURCE", 2),
        ),
    ] {
        let value = fixture.json(&args, Some(expected));
        assert!(!value.to_string().contains("super-secret"));
    }
    fixture.install("demo");
    let store = fixture.store();
    let mut record = store.list_skills().unwrap().remove(0);
    record.description = Some("Authorization: Bearer super-secret".into());
    store.upsert_skill(&record).unwrap();
    let output = fixture.run(&["skills", "show", "demo"]);
    assert!(output.status.success());
    assert!(!String::from_utf8(output.stdout)
        .unwrap()
        .contains("super-secret"));
}
