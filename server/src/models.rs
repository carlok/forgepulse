use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct Repository {
    pub name: String,
    pub description: String,
    pub stars: i64,
    pub forks: i64,
    pub watchers: i64,
    pub issues: i64,
    pub pull_requests: i64,
    pub is_fork: bool,
    pub is_archived: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct DayPoint {
    pub day: String,
    pub count: i64,
    pub uniques: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct ReferrerPoint {
    pub captured_on: String,
    pub referrer: String,
    pub count: i64,
    pub uniques: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct PathPoint {
    pub captured_on: String,
    pub path: String,
    pub title: String,
    pub count: i64,
    pub uniques: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct StarPoint {
    pub day: String,
    pub total: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct StarEvent {
    pub repository_name: String,
    pub login: String,
    pub avatar_url: String,
    pub html_url: String,
    pub starred_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HumanAttentionComponents {
    pub unique_views_7d: Option<i64>,
    pub external_referrer_uniques_14d: Option<i64>,
    pub new_stars_30d: Option<i64>,
    pub new_forks_30d: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HumanAttention {
    pub version: String,
    pub score: Option<f64>,
    pub rank: Option<usize>,
    pub components: HumanAttentionComponents,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Diagnosis {
    pub kind: String,
    pub evidence: Vec<String>,
}

/// Chart-position movement vs. yesterday's ranking, not a raw-value trend — a repo's
/// `total_clones` only ever grows, so diffing rank (a relative ordering) is what stays
/// meaningful even though the underlying totals are monotonic.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RankTrend {
    Up,
    Down,
    Stable,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RepositorySummary {
    #[serde(flatten)]
    pub repository: Repository,
    pub total_views: i64,
    pub total_view_uniques: i64,
    pub total_clones: i64,
    pub total_clone_uniques: i64,
    pub clones_1d: i64,
    pub clones_7d: i64,
    pub clones_30d: i64,
    pub clone_rank: usize,
    pub clone_rank_trend: RankTrend,
    pub clone_share_percent: f64,
    /// Median of this repository's own daily clone counts (zero-filled), so it's comparable to
    /// the fleet-wide daily median on the same basis. `None` when it has no clone history at all.
    pub clone_daily_median: Option<f64>,
    pub human_attention: HumanAttention,
    pub attention_rank_trend: RankTrend,
    pub diagnoses: Vec<Diagnosis>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CloneStatistics {
    pub mean: f64,
    pub median: f64,
    pub population_variance: f64,
    pub population_standard_deviation: f64,
    pub minimum: i64,
    pub maximum: i64,
    pub p95: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CloneChartPoint {
    pub day: String,
    pub total_clones: i64,
    pub unique_cloners: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct DashboardResponse {
    pub ranking: String,
    pub items: Vec<RepositorySummary>,
    pub total_count: usize,
    pub total_stars: i64,
    pub total_forks: i64,
    pub total_views: i64,
    pub total_clones: i64,
    pub chart: Vec<CloneChartPoint>,
    pub views_chart: Vec<DayPoint>,
    pub total_clone_statistics: Option<CloneStatistics>,
    pub unique_clone_statistics: Option<CloneStatistics>,
    /// Median, across every repository matched by the current search, of each repository's own
    /// `clone_daily_median` — i.e. "what does a typical repository's typical day look like."
    /// Scoped to the full matched set, not just the current page.
    pub repository_clone_daily_median: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RepositoryDetail {
    pub summary: RepositorySummary,
    pub clones: Vec<DayPoint>,
    pub views: Vec<DayPoint>,
    pub referrers: Vec<ReferrerPoint>,
    pub paths: Vec<PathPoint>,
    pub stars: Vec<StarPoint>,
    pub forks: Vec<StarPoint>,
}

/// Everything the Activity pages draw. Commits are listed one by one, without aggregation,
/// because hours and days only make sense in the reader's own time zone.
#[derive(Clone, Debug, Serialize)]
pub struct ActivityResponse {
    pub repositories: Vec<ActivityRepository>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ActivityRepository {
    pub name: String,
    pub description: String,
    pub stars: i64,
    pub created_at: String,
    pub commits: Vec<ActivityCommit>,
    pub releases: Vec<ReleasePoint>,
    pub traffic: Vec<TrafficDay>,
}

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct ActivityCommit {
    pub oid: String,
    pub authored_at: String,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    pub is_merge: bool,
    pub headline: String,
    /// `me`, `agent` or `bot`; other people's commits are never returned.
    pub actor: String,
    pub ai_assistant: Option<String>,
}

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct ReleasePoint {
    pub name: String,
    pub day: String,
}

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct TrafficDay {
    pub day: String,
    pub views: i64,
    pub clones: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct JsonlExportRow {
    pub repository: RepositorySummary,
    pub clones: Vec<DayPoint>,
    pub views: Vec<DayPoint>,
    pub referrers: Vec<ReferrerPoint>,
    pub paths: Vec<PathPoint>,
    pub stars: Vec<StarPoint>,
    pub forks: Vec<StarPoint>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SyncRun {
    pub id: i64,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub status: String,
    pub repositories_synced: i64,
    pub message: Option<String>,
}
