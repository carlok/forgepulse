use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use anyhow::Context;
use chrono::{Duration as ChronoDuration, Utc};
use futures_util::{StreamExt, stream};
use reqwest::{Client, StatusCode};
use serde::Deserialize;

use crate::{
    commits::{
        Classifier, Commit, HEAD_QUERY, HISTORY_QUERY, HeadData, HistoryData, MyAuthors, MyJobs,
    },
    models::Repository,
    store::Store,
};

const GITHUB_API: &str = "https://api.github.com";

#[derive(Clone)]
pub struct GitHubCollector {
    client: Client,
    token: String,
    filter: String,
    base_url: String,
    my_authors: MyAuthors,
    my_jobs: MyJobs,
    syncing: Arc<AtomicBool>,
}

/// Releases the single-flight guard when a sync finishes, however it returns —
/// success, an early `?`, or a panic — so a crashed sync can't wedge every future one.
struct SyncGuard(Arc<AtomicBool>);

impl Drop for SyncGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Deserialize)]
struct GitHubRepository {
    full_name: String,
    description: Option<String>,
    stargazers_count: i64,
    forks_count: i64,
    #[serde(default)]
    subscribers_count: i64,
    #[serde(default)]
    open_issues_count: i64,
    fork: bool,
    archived: bool,
    #[serde(default)]
    created_at: String,
}

/// Only present when requested with the `application/vnd.github.star+json` media type — the
/// plain JSON media type returns bare user objects with no `starred_at`.
#[derive(Debug, Deserialize)]
struct StarGazer {
    starred_at: String,
    user: StarGazerUser,
}

#[derive(Debug, Deserialize)]
struct StarGazerUser {
    login: String,
    avatar_url: String,
    html_url: String,
}

#[derive(Debug, Deserialize)]
struct TrafficResponse {
    #[serde(default)]
    views: Vec<TrafficPoint>,
    #[serde(default)]
    clones: Vec<TrafficPoint>,
}

#[derive(Debug, Deserialize)]
struct TrafficPoint {
    timestamp: String,
    count: i64,
    uniques: i64,
}

#[derive(Debug, Deserialize)]
struct Referrer {
    referrer: String,
    count: i64,
    uniques: i64,
}

#[derive(Debug, Deserialize)]
struct PopularPath {
    path: String,
    title: String,
    count: i64,
    uniques: i64,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    published_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubTag {
    name: String,
    commit: GitObject,
}

#[derive(Debug, Deserialize)]
struct GitObject {
    sha: String,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Debug, Deserialize)]
struct AnnotatedTag {
    tagger: Tagger,
}

#[derive(Debug, Deserialize)]
struct Tagger {
    date: String,
}

#[derive(Debug, Deserialize)]
struct WorkflowRuns {
    #[serde(default)]
    workflow_runs: Vec<WorkflowRun>,
}

#[derive(Debug, Deserialize)]
struct WorkflowRun {
    id: i64,
    #[serde(default)]
    created_at: String,
}

#[derive(Debug, Deserialize)]
struct WorkflowJobs {
    #[serde(default)]
    jobs: Vec<WorkflowJob>,
}

#[derive(Debug, Deserialize)]
struct WorkflowJob {
    #[serde(default)]
    status: String,
    #[serde(default)]
    steps: Vec<WorkflowStep>,
}

#[derive(Debug, Deserialize)]
struct WorkflowStep {
    #[serde(default)]
    name: String,
}

impl GitHubCollector {
    pub fn new(token: String, filter: String) -> anyhow::Result<Self> {
        Self::with_base_url(token, filter, GITHUB_API)
    }

    fn with_base_url(token: String, filter: String, base_url: &str) -> anyhow::Result<Self> {
        let client = Client::builder()
            .user_agent("forgepulse/0.1")
            .timeout(Duration::from_secs(30))
            .build()?;
        Ok(Self {
            client,
            token,
            filter,
            base_url: base_url.trim_end_matches('/').to_string(),
            my_authors: MyAuthors::default(),
            my_jobs: MyJobs::default(),
            syncing: Arc::new(AtomicBool::new(false)),
        })
    }

    /// Commit-author names that are the owner but not linked to an account.
    pub fn with_my_jobs(mut self, my_jobs: MyJobs) -> Self {
        self.my_jobs = my_jobs;
        self
    }

    pub fn with_my_authors(mut self, my_authors: MyAuthors) -> Self {
        self.my_authors = my_authors;
        self
    }

    // The hourly scheduled sync and on-demand "Sync now" requests share this collector, so
    // without a guard they can overlap: each does its own bounded, per-repo concurrent fetch
    // (buffer_unordered), and running several of those at once multiplies GitHub API load
    // enough to trip secondary rate limiting, which then slows every one of them down via
    // their own retry backoff. Reject a second call instead of letting them contend.
    pub async fn sync(&self, store: &Store) -> anyhow::Result<usize> {
        if self.syncing.swap(true, Ordering::SeqCst) {
            anyhow::bail!("a sync is already in progress");
        }
        let _guard = SyncGuard(self.syncing.clone());
        let run_id = store.start_sync_run().await?;
        let outcome = self.sync_inner(store).await;
        match &outcome {
            Ok(count) => {
                store
                    .finish_sync_run(run_id, "succeeded", *count as i64, None)
                    .await?
            }
            Err(error) => {
                store
                    .finish_sync_run(run_id, "failed", 0, Some(&error.to_string()))
                    .await?
            }
        }
        outcome
    }

    async fn sync_inner(&self, store: &Store) -> anyhow::Result<usize> {
        let repositories = self
            .public_repositories()
            .await?
            .into_iter()
            .filter(|repository| self.includes(repository))
            .collect::<Vec<_>>();
        let names = repositories
            .iter()
            .map(|repository| repository.full_name.clone())
            .collect::<Vec<_>>();
        let mut collection = stream::iter(
            repositories
                .into_iter()
                .map(|repository| async move { self.sync_repository(store, &repository).await }),
        )
        .buffer_unordered(4);
        let mut synced = 0;
        while let Some(result) = collection.next().await {
            result?;
            synced += 1;
        }
        store.set_public_repositories(&names).await?;
        Ok(synced)
    }

    /// Every public repository the token can see, across all pages. Stopping at the first page
    /// silently froze the traffic of every repository past the hundredth.
    async fn public_repositories(&self) -> anyhow::Result<Vec<GitHubRepository>> {
        let mut all = Vec::new();
        for page in 1.. {
            let batch: Vec<GitHubRepository> = self
                .get(&format!(
                    "/user/repos?visibility=public&per_page=100&page={page}"
                ))
                .await?;
            let full_page = batch.len() == 100;
            all.extend(batch);
            if !full_page {
                break;
            }
        }
        Ok(all)
    }

    async fn sync_repository(
        &self,
        store: &Store,
        source: &GitHubRepository,
    ) -> anyhow::Result<()> {
        let today = Utc::now().date_naive().to_string();
        let pull_count: i64 = self
            .get::<Vec<serde_json::Value>>(&format!(
                "/repos/{}/pulls?state=open&per_page=100",
                source.full_name
            ))
            .await
            .map(|pulls| pulls.len() as i64)
            .unwrap_or(0);
        store
            .upsert_repository(&Repository {
                name: source.full_name.clone(),
                description: source.description.clone().unwrap_or_default(),
                stars: source.stargazers_count,
                forks: source.forks_count,
                watchers: source.subscribers_count,
                issues: (source.open_issues_count - pull_count).max(0),
                pull_requests: pull_count,
                is_fork: source.fork,
                is_archived: source.archived,
                created_at: day_from_timestamp(&source.created_at).unwrap_or_default(),
                updated_at: today.clone(),
            })
            .await?;

        let views: TrafficResponse = self
            .get(&format!("/repos/{}/traffic/views", source.full_name))
            .await?;
        for point in views.views {
            store
                .upsert_daily_traffic(
                    &source.full_name,
                    &day_from_timestamp(&point.timestamp)?,
                    "view",
                    point.count,
                    point.uniques,
                )
                .await?;
        }
        let clones: TrafficResponse = self
            .get(&format!("/repos/{}/traffic/clones", source.full_name))
            .await?;
        for point in clones.clones {
            store
                .upsert_daily_traffic(
                    &source.full_name,
                    &day_from_timestamp(&point.timestamp)?,
                    "clone",
                    point.count,
                    point.uniques,
                )
                .await?;
        }
        for point in self
            .get::<Vec<Referrer>>(&format!(
                "/repos/{}/traffic/popular/referrers",
                source.full_name
            ))
            .await
            .unwrap_or_default()
        {
            store
                .upsert_referrer(
                    &source.full_name,
                    &today,
                    &point.referrer,
                    point.count,
                    point.uniques,
                )
                .await?;
        }
        for point in self
            .get::<Vec<PopularPath>>(&format!(
                "/repos/{}/traffic/popular/paths",
                source.full_name
            ))
            .await
            .unwrap_or_default()
        {
            store
                .upsert_path(
                    &source.full_name,
                    &today,
                    &point.path,
                    &point.title,
                    point.count,
                    point.uniques,
                )
                .await?;
        }
        store
            .upsert_star(&source.full_name, &today, source.stargazers_count)
            .await?;
        for stargazer in self.stargazers(&source.full_name).await.unwrap_or_default() {
            store
                .upsert_star_event(
                    &source.full_name,
                    &stargazer.user.login,
                    &stargazer.user.avatar_url,
                    &stargazer.user.html_url,
                    &stargazer.starred_at,
                )
                .await?;
        }
        store
            .upsert_fork(&source.full_name, &today, source.forks_count)
            .await?;
        if let Ok(releases) = self
            .get::<Vec<GitHubRelease>>(&format!(
                "/repos/{}/releases?per_page=100",
                source.full_name
            ))
            .await
        {
            for release in releases {
                if let Some(published_at) = release.published_at {
                    store
                        .upsert_release_event(
                            &source.full_name,
                            "release",
                            &release.tag_name,
                            &day_from_timestamp(&published_at)?,
                        )
                        .await?;
                }
            }
        }
        if let Ok(tags) = self
            .get::<Vec<GitHubTag>>(&format!("/repos/{}/tags?per_page=100", source.full_name))
            .await
        {
            for tag in tags.into_iter().filter(|tag| tag.commit.kind == "tag") {
                if let Ok(annotated) = self
                    .get::<AnnotatedTag>(&format!(
                        "/repos/{}/git/tags/{}",
                        source.full_name, tag.commit.sha
                    ))
                    .await
                {
                    store
                        .upsert_release_event(
                            &source.full_name,
                            "tag",
                            &tag.name,
                            &day_from_timestamp(&annotated.tagger.date)?,
                        )
                        .await?;
                }
            }
        }
        // Costs up to one request per workflow run, and covers a 30-day window that barely moves
        // between hourly syncs, so once a day is enough.
        if !store
            .has_actions_checkout_estimate(&source.full_name, &today)
            .await?
            && let Ok(estimate) = self.checkout_job_estimate(&source.full_name).await
        {
            store
                .upsert_actions_checkout_estimate(&source.full_name, &today, estimate)
                .await?;
        }
        // Traffic expires after 14 days and commits never do, so a commit problem must not cost
        // a traffic sync; the next run picks it up.
        if !source.fork
            && !source.archived
            && let Err(error) = self.sync_commits(store, &source.full_name).await
        {
            tracing::warn!(repository = %source.full_name, %error, "commit sync failed");
        }
        Ok(())
    }

    /// Brings the stored commit history up to the default branch's current head.
    async fn sync_commits(&self, store: &Store, repository: &str) -> anyhow::Result<()> {
        let (owner, name) = repository
            .split_once('/')
            .context("repository without an owner")?;
        let head: HeadData = self
            .graphql(
                HEAD_QUERY,
                serde_json::json!({ "owner": owner, "name": name }),
            )
            .await?;
        let Some(head) = head.repository.and_then(|node| node.into_head()) else {
            return Ok(());
        };
        let rules = self.my_authors.rules() + &self.my_jobs.rules(repository);
        let state = store.commit_sync_state(repository).await?;
        let reusable = state.filter(|(_, stored_rules)| *stored_rules == rules);
        if reusable.as_ref().is_some_and(|(oid, _)| *oid == head.oid) {
            return Ok(());
        }
        let total = head.history.total_count;
        // A merged branch brings commits older than the newest one stored, so look back two
        // weeks; whatever that still misses shows up as a count mismatch and reloads it all.
        if reusable.is_some()
            && let Some(latest) = store.latest_committed_at(repository).await?
        {
            let since = chrono::DateTime::parse_from_rfc3339(&latest)? - ChronoDuration::days(14);
            let recent = self
                .commits_since(owner, name, Some(since.to_rfc3339()))
                .await?;
            if store
                .store_commits(repository, &recent, false, &head.oid, &rules, total)
                .await?
            {
                return Ok(());
            }
        }
        let all = self.commits_since(owner, name, None).await?;
        if !store
            .store_commits(repository, &all, true, &head.oid, &rules, total)
            .await?
        {
            anyhow::bail!("{} commits read, {total} expected", all.len());
        }
        Ok(())
    }

    async fn commits_since(
        &self,
        owner: &str,
        name: &str,
        since: Option<String>,
    ) -> anyhow::Result<Vec<Commit>> {
        let repository = format!("{owner}/{name}");
        let mut commits = Vec::new();
        let mut after: Option<String> = None;
        loop {
            let data: HistoryData = self
                .graphql(
                    HISTORY_QUERY,
                    serde_json::json!({ "owner": owner, "name": name, "since": since, "after": after }),
                )
                .await?;
            let viewer = data.viewer.login;
            let Some(page) = data.repository.and_then(|node| node.into_head()) else {
                break;
            };
            let classifier = Classifier {
                repository: &repository,
                viewer: &viewer,
                my_authors: &self.my_authors,
                my_jobs: &self.my_jobs,
            };
            commits.extend(
                page.history
                    .nodes
                    .into_iter()
                    .map(|node| classifier.commit(node)),
            );
            if !page.history.page_info.has_next_page {
                break;
            }
            after = page.history.page_info.end_cursor;
        }
        Ok(commits)
    }

    async fn graphql<T: serde::de::DeserializeOwned>(
        &self,
        query: &str,
        variables: serde_json::Value,
    ) -> anyhow::Result<T> {
        #[derive(Deserialize)]
        struct Envelope<T> {
            data: Option<T>,
            #[serde(default)]
            errors: Vec<serde_json::Value>,
        }
        let url = format!("{}/graphql", self.base_url);
        let body = serde_json::json!({ "query": query, "variables": variables });
        for attempt in 0..3 {
            let response = self
                .client
                .post(&url)
                .bearer_auth(&self.token)
                .json(&body)
                .send()
                .await?;
            // Line counts are computed on demand, and a slow page comes back as a 502.
            let status = response.status();
            let retryable = status.is_server_error()
                || status == StatusCode::FORBIDDEN
                || status == StatusCode::TOO_MANY_REQUESTS;
            if retryable && attempt < 2 {
                tokio::time::sleep(Duration::from_secs(1 << attempt)).await;
                continue;
            }
            let envelope: Envelope<T> = response
                .error_for_status()?
                .json()
                .await
                .context("decode GitHub GraphQL response")?;
            if let Some(error) = envelope.errors.first() {
                anyhow::bail!("GitHub GraphQL error: {error}");
            }
            return envelope
                .data
                .context("GitHub GraphQL response without data");
        }
        unreachable!("retry loop returns on its final attempt")
    }

    async fn checkout_job_estimate(&self, repository: &str) -> anyhow::Result<i64> {
        let cutoff = Utc::now() - ChronoDuration::days(30);
        let runs: WorkflowRuns = self
            .get(&format!(
                "/repos/{repository}/actions/runs?status=completed&per_page=100"
            ))
            .await?;
        let mut estimate = 0;
        for run in runs.workflow_runs {
            let created = chrono::DateTime::parse_from_rfc3339(&run.created_at)
                .ok()
                .map(|date| date.with_timezone(&Utc));
            if created.is_some_and(|date| date < cutoff) {
                continue;
            }
            let jobs: WorkflowJobs = self
                .get(&format!(
                    "/repos/{repository}/actions/runs/{}/jobs?per_page=100",
                    run.id
                ))
                .await?;
            let uses_checkout = jobs.jobs.iter().any(|job| {
                job.steps
                    .iter()
                    .any(|step| step.name.to_ascii_lowercase().contains("actions/checkout"))
            });
            if uses_checkout {
                estimate += jobs
                    .jobs
                    .iter()
                    .filter(|job| job.status == "completed")
                    .count() as i64;
            }
        }
        Ok(estimate)
    }

    /// Every current stargazer with the moment they starred, oldest page first. GitHub keeps
    /// the true original `starred_at` for as long as the star stands, so this is accurate from
    /// the very first sync — unlike the human-attention baselines, it needs no backfill period.
    /// Bounded to 1,000 stargazers (10 pages); every tracked repository has under a dozen today.
    async fn stargazers(&self, repository: &str) -> anyhow::Result<Vec<StarGazer>> {
        let mut all = Vec::new();
        for page in 1..=10 {
            let batch: Vec<StarGazer> = self
                .get_with_accept(
                    &format!("/repos/{repository}/stargazers?per_page=100&page={page}"),
                    "application/vnd.github.star+json",
                )
                .await?;
            let full_page = batch.len() == 100;
            all.extend(batch);
            if !full_page {
                break;
            }
        }
        Ok(all)
    }

    async fn get<T: serde::de::DeserializeOwned>(&self, path: &str) -> anyhow::Result<T> {
        self.get_with_accept(path, "application/vnd.github+json")
            .await
    }

    async fn get_with_accept<T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        accept: &str,
    ) -> anyhow::Result<T> {
        let url = format!("{}{path}", self.base_url);
        for attempt in 0..3 {
            let response = self
                .client
                .get(&url)
                .bearer_auth(&self.token)
                .header("Accept", accept)
                .header("X-GitHub-Api-Version", "2022-11-28")
                .send()
                .await?;
            if response.status() == StatusCode::TOO_MANY_REQUESTS
                || response.status() == StatusCode::FORBIDDEN
            {
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_secs(1 << attempt)).await;
                    continue;
                }
            }
            return response
                .error_for_status()?
                .json()
                .await
                .context("decode GitHub response");
        }
        unreachable!("retry loop returns on its final attempt")
    }

    fn includes(&self, repository: &GitHubRepository) -> bool {
        let rules = self
            .filter
            .split(',')
            .map(str::trim)
            .filter(|rule| !rule.is_empty())
            .collect::<Vec<_>>();
        if rules.is_empty() || rules.contains(&"*") {
            return true;
        }
        rules.iter().any(|rule| match rule.strip_suffix("/*") {
            Some(owner) => repository.full_name.starts_with(&format!("{owner}/")),
            None => *rule == repository.full_name,
        })
    }
}

fn day_from_timestamp(timestamp: &str) -> anyhow::Result<String> {
    Ok(chrono::DateTime::parse_from_rfc3339(timestamp)?
        .date_naive()
        .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        http::{StatusCode as HttpStatusCode, Uri},
        response::{IntoResponse, Response},
        routing::get,
    };

    async fn mock_github(uri: Uri) -> Response {
        let body = match uri.path() {
            "/user/repos" => serde_json::json!([{
                "full_name": "carlok/alpha",
                "description": "test repository",
                "stargazers_count": 7,
                "forks_count": 2,
                "open_issues_count": 3,
                "fork": false,
                "archived": false
            }]),
            "/repos/carlok/alpha/pulls" => serde_json::json!([{ "number": 1 }]),
            "/repos/carlok/alpha/traffic/views" => serde_json::json!({
                "views": [{ "timestamp": "2026-08-20T00:00:00Z", "count": 9, "uniques": 4 }]
            }),
            "/repos/carlok/alpha/traffic/clones" => serde_json::json!({
                "clones": [{ "timestamp": "2026-08-20T00:00:00Z", "count": 5, "uniques": 3 }]
            }),
            "/repos/carlok/alpha/traffic/popular/referrers" => serde_json::json!([
                { "referrer": "example.com", "count": 4, "uniques": 2 }
            ]),
            "/repos/carlok/alpha/traffic/popular/paths" => serde_json::json!([
                { "path": "/README.md", "title": "Read me", "count": 6, "uniques": 4 }
            ]),
            "/repos/carlok/alpha/stargazers" => serde_json::json!([
                {
                    "starred_at": "2026-08-19T10:00:00Z",
                    "user": { "login": "octocat", "avatar_url": "https://example.com/o.png", "html_url": "https://github.com/octocat" }
                }
            ]),
            _ => return HttpStatusCode::NOT_FOUND.into_response(),
        };
        Json(body).into_response()
    }

    async fn mock_server_url() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock GitHub server");
        let address = listener.local_addr().expect("mock address");
        tokio::spawn(async move {
            axum::serve(listener, Router::new().fallback(get(mock_github)))
                .await
                .expect("serve mock GitHub server");
        });
        format!("http://{address}")
    }

    fn repository(name: &str) -> GitHubRepository {
        GitHubRepository {
            full_name: name.to_string(),
            description: None,
            stargazers_count: 0,
            forks_count: 0,
            subscribers_count: 0,
            open_issues_count: 0,
            fork: false,
            archived: false,
            created_at: String::new(),
        }
    }

    #[test]
    fn filter_accepts_owner_and_exact_repository_rules() {
        let collector =
            GitHubCollector::new("token".into(), "carlok/*,other/one".into()).expect("client");
        assert!(collector.includes(&repository("carlok/alpha")));
        assert!(collector.includes(&repository("other/one")));
        assert!(!collector.includes(&repository("other/two")));
    }

    #[test]
    fn normalizes_github_daily_timestamp() {
        assert_eq!(
            day_from_timestamp("2026-08-20T00:00:00Z").expect("date"),
            "2026-08-20"
        );
    }

    #[tokio::test]
    async fn sync_collects_all_stored_traffic_snapshots() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let database = format!("sqlite:{}", directory.path().join("traffic.db").display());
        let store = Store::connect(&database).await.expect("store");
        let collector = GitHubCollector::with_base_url(
            "token".into(),
            "carlok/*".into(),
            &mock_server_url().await,
        )
        .expect("collector");

        assert_eq!(collector.sync(&store).await.expect("sync"), 1);
        let summary = store
            .repository_summaries("alpha")
            .await
            .expect("summary")
            .pop()
            .expect("repository");
        assert_eq!(summary.total_clones, 5);
        assert_eq!(summary.total_views, 9);
        assert_eq!(summary.repository.issues, 2);
        assert_eq!(
            store
                .referrers("carlok/alpha")
                .await
                .expect("referrers")
                .len(),
            1
        );
        assert_eq!(store.paths("carlok/alpha").await.expect("paths").len(), 1);
        assert_eq!(store.stars("carlok/alpha").await.expect("stars").len(), 1);
        assert_eq!(
            store.sync_runs().await.expect("runs")[0].status,
            "succeeded"
        );
        let events = store.recent_star_events(10).await.expect("star events");
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].login, "octocat");
        assert_eq!(events[0].starred_at, "2026-08-19T10:00:00Z");
    }

    #[tokio::test]
    async fn stargazers_parses_the_star_json_media_type_shape() {
        let collector = GitHubCollector::with_base_url(
            "token".into(),
            "carlok/*".into(),
            &mock_server_url().await,
        )
        .expect("collector");
        let stargazers = collector
            .stargazers("carlok/alpha")
            .await
            .expect("stargazers");
        assert_eq!(stargazers.len(), 1);
        assert_eq!(stargazers[0].user.login, "octocat");
        assert_eq!(stargazers[0].starred_at, "2026-08-19T10:00:00Z");
    }

    #[tokio::test]
    async fn repositories_are_listed_across_every_page() {
        async fn paged(uri: Uri) -> Response {
            let query = uri.query().unwrap_or_default().to_string();
            let (from, to) = if query.ends_with("&page=1") {
                (0, 100)
            } else if query.ends_with("&page=2") {
                (100, 133)
            } else {
                return HttpStatusCode::NOT_FOUND.into_response();
            };
            let page = (from..to)
                .map(|index| {
                    serde_json::json!({
                        "full_name": format!("carlok/repo-{index}"), "description": null,
                        "stargazers_count": 0, "forks_count": 0, "fork": false, "archived": false
                    })
                })
                .collect::<Vec<_>>();
            Json(page).into_response()
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let url = format!("http://{}", listener.local_addr().expect("address"));
        tokio::spawn(async move {
            axum::serve(listener, Router::new().fallback(get(paged)))
                .await
                .expect("serve");
        });
        let collector = GitHubCollector::with_base_url("token".into(), "carlok/*".into(), &url)
            .expect("client");
        let repositories = collector.public_repositories().await.expect("repositories");
        assert_eq!(repositories.len(), 133);
        assert_eq!(repositories[132].full_name, "carlok/repo-132");
    }

    #[tokio::test]
    async fn sync_records_a_failed_run_when_the_api_is_unreachable() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let database = format!("sqlite:{}", directory.path().join("traffic.db").display());
        let store = Store::connect(&database).await.expect("store");
        let collector =
            GitHubCollector::with_base_url("token".into(), "carlok/*".into(), "http://127.0.0.1:9")
                .expect("collector");
        assert!(collector.sync(&store).await.is_err());
        let run = store.sync_runs().await.expect("runs").pop().expect("run");
        assert_eq!(run.status, "failed");
        assert!(run.message.is_some());
    }

    #[tokio::test]
    async fn sync_rejects_a_second_call_while_one_is_already_running() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let database = format!("sqlite:{}", directory.path().join("traffic.db").display());
        let store = Store::connect(&database).await.expect("store");
        let collector = GitHubCollector::with_base_url(
            "token".into(),
            "carlok/*".into(),
            &mock_server_url().await,
        )
        .expect("collector");

        // Both calls are polled before either reaches an await point, so the guard's
        // synchronous swap-and-check deterministically lets the first through and
        // rejects the second — this isn't a timing-dependent race.
        let (first, second) = tokio::join!(collector.sync(&store), collector.sync(&store));
        assert!(first.is_ok());
        assert_eq!(
            second.unwrap_err().to_string(),
            "a sync is already in progress"
        );

        // The guard releases once the first sync finishes, so a later call works normally.
        assert!(collector.sync(&store).await.is_ok());
    }

    /// `(oid, committed date, author login)`.
    type MockCommit = (&'static str, &'static str, &'static str);

    /// A GraphQL endpoint serving a history that tests can rewrite, counting history reads.
    #[derive(Clone, Default)]
    struct MockHistory {
        /// Newest first.
        commits: Arc<std::sync::Mutex<Vec<MockCommit>>>,
        reads: Arc<std::sync::atomic::AtomicUsize>,
    }

    impl MockHistory {
        fn set(&self, commits: &[MockCommit]) {
            *self.commits.lock().expect("commits") = commits.to_vec();
        }

        fn take_reads(&self) -> usize {
            self.reads.swap(0, Ordering::SeqCst)
        }

        async fn serve(&self) -> String {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                .await
                .expect("bind");
            let address = listener.local_addr().expect("address");
            let history = self.clone();
            let graphql = move |Json(request): Json<serde_json::Value>| async move {
                let commits = history.commits.lock().expect("commits").clone();
                let target = if request["query"].as_str().expect("query").contains("viewer") {
                    history.reads.fetch_add(1, Ordering::SeqCst);
                    let since = request["variables"]["since"]
                        .as_str()
                        .unwrap_or("")
                        .to_string();
                    let all = commits
                        .iter()
                        .filter(|(_, date, _)| *date >= since.as_str())
                        .collect::<Vec<_>>();
                    // Two commits per page, with the cursor as an offset.
                    let from: usize = request["variables"]["after"]
                        .as_str()
                        .map_or(0, |cursor| cursor.parse().expect("cursor"));
                    let to = (from + 2).min(all.len());
                    let nodes = all[from..to]
                        .iter()
                        .map(|(oid, date, login)| {
                            let author =
                                serde_json::json!({ "name": login, "user": { "login": login } });
                            serde_json::json!({
                                "oid": oid, "authoredDate": date, "committedDate": date,
                                "additions": 10, "deletions": 4, "changedFilesIfAvailable": 1,
                                "messageHeadline": oid, "parents": { "totalCount": 1 },
                                "author": author, "authors": { "nodes": [author] },
                                "associatedPullRequests": { "nodes": [] }
                            })
                        })
                        .collect::<Vec<_>>();
                    serde_json::json!({ "history": {
                        "pageInfo": { "hasNextPage": to < all.len(), "endCursor": to.to_string() },
                        "nodes": nodes
                    } })
                } else {
                    serde_json::json!({ "oid": commits[0].0, "history": { "totalCount": commits.len() } })
                };
                Json(serde_json::json!({ "data": {
                    "viewer": { "login": "carlok" },
                    "repository": { "defaultBranchRef": { "target": target } }
                } }))
            };
            let router = Router::new()
                .route("/graphql", axum::routing::post(graphql))
                .fallback(get(mock_github));
            tokio::spawn(async move { axum::serve(listener, router).await.expect("serve") });
            format!("http://{address}")
        }
    }

    async fn stored_oids(store: &Store) -> Vec<String> {
        let mut activity = store
            .activity(Some("carlok/alpha"))
            .await
            .expect("activity");
        activity
            .pop()
            .expect("repository")
            .commits
            .into_iter()
            .map(|commit| commit.oid)
            .collect()
    }

    #[tokio::test]
    async fn commits_load_fully_once_then_incrementally_and_survive_a_rewrite() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let database = format!("sqlite:{}", directory.path().join("traffic.db").display());
        let store = Store::connect(&database).await.expect("store");
        let history = MockHistory::default();
        history.set(&[
            ("c", "2026-12-03T00:00:00Z", "carlok"),
            ("b", "2026-10-02T00:00:00Z", "stranger"),
            ("a", "2026-10-01T00:00:00Z", "dependabot[bot]"),
        ]);
        let collector = GitHubCollector::with_base_url(
            "token".into(),
            "carlok/*".into(),
            &history.serve().await,
        )
        .expect("collector");

        collector.sync(&store).await.expect("first sync");
        assert_eq!(
            stored_oids(&store).await,
            ["a", "c"],
            "the stranger is left out"
        );
        assert_eq!(history.take_reads(), 2, "both pages");

        collector.sync(&store).await.expect("unchanged");
        assert_eq!(
            history.take_reads(),
            0,
            "an unchanged head reads no history"
        );

        history.set(&[
            ("d", "2026-12-04T00:00:00Z", "carlok"),
            ("c", "2026-12-03T00:00:00Z", "carlok"),
            ("b", "2026-10-02T00:00:00Z", "stranger"),
            ("a", "2026-10-01T00:00:00Z", "dependabot[bot]"),
        ]);
        collector.sync(&store).await.expect("new commit");
        assert_eq!(stored_oids(&store).await, ["a", "c", "d"]);
        assert_eq!(history.take_reads(), 1, "only the recent window");

        // Force-pushed: "c" and "d" became "e".
        history.set(&[
            ("e", "2026-12-05T00:00:00Z", "carlok"),
            ("b", "2026-10-02T00:00:00Z", "stranger"),
            ("a", "2026-10-01T00:00:00Z", "dependabot[bot]"),
        ]);
        collector.sync(&store).await.expect("rewritten history");
        assert_eq!(stored_oids(&store).await, ["a", "e"]);
    }

    #[tokio::test]
    async fn a_failing_commit_sync_leaves_the_traffic_sync_successful() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let database = format!("sqlite:{}", directory.path().join("traffic.db").display());
        let store = Store::connect(&database).await.expect("store");
        // This mock has no /graphql route.
        let collector = GitHubCollector::with_base_url(
            "token".into(),
            "carlok/*".into(),
            &mock_server_url().await,
        )
        .expect("collector");
        assert_eq!(collector.sync(&store).await.expect("sync"), 1);
        assert!(stored_oids(&store).await.is_empty());
        assert!(
            store
                .commit_sync_state("carlok/alpha")
                .await
                .expect("state")
                .is_none()
        );
    }
}
