//! Reads commit history over GraphQL and decides on whose behalf each commit was made.

use serde::Deserialize;

/// Bump when the classification below changes, so stored commits are re-read and re-classified.
const RULES_VERSION: &str = "1";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Actor {
    /// The token's own account, or an unlinked name listed in `FORGEPULSE_MY_AUTHORS`.
    Me,
    /// A coding agent committing under its own account.
    Agent,
    /// Any other automation, such as Dependabot or GitHub Actions.
    Bot,
    /// Somebody else's work. Stored, never shown.
    Other,
}

impl Actor {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Me => "me",
            Self::Agent => "agent",
            Self::Bot => "bot",
            Self::Other => "other",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Commit {
    pub oid: String,
    pub authored_at: String,
    pub committed_at: String,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    pub is_merge: bool,
    pub headline: String,
    pub author_login: Option<String>,
    pub actor: Actor,
    pub ai_assistant: Option<String>,
}

/// Commit-author names that are the owner but aren't linked to a GitHub account, each tied to
/// one repository: `repo:Name,other-repo:Other Name`.
#[derive(Clone, Debug, Default)]
pub struct MyAuthors {
    raw: String,
    entries: Vec<(String, String)>,
}

impl MyAuthors {
    pub fn parse(raw: &str) -> Self {
        Self {
            raw: raw.trim().to_string(),
            entries: raw
                .split(',')
                .filter_map(|entry| entry.split_once(':'))
                .map(|(repository, name)| (repository.trim().into(), name.trim().into()))
                .collect(),
        }
    }

    fn contains(&self, repository: &str, name: &str) -> bool {
        let short = repository.rsplit('/').next().unwrap_or(repository);
        self.entries
            .iter()
            .any(|(scope, author)| (scope == short || scope == repository) && author == name)
    }

    pub fn rules(&self) -> String {
        format!("{RULES_VERSION}|{}", self.raw)
    }
}

pub const HEAD_QUERY: &str = r#"query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){defaultBranchRef{target{... on Commit{oid history{totalCount}}}}}
}"#;

pub const HISTORY_QUERY: &str = r#"query($owner:String!,$name:String!,$since:GitTimestamp,$after:String){
  viewer{login}
  repository(owner:$owner,name:$name){defaultBranchRef{target{... on Commit{
    history(first:100,since:$since,after:$after){
      pageInfo{hasNextPage endCursor}
      nodes{
        oid authoredDate committedDate additions deletions changedFilesIfAvailable messageHeadline
        parents{totalCount}
        author{name user{login}}
        authors(first:10){nodes{name user{login}}}
        associatedPullRequests(first:1){nodes{author{__typename login}}}
      }
    }
  }}}}
}"#;

#[derive(Debug, Deserialize)]
pub struct Nodes<T> {
    pub nodes: Vec<T>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadData {
    pub repository: Option<RepositoryNode<HeadCommit>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryData {
    pub viewer: Login,
    pub repository: Option<RepositoryNode<HistoryCommit>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryNode<T> {
    default_branch_ref: Option<BranchRef<T>>,
}

impl<T> RepositoryNode<T> {
    /// `None` for an empty repository.
    pub fn into_head(self) -> Option<T> {
        self.default_branch_ref.map(|branch| branch.target)
    }
}

#[derive(Debug, Deserialize)]
struct BranchRef<T> {
    target: T,
}

#[derive(Debug, Deserialize)]
pub struct HeadCommit {
    pub oid: String,
    pub history: TotalCount,
}

#[derive(Debug, Deserialize)]
pub struct HistoryCommit {
    pub history: HistoryPage,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub page_info: PageInfo,
    pub nodes: Vec<CommitNode>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub has_next_page: bool,
    pub end_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TotalCount {
    pub total_count: i64,
}

#[derive(Debug, Deserialize)]
pub struct Login {
    pub login: String,
}

#[derive(Debug, Deserialize)]
pub struct GitActor {
    name: Option<String>,
    user: Option<Login>,
}

impl GitActor {
    fn login(&self) -> Option<&str> {
        self.user.as_ref().map(|user| user.login.as_str())
    }

    fn name(&self) -> &str {
        self.name.as_deref().unwrap_or_default()
    }
}

#[derive(Debug, Deserialize)]
pub struct PullRequest {
    author: Option<PullRequestAuthor>,
}

#[derive(Debug, Deserialize)]
pub struct PullRequestAuthor {
    #[serde(rename = "__typename")]
    kind: String,
    login: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitNode {
    oid: String,
    authored_date: String,
    committed_date: String,
    additions: i64,
    deletions: i64,
    changed_files_if_available: Option<i64>,
    message_headline: String,
    parents: TotalCount,
    author: Option<GitActor>,
    authors: Nodes<GitActor>,
    associated_pull_requests: Option<Nodes<PullRequest>>,
}

/// The display name of the coding assistant behind a login or commit-author name, if any.
fn assistant(identity: &str) -> Option<&'static str> {
    const ASSISTANTS: [(&str, &str); 9] = [
        ("claude", "Claude"),
        ("cursor", "Cursor"),
        ("copilot", "Copilot"),
        ("codex", "Codex"),
        ("chatgpt", "Codex"),
        ("gemini", "Gemini"),
        ("devin", "Devin"),
        ("aider", "Aider"),
        ("google-labs-jules", "Jules"),
    ];
    let identity = identity.to_ascii_lowercase();
    ASSISTANTS.iter().find_map(|(prefix, name)| {
        // A whole word or a known suffix: "claude", "Claude Opus 5", "cursoragent", "copilot[bot]",
        // but not a person called "claudette".
        let rest = identity.strip_prefix(prefix)?;
        (rest.is_empty() || rest.starts_with([' ', '-', '[', '(']) || rest == "agent")
            .then_some(*name)
    })
}

fn is_bot(identity: &str) -> bool {
    identity.ends_with("[bot]")
}

#[derive(Clone, Copy)]
pub struct Classifier<'a> {
    pub repository: &'a str,
    pub viewer: &'a str,
    pub my_authors: &'a MyAuthors,
}

impl Classifier<'_> {
    fn is_me(&self, actor: &GitActor) -> bool {
        match actor.login() {
            Some(login) => login.eq_ignore_ascii_case(self.viewer),
            None => self.my_authors.contains(self.repository, actor.name()),
        }
    }

    fn identity_assistant(actor: &GitActor) -> Option<&'static str> {
        // A linked account is judged by its login alone: anyone can call themselves "Claude".
        assistant(actor.login().unwrap_or(actor.name()))
    }

    fn is_another_person(&self, actor: &GitActor) -> bool {
        !self.is_me(actor)
            && Self::identity_assistant(actor).is_none()
            && !is_bot(actor.login().unwrap_or(actor.name()))
    }

    pub fn commit(&self, node: CommitNode) -> Commit {
        let assistant_named = node.authors.nodes.iter().find_map(Self::identity_assistant);
        let actor = match &node.author {
            None => Actor::Other,
            Some(author) if self.is_me(author) => Actor::Me,
            Some(author) if self.is_another_person(author) => Actor::Other,
            Some(author) => {
                let names_a_person = node
                    .authors
                    .nodes
                    .iter()
                    .any(|co_author| self.is_another_person(co_author));
                let persons_pull_request = node
                    .associated_pull_requests
                    .iter()
                    .flat_map(|pull_requests| &pull_requests.nodes)
                    .filter_map(|pull_request| pull_request.author.as_ref())
                    .any(|opener| {
                        opener.kind == "User"
                            && !opener.login.eq_ignore_ascii_case(self.viewer)
                            && assistant(&opener.login).is_none()
                    });
                if names_a_person || persons_pull_request {
                    Actor::Other
                } else if Self::identity_assistant(author).is_some() {
                    Actor::Agent
                } else {
                    Actor::Bot
                }
            }
        };
        let is_merge = node.parents.total_count > 1;
        Commit {
            oid: node.oid,
            authored_at: node.authored_date,
            committed_at: node.committed_date,
            // GitHub reports a merge as the whole branch it brings in, whose commits are already
            // counted one by one.
            additions: if is_merge { 0 } else { node.additions },
            deletions: if is_merge { 0 } else { node.deletions },
            changed_files: if is_merge {
                0
            } else {
                node.changed_files_if_available.unwrap_or(0)
            },
            is_merge,
            headline: node.message_headline,
            author_login: node
                .author
                .and_then(|author| author.user.map(|user| user.login).or(author.name)),
            actor,
            ai_assistant: assistant_named.map(str::to_string),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(login: Option<&str>, name: &str) -> serde_json::Value {
        serde_json::json!({ "name": name, "user": login.map(|login| serde_json::json!({ "login": login })) })
    }

    fn classify(
        repository: &str,
        author: serde_json::Value,
        co_authors: &[serde_json::Value],
        pull_request: Option<(&str, &str)>,
    ) -> Commit {
        let mut authors = vec![author.clone()];
        authors.extend_from_slice(co_authors);
        let node = serde_json::from_value(serde_json::json!({
            "oid": "a", "authoredDate": "2026-12-01T10:00:00Z", "committedDate": "2026-12-01T10:00:00Z",
            "additions": 5, "deletions": 2, "changedFilesIfAvailable": 1, "messageHeadline": "x",
            "parents": { "totalCount": 1 }, "author": author, "authors": { "nodes": authors },
            "associatedPullRequests": { "nodes": pull_request.map(|(kind, login)| vec![
                serde_json::json!({ "author": { "__typename": kind, "login": login } })
            ]).unwrap_or_default() }
        }))
        .expect("node");
        Classifier {
            repository,
            viewer: "carlok",
            my_authors: &MyAuthors::parse("tools:Old Name, notes:Laptop"),
        }
        .commit(node)
    }

    #[test]
    fn the_token_owner_is_me_with_or_without_an_assistant() {
        let alone = classify("carlok/a", person(Some("carlok"), "Carlo"), &[], None);
        assert_eq!((alone.actor, alone.ai_assistant), (Actor::Me, None));
        let helped = classify(
            "carlok/a",
            person(Some("carlok"), "Carlo"),
            &[person(Some("claude"), "Claude Opus 5")],
            None,
        );
        assert_eq!(helped.actor, Actor::Me);
        assert_eq!(helped.ai_assistant.as_deref(), Some("Claude"));
    }

    #[test]
    fn unlinked_names_count_only_in_their_own_repository() {
        let name = || person(None, "Old Name");
        assert_eq!(classify("carlok/tools", name(), &[], None).actor, Actor::Me);
        assert_eq!(
            classify("carlok/other", name(), &[], None).actor,
            Actor::Other
        );
        // A linked account can't claim a listed name.
        let impostor = person(Some("stranger"), "Old Name");
        assert_eq!(
            classify("carlok/tools", impostor, &[], None).actor,
            Actor::Other
        );
    }

    #[test]
    fn agents_and_bots_count_unless_the_work_is_another_persons() {
        let agent = || person(Some("cursoragent"), "Cursor Agent");
        let bot = || person(Some("dependabot[bot]"), "dependabot[bot]");
        let me = person(Some("carlok"), "Carlo");
        let stranger = person(Some("stranger"), "Stranger");
        assert_eq!(
            classify("carlok/a", agent(), &[me], None).actor,
            Actor::Agent
        );
        assert_eq!(
            classify("carlok/a", bot(), &[], Some(("Bot", "dependabot"))).actor,
            Actor::Bot
        );
        assert_eq!(
            classify("carlok/a", bot(), &[], Some(("User", "carlok"))).actor,
            Actor::Bot
        );
        assert_eq!(
            classify("carlok/a", agent(), &[stranger], None).actor,
            Actor::Other
        );
        assert_eq!(
            classify("carlok/a", agent(), &[], Some(("User", "stranger"))).actor,
            Actor::Other
        );
    }

    #[test]
    fn other_people_are_other_even_with_an_assistant_or_a_similar_name() {
        let stranger = person(Some("someone"), "Q");
        let claude = person(Some("claude"), "Claude");
        assert_eq!(
            classify("carlok/a", stranger, &[claude], None).actor,
            Actor::Other
        );
        let claudette = person(Some("claudette"), "Claudette");
        assert_eq!(
            classify("carlok/a", claudette, &[], None).actor,
            Actor::Other
        );
    }
}
