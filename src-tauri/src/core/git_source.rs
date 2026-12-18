//! Shared interpretation of Git install references, including stored update sources.

const HOSTS: [&str; 3] = ["github.com", "gitlab.com", "gitee.com"];

#[derive(Debug)]
pub(crate) struct GitSource {
    pub clone_url: String,
    pub branch: Option<String>,
    pub subpath: Option<String>,
}

fn plain(input: &str) -> GitSource {
    GitSource {
        clone_url: input.trim_end_matches('/').to_string(),
        branch: None,
        subpath: None,
    }
}

fn known_host(host: &str) -> Option<&'static str> {
    HOSTS.into_iter().find(|h| host.eq_ignore_ascii_case(h))
}

/// The service accepts remote references only. Internal callers also use local
/// Git paths and older stored references, which must keep their original target.
pub(crate) fn parse_git_source(input: &str) -> GitSource {
    let input = input.trim();
    parse_remote(input).unwrap_or_else(|| plain(input))
}

pub(crate) fn parse_remote(input: &str) -> Option<GitSource> {
    if input.trim() != input || input.contains(['?', '#', '\r', '\n']) {
        return None;
    }
    if let Some((_, rest)) = input.split_once("://") {
        let url = reqwest::Url::parse(input).ok()?;
        let web = matches!(url.scheme(), "http" | "https");
        if url.password().is_some() || (web && !url.username().is_empty()) {
            return None;
        }
        if let Some(host) = url.host_str().and_then(known_host) {
            // Validate the original segments before URL normalization can erase "..".
            let (authority, path) = rest.split_once('/')?;
            if authority.contains('\\') || (web && authority.contains('@')) {
                return None;
            }
            let parsed = hosted(host, path)?;
            if web && url.port().is_none() {
                return Some(parsed);
            }
            // Keep explicit transports and ports intact. They take clone paths only.
            if parsed.branch.is_some() {
                return None;
            }
        }
        return Some(plain(input));
    }
    if let Some(scp) = input.strip_prefix("git@") {
        let (host, path) = scp.split_once(':')?;
        if let Some(host) = known_host(host) {
            hosted(host, path).filter(|source| source.branch.is_none())?;
        }
        return Some(plain(input));
    }
    if let Some((host, path)) = input.split_once('/') {
        if let Some(host) = known_host(host) {
            return hosted(host, path);
        }
    }
    // Unqualified owner/repo shorthand has always meant GitHub.
    hosted("github.com", input)
        .or_else(|| (input.ends_with(".git") && !input.contains(['@', ':'])).then(|| plain(input)))
}

fn safe_segment(part: &str) -> bool {
    !matches!(part, "" | "." | "..")
        && part
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

fn hosted(host: &str, path: &str) -> Option<GitSource> {
    // GitLab separates its variable-depth project path from web routes with
    // "/-/". A group or project can itself be named "tree" or "blob".
    let (project, route) = if host == "gitlab.com" {
        path.split_once("/-/")
            .map_or((path, None), |(project, route)| (project, Some(route)))
    } else {
        match path.match_indices('/').nth(1) {
            Some((i, _)) if i + 1 < path.len() => (&path[..i], Some(&path[i + 1..])),
            _ => (path, None),
        }
    };
    let project = if route.is_none() {
        project.strip_suffix('/').unwrap_or(project)
    } else {
        project
    };
    let project = project.strip_suffix(".git").unwrap_or(project);
    if !project.contains('/') || project.starts_with('.') || !project.split('/').all(safe_segment) {
        return None;
    }
    let mut source = GitSource {
        clone_url: format!("https://{host}/{project}.git"),
        branch: None,
        subpath: None,
    };
    if let Some(route) = route {
        let mut parts = route.splitn(3, '/');
        let kind = parts.next()?;
        let branch = parts.next()?;
        let path = parts.next();
        if !matches!(kind, "tree" | "blob")
            || !safe_segment(branch)
            || (kind == "blob" && path.is_none())
            || path.is_some_and(|p| !p.split('/').all(safe_segment))
        {
            return None;
        }
        source.branch = Some(branch.to_string());
        source.subpath = path.map(|path| match path.rsplit_once('/') {
            Some((dir, name)) if name.eq_ignore_ascii_case("SKILL.md") => dir.to_string(),
            None if path.eq_ignore_ascii_case("SKILL.md") => ".".to_string(),
            _ => path.to_string(),
        });
    }
    Some(source)
}

/// Compare equivalent SSH and web references without changing the transport used for cloning.
pub(crate) fn git_identity(reference: &str) -> GitSource {
    let reference = reference.trim();
    let ssh = reference
        .strip_prefix("git@")
        .and_then(|s| s.split_once(':'))
        .or_else(|| {
            reference
                .strip_prefix("ssh://git@")
                .and_then(|s| s.split_once('/'))
        });
    let mut source = ssh
        .and_then(|(host, project)| hosted(known_host(host)?, project))
        .filter(|parsed| parsed.branch.is_none())
        .unwrap_or_else(|| parse_git_source(reference));
    if source.clone_url.starts_with("https://github.com/") {
        source.clone_url.make_ascii_lowercase();
    }
    source
}
