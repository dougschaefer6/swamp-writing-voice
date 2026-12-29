# @dougschaefer/writing-voice

Store a personal or organizational writing profile in [Swamp](https://swamp.club).
You choose the voice, tiers, audiences and examples. The model stores versioned
data. The [companion skill](SKILL.md) explains how an agent should apply it.
The registry manifest ships the model and four workflows. Install the skill separately from this
repository if your agent needs it.

## Methods

`get` renders the profile defined in the instance's
global arguments, and references and corrections accumulate separately.

| Method | Description | Arguments |
|--------|-------------|-----------|
| `propose` | Record an observation, vocabulary preference or correction | `proposal` |
| `check-preference` | Check a pending revision before owner review | `name`, `revision` |
| `decide` | Reinforce, approve or retire | `name`, `revision`, `action`, optional `evidence` |
| `guidance` | Refresh approved preferences | None |
| `compare` | Shuffle drafts into a ballot | `name`, `candidates` |
| `vote` | Record a choice and reveal authors | `name`, `label`, optional `notes` |
| `review` | Measure a draft and resolve editorial settings | `draft`, `mode`, optional context and references |
| `get` | Write the full voice profile to versioned data | None |
| `add-reference` | Store an annotated writing example for pattern-matching | `name` (string), `content` (markdown), optional `metadata` |
| `add-anti-pattern` | Store an anti-pattern with wrong/right examples to steer generation away from a habit | `name` (string), `description`, `wrong`, `right`, `explanation` (strings) |

Voice profiles keep 5 versions and reference documents keep 3, both with infinite lifetime.

## Installation

The extension and its model type install from the swamp registry with one pull:

```bash
swamp extension pull @dougschaefer/writing-voice --json
```

## Setup

Create a separate instance for each voice. For example, this synthetic profile
uses one custom register. You can leave register out or supply your own names
for registers and audience depth levels.

```bash
swamp model create @dougschaefer/writing-voice my-voice --json \
  --global-arg individualName=River --global-arg voiceIdentity=Naturalist \
  --global-arg proseRules="Use common plant names" \
  --global-arg 'tiers=[{"name":"diary","description":"Personal notes","register":"reflective"}]' \
  --global-arg 'documentTypes=[]' --global-arg 'audiences=[]'
swamp model method run my-voice get --json
```

Both names (`individualName` and `organizationName`) and `positioningFramework`
are optional. Existing organization profiles work unchanged. Keep private
material out of tracked definitions. Check your storage and sharing settings
before importing samples.

## Choosing references

Save an example as `reference.json`. Only name and content are required.

```json
{
  "name": "field-note",
  "content": "The first violets came up by the shed.",
  "metadata": {
    "authorship": "synthetic",
    "sourceType": "example",
    "tier": "diary",
    "intent": "describe",
    "approved": true,
    "referencePriority": "low"
  }
}
```

```bash
swamp model method run my-voice add-reference --input-file reference.json --json
swamp data list my-voice --json
```

Each update replaces the entire sample, including metadata. Supply any fields
you want to retain. Consumers should skip samples marked `approved: false`,
match tier, audience and intent, then prefer high over normal over low priority.
Older examples have normal priority and unknown authorship. Approval guides
selection only. It grants no publication rights or access restrictions.

Read `voice-profile` and the latest version of each `reference-*` and
`anti-pattern-*` artifact with `swamp data query 'model("my-voice") && name == "<name>"' --select content --single --json`.
Standalone corrections override profile pairs with the same name. Running
`get` refreshes only the profile. The consumer applies these selection rules.

## Editorial review

Optionally add the following to global arguments and refresh the profile with
`get`. These values are illustrative. An omitted policy adds no restrictions.

```yaml
editorialEconomy:
  defaults: {editing: standard, lists: when-useful}
  conversation: {verbosity: concise, headings: avoid}
  document: {verbosity: expansive, editing: light}
```

Settings merge by field in ascending precedence from defaults to mode,
tier, document type and audience. On the last three, add an `editorialPolicy`
object. A document's default tier applies unless a tier is supplied.
Choose concise, balanced or expansive verbosity and light, standard or tight
editing. Headings and lists each accept avoid or when-useful. A positive
integer maxWords sets an advisory body word limit.

**Swamp can retain input text in run history and reports.** Use synthetic or
approved drafts only. For sensitive material apply the skill in context.
The workflow calls the local model. It returns measurements and guidance.
The consuming agent handles semantic repetition, tone and rewriting.

```bash
swamp workflow run @dougschaefer/writing-voice-review --json --input '{
  "instance":"my-voice", "mode":"document", "tier":"diary",
  "intent":"describe", "references":["field-note"],
  "draft":"The violets opened by the shed this morning."
}'
swamp data query 'model("my-voice") && name == "editorial-review"' --select content --single --json
```

Select comparable samples by name, highest priority first. Every selected
sample counts equally. Include audience, documentType and intent where
applicable. Explicitly unapproved samples and scope mismatches are skipped.
Missing references fail the run. For annotated examples set metadata.sampleLines
to an inclusive range such as `{"start": 3, "end": 8}`. Otherwise the full
reference is measured. The review retains three versions with sample names,
statistics and settings. By default it omits draft excerpts.

Counts approximate English prose with Unicode word matching and sentence
segmentation. Blank lines separate paragraphs. Markdown headings and fenced
code (backticks or tildes), common pipe tables, YAML front matter and URLs are excluded from word totals. Duplicate detection compares
sentences of four or more words ignoring case and punctuation. Base editing
decisions on meaning. Small samples and mixed document types can skew medians.

The review checks profile killList entries (trailing parenthetical notes are ignored and uppercase X, Y and Z stand for short spans) and antiPatterns wrong
examples by index. Agents still review standalone pairs and contextual matches.
A sentence opener is flagged at three uses and at least 15% of sentences.
Sentence-length standard deviation is descriptive, like the medians.

For a series, pass additional texts in the optional `relatedDrafts` array.
The review counts each draft once per signal. Sentence openings and watched
phrases need two drafts. Other three-word sequences inside sentences need
three. Locations refer to the primary draft. Allowed terms mask matching
windows. With at least three drafts the report compares sentence rhythm,
paragraph length and opening and closing sentence lengths with peer medians.
Recurring question headlines, heading counts and short endings are prompts
for editorial review. These checks cannot establish shared meaning or intent.
Collection openings and endings exclude list items and standalone Markdown links. Remove boilerplate before comparing whole-document rhythm. A phrase counts once per document regardless of position. Its label reflects the primary draft. Workflow inputs can retain all submitted drafts.

### Repeated wording

The review returns advisory `repetitions` with counts and one-based prose
paragraph numbers. Repeated numbers mean multiple uses in one paragraph.
`closestGap` is 0 in the same paragraph and 1 in adjacent paragraphs.
`firstWord` and `wordCount` locate the first match within its paragraph.
Headings, inline code, fenced backtick blocks and Markdown link destinations
are skipped for this check. The optional policy settings below work at
any editorial scope.

```yaml
editorialEconomy:
  defaults:
    checkRepetition: true
    paragraphGap: 2
    watchPhrases: ["actually", "in practice"]
    allowPhrases: ["service level agreement"]
    includePhrases: false
```

By default a three-word sequence or common English modifier from a short list needs three occurrences with one pair inside
the paragraph gap. Four-word sequences need two nearby uses or three
anywhere. Phrases of five or more words need two uses anywhere. Consecutive matching windows are combined. Watchlisted
expressions of any length trigger on two uses. Allowed terms suppress
overlapping matches. Lists replace inherited lists. Set includePhrases to
true only if normalized snippets may be stored in the report. The agent
decides whether a repeat serves a purpose. No text is automatically removed.

## Learning from edits and conversations

Learning is off by default. The agent or author proposes observations.
Swamp stores and filters them. There is no background listener or model
training. Use a private instance and add only the sources you want to its
global arguments, then run `get` again.

```yaml
learning:
  enabled: true
  sources: [conversation, document, correction]
  storeEditPairs: false
```

The following synthetic example keeps a preference specific to conversations.
Use short lowercase identifiers containing letters, digits or hyphens.
Use one stable opaque evidence ID per independent source event.

```bash
swamp workflow run @dougschaefer/writing-voice-learn --json --input '{
  "instance":"my-voice",
  "proposal":{"name":"explain-cost","source":"conversation","evidenceId":"event-1",
    "kind":"observation","mode":"conversation","guidance":"Explain cost estimates briefly."}
}'
swamp model method run my-voice decide --json --input '{
  "name":"explain-cost","revision":1,"action":"reinforce",
  "evidence":{"source":"conversation","evidenceId":"event-2"}
}'
swamp data query 'model("my-voice") && name == "learning-log"' --select content --single --json
```

The owner reviews the observation and revision before authorizing approval.
Only the owner or an agent acting on that instruction should run the next step.
Authorization is a consumer responsibility. Swamp checks state and revision.

```bash
swamp workflow run @dougschaefer/writing-voice-decide --json --input '{
  "instance":"my-voice","name":"explain-cost","revision":2
}'
# Wait for owner approval and successful resume before refreshing guidance.
swamp model method run my-voice guidance --json
swamp data query 'model("my-voice") && name == "approved-guidance"' --select content --single --json
```

Refresh guidance before each use. Only currently enabled sources qualify.
Use mode `conversation` or `document` and optionally restrict to a configured
tier. For vocabulary set kind to `vocabulary` and supply `expression`. For
corrections use `correction` as both source and kind. Optional `edit` holds
`original` and `revision` strings only when storeEditPairs is enabled.
Write guidance as a reusable preference without copying private passages.

Each decision increments the revision. To withdraw guidance use action
`retire` and the current revision. Retirement is final for that name.
Refresh guidance again. Retirement and disabling learning leave historical
data intact. The learning log includes all entries, even retired ones.
Drafting consumers should read only freshly refreshed approved guidance.

## Blind comparison

Use two to 26 distinct drafts and unique source labels. Remove self-identifying
text first. Submit identical briefs to the writers separately. The workflow
accepts completed drafts and makes no external model calls.

```bash
swamp workflow run @dougschaefer/writing-voice-compare --json --input '{
  "instance":"my-voice","name":"garden-1",
  "candidates":[{"source":"author","text":"The beans are up."},
                {"source":"model-a","text":"Our beans sprouted today."}]
}'
swamp data query 'model("my-voice") && name == "ballot-garden-1"' --select content --single --json
```

Share only the ballot options. Once the reviewer chooses, substitute their
actual label below. One vote reveals sources in ballot order.

```bash
swamp model method run my-voice vote --json --input '{"name":"garden-1","label":"B"}'
swamp data query 'model("my-voice") && name == "result-garden-1"' --select content --single --json
```

Blinding is presentational. Anyone who can read the key or workflow history
can identify sources. Keep drafts, edit pairs and observations out of shared
repositories and use only material authorized for storage. Inputs, reports
and versioned resources can persist indefinitely.

## License

MIT. See [LICENSE](LICENSE.txt).


## Owner approval

Use the writing-voice-decide workflow for approval. Show the owner the proposal,
evidence and current revision. Leave the manual gate to the owner.

```sh
swamp workflow run @dougschaefer/writing-voice-decide --json --input '{"instance":"my-voice","name":"example","revision":1}'
```

The owner reviews the suspended run, approves or rejects the owner-review step
and resumes an approved run. A changed revision requires a fresh review.
Direct model access can bypass this gate. Restrict it separately where needed.

## Comparing an edit with author samples

Enable this optional review by setting a complete `fidelity` object in an
editorial policy. The most specific object replaces broader settings.
Omit it to keep the existing review. Example for an English nature journal

```yaml
editorialEconomy:
  document:
    fidelity:
      qualifiers: ["perhaps", "I imagine"]
      connectors: ["although", "as well as"]
      commands: ["look", "follow"]
      shortWords: 10
      longWords: 35
```

Pass `previousDraft` alongside `draft` to the review workflow. Both versions
can be retained in workflow history. Use only material approved for that
workspace. The report stores measurements and reference names, not raw
versions. The existing includePhrases setting still controls repetition
snippets. With includePhrases off, the report omits configured word lists, provides hiddenCounts and numbers role labels. Reference names remain visible. This applies only to new review resources. Profile data and workflow inputs can still contain private material.

Set reference metadata.provenance to original, conversation, assisted,
generated or unknown. In fidelity mode only explicitly approved original
and conversation references surviving scope and line filters contribute
to the baseline. Label pasted agent messages as generated. Approval of an
AI draft does not make it original. Missing provenance is unknown. Existing
authorship and sourceType fields are descriptive and never imply consent.

Read editorial findings and fidelity observations separately. Measures
include the percentage at or below shortWords and above longWords, median
and population standard deviation in words, and configured phrase counts
per thousand words. Connector matches inside sentences approximate clause
linking. Command starts and adjacent questions are prompts for human review.
They cannot establish intent. These English heuristics omit headings and
list lines. They do not attribute authorship or produce a quality grade.

Editorial sample selection is unchanged when fidelity is enabled. Sources
excluded from fidelity retain their names and exclusion reasons without
metrics. Rejected or scope-mismatched samples contribute to neither analysis.
Without previousDraft the report says that edit comparison was skipped.
For private work, omit previousDraft and compare the separate measurement
reports locally when storing both versions in a workflow is inappropriate.

Preservation notices flag movement in either direction away from the
reference group. These are weighted medians of per-document measurements,
weighted by sentence count for rhythm and runs, and by word count for
per-thousand rates. Original and conversation groups remain separate.
Runs of two or more questions or command openers are noted only when they
exceed a group’s typical run. One long document can dominate a small group.
A kill-list phrase found in an approved human sample
is a possible conflict. The rule stays in force. No changes are learned.
For a blind comparison, run compare, show only the labeled options to a
fresh reviewer and retain the key separately until votes have been recorded.

### Comparing passages with different purposes

The optional review input `paragraphRoles` and reference metadata field of
the same name take an ordered array of owner-defined labels. For example,
a two-paragraph piece could use `["instruction","explanation"]`. Label the
selected sampleLines excerpt only. Count blank-line-separated prose blocks
after excluding headings, list items and code. An empty label skips that
block. An omitted or empty array disables grouping for that text. A nonempty
array must align exactly. The review reports draft measurements and eligible
source measurements by matching role, without guessing the register from
sentence length. Use neutral labels. When includePhrases is enabled, the report retains them.
An individual role is provisional below two documents or ten sentences.
In groups of three or more, a source share above 40% by words or sentences flags dominance. Drift comparisons then carry a provisional label.
Weighted medians describe the chosen samples. They are never targets.

The reference importer validates label counts before writing. Paragraph
positions include omitted list blocks, matching the repetition report.
List markers at the beginning of a block exclude that block including its
continuations. After prose, a colon or consecutive lines with the same marker style start a list. An isolated marker stays in the sentence.
Lines prefixed with > are excluded from fidelity. Fences are masked before
selecting line ranges. Remove unmarked quoted correspondence manually.

List expressions to check in `fidelity.expressions`. The report uses one-based
indices, counts in the two drafts and supporting approved source names.
Matching ignores case and tokenizes within sentences. A removal notice
invites review. It never inserts a phrase. For deliberate repetition use
the existing allowPhrases setting. Neither setting overrides an explicit
killList entry or a factual correction. Keep private vocabulary in the
instance. A decline to zero in authored prose prompts review unless the
wording remains in a list or violates a configured kill-list or anti-pattern
rule. If every use fell within a longer forbidden match, the removal is also suppressed. Lower nonzero counts do not trigger removal alerts. Hyphens and
possessives are significant. Duplicate normalized and tokenless expressions
are invalid.

Assess authenticity, readability and effectiveness independently. Only a
human can decide if the text served its audience. The companion skill
describes the review. No overall score is inferred.

## Upgrading from .7

When includePhrases is false or unset, consumers of stored review data
should read hiddenCounts.watchPhrases and hiddenCounts.allowPhrases for
counts. Fetch configured wording from the private profile when authorized.
Only enable includePhrases if retaining the actual wording is appropriate.
